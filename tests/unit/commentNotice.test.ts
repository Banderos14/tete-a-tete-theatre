// Уведомление театру о комментарии к брони: письмо только при непустом
// комментарии, один раз на бронь, с кодом брони и данными зрителя; текст
// зрителя экранируется. Настоящий сервис работает поверх in-memory Firestore,
// наружу подменён только Resend (fetch).

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { MemoryFirestore } from '../helpers/memoryFirestore';

let store = new MemoryFirestore();
vi.mock('firebase-admin/firestore', () => ({
  FieldValue:   { serverTimestamp: () => '<ts>' },
  getFirestore: () => store,
}));
vi.mock('../../server/booking/booking.repository.js', () => ({
  db:       () => store,
  BOOKINGS: 'bookings',
}));
vi.mock('../../server/email/email.repository.js', () => ({
  logEmailDelivery:   async () => {},
  logEmailDeliveries: async () => {},
}));

const { notifyBookingComment } = await import('../../server/email/commentNotice.service.js');
const { buildCommentNoticeEmail } = await import('../../shared/email/commentNotice.js');

const sent: Array<Record<string, unknown>> = [];

const booking = (over: Record<string, unknown> = {}) => ({
  userId: 'u1', userName: 'Elena B.', userEmail: 'viewer@example.com', userPhone: '+33600000000',
  comment: 'Здравствуйте. Одному ребёнку 3 года, какая сумма будет?',
  showId: 'funtik-1', showTitle: 'Фунтик: Новогодний переполох', showDate: '12 Дек 2026', showTime: '18:00',
  ticketsCount: 2, seatsCount: 2, ticketType: 'standard', totalAmount: 210,
  ticketCode: 'XG2Q-GM76', paymentMethod: 'on_site', paymentStatus: 'unpaid',
  ...over,
});

beforeEach(() => {
  store = new MemoryFirestore();
  sent.length = 0;
  process.env.RESEND_API_KEY = 'test-key';
  process.env.EMAIL_FROM = 'Théâtre <contact@example.com>';
  process.env.COMMENT_NOTIFY_EMAIL = 'theatre@example.com';
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init: { body: string }) => {
    sent.push(JSON.parse(init.body) as Record<string, unknown>);
    return { ok: true, status: 200, json: async () => ({}) };
  }));
});

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.COMMENT_NOTIFY_EMAIL;
});

describe('notifyBookingComment', () => {
  it('шлёт письмо театру с кодом брони, зрителем и комментарием', async () => {
    store.seed('bookings', 'b1', booking());
    const res = await notifyBookingComment('b1');
    expect(res.status).toBe('sent');
    expect(sent).toHaveLength(1);
    const mail = sent[0]!;
    expect(mail.to).toBe('theatre@example.com');
    expect(String(mail.subject)).toContain('XG2Q-GM76');
    const html = String(mail.html);
    for (const part of ['XG2Q-GM76', 'Elena B.', 'viewer@example.com', '+33600000000', 'Одному ребёнку 3 года']) {
      expect(html).toContain(part);
    }
    expect(store.peek('bookings', 'b1')!.emails).toMatchObject({ comment: { status: 'sent' } });
  });

  it('пустой или пробельный комментарий — письма нет и записи в брони нет', async () => {
    store.seed('bookings', 'b1', booking({ comment: '' }));
    store.seed('bookings', 'b2', booking({ comment: '   \n ' }));
    expect((await notifyBookingComment('b1')).status).toBe('skipped');
    expect((await notifyBookingComment('b2')).status).toBe('skipped');
    expect(sent).toHaveLength(0);
    expect(store.peek('bookings', 'b1')!.emails).toBeUndefined();
  });

  it('повторный вызов второе письмо не шлёт', async () => {
    store.seed('bookings', 'b1', booking());
    await notifyBookingComment('b1');
    const again = await notifyBookingComment('b1');
    expect(again).toMatchObject({ status: 'skipped', reason: 'already_sent' });
    expect(sent).toHaveLength(1);
  });

  it('без COMMENT_NOTIFY_EMAIL письмо не уходит, а запись фиксирует причину', async () => {
    delete process.env.COMMENT_NOTIFY_EMAIL;
    store.seed('bookings', 'b1', booking());
    const res = await notifyBookingComment('b1');
    expect(res).toMatchObject({ status: 'skipped', reason: 'not_configured' });
    expect(sent).toHaveLength(0);
  });

  it('сбой Resend не бросает и позволяет повторить позже', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 500, json: async () => ({}) })));
    store.seed('bookings', 'b1', booking());
    const res = await notifyBookingComment('b1');
    expect(res).toMatchObject({ status: 'failed', reason: 'provider_error' });
    expect(store.peek('bookings', 'b1')!.emails).toMatchObject({ comment: { status: 'failed' } });
  });
});

describe('buildCommentNoticeEmail', () => {
  const base = { ...booking(), bookedAt: '06.12.2026, 10:43' } as Parameters<typeof buildCommentNoticeEmail>[0];

  it('экранирует разметку в комментарии и имени зрителя', () => {
    const { html } = buildCommentNoticeEmail(
      { ...base, comment: '<script>alert(1)</script>\nвторая строка', userName: '<b>Eve</b>' },
      'https://www.theatre-teteatete.fr',
    );
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<b>Eve</b>');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('<br>вторая строка');
  });

  it('способ оплаты — по-русски, включая оплату на месте (on_site) и «не оплачено»', () => {
    const { html } = buildCommentNoticeEmail(
      { ...base, paymentMethod: 'on_site', paymentStatus: 'not_paid' }, 'https://www.theatre-teteatete.fr');
    expect(html).toContain('На месте · не оплачено');
    expect(html).not.toContain('on_site');
  });

  it('ссылка ведёт в админку по hash-маршруту сразу к этой брони', () => {
    const { html, text } = buildCommentNoticeEmail(base, 'https://www.theatre-teteatete.fr/');
    const link = 'https://www.theatre-teteatete.fr/#/admin?booking=XG2Q-GM76';
    expect(html).toContain(link);
    expect(text).toContain(link);
  });
});
