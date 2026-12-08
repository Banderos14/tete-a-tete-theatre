// Уведомление театру о комментарии к брони.
//
// Зритель может оставить комментарий при бронировании, но он виден только в
// админке — а туда заходят не всегда. Поэтому, если комментарий непустой,
// сервер шлёт письмо на служебный ящик театра (COMMENT_NOTIFY_EMAIL).
//
// Правила те же, что у писем-билетов (ticketEmail.service.ts):
//   • ничего не бросается наружу — сбой письма бронь не откатывает;
//   • идемпотентность через bookings/{id}.emails.comment: повтор события
//     (retry запроса, повторная доставка webhook) второе письмо не шлёт;
//   • вне production письмо идёт через routeEmail и театру не уходит.
//
// Вызывается один раз на бронь: после создания (оплата на месте и переводом)
// и после подтверждения онлайн-оплаты — чтобы брошенные оплаты не слали писем.

import { db, BOOKINGS } from '../booking/booking.repository.js';
import { logEmailDelivery } from './email.repository.js';
import { routeEmail, normalizeEnvAddress } from './recipient.js';
import {
  claim, writeRecord, postToResend, publicSiteUrl,
  type EmailOutcome, type EmailRecord,
} from './ticketEmail.service.js';
import { buildCommentNoticeEmail, type CommentNoticeBooking } from '../../shared/email/commentNotice.js';

const PARIS_DATETIME = new Intl.DateTimeFormat('ru-RU', {
  timeZone: 'Europe/Paris', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
});

function formatBookedAt(value: unknown): string {
  const date = value && typeof (value as { toDate?: unknown }).toDate === 'function'
    ? (value as { toDate(): Date }).toDate()
    : null;
  return date && !Number.isNaN(date.getTime()) ? PARIS_DATETIME.format(date) : '';
}

function toCommentBooking(d: Record<string, unknown>): CommentNoticeBooking {
  const str = (v: unknown) => (typeof v === 'string' ? v : '');
  const num = (v: unknown, fallback = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
  return {
    userName:      str(d.userName),
    userEmail:     str(d.userEmail),
    userPhone:     str(d.userPhone),
    comment:       str(d.comment),
    showId:        str(d.showId) || undefined,
    showTitle:     str(d.showTitle),
    showDate:      str(d.showDate),
    showTime:      str(d.showTime),
    ticketsCount:  num(d.ticketsCount, 1),
    seatsCount:    typeof d.seatsCount === 'number' ? d.seatsCount : undefined,
    ticketType:    str(d.ticketType),
    ticketItems:   Array.isArray(d.ticketItems) ? d.ticketItems : undefined,
    giftsCount:    typeof d.giftsCount === 'number' ? d.giftsCount : undefined,
    totalAmount:   num(d.totalAmount),
    ticketCode:    str(d.ticketCode),
    paymentMethod: str(d.paymentMethod),
    paymentStatus: str(d.paymentStatus),
    bookedAt:      formatBookedAt(d.createdAt),
  };
}

/** Есть ли в брони непустой комментарий. */
export function hasComment(d: Record<string, unknown>): boolean {
  return typeof d.comment === 'string' && d.comment.trim().length > 0;
}

/**
 * Шлёт театру письмо о комментарии к брони. Брони без комментария ничего не
 * стоят: письма нет и записи в брони тоже. Никогда не бросает.
 */
export async function notifyBookingComment(bookingId: string): Promise<EmailOutcome> {
  try {
    const snap = await db().collection(BOOKINGS).doc(bookingId).get();
    if (!snap.exists) return { status: 'skipped', reason: 'not_found' };
    if (!hasComment(snap.data() as Record<string, unknown>)) return { status: 'skipped', reason: 'no_comment' };
  } catch (err) {
    console.error('[comment-notice] read failed', bookingId, err);
    return { status: 'failed', reason: 'read_failed' };
  }

  let claimed;
  try {
    claimed = await claim(bookingId, 'comment', false, Date.now());
  } catch (err) {
    console.error('[comment-notice] claim failed', bookingId, err);
    return { status: 'failed', reason: 'claim_failed' };
  }
  if (claimed.kind === 'skip') {
    console.log(`[comment-notice] skipped (${claimed.reason})`, { bookingId });
    return { status: 'skipped', reason: claimed.reason };
  }

  const data = claimed.data;
  const finish = async (outcome: EmailOutcome, providerStatus?: number): Promise<EmailOutcome> => {
    const record: EmailRecord = {
      status: outcome.status, atMs: Date.now(),
      ...(providerStatus ? { providerStatus } : {}),
      ...(outcome.reason ? { reason: outcome.reason } : {}),
    };
    const log = outcome.status === 'failed' ? console.error : console.log;
    log(`[comment-notice] ${outcome.status}${outcome.reason ? ` (${outcome.reason})` : ''}`, { bookingId, providerStatus: providerStatus ?? null });
    await writeRecord(bookingId, 'comment', record).catch(err => console.error('[comment-notice] record failed', err));
    await logEmailDelivery({
      type: 'comment-notice', uid: String(data.userId ?? ''), status: outcome.status, bookingId,
      ...(providerStatus ? { providerStatus } : {}),
    });
    return outcome;
  };

  try {
    const to     = normalizeEnvAddress(process.env.COMMENT_NOTIFY_EMAIL ?? '');
    const apiKey = process.env.RESEND_API_KEY;
    const from   = process.env.EMAIL_FROM;
    if (!to || !apiKey || !from) {
      console.warn('[comment-notice] COMMENT_NOTIFY_EMAIL, RESEND_API_KEY or EMAIL_FROM not set — skipped');
      return await finish({ status: 'skipped', reason: 'not_configured' });
    }

    const mail  = buildCommentNoticeEmail(toCommentBooking(data), publicSiteUrl());
    const route = routeEmail({ to, subject: mail.subject, html: mail.html, text: mail.text });
    if (route.kind === 'blocked') return await finish({ status: 'skipped', reason: 'staging_no_test_recipient' });

    const res = await postToResend({ ...route.email, from }, apiKey);
    return await finish(res.ok ? { status: 'sent' } : { status: 'failed', reason: 'provider_error' }, res.status);
  } catch (err) {
    console.error('[comment-notice] send failed', bookingId, err);
    return finish({ status: 'failed', reason: 'exception' }).catch(() => ({ status: 'failed', reason: 'exception' } as EmailOutcome));
  }
}
