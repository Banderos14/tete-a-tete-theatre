import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { safeEqual } from '../../server/shared/auth';

const read = (p: string) => readFileSync(resolve(__dirname, '../..', p), 'utf8');

describe('safeEqual (сравнение секретов за постоянное время)', () => {
  it('равные строки совпадают, разные — нет', () => {
    expect(safeEqual('Bearer abc', 'Bearer abc')).toBe(true);
    expect(safeEqual('Bearer abc', 'Bearer abd')).toBe(false);
  });

  it('разная длина — отказ, без исключения', () => {
    expect(safeEqual('Bearer abc', 'Bearer abcd')).toBe(false);
    expect(safeEqual('', 'x')).toBe(false);
  });

  it('cron-проверка использует safeEqual, а не !==', () => {
    const auth = read('server/shared/auth.ts');
    expect(auth).toContain('safeEqual(authorization,');
    expect(auth).not.toMatch(/authorization !== `Bearer/);
  });
});

describe('рассылка остаётся как была: получатели из профилей', () => {
  it('загрузчик не обращается к Firebase Auth', () => {
    const src = read('server/email/newsletter.recipients.ts');
    expect(src).not.toContain('getUsers(');
    expect(src).toContain('selectNewsletterRecipients(snap.docs');
  });
});

describe('лимит создания броней на пользователя', () => {
  const svc = read('server/booking/booking.service.ts');

  it('бронь ограничена по пользователю до транзакции', () => {
    expect(svc).toContain('bucket: `create-booking:${uid}`');
    expect(svc.indexOf('consumeRateLimit(db()')).toBeLessThan(svc.indexOf('database.runTransaction<TxResult>'));
  });

  it('лимит осмысленный: не меньше 5 в час (настоящий зритель не упрётся) и не больше 100', () => {
    const limit = Number(/CREATE_BOOKING_LIMIT\s*=\s*(\d+)/.exec(svc)?.[1]);
    expect(limit).toBeGreaterThanOrEqual(5);
    expect(limit).toBeLessThanOrEqual(100);
  });

  it('превышение отдаёт 429', () => {
    expect(svc).toContain('tooManyRequests(');
  });

  it('сбой самого счётчика лимитов не ломает бронь (fail open)', () => {
    expect(svc).toContain('rate limiter unavailable, allowing request');
    expect(svc).toContain('if (rate && !rate.allowed)');
  });
});

describe('заголовки безопасности (vercel.json)', () => {
  const config = JSON.parse(read('vercel.json')) as { headers: { source: string; headers: { key: string; value: string }[] }[] };
  const all = config.headers.find(h => h.source === '/(.*)')!.headers;
  const get = (key: string) => all.find(h => h.key === key)?.value ?? '';

  it('основные защитные заголовки на месте', () => {
    for (const key of ['X-Content-Type-Options', 'X-Frame-Options', 'Referrer-Policy',
      'Permissions-Policy', 'Strict-Transport-Security', 'Cross-Origin-Opener-Policy']) {
      expect(get(key), key).not.toBe('');
    }
  });

  it('камера оставлена своему сайту (сканер билетов), остальное закрыто', () => {
    const pp = get('Permissions-Policy');
    expect(pp).toContain('camera=(self)');
    expect(pp).toContain('microphone=()');
    expect(pp).toContain('geolocation=()');
  });

  it('вход через Google во всплывающем окне не сломан', () => {
    expect(get('Cross-Origin-Opener-Policy')).toBe('same-origin-allow-popups');
  });

  it('HSTS без includeSubDomains (поддомены домена не затрагиваются)', () => {
    expect(get('Strict-Transport-Security')).not.toContain('includeSubDomains');
  });
});
