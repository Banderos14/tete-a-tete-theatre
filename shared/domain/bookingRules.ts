// Чистые правила жизненного цикла брони. Никаких обращений к сети и Firestore —
// поэтому их можно и нужно покрывать юнит-тестами, а сервер лишь применяет вердикт.

export type BookingStatus = 'pending' | 'confirmed' | 'cancelled' | 'attended';
// awaiting_online — зритель в Stripe Checkout, места и скидка удержаны;
// refunded — деньги за онлайн-оплату возвращены (бронь при этом cancelled).
export type PaymentStatus = 'not_paid' | 'paid' | 'awaiting_transfer' | 'awaiting_online' | 'expired' | 'refunded';
export type PaymentMethod = 'on_site' | 'bank_transfer' | 'online';

export interface BookingStateSnapshot {
  status:        BookingStatus | string;
  paymentStatus: PaymentStatus | string;
  paymentMethod?: PaymentMethod | string;
}

export type CancelRefusal =
  | 'already_cancelled'
  | 'already_attended'
  | 'already_paid'
  | 'show_started';

export interface CancelDecision {
  allowed: boolean;
  reason?: CancelRefusal;
}

// Может ли ЗРИТЕЛЬ отменить свою бронь.
//
// Бизнес-правила владельца проекта:
//   • paid           → нельзя (покупка окончательна, автоматических возвратов нет)
//   • attended       → нельзя
//   • cancelled      → повторно нельзя
//   • иначе          → можно, пока спектакль не начался
export function canUserCancel(
  booking: BookingStateSnapshot,
  showStartUtcMs: number | null,
  nowMs: number = Date.now(),
): CancelDecision {
  if (booking.status === 'cancelled')      return { allowed: false, reason: 'already_cancelled' };
  if (booking.status === 'attended')       return { allowed: false, reason: 'already_attended' };
  if (booking.paymentStatus === 'paid')    return { allowed: false, reason: 'already_paid' };
  if (showStartUtcMs !== null && showStartUtcMs <= nowMs) {
    return { allowed: false, reason: 'show_started' };
  }
  return { allowed: true };
}

// Занимает ли бронь место в зале — это же и определение АКТИВНОЙ брони.
// Отменённые и протухшие брони вместимость не занимают.
//
// Одно правило на всех: транзакция создания брони, /api/show-availability и
// сводка админки считают через него, поэтому «мест свободно» на сайте и
// «броней/билетов» в админке не могут разойтись.
export function occupiesCapacity(booking: BookingStateSnapshot): boolean {
  if (booking.status === 'cancelled')       return false;
  if (booking.paymentStatus === 'expired')  return false;
  return true;
}

// Истёк ли срок оплаты банковского перевода.
export function isTransferOverdue(
  booking: BookingStateSnapshot & { paymentExpiresAtMs?: number | null },
  nowMs: number = Date.now(),
): boolean {
  if (booking.paymentStatus !== 'awaiting_transfer') return false;
  if (booking.status === 'cancelled')                return false;
  const expires = booking.paymentExpiresAtMs;
  return typeof expires === 'number' && expires > 0 && expires < nowMs;
}

// Истёк ли срок удержания брони, ожидающей оплаты (перевод или онлайн).
//
// Для онлайн-оплаты это лишь повод СВЕРИТЬСЯ со Stripe, а не приговор:
// сессия могла быть оплачена, и протухает бронь только после того, как Stripe
// подтвердит, что оплаты нет (server/payments/reconcile.service.ts). Клиентское
// «ленивое» протухание по-прежнему касается только переводов (isTransferOverdue).
export function isPaymentOverdue(
  booking: BookingStateSnapshot & { paymentExpiresAtMs?: number | null },
  nowMs: number = Date.now(),
): boolean {
  if (booking.paymentStatus === 'awaiting_transfer') return isTransferOverdue(booking, nowMs);
  if (booking.paymentStatus !== 'awaiting_online')   return false;
  if (booking.status === 'cancelled')                return false;
  const expires = booking.paymentExpiresAtMs;
  return typeof expires === 'number' && expires > 0 && expires < nowMs;
}

// Допустимые причины отмены — те же, что предлагает интерфейс кабинета.
export const CANCEL_REASONS = ['time', 'plans', 'mistake', 'other'] as const;
export type CancelReason = (typeof CANCEL_REASONS)[number];

export function isValidCancelReason(value: unknown): value is CancelReason {
  return typeof value === 'string' && (CANCEL_REASONS as readonly string[]).includes(value);
}

// Сколько мест реально занято по списку броней спектакля.
// У семейного пакета seatsCount больше ticketsCount; старые брони без
// seatsCount продолжают считаться по ticketsCount.
export function sumOccupiedTickets(
  bookings: Array<BookingStateSnapshot & { ticketsCount?: number; seatsCount?: number }>,
): number {
  let total = 0;
  for (const b of bookings) {
    if (!occupiesCapacity(b)) continue;
    total += typeof b.seatsCount === 'number' && b.seatsCount > 0
      ? b.seatsCount
      : typeof b.ticketsCount === 'number' && b.ticketsCount > 0
        ? b.ticketsCount
        : 1;
  }
  return total;
}

// Сколько броней активно — ровно те, что учитывает sumOccupiedTickets.
export function countActiveBookings(bookings: BookingStateSnapshot[]): number {
  return bookings.filter(occupiesCapacity).length;
}

export interface CapacityDecision {
  allowed:   boolean;
  remaining: number;
  soldOut:   boolean;
}

// Помещается ли запрошенное количество билетов в оставшуюся вместимость.
export function checkCapacity(
  soldTickets: number, requestedTickets: number, capacity: number,
): CapacityDecision {
  const remaining = Math.max(0, capacity - soldTickets);
  return {
    allowed:   requestedTickets <= remaining,
    remaining,
    soldOut:   remaining <= 0,
  };
}

// ── Удержание мест «оплатой на месте» ────────────────────────────────────────
//
// У on_site срока оплаты нет по правилу театра: бронь живёт до дня спектакля
// (tests/unit/onSiteNoExpiration.test.ts). Но без потолка один аккаунт мог бы
// набрать таких броней на весь зал, а лимит «20 броней в час» лишь замедляет это.
// Потолок считается на пользователя и только при СОЗДАНИИ новой брони on_site:
// уже существующие брони не меняются и не отменяются, они лишь учитываются в сумме.
// Брони без showStartAtMs (старый формат) и прошедшие спектакли в сумму не входят,
// поэтому давний неотмеченный визит не блокирует новые брони зрителя.
export const MAX_ON_SITE_SEATS_PER_SHOW  = 20;
export const MAX_ACTIVE_ON_SITE_BOOKINGS = 8;

export type OnSiteHoldRefusal = 'on_site_seats_per_show' | 'on_site_active_bookings';

export type OnSiteHoldDecision =
  | { allowed: true }
  | { allowed: false; reason: OnSiteHoldRefusal };

export interface OnSiteHoldBooking extends BookingStateSnapshot {
  showId?:        string;
  showStartAtMs?: number | null;
  seatsCount?:    number;
  ticketsCount?:  number;
}

export function checkOnSiteHold(
  existing: readonly OnSiteHoldBooking[],
  showId: string,
  requestedSeats: number,
  nowMs: number = Date.now(),
): OnSiteHoldDecision {
  const held = existing.filter(b =>
    b.paymentMethod === 'on_site'
    && b.paymentStatus === 'not_paid'
    && b.status !== 'attended'
    && occupiesCapacity(b)
    && typeof b.showStartAtMs === 'number' && b.showStartAtMs > nowMs);

  if (held.length + 1 > MAX_ACTIVE_ON_SITE_BOOKINGS) {
    return { allowed: false, reason: 'on_site_active_bookings' };
  }
  const seatsOnShow = sumOccupiedTickets(held.filter(b => b.showId === showId));
  if (seatsOnShow + requestedSeats > MAX_ON_SITE_SEATS_PER_SHOW) {
    return { allowed: false, reason: 'on_site_seats_per_show' };
  }
  return { allowed: true };
}

// Единственная реализация правила «бронь считается посещённой».
// Используется и сервером (расчёт лояльности), и клиентом (отображение статуса),
// поэтому разойтись они больше не могут.
//
// ОПЛАТА НЕ ОЗНАЧАЕТ ПОСЕЩЕНИЕ. Раньше правило выводило посещение из
// «confirmed + paid + спектакль закончился», и оплаченный зритель, который
// не пришёл, автоматически считался пришедшим. Хуже того, админка записывала
// этот вывод в Firestore, так что оплата задним числом превращалась в
// «посещено» без единого скана.
//
// Теперь посещение — это факт прохода, а не вывод из платежа: статус
// 'attended' ставит только успешный check-in (server/checkin/checkin.service).
export function isBookingAttended(booking: BookingStateSnapshot): boolean {
  return booking.status === 'attended';
}

// Есть ли у брони действующий билет с QR.
//
// Одно правило на кабинет и на сервер (класть ли QR в письмо): у ЛЮБОЙ
// действующей брони — оплаченной, «оплата на месте» и с ещё не полученным
// переводом — есть билет. Неоплаченный билет проходит на входе через «принять
// оплату и пропустить». Отменённая, протухшая и уже использованная — нет.
// Онлайн-оплата, не завершённая в Stripe (awaiting_online), билета НЕ даёт:
// билет с QR появляется только после подтверждения оплаты webhook'ом.
// Возвращённая (refunded) — тоже нет.
export function isScannableTicket(booking: BookingStateSnapshot): boolean {
  if (booking.status === 'cancelled' || booking.status === 'attended') return false;
  return booking.paymentStatus === 'paid'
    || booking.paymentStatus === 'not_paid'
    || booking.paymentStatus === 'awaiting_transfer';
}

// Финансово незавершённая бронь — удалять её нельзя.
//
// Удаление отменённой брони — HARD DELETE. Если по брони остались деньги,
// которые театр ещё должен вернуть или проверить, запись нужна как след:
//   • refund_pending — возврат в Stripe ещё идёт;
//   • refund_failed  — возврат не прошёл, деньги у театра;
//   • payment_issue  — оплата требует проверки (paid_after_cancel, amount_mismatch…);
//   • paid_online    — онлайн-оплата получена и не возвращена.
// Правило одно для сервера (отказ) и админки (подсказка вместо корзины).
export type FinancialHold = 'refund_pending' | 'refund_failed' | 'payment_issue' | 'paid_online';

export interface FinancialSnapshot {
  paymentMethod?: string;
  paymentStatus?: string;
  paymentIssue?:  string | null;
  refund?:        { status?: string } | null;
}

export function financialHold(b: FinancialSnapshot): FinancialHold | null {
  if (b.refund?.status === 'pending') return 'refund_pending';
  if (b.refund?.status === 'failed')  return 'refund_failed';
  if (b.paymentIssue)                 return 'payment_issue';
  if (b.paymentMethod === 'online' && b.paymentStatus === 'paid') return 'paid_online';
  return null;
}

// Бессмысленные сочетания статусов.
//
// Администратор должен иметь возможность починить реальную ситуацию вручную,
// поэтому это НЕ запрет, а предупреждение: интерфейс просит подтверждение,
// а не отказывает. Возвращает описание проблемы или null, если всё логично.
export function describeStateIssue(
  status: string, paymentStatus: string,
): string | null {
  if (status === 'attended' && paymentStatus !== 'paid') {
    return 'Бронь отмечена как посещённая, но не оплачена';
  }
  if (status === 'confirmed' && paymentStatus === 'expired') {
    return 'Бронь подтверждена, но срок оплаты помечен истёкшим';
  }
  if (status === 'cancelled' && paymentStatus === 'paid') {
    return 'Отменённая бронь помечена оплаченной — деньги, возможно, придётся вернуть вручную';
  }
  if (paymentStatus === 'awaiting_transfer' && status === 'confirmed') {
    return 'Бронь подтверждена, хотя перевод ещё ожидается';
  }
  return null;
}
