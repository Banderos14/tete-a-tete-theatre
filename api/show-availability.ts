// Vercel Serverless Function — GET /api/show-availability.
//
// Публичный endpoint: отдаёт только числа, без персональных данных.
// Бизнес-логика — в server/availability/availability.service.ts.

import type { IncomingMessage, ServerResponse } from 'node:http';
import { respond, corsHeaders } from '../server/shared/http.js';
import { readShowAvailability } from '../server/availability/availability.service.js';

// Кэш в памяти функции: CDN-кэш привязан к полному адресу, и `?x=случайное` его обходит —
// каждый такой запрос читал бы все брони из Firestore. Ответ не зависит от запроса, поэтому
// держим одно значение на несколько секунд, а параллельные запросы делят одно чтение.
// Тот же срок, что и у CDN-кэша ниже: остаток мест и так не обязан быть посекундно точным.
const AVAILABILITY_TTL_MS = 15_000;
type Shows = Awaited<ReturnType<typeof readShowAvailability>>;
let cached: { at: number; shows: Shows } | null = null;
let inflight: Promise<Shows> | null = null;

async function cachedAvailability(): Promise<Shows> {
  if (cached && Date.now() - cached.at < AVAILABILITY_TTL_MS) return cached.shows;
  inflight ??= readShowAvailability()
    .then((shows) => { cached = { at: Date.now(), shows }; return shows; })
    .finally(() => { inflight = null; });
  return inflight;
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method === 'OPTIONS') { respond(res, 204, {}, req); return; }
  if (req.method !== 'GET')     { respond(res, 405, { error: 'Method not allowed' }, req); return; }

  let shows;
  try {
    shows = await cachedAvailability();
  } catch (err) {
    console.error('[show-availability] read failed:', err);
    respond(res, 503, { error: 'Availability temporarily unavailable' }, req);
    return;
  }

  // Небольшой edge-кэш: остаток мест не обязан быть посекундно точным,
  // а публичный endpoint не должен превращаться в источник лишних чтений Firestore.
  res.writeHead(200, {
    'Content-Type':  'application/json',
    'Cache-Control': 'public, max-age=15, s-maxage=15, stale-while-revalidate=60',
    ...corsHeaders(req),
  });
  res.end(JSON.stringify({ ok: true, shows }));
}
