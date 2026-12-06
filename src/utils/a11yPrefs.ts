// Режим высокого контраста для слабовидящих. По умолчанию выключен: включает его
// сам посетитель тумблером. Выбор хранится в localStorage и применяется атрибутом
// data-contrast="high" на <html>; тот же атрибут ставит ранний скрипт в index.html
// (до первой отрисовки) — держи их в синхроне (контракт — tests/unit/a11yPrefs.test.ts).

export const CONTRAST_STORAGE_KEY = 'contrast';
export const CONTRAST_ATTRIBUTE = 'data-contrast';
export const CONTRAST_HIGH = 'high';

/** Разбор сохранённого значения: включён только при точном совпадении. */
export function parseContrast(raw: string | null): boolean {
  return raw === CONTRAST_HIGH;
}

/** Значение для localStorage; null — ключ нужно удалить (режим выключен). */
export function serializeContrast(on: boolean): string | null {
  return on ? CONTRAST_HIGH : null;
}
