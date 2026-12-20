// fetch с предельным временем ожидания.
//
// Без таймаута запрос на плохом мобильном интернете (зал в подвале, роуминг)
// может висеть минутами: сканер у входа крутит спиннер, форма брони не отвечает,
// а выхода у человека нет. По истечении срока запрос отменяется и бросает
// ошибку — вызывающий код показывает обычный текст «проверьте интернет».

export const DEFAULT_FETCH_TIMEOUT_MS = 20_000;

export async function fetchWithTimeout(
  input: RequestInfo | URL,
  init: RequestInit = {},
  timeoutMs: number = DEFAULT_FETCH_TIMEOUT_MS,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  // Если вызывающий уже передал свой signal — отмена любого из двух прерывает запрос.
  const outer = init.signal;
  if (outer) {
    if (outer.aborted) controller.abort();
    else outer.addEventListener('abort', () => controller.abort(), { once: true });
  }
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}
