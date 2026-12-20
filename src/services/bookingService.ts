import {
  collection,
  getDocs,
  doc,
  query,
  where,
  onSnapshot,
  runTransaction,
  serverTimestamp,
  type QueryConstraint,
} from 'firebase/firestore';
import { auth, db } from '../firebase/config';
import { fetchWithTimeout } from '../utils/fetchWithTimeout';
import type { Booking } from '../types/booking';
import type { TicketTypeId, PaymentMethod, ResumeCheckoutResponse, BookingItemRequest } from '../../shared/contracts/booking';

// ── Server-side booking API ───────────────────────────────────────────────────

export interface CreateBookingRequest {
  showId:        string;
  /** Несколько тарифов в одной брони: тариф и количество. Цену считает сервер. */
  items:         BookingItemRequest[];
  /** Первый тариф и всего билетов — для совместимости, сервер берёт items. */
  ticketType:    TicketTypeId;
  ticketsCount:  number;
  paymentMethod: PaymentMethod;
  comment:       string;
  phone:         string;
  lang:          'RU' | 'FR';
}

// Генерирует ключ идемпотентности для ОДНОЙ попытки бронирования.
// Новый осознанный заказ получает новый ключ и создаётся штатно.
export function newIdempotencyKey(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
}

interface CreateBookingResult {
  bookingId:               string;
  /** Письмо-билет, отправленное сервером в том же запросе. */
  ticketEmail?:            'sent' | 'skipped' | 'failed';
  ticketCode:              string;
  totalAmount:             number;
  priceInfo:               string;
  showDate:                string;
  showTime:                string;
  showTitle:               string;
  showTitleFR?:            string;
  paymentReference?:       string;
  paymentExpiresAt?:       number;
  originalAmount?:         number;
  loyaltyDiscountApplied?: boolean;
  loyaltyDiscountAmount?:  number;
  /** Онлайн-оплата: адрес Stripe Hosted Checkout для location.assign. */
  checkoutUrl?:            string;
  checkoutState?:          'open' | 'paid' | 'processing';
}

// Ошибка API бронирования с машиночитаемой причиной — чтобы UI показал
// осмысленный текст, а не общее «что-то пошло не так».
export interface BookingApiError extends Error {
  reason?:    string;
  remaining?: number;
}

export async function createBookingViaApi(
  request: CreateBookingRequest,
  idToken: string,
  idempotencyKey?: string,
): Promise<CreateBookingResult> {
  // Таймаут безопасен: ключ идемпотентности сохраняется между повторами, поэтому
  // повторная отправка после обрыва не создаёт вторую бронь.
  const resp = await fetchWithTimeout('/api/create-booking', {
    method:  'POST',
    headers: {
      'Content-Type':  'application/json',
      'Authorization': `Bearer ${idToken}`,
      // Повторная отправка той же формы не должна создавать вторую бронь.
      ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
    },
    body: JSON.stringify(request),
  }, 45_000);
  // Не-JSON (страница-заглушка шлюза при сбое) не должна превращаться в SyntaxError.
  const data = await resp.json().catch(() => ({})) as Record<string, unknown>;
  if (!resp.ok) {
    const err = new Error(
      typeof data['error'] === 'string' ? data['error'] : `HTTP ${resp.status}`,
    ) as BookingApiError;
    if (typeof data['reason'] === 'string') err.reason = data['reason'];
    if (typeof data['remaining'] === 'number') err.remaining = data['remaining'];
    throw err;
  }
  return data as unknown as CreateBookingResult;
}

/**
 * Вернуться к онлайн-оплате своей брони (action resume_checkout).
 *
 * Сервер сам спрашивает Stripe: открытая сессия — вернётся её адрес; уже
 * оплачено — checkoutState 'paid' (и сервер подтвердит оплату, если webhook
 * задержался); истекла — ошибка с reason 'checkout_expired'. Ссылку на оплату
 * клиент не строит и не хранит.
 */
export async function resumeCheckoutViaApi(bookingId: string, idToken: string): Promise<ResumeCheckoutResponse> {
  const resp = await fetchWithTimeout('/api/create-booking', {
    method:  'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${idToken}` },
    body:    JSON.stringify({ action: 'resume_checkout', bookingId }),
  }, 45_000);
  const data = await resp.json().catch(() => ({})) as Record<string, unknown>;
  if (!resp.ok) {
    const err = new Error(typeof data['error'] === 'string' ? data['error'] : `HTTP ${resp.status}`) as BookingApiError;
    if (typeof data['reason'] === 'string') err.reason = data['reason'];
    throw err;
  }
  return data as unknown as ResumeCheckoutResponse;
}

/** То же для вошедшего зрителя — из кабинета. */
export async function resumeCheckoutForCurrentUser(bookingId: string): Promise<ResumeCheckoutResponse> {
  const currentUser = auth.currentUser;
  if (!currentUser) throw new Error('Not authenticated');
  return resumeCheckoutViaApi(bookingId, await currentUser.getIdToken());
}

function getTimestampMs(ts: unknown): number {
  if (!ts) return 0;
  const t = ts as { toDate?: () => Date; seconds?: number };
  if (t.toDate) return t.toDate().getTime();
  if (t.seconds) return t.seconds * 1000;
  return 0;
}

const COLLECTION = 'bookings';

// Realtime-подписка без составного индекса (сортировка на клиенте).
// Возвращает функцию отписки — вызывать при анмаунте компонента.
export function subscribeToUserBookings(
  userId: string,
  onUpdate: (bookings: Booking[]) => void,
  onError: (err: unknown) => void,
): () => void {
  const q = query(collection(db, COLLECTION), where('userId', '==', userId));
  return onSnapshot(
    q,
    snap => {
      const sorted = snapshotToBookings(snap).sort((a, b) => {
        const ta = (a.createdAt as { seconds?: number })?.seconds ?? 0;
        const tb = (b.createdAt as { seconds?: number })?.seconds ?? 0;
        return tb - ta;
      });
      onUpdate(sorted);
    },
    onError,
  );
}

export async function getAllBookings(filters: { showId?: string } = {}): Promise<Booking[]> {
  const constraints: QueryConstraint[] = [];
  if (filters.showId) constraints.push(where('showId', '==', filters.showId));
  const q = query(collection(db, COLLECTION), ...constraints);
  const sorted = snapshotToBookings(await getDocs(q)).sort((a, b) => {
    const ta = (a.createdAt as { seconds?: number })?.seconds ?? 0;
    const tb = (b.createdAt as { seconds?: number })?.seconds ?? 0;
    return tb - ta;
  });
  return sorted;
}

// Истекшая бронь: paymentStatus='expired', status='cancelled'.
// Документ не удаляется — история сохраняется.
//
// Транзакция с повторной проверкой: между загрузкой списка и записью перевод
// могли подтвердить, и тогда бронь трогать нельзя. Набор полей — ровно тот,
// что разрешают правила Firestore для самого зрителя.
async function expireBooking(bookingId: string): Promise<boolean> {
  const ref = doc(db, COLLECTION, bookingId);
  return runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists()) return false;
    const data = snap.data() as Partial<Booking>;
    const expiresMs = getTimestampMs(data.paymentExpiresAt);
    if (data.paymentStatus !== 'awaiting_transfer' || !(expiresMs > 0 && expiresMs < Date.now())) {
      return false;
    }
    tx.update(ref, {
      paymentStatus: 'expired',
      status: 'cancelled',
      updatedAt: serverTimestamp(),
    });
    return true;
  });
}

// Проверяет список броней зрителя: если время bank_transfer истекло — аннулирует.
// Фоллбек к ежедневному cron: правила Firestore разрешают зрителю ровно этот
// переход своей брони. onExpired обновляет локальный стейт кабинета.
export async function expireOverdueBookings(
  bookings: Booking[],
  onExpired: (id: string) => void,
): Promise<void> {
  const now = Date.now();
  const toExpire = bookings.filter(b => {
    if (b.paymentStatus !== 'awaiting_transfer') return false;
    const expiresMs = getTimestampMs(b.paymentExpiresAt);
    return expiresMs > 0 && expiresMs < now;
  });
  for (const b of toExpire) {
    if (await expireBooking(b.id)) onExpired(b.id);
  }
}

// Часы до истечения срока оплаты (округлено вниз).
// null — если срок не задан; отрицательное число — уже истекло.
export function hoursUntilExpiry(booking: Booking): number | null {
  const expiresMs = getTimestampMs(booking.paymentExpiresAt);
  if (!expiresMs) return null;
  return Math.floor((expiresMs - Date.now()) / (1000 * 60 * 60));
}

function snapshotToBookings(snapshot: Awaited<ReturnType<typeof getDocs>>): Booking[] {
  return snapshot.docs.map(d => ({ id: d.id, ...(d.data() as object) } as Booking));
}

// Отмена по инициативе пользователя.
//
// Идёт через /api/cancel-booking, а не напрямую в Firestore: правила безопасности
// пользовательских записей в bookings не разрешают вовсе, а бизнес-правила отмены
// (нельзя отменить оплаченную, посещённую или уже начавшийся спектакль) должны
// проверяться на сервере, а не в браузере.
export async function cancelBookingByUser(
  bookingId: string,
  reason: string,
  comment?: string,
): Promise<void> {
  const currentUser = auth.currentUser;
  if (!currentUser) throw new Error('Not authenticated');
  const idToken = await currentUser.getIdToken();

  const resp = await fetchWithTimeout('/api/cancel-booking', {
    method:  'POST',
    headers: {
      'Content-Type':  'application/json',
      'Authorization': `Bearer ${idToken}`,
    },
    body: JSON.stringify({ bookingId, reason, ...(comment ? { comment } : {}) }),
  }, 30_000);

  const data = await resp.json().catch(() => ({})) as Record<string, unknown>;
  if (!resp.ok) {
    throw new Error(typeof data['error'] === 'string' ? data['error'] : `HTTP ${resp.status}`);
  }
}
