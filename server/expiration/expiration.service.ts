// Аннулирование неоплаченных банковских переводов.
//
// По бизнес-правилу у зрителя есть 24 часа на перевод, после чего бронь должна
// стать expired/cancelled и перестать занимать место. Раньше это происходило,
// только если кто-нибудь откроет личный кабинет или админку: пока никто
// не заходил, протухшая бронь держала место сколько угодно.

import type { QueryDocumentSnapshot } from 'firebase-admin/firestore';
import { isTransferOverdue } from '../../shared/domain/bookingRules.js';
import { db, bookingsRef } from '../booking/booking.repository.js';
import { timestampToMs } from '../booking/booking.types.js';
import { applyExpiry } from '../booking/expiry.js';

// Брони читаются страницами по MAX_PER_RUN, не больше MAX_PAGES страниц за запуск.
// Раньше читалась одна страница без порядка и без условия «просрочено», и просрочка отсеивалась
// уже в памяти: если первые 400 броней не просрочены, просроченные за ними не обрабатывались.
// Порядок по имени документа не требует составного индекса Firestore.
const MAX_PER_RUN = 400;
const MAX_PAGES   = 25;

export interface ExpirationResult {
  expired: number;
  shows:   string[];
}

function overdue(data: Record<string, unknown>, nowMs: number): boolean {
  return isTransferOverdue({
    status:             String(data.status ?? ''),
    paymentStatus:      String(data.paymentStatus ?? ''),
    paymentExpiresAtMs: timestampToMs(data.paymentExpiresAt) ?? null,
  }, nowMs);
}

export async function expireOverdueTransfers(nowMs: number = Date.now()): Promise<ExpirationResult> {
  const database = db();

  const candidates: QueryDocumentSnapshot[] = [];
  let last: QueryDocumentSnapshot | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    let query = bookingsRef()
      .where('paymentStatus', '==', 'awaiting_transfer')
      .orderBy('__name__')
      .limit(MAX_PER_RUN);
    if (last) query = query.startAfter(last);
    const snap = await query.get();
    candidates.push(...snap.docs.filter(d => overdue(d.data() as Record<string, unknown>, nowMs)));
    if (snap.docs.length < MAX_PER_RUN) break;
    last = snap.docs[snap.docs.length - 1];
  }
  const touchedShows = new Set<string>();
  let expired = 0;

  // Каждая бронь — отдельной транзакцией с повторной проверкой состояния.
  //
  // Раньше здесь была пакетная запись по результатам запроса: между запросом и
  // коммитом администратор мог отметить перевод полученным, и cron молча
  // перезаписывал оплаченную бронь в expired/cancelled — деньги получены,
  // а билет аннулирован. Batch не умеет «обнови, только если не изменилось»,
  // транзакция — умеет. Броней в день единицы, лишние чтения не важны.
  for (const d of candidates) {
    const showId = await database.runTransaction(async (tx) => {
      const fresh = await tx.get(d.ref);
      const data  = fresh.data() as Record<string, unknown> | undefined;
      if (!fresh.exists || !data || !overdue(data, nowMs)) return null;

      // Общий переход (server/booking/expiry.ts): те же поля, что у онлайн-оплаты,
      // плюс касание счётчика спектакля — точки конфликта с бронированием.
      return applyExpiry(tx, database, d.ref, data);
    });

    if (showId === null) continue;
    expired += 1;
    if (showId) touchedShows.add(showId);
  }

  return { expired, shows: [...touchedShows] };
}
