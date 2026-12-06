import { useCallback, useSyncExternalStore } from 'react';
import {
  CONTRAST_ATTRIBUTE,
  CONTRAST_HIGH,
  CONTRAST_STORAGE_KEY,
  parseContrast,
  serializeContrast,
} from '../utils/a11yPrefs';

// Тумблер высокого контраста стоит в шапке в двух местах (десктоп и мобильное меню),
// поэтому состояние общее — модульное хранилище + useSyncExternalStore, а не
// отдельный useState в каждой кнопке.
//
// Источник истины — атрибут data-contrast на <html>: его ставит ранний скрипт
// в index.html до первой отрисовки, так что мерцания нет.

const listeners = new Set<() => void>();

function getSnapshot(): boolean {
  return document.documentElement.getAttribute(CONTRAST_ATTRIBUTE) === CONTRAST_HIGH;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Состояние из localStorage → атрибут <html>; вызывается один раз при старте. */
function applyStored(): void {
  try {
    const stored = parseContrast(localStorage.getItem(CONTRAST_STORAGE_KEY));
    if (stored) document.documentElement.setAttribute(CONTRAST_ATTRIBUTE, CONTRAST_HIGH);
  } catch { /* приватный режим — не критично */ }
}
if (typeof document !== 'undefined') applyStored();

export function useContrastMode() {
  const contrast = useSyncExternalStore(subscribe, getSnapshot, () => false);

  const toggle = useCallback(() => {
    const next = !getSnapshot();
    const root = document.documentElement;
    if (next) root.setAttribute(CONTRAST_ATTRIBUTE, CONTRAST_HIGH);
    else root.removeAttribute(CONTRAST_ATTRIBUTE);
    try {
      const value = serializeContrast(next);
      if (value === null) localStorage.removeItem(CONTRAST_STORAGE_KEY);
      else localStorage.setItem(CONTRAST_STORAGE_KEY, value);
    } catch { /* приватный режим — не критично */ }
    listeners.forEach(l => l());
  }, []);

  return { contrast, toggle };
}
