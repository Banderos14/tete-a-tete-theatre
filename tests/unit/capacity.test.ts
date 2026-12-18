import { describe, it, expect } from 'vitest';
import { sumOccupiedTickets, checkCapacity } from '../../shared/domain/bookingRules.js';
import { THEATRE_CAPACITY, showCapacity } from '../../shared/catalog/shows.js';

describe('sumOccupiedTickets', () => {
  it('суммирует билеты активных броней', () => {
    expect(sumOccupiedTickets([
      { status: 'pending',   paymentStatus: 'not_paid',          ticketsCount: 2 },
      { status: 'confirmed', paymentStatus: 'paid',              ticketsCount: 3 },
      { status: 'pending',   paymentStatus: 'awaiting_transfer', ticketsCount: 1 },
      { status: 'attended',  paymentStatus: 'paid',              ticketsCount: 4 },
    ])).toBe(10);
  });

  it('отменённые брони освобождают вместимость', () => {
    expect(sumOccupiedTickets([
      { status: 'confirmed', paymentStatus: 'paid',     ticketsCount: 5 },
      { status: 'cancelled', paymentStatus: 'not_paid', ticketsCount: 5 },
    ])).toBe(5);
  });

  it('протухшие переводы освобождают вместимость', () => {
    expect(sumOccupiedTickets([
      { status: 'confirmed', paymentStatus: 'paid',    ticketsCount: 5 },
      { status: 'cancelled', paymentStatus: 'expired', ticketsCount: 7 },
      { status: 'pending',   paymentStatus: 'expired', ticketsCount: 3 },
    ])).toBe(5);
  });

  it('бронь без ticketsCount считается за один билет', () => {
    expect(sumOccupiedTickets([{ status: 'pending', paymentStatus: 'not_paid' }])).toBe(1);
  });

  it('мусорный ticketsCount не уменьшает счёт', () => {
    expect(sumOccupiedTickets([
      { status: 'pending', paymentStatus: 'not_paid', ticketsCount: -5 },
      { status: 'pending', paymentStatus: 'not_paid', ticketsCount: 0 },
    ])).toBe(2);
  });

  it('seatsCount семейного тарифа имеет приоритет над числом пакетов', () => {
    expect(sumOccupiedTickets([
      { status: 'pending', paymentStatus: 'not_paid', ticketsCount: 1, seatsCount: 3 },
    ])).toBe(3);
  });

  it('пустой список — ноль', () => {
    expect(sumOccupiedTickets([])).toBe(0);
  });
});

describe('checkCapacity', () => {
  it('пропускает, пока мест хватает', () => {
    expect(checkCapacity(0, 1, 100)).toEqual({ allowed: true, remaining: 100, soldOut: false });
    expect(checkCapacity(50, 10, 100)).toEqual({ allowed: true, remaining: 50, soldOut: false });
  });

  it('последний билет продаётся', () => {
    expect(checkCapacity(99, 1, 100)).toEqual({ allowed: true, remaining: 1, soldOut: false });
  });

  it('запрос сверх остатка отклоняется', () => {
    expect(checkCapacity(99, 2, 100)).toEqual({ allowed: false, remaining: 1, soldOut: false });
  });

  it('полный зал — sold out', () => {
    expect(checkCapacity(100, 1, 100)).toEqual({ allowed: false, remaining: 0, soldOut: true });
  });

  it('переполнение из прошлого не даёт отрицательный остаток', () => {
    expect(checkCapacity(120, 1, 100)).toEqual({ allowed: false, remaining: 0, soldOut: true });
  });

  it('капасити берётся из единого источника правды', () => {
    expect(THEATRE_CAPACITY).toBeGreaterThan(0);
    expect(checkCapacity(THEATRE_CAPACITY, 1, THEATRE_CAPACITY).soldOut).toBe(true);
  });
});

// Вместимость — бизнес-данные, подтверждённые владельцем проекта: зал на 55 мест.
// Закрепляем значение тестом, чтобы оно не уехало незаметно при рефакторинге,
// и следим, чтобы нигде не появилось второго источника правды.
describe('вместимость зала Théâtre Tête-à-Tête', () => {
  it('равна 55', () => {
    expect(THEATRE_CAPACITY).toBe(55);
  });

  it('объявлена ровно один раз', async () => {
    const { readFileSync, readdirSync, statSync } = await import('node:fs');
    const { join, resolve } = await import('node:path');
    const ROOT = resolve(__dirname, '../..');

    function walk(dir: string, out: string[] = []): string[] {
      for (const e of readdirSync(dir)) {
        const full = join(dir, e);
        if (statSync(full).isDirectory()) walk(full, out);
        else if (/\.tsx?$/.test(e)) out.push(full);
      }
      return out;
    }

    const declarations = [...walk(join(ROOT, 'src')), ...walk(join(ROOT, 'api')),
                          ...walk(join(ROOT, 'server')), ...walk(join(ROOT, 'shared'))]
      .filter(f => /THEATRE_CAPACITY\s*=\s*\d+/.test(readFileSync(f, 'utf8')))
      .map(f => f.replace(ROOT + '/', ''));

    expect(declarations).toEqual(['shared/catalog/shows.ts']);
  });

  it('фронтенд берёт вместимость из shared, а не через промежуточный реэкспорт', async () => {
    // Реэкспорт в src/config/theatre.ts существовал, пока каталог жил в api/_lib
    // и был недоступен фронтенду. Теперь shared/ импортируется напрямую, и
    // лишнее звено только даёт месту, где значение может разъехаться.
    const { existsSync } = await import('node:fs');
    const { resolve } = await import('node:path');
    expect(existsSync(resolve(__dirname, '../../src/config/theatre.ts'))).toBe(false);
  });

  it('вместимость спектаклей сайта — из того же THEATRE_CAPACITY, что у сервера', async () => {
    const { SHOWS: FRONT_SHOWS } = await import('../../src/data/shows');
    expect(FRONT_SHOWS.length).toBeGreaterThan(0);
    for (const show of FRONT_SHOWS) {
      expect(show.totalSeats, show.id).toBe(showCapacity(show.id));
      for (const t of show.ticketTypes) expect(t.available * t.seats, `${show.id}/${t.id}`).toBeLessThanOrEqual(showCapacity(show.id));
    }
  });

  it('все сеансы каталога — по 55 мест (общая вместимость, без исключений)', async () => {
    const { SEASON_CATALOG } = await import('../../shared/catalog/shows.js');
    const { SHOWS: FRONT_SHOWS } = await import('../../src/data/shows');
    expect(THEATRE_CAPACITY).toBe(55);
    for (const id of Object.keys(SEASON_CATALOG)) expect(showCapacity(id), id).toBe(55);
    expect(FRONT_SHOWS.every(s => s.totalSeats === 55)).toBe(true);
    expect(showCapacity('нет-такого')).toBe(55);
  });

  it('зал полон ровно на 55 билетах', () => {
    expect(checkCapacity(54, 1, THEATRE_CAPACITY)).toEqual({ allowed: true,  remaining: 1, soldOut: false });
    expect(checkCapacity(54, 2, THEATRE_CAPACITY)).toEqual({ allowed: false, remaining: 1, soldOut: false });
    expect(checkCapacity(55, 1, THEATRE_CAPACITY)).toEqual({ allowed: false, remaining: 0, soldOut: true });
  });

  it('бронь из 10 билетов (максимум на одну бронь) помещается в пустой зал', () => {
    expect(checkCapacity(0, 10, THEATRE_CAPACITY).allowed).toBe(true);
  });
});

// Транзакционная сериализация — гарантия Firestore, здесь проверяется её следствие:
// если два запроса применяются последовательно к одному состоянию, второй обязан
// увидеть результат первого и получить отказ.
describe('последовательные брони не превышают вместимость', () => {
  it('второй запрос видит первый и отклоняется', () => {
    const capacity = 10;
    const existing = [{ status: 'confirmed', paymentStatus: 'paid', ticketsCount: 8 }];

    const first = checkCapacity(sumOccupiedTickets(existing), 2, capacity);
    expect(first.allowed).toBe(true);

    existing.push({ status: 'pending', paymentStatus: 'not_paid', ticketsCount: 2 });

    const second = checkCapacity(sumOccupiedTickets(existing), 1, capacity);
    expect(second.allowed).toBe(false);
    expect(second.soldOut).toBe(true);
  });
});
