// Переход к брони по ссылке из письма: разбор параметра и поиск брони.
// Сама прокрутка (smoothScroll) и подсветка зависят от браузера и проверяются
// руками; здесь — чистая логика и то, что разметка действительно помечена кодом.

import { describe, it, expect } from 'vitest';
import {
  BOOKING_FOCUS_PARAM, focusCodeFromParams, hasBookingWithCode,
} from '../../src/pages/AdminPage/useBookingFocus';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const src = (p: string) => readFileSync(resolve(__dirname, '../..', p), 'utf8');

describe('focusCodeFromParams', () => {
  it('берёт код из ссылки и нормализует его', () => {
    expect(focusCodeFromParams(new URLSearchParams(`${BOOKING_FOCUS_PARAM}=XG2Q-GM76`))).toBe('XG2Q-GM76');
    expect(focusCodeFromParams(new URLSearchParams(`${BOOKING_FOCUS_PARAM}=xg2qgm76`))).toBe('XG2Q-GM76');
  });

  it('нет параметра или формат не тот — null', () => {
    expect(focusCodeFromParams(new URLSearchParams(''))).toBeNull();
    expect(focusCodeFromParams(new URLSearchParams(`${BOOKING_FOCUS_PARAM}=oops`))).toBeNull();
  });
});

describe('hasBookingWithCode', () => {
  const list = [{ ticketCode: 'AAAA-1111' }, { ticketCode: 'XG2Q-GM76' }];
  it('находит бронь по коду', () => {
    expect(hasBookingWithCode(list, 'XG2Q-GM76')).toBe(true);
    expect(hasBookingWithCode(list, 'ZZZZ-9999')).toBe(false);
  });
});

describe('разметка админки', () => {
  it('и строка таблицы, и мобильная карточка помечены кодом брони', () => {
    const tab = src('src/pages/AdminPage/BookingsTab.tsx');
    expect(tab.match(/data-ticket-code=\{b\.ticketCode \|\| undefined\}/g)).toHaveLength(2);
  });

  it('хук подключён в AdminPage и сбрасывает фильтры', () => {
    const page = src('src/pages/AdminPage/AdminPage.tsx');
    expect(page).toContain('useBookingFocus(');
    expect(page).toMatch(/setFilterShow\('all'\)[\s\S]*setFilterStatus\('all'\)/);
  });
});
