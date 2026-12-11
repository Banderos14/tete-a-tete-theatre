// Создание брони — вся бизнес-логика целиком.
//
// Endpoint api/create-booking.ts только разбирает запрос и отдаёт ответ;
// всё, что описано ниже, происходит здесь и в ОДНОЙ транзакции Firestore:
//
//   идемпотентность → вместимость → лояльность → запись брони
//
// Транзакция обязательна: без неё два параллельных запроса могли бы
// перепродать зал или дважды списать один бонус.

import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import { getAuth } from 'firebase-admin/auth';
import { getAdminApp } from '../shared/firebaseAdmin.js';
import { ApiError, conflict, tooManyRequests } from '../shared/errors.js';
import { consumeRateLimit } from '../shared/rateLimit.js';
import { normalizeIdempotencyKey } from '../shared/idempotency.js';
import { checkCapacity, checkOnSiteHold, type OnSiteHoldRefusal } from '../../shared/domain/bookingRules.js';
import {
  THEATRE_CAPACITY, showDateString, showStartUtcMs, isLoyaltyEligibleShow,
} from '../../shared/catalog/shows.js';
import type { CreateBookingResponse } from '../../shared/contracts/booking.js';
import {
  db, bookingsRef, readSoldTickets, readUserBookings,
  SHOW_COUNTERS, LOYALTY_STATE, IDEMPOTENCY_KEYS,
} from './booking.repository.js';
import { computeLoyalty } from './loyalty.js';
import { priceBasket, catalogTariffs, type TicketItem } from '../../shared/domain/ticketBasket.js';
import { ticketTypeLabel } from '../../shared/catalog/ticketTypes.js';
import { generateTicketCode } from './ticketCode.js';
import { isShowBookingEnabled, BOOKING_TEMPORARILY_UNAVAILABLE } from '../../shared/catalog/salesMode.js';
import type { ValidatedBookingRequest } from './booking.validation.js';
import { isOnlinePaymentEnabled } from '../payments/stripe.client.js';
import { openCheckoutForBooking } from '../payments/checkout.service.js';
import { ONLINE_HOLD_BEFORE_SESSION_MS } from '../payments/onlinePayment.js';

// ── Константы оплаты ─────────────────────────────────────────────────────────

// Лимит создания броней на одного пользователя. Без него один аккаунт мог бы циклом
// занять все места «оплатой на месте» и выжечь дневную квоту писем Resend (100/сутки),
// после чего настоящие зрители не получали бы билеты. Настоящему зрителю хватает
// единиц броней в час; повтор того же запроса (Idempotency-Key) тоже считается.
export const CREATE_BOOKING_LIMIT     = 20;
export const CREATE_BOOKING_WINDOW_MS = 60 * 60 * 1000;

const PAYMENT_REF_PREFIX   = 'TETEATETE';
const PAYMENT_EXPIRY_HOURS = 24;
const PAYMENT_ACCOUNT_ID   = 'fr_eu_bank';

/** Данные зрителя из Firebase Auth. Их отсутствие бронь не блокирует. */
async function readUserIdentity(uid: string): Promise<{ userName: string; userEmail: string }> {
  try {
    const record = await getAuth(getAdminApp()).getUser(uid);
    return { userName: record.displayName ?? '', userEmail: record.email ?? '' };
  } catch {
    return { userName: '', userEmail: '' };
  }
}

export interface CreateBookingInput extends ValidatedBookingRequest {
  uid: string;
  /** Сырой ключ идемпотентности: из заголовка или тела запроса. */
  idempotencyKeyRaw: unknown;
}

export async function createBooking(input: CreateBookingInput): Promise<CreateBookingResponse> {
  const { uid, show, showId, lines, paymentMethod, phone, comment, lang } = input;

  // Спектакль не должен быть в прошлом. Даже если расписание забудут обновить,
  // сервер не продаёт билет в прошлое.
  const startMs = showStartUtcMs(show);
  if (startMs !== null && startMs <= Date.now()) {
    throw conflict('Show has already started', 'show_started');
  }

  // Ограниченный режим продаж (shared/catalog/salesMode.ts): спектакль виден
  // на сайте, но новых броней и оплат на него сейчас нет. Проверка здесь, а не
  // только в интерфейсе: старая вкладка или прямой вызов API её не обойдут.
  if (!isShowBookingEnabled(showId)) {
    throw conflict('Booking for this show is temporarily unavailable', BOOKING_TEMPORARILY_UNAVAILABLE);
  }

  // Онлайн-оплату разрешает только сервер: клиентский флаг лишь прячет кнопку.
  const isOnline = paymentMethod === 'online';
  if (isOnline && !isOnlinePaymentEnabled()) {
    throw new ApiError(503, 'Online payment is not available', 'online_payment_unavailable');
  }

  // Лимит на пользователя — после дешёвых проверок выше, до чтения Auth и транзакции.
  // Fail open: лимит — защита от злоупотребления, а не условие продажи. Если Firestore
  // не ответил именно на счётчик лимитов, настоящий зритель не должен остаться без
  // брони: запрос пропускается (с предупреждением в лог), вместимость и цена по-прежнему
  // проверяются в транзакции ниже. Отказ даёт только явное «лимит исчерпан».
  const rate = await consumeRateLimit(db(), {
    bucket: `create-booking:${uid}`, limit: CREATE_BOOKING_LIMIT, windowMs: CREATE_BOOKING_WINDOW_MS,
  }).catch((err: unknown) => {
    console.warn('[create-booking] rate limiter unavailable, allowing request', err);
    return null;
  });
  if (rate && !rate.allowed) throw tooManyRequests('Too many bookings, try again later', { retryAtMs: rate.resetAtMs });

  const idempotencyKey = normalizeIdempotencyKey(input.idempotencyKeyRaw);
  const { userName, userEmail } = await readUserIdentity(uid);

  const tariffs        = catalogTariffs(show.tickets);
  const nowMs          = Date.now();
  const isBankTransfer = paymentMethod === 'bank_transfer';
  const labelOf        = (type: string) => ticketTypeLabel(type, lang);
  const showDate       = showDateString(show);
  const database       = db();

  type TxResult =
    | { kind: 'created'; bookingId: string; ticketCode: string; totalAmount: number;
        baseAmount: number; discountAmount: number; priceInfo: string; ticketItems: TicketItem[];
        ticketsCount: number; seatsCount: number; loyaltyApplied: boolean; paymentReference: string | null; paymentExpiresAt: Timestamp | null }
    | { kind: 'replayed'; bookingId: string; ticketCode: string; totalAmount: number }
    | { kind: 'capacity'; remaining: number; soldOut: boolean }
    | { kind: 'on_site_hold'; reason: OnSiteHoldRefusal }
    | { kind: 'idempotency_conflict' };

  const result = await database.runTransaction<TxResult>(async (tx) => {
    // --- все чтения ДО записей (требование Firestore) ---

    // Идемпотентность: ключ привязан к пользователю, чтобы чужой нельзя было занять.
    const idemRef = idempotencyKey
      ? database.collection(IDEMPOTENCY_KEYS).doc(`booking_${uid}_${idempotencyKey}`)
      : null;

    if (idemRef) {
      const idemSnap = await tx.get(idemRef);
      if (idemSnap.exists) {
        const prev = idemSnap.data() as { bookingId?: string; ticketCode?: string; totalAmount?: number; userId?: string };
        // Имя документа собрано из uid и ключа без однозначного разделителя, а повтор отдаёт
        // код билета — предъявительский идентификатор. Поэтому владелец проверяется явно:
        // чужой ключ не должен вернуть чужую бронь. Ключи без userId (если такие есть) — как раньше.
        if (typeof prev.userId === 'string' && prev.userId !== uid) return { kind: 'idempotency_conflict' };
        return {
          kind: 'replayed',
          bookingId:   String(prev.bookingId ?? ''),
          ticketCode:  String(prev.ticketCode ?? ''),
          totalAmount: Number(prev.totalAmount ?? 0),
        };
      }
    }

    const sold = await readSoldTickets(tx, showId);

    // ── Точки сериализации ────────────────────────────────────────────────
    // Транзакция Firestore блокирует ПРОЧИТАННЫЕ документы, но не диапазон
    // запроса: две параллельные транзакции могут не увидеть брони друг друга
    // (phantom read) и обе решить, что место есть, а бонус не потрачен.
    // Поэтому каждая бронь дополнительно читает И пишет два общих документа —
    // счётчик спектакля и состояние лояльности пользователя. Конфликт записи
    // в них заставляет Firestore перезапустить одну из транзакций, и на
    // повторе она уже видит зафиксированную бронь.
    const showCounterRef = database.collection(SHOW_COUNTERS).doc(showId);
    const loyaltyRef     = database.collection(LOYALTY_STATE).doc(uid);

    // Чтение обязательно: именно оно ставит блокировку на документ.
    await tx.get(showCounterRef);
    await tx.get(loyaltyRef);

    const userBookings = await readUserBookings(tx, uid);

    // Лояльность — только по реальным броням, прочитанным в этой транзакции
    // (shared/domain/loyalty.ts). Цена корзины — только из каталога
    // (shared/domain/ticketBasket.ts): скидка 50 % на ОДИН билет брони.
    //
    // У сеансов с loyaltyEligible: false (пакеты «Фунтика» и «Страны
    // сладостей») скидка не применяется и бонус НЕ тратится: бронь не
    // получает loyaltyDiscountApplied, поэтому скидка остаётся доступной.
    const loyalty = computeLoyalty(userBookings);
    const loyaltyAvailable = loyalty.loyaltyAvailable && isLoyaltyEligibleShow(show);
    const { attendedCount } = loyalty;
    const basket = priceBasket(tariffs, lines, loyaltyAvailable);
    const { seatsCount, ticketsCount, baseAmount, discountAmount, totalAmount } = basket;

    // Оплата на месте срока не имеет, поэтому число таких удержаний на пользователя
    // ограничено (shared/domain/bookingRules.ts, checkOnSiteHold). Проверка касается только
    // создаваемой брони: уже существующие брони она не меняет. Банковский перевод и онлайн
    // протухают сами и под этот потолок не подпадают.
    if (paymentMethod === 'on_site') {
      const hold = checkOnSiteHold(
        userBookings.map(b => ({
          status:        String(b.status ?? ''),
          paymentStatus: String(b.paymentStatus ?? ''),
          paymentMethod: b.paymentMethod,
          showId:        b.showId,
          showStartAtMs: b.showStartAtMs,
          seatsCount:    b.seatsCount,
          ticketsCount:  b.ticketsCount,
        })),
        showId, seatsCount, nowMs,
      );
      if (!hold.allowed) return { kind: 'on_site_hold', reason: hold.reason };
    }

    // Вместимость — по сумме мест всех тарифов корзины.
    const capacity = checkCapacity(sold, seatsCount, THEATRE_CAPACITY);
    if (!capacity.allowed) {
      return { kind: 'capacity', remaining: capacity.remaining, soldOut: capacity.soldOut };
    }

    const ticketCode = generateTicketCode();
    // Одна строка тарифа — прежний формат; несколько — через «; » и общая сумма.
    const composition = basket.items
      .map(i => `${labelOf(i.type)} · ${i.unitPrice}€ × ${i.quantity}`)
      .join('; ');
    const priceInfo = loyaltyAvailable
      ? `${composition} = ${baseAmount}€, скидка 50% на 1 билет = ${totalAmount}€`
      : `${composition} = ${totalAmount}€`;

    // Перевод — 24 часа. Онлайн — временный hold до создания сессии Stripe;
    // после создания его заменит фактический session.expires_at.
    // Оплата на месте срока не имеет.
    const paymentExpiresAt = isBankTransfer
      ? Timestamp.fromDate(new Date(nowMs + PAYMENT_EXPIRY_HOURS * 60 * 60 * 1000))
      : isOnline ? Timestamp.fromMillis(nowMs + ONLINE_HOLD_BEFORE_SESSION_MS) : null;
    const paymentReference = isBankTransfer ? `${PAYMENT_REF_PREFIX}-${ticketCode}` : null;

    // Запись в счётчик — это ТОЧКА КОНФЛИКТА, а не источник правды:
    // авторитетное число мест всегда пересчитывается запросом по броням
    // (в том числе в /api/show-availability), потому что отмена бронь не
    // уменьшает этот счётчик. Значение хранится как диагностическое.
    tx.set(showCounterRef, {
      lastKnownSoldTickets: sold + seatsCount,
      updatedAt:            FieldValue.serverTimestamp(),
    }, { merge: true });

    // Документ лояльности — точка конфликта: две параллельные брони одного
    // пользователя (две вкладки) сериализуются, и вторая, перечитав брони,
    // уже видит скидку занятой первой. Использование скидки фиксирует сама
    // бронь (loyaltyDiscountApplied): отмена/протухание её возвращают.
    tx.set(loyaltyRef, {
      updatedAt: FieldValue.serverTimestamp(),
      ...(loyaltyAvailable ? { lastRewardAtMs: nowMs } : {}),
    }, { merge: true });

    const bookingRef = bookingsRef().doc();
    tx.create(bookingRef, {
      showId,
      showTitle:    show.title,
      showDate,
      showTime:     show.time,
      // Абсолютный момент начала — чтобы бизнес-логика не зависела от разбора
      // строки «14 Июн 2026» в чьей-то локальной таймзоне.
      showStartAt:  Timestamp.fromMillis(startMs ?? nowMs),
      userId:       uid,
      userName,
      userEmail,
      userPhone:    phone,
      ticketsCount,
      seatsCount,
      // Первый тариф корзины — для старого кода, читающего одно поле.
      ticketType:   basket.items[0]!.type,
      // Состав брони: цены — из каталога, записаны на момент брони. У пакетов
      // в строке ещё и взрослые / дети / подарки на единицу.
      ticketItems:  basket.items,
      ...(basket.composition ? {
        adultsCount:   basket.composition.adults,
        childrenCount: basket.composition.children,
        giftsCount:    basket.composition.gifts,
      } : {}),
      priceInfo,
      totalAmount,
      ticketCode,
      status:        'pending',
      paymentMethod,
      paymentStatus: isOnline ? 'awaiting_online' : isBankTransfer ? 'awaiting_transfer' : 'not_paid',
      comment,
      lang,
      createdAt:     FieldValue.serverTimestamp(),
      ...(isBankTransfer   ? { paymentAccountId: PAYMENT_ACCOUNT_ID } : {}),
      ...(paymentReference ? { paymentReference }                     : {}),
      ...(paymentExpiresAt ? { paymentExpiresAt }                     : {}),
      ...(loyaltyAvailable ? {
        originalAmount:                  baseAmount,
        loyaltyDiscountApplied:          true,
        loyaltyDiscountAmount:           discountAmount,
        loyaltyDiscountTicketType:       basket.discountTicketType,
        loyaltyRewardUsedFromVisitCount: attendedCount,
      } : {}),
    });

    if (idemRef) {
      // Пишется в той же транзакции, что и бронь: либо есть и бронь, и ключ,
      // либо нет ни того ни другого.
      tx.create(idemRef, {
        bookingId: bookingRef.id, ticketCode, totalAmount, userId: uid,
        createdAt: FieldValue.serverTimestamp(),
      });
    }

    return {
      kind: 'created',
      bookingId: bookingRef.id, ticketCode, totalAmount,
      baseAmount, discountAmount, priceInfo, ticketItems: basket.items, ticketsCount, seatsCount,
      loyaltyApplied: loyaltyAvailable, paymentReference, paymentExpiresAt,
    };
  });

  if (result.kind === 'idempotency_conflict') {
    throw conflict('Idempotency key is already used', 'idempotency_conflict');
  }
  if (result.kind === 'on_site_hold') {
    throw conflict(
      result.reason === 'on_site_seats_per_show'
        ? 'Too many seats held with pay-on-site for this show'
        : 'Too many active pay-on-site bookings',
      result.reason,
    );
  }

  if (result.kind === 'capacity') {
    throw conflict(
      result.soldOut ? 'Sold out' : 'Not enough seats left',
      'capacity_exceeded',
      { remaining: result.remaining },
    );
  }

  const common = {
    showDate,
    showTime:    show.time,
    showTitle:   show.title,
    showTitleFR: show.titleFR,
  };

  // Онлайн-оплата: после коммита брони — сессия Stripe (вне транзакции).
  // Для повтора запроса вернётся та же сессия, а не новая.
  const checkout = isOnline ? await openCheckoutForBooking(result.bookingId) : null;
  const online   = checkout ? {
    checkoutState: checkout.checkoutState,
    ...(checkout.checkoutUrl      ? { checkoutUrl: checkout.checkoutUrl }           : {}),
    ...(checkout.paymentExpiresAt ? { paymentExpiresAt: checkout.paymentExpiresAt } : {}),
  } : {};

  if (result.kind === 'replayed') {
    // Повторный запрос с тем же ключом: бронь уже создана, дубликата нет.
    return {
      ok: true, replayed: true,
      bookingId:   result.bookingId,
      ticketCode:  result.ticketCode,
      totalAmount: result.totalAmount,
      ...common,
      ...online,
    };
  }

  return {
    ok: true,
    bookingId:   result.bookingId,
    ticketCode:  result.ticketCode,
    totalAmount: result.totalAmount,
    priceInfo:   result.priceInfo,
    ticketItems: result.ticketItems,
    ticketsCount: result.ticketsCount,
    seatsCount:  result.seatsCount,
    ...common,
    ...(result.paymentReference ? { paymentReference: result.paymentReference }            : {}),
    ...(result.paymentExpiresAt ? { paymentExpiresAt: result.paymentExpiresAt.toMillis() } : {}),
    ...(result.loyaltyApplied ? {
      originalAmount:         result.baseAmount,
      loyaltyDiscountApplied: true,
      loyaltyDiscountAmount:  result.discountAmount,
    } : {}),
    ...online,
  };
}
