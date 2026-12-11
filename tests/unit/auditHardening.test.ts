// Исправления по результатам аудита безопасности (api, server, shared, firestore.rules).
//
// Каждое правило проверяется поведением. Главное требование владельца: новая логика
// касается только НОВЫХ броней, существующие брони не ломаются и не отменяются
// (см. блок «старые брони не затронуты»).

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { IncomingMessage } from 'node:http';
import { MemoryFirestore } from '../helpers/memoryFirestore';

let store = new MemoryFirestore();

// Движок брони проверяется в ОБЫЧНОМ режиме продаж (как в tests/unit/loyalty.test.ts).
vi.mock('../../shared/catalog/salesMode.js', async (importOriginal) => {
  const m = await importOriginal<typeof import('../../shared/catalog/salesMode.js')>();
  return {
    ...m,
    isShowBookingEnabled: (id: string) => m.isShowBookingEnabled(id, 'normal'),
    isShowSalesPaused:    (id: string) => m.isShowSalesPaused(id, 'normal'),
  };
});
vi.mock('firebase-admin/firestore', () => {
  class FakeTimestamp {
    constructor(readonly seconds: number) {}
    toMillis() { return this.seconds * 1000; }
  }
  return {
    FieldValue: { serverTimestamp: () => '<ts>' },
    Timestamp:  {
      fromMillis: (ms: number) => new FakeTimestamp(ms / 1000),
      fromDate:   (d: Date) => new FakeTimestamp(d.getTime() / 1000),
    },
    getFirestore: () => store,
  };
});
vi.mock('firebase-admin/auth', () => ({
  getAuth: () => ({ getUser: async () => ({ displayName: 'Anna', email: 'anna@example.com' }) }),
}));
vi.mock('../../server/shared/firebaseAdmin.js', () => ({ getAdminApp: () => ({}) }));

const { createBooking }            = await import('../../server/booking/booking.service.js');
const { validateCreateBooking }    = await import('../../server/booking/booking.validation.js');
const { IDEMPOTENCY_KEYS }         = await import('../../server/booking/booking.repository.js');
const { readPublicTicket, PUBLIC_TICKET_GLOBAL_LIMIT } = await import('../../server/booking/publicTicket.service.js');
const { expireOverdueTransfers }   = await import('../../server/expiration/expiration.service.js');
const { clientIp }                 = await import('../../server/shared/http.js');
const {
  checkOnSiteHold, MAX_ON_SITE_SEATS_PER_SHOW, MAX_ACTIVE_ON_SITE_BOOKINGS,
} = await import('../../shared/domain/bookingRules.js');

const HOUR = 60 * 60 * 1000;
const DAY  = 24 * HOUR;

// ── Адрес клиента ────────────────────────────────────────────────────────────

describe('clientIp: в корзину лимитера попадает только настоящий IP', () => {
  const req = (headers: Record<string, string>, remote?: string) =>
    ({ headers, socket: { remoteAddress: remote } }) as unknown as IncomingMessage;

  it('берёт cf-connecting-ip, если это IP', () => {
    expect(clientIp(req({ 'cf-connecting-ip': '203.0.113.7' }))).toBe('203.0.113.7');
    expect(clientIp(req({ 'cf-connecting-ip': '2001:db8::1' }))).toBe('2001:db8::1');
  });

  it('мусор и слишком длинные значения пропускаются, работает следующий источник', () => {
    expect(clientIp(req({ 'cf-connecting-ip': 'x'.repeat(5000), 'x-real-ip': '198.51.100.9' }))).toBe('198.51.100.9');
    expect(clientIp(req({ 'cf-connecting-ip': 'a/b:../..', 'x-forwarded-for': '198.51.100.4, 10.0.0.1' }))).toBe('198.51.100.4');
    expect(clientIp(req({ 'cf-connecting-ip': 'not-an-ip' }, '192.0.2.5'))).toBe('192.0.2.5');
  });

  it('ничего подходящего — общая корзина «unknown», а не произвольная строка', () => {
    expect(clientIp(req({ 'cf-connecting-ip': '<script>' }))).toBe('unknown');
    expect(clientIp(req({}))).toBe('unknown');
  });
});

// ── Потолок удержания мест «оплатой на месте» ────────────────────────────────

describe('checkOnSiteHold: чистая функция', () => {
  const NOW = Date.UTC(2026, 8, 20, 10);
  const future = NOW + 5 * DAY;
  const held = (patch: Record<string, unknown> = {}) => ({
    status: 'pending', paymentStatus: 'not_paid', paymentMethod: 'on_site',
    showId: 'shutka', showStartAtMs: future, seatsCount: 1, ...patch,
  });

  it('потолок мест на один спектакль', () => {
    const existing = [held({ seatsCount: MAX_ON_SITE_SEATS_PER_SHOW - 1 })];
    expect(checkOnSiteHold(existing, 'shutka', 1, NOW)).toEqual({ allowed: true });
    expect(checkOnSiteHold(existing, 'shutka', 2, NOW)).toEqual({ allowed: false, reason: 'on_site_seats_per_show' });
    // Другой спектакль считается отдельно.
    expect(checkOnSiteHold(existing, 'other', 2, NOW)).toEqual({ allowed: true });
  });

  it('потолок числа активных броней на месте', () => {
    const existing = Array.from({ length: MAX_ACTIVE_ON_SITE_BOOKINGS }, (_, i) => held({ showId: `s${i}` }));
    expect(checkOnSiteHold(existing, 'new', 1, NOW)).toEqual({ allowed: false, reason: 'on_site_active_bookings' });
    expect(checkOnSiteHold(existing.slice(1), 'new', 1, NOW)).toEqual({ allowed: true });
  });

  it('не считаются: отменённые, оплаченные, посещённые, переводы, прошедшие и старые брони без даты', () => {
    const noise = [
      held({ status: 'cancelled' }),
      held({ paymentStatus: 'expired' }),
      held({ paymentStatus: 'paid' }),
      held({ status: 'attended' }),
      held({ paymentMethod: 'bank_transfer', paymentStatus: 'awaiting_transfer' }),
      held({ showStartAtMs: NOW - DAY }),
      held({ showStartAtMs: undefined }),
      held({ showStartAtMs: null }),
    ];
    const many = Array.from({ length: MAX_ACTIVE_ON_SITE_BOOKINGS * 2 }, () => noise).flat();
    expect(checkOnSiteHold(many, 'shutka', MAX_ON_SITE_SEATS_PER_SHOW, NOW)).toEqual({ allowed: true });
  });
});

// ── createBooking: потолок и ключ идемпотентности ────────────────────────────

describe('createBooking: новые брони и защита от удержания зала', () => {
  const UID = 'user-anna';

  beforeEach(() => {
    store = new MemoryFirestore();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-09-20T10:00:00Z'));
  });
  afterEach(() => vi.useRealTimers());

  const request = (body: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => ({
    ...validateCreateBooking({
      showId: 'shutka', ticketType: 'standard', ticketsCount: 1, paymentMethod: 'on_site',
      comment: '', phone: '+33 6 12 34 56 78', lang: 'RU', ...body,
    }),
    uid: UID,
    idempotencyKeyRaw: null,
    ...extra,
  });

  it('на один спектакль нельзя удержать «на месте» больше потолка', async () => {
    await createBooking(request({ ticketsCount: 10 }));
    await createBooking(request({ ticketsCount: 10 }));
    expect(MAX_ON_SITE_SEATS_PER_SHOW).toBe(20);

    await expect(createBooking(request({ ticketsCount: 1 }))).rejects.toMatchObject({
      status: 409, reason: 'on_site_seats_per_show',
    });
    expect(store.listDocs('bookings')).toHaveLength(2); // отказ ничего не создал
  });

  it('число одновременных броней «на месте» ограничено', async () => {
    for (let i = 0; i < MAX_ACTIVE_ON_SITE_BOOKINGS; i++) await createBooking(request());
    await expect(createBooking(request())).rejects.toMatchObject({ status: 409, reason: 'on_site_active_bookings' });
  });

  it('банковский перевод потолком «на месте» не ограничен', async () => {
    for (let i = 0; i < MAX_ACTIVE_ON_SITE_BOOKINGS; i++) await createBooking(request());
    const res = await createBooking(request({ paymentMethod: 'bank_transfer' }));
    expect(res.ok).toBe(true);
  });

  describe('старые брони не затронуты', () => {
    it('брони прежнего формата (без showStartAt) в потолок не входят и остаются как были', async () => {
      const legacy = (id: string, showId: string, seats: number) => store.seed('bookings', id, {
        userId: UID, showId, showDate: '02 Окт 2026', showTime: '20:00',
        ticketsCount: seats, seatsCount: seats, status: 'pending', paymentStatus: 'not_paid',
        paymentMethod: 'on_site', totalAmount: 20 * seats,
      });
      // 40 мест на этот спектакль (потолок — 20) и ещё 8 броней на других спектаклях
      // (потолок числа броней — 8): будь они учтены, новая бронь получила бы отказ.
      for (let i = 0; i < 4; i++) legacy(`old-${i}`, 'shutka', 10);
      for (let i = 0; i < MAX_ACTIVE_ON_SITE_BOOKINGS; i++) legacy(`old-other-${i}`, `other-${i}`, 1);
      const before = store.listDocs('bookings');

      const res = await createBooking(request({ ticketsCount: 10 }));
      expect(res.ok).toBe(true);

      // Каждая старая бронь на месте и не изменена.
      for (const [id, data] of before) expect(store.peek('bookings', id)).toEqual(data);
    });

    it('повтор запроса с тем же ключом отдаёт ту же бронь и не упирается в потолок', async () => {
      for (let i = 0; i < MAX_ACTIVE_ON_SITE_BOOKINGS - 1; i++) await createBooking(request());
      const first  = await createBooking(request({}, { idempotencyKeyRaw: 'retry-key-0001' }));
      const second = await createBooking(request({}, { idempotencyKeyRaw: 'retry-key-0001' }));
      expect(second).toMatchObject({ replayed: true, bookingId: first.bookingId, ticketCode: first.ticketCode });
    });
  });

  it('ключ идемпотентности другого пользователя не возвращает чужую бронь', async () => {
    // Документ ключа, созданный другим пользователем (в имени документа uid и ключ склеены без разделителя).
    store.seed(IDEMPOTENCY_KEYS, `booking_${UID}_shared-key-0001`, {
      bookingId: 'foreign-booking', ticketCode: 'SECRET-CODE', totalAmount: 99, userId: 'someone-else',
    });
    await expect(createBooking(request({}, { idempotencyKeyRaw: 'shared-key-0001' })))
      .rejects.toMatchObject({ status: 409, reason: 'idempotency_conflict' });
  });
});

// ── Публичный билет: общий лимит ─────────────────────────────────────────────

describe('public-ticket: общий лимит стоит перед лимитом по адресу', () => {
  beforeEach(() => { store = new MemoryFirestore(); });

  it('после исчерпания общего лимита подставной адрес не создаёт свой документ', async () => {
    store.seed('rateLimits', 'public-ticket:global', {
      count: PUBLIC_TICKET_GLOBAL_LIMIT - 1, windowStartMs: Date.now(),
    });

    // Последний допустимый запрос доходит до поиска билета (его нет — 404).
    await expect(readPublicTicket('PKX3-E222', '203.0.113.1')).rejects.toMatchObject({ status: 404 });
    expect(store.peek('rateLimits', 'public-ticket:203.0.113.1')).toBeDefined();

    // Следующий — отказ по общему лимиту, и документ для нового адреса не создан.
    await expect(readPublicTicket('PKX3-E222', '203.0.113.2')).rejects.toMatchObject({ status: 429 });
    expect(store.peek('rateLimits', 'public-ticket:203.0.113.2')).toBeUndefined();
  });
});

// ── Cron: просроченные переводы не прячутся за первой страницей ──────────────

describe('expireOverdueTransfers: обход страницами', () => {
  beforeEach(() => { store = new MemoryFirestore(); });

  it('просроченная бронь за первой страницей свежих броней тоже обрабатывается', async () => {
    const NOW = Date.UTC(2026, 8, 13, 10);
    const base = {
      showId: 'shutka', userId: 'u', showDate: '02 Окт 2026', showTime: '20:00',
      ticketsCount: 1, seatsCount: 1, totalAmount: 30,
      status: 'pending', paymentStatus: 'awaiting_transfer', paymentMethod: 'bank_transfer',
    };
    // 450 свежих броней (больше одной страницы в 400) — имена идут раньше просроченных.
    for (let i = 0; i < 450; i++) {
      store.seed('bookings', `a${String(i).padStart(4, '0')}`, {
        ...base, paymentExpiresAt: { seconds: (NOW + HOUR) / 1000 },
      });
    }
    for (const id of ['z1', 'z2', 'z3']) {
      store.seed('bookings', id, { ...base, paymentExpiresAt: { seconds: (NOW - HOUR) / 1000 } });
    }

    const res = await expireOverdueTransfers(NOW);

    expect(res.expired).toBe(3);
    expect(store.peek('bookings', 'z1')).toMatchObject({ status: 'cancelled', paymentStatus: 'expired' });
    // Свежие брони не тронуты.
    expect(store.peek('bookings', 'a0000')).toMatchObject({ status: 'pending', paymentStatus: 'awaiting_transfer' });
  });
});
