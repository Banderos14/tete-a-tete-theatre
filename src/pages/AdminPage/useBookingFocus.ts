// Переход к брони по ссылке из письма: /#/admin?booking=XXXX-XXXX.
//
// Письмо театру о комментарии зрителя ведёт сразу к этой брони. Когда админка
// открылась и брони загрузились, страница плавно (медленно → быстро → медленно)
// прокручивается к нужной строке и подсвечивает её. Работает и в таблице на
// компьютере, и в карточках на телефоне. Фильтры сбрасываются, иначе бронь
// могла бы оказаться скрытой.

import { useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { normalizeTicketCodeInput } from '../../../shared/domain/ticketCode';
import { scrollToElement, easeInOutCubic } from '../../utils/smoothScroll';
import type { Booking } from '../../types/booking';

/** Имя параметра ссылки с кодом брони. */
export const BOOKING_FOCUS_PARAM = 'booking';

/** Нормализованный код брони из параметров ссылки или null. */
export function focusCodeFromParams(params: URLSearchParams): string | null {
  const raw = params.get(BOOKING_FOCUS_PARAM);
  return raw ? normalizeTicketCodeInput(raw) : null;
}

export function hasBookingWithCode(bookings: Pick<Booking, 'ticketCode'>[], code: string): boolean {
  return bookings.some(b => b.ticketCode === code);
}

/** Пауза перед стартом: страница успевает отрисоваться, и прокрутку видно с самого начала. */
const START_DELAY_MS = 450;
const RETRY_MS = 150;
const MAX_RETRIES = 12;
const FLASH_MS = 3200;
const SCROLL_OPTIONS = { offset: 16, easing: easeInOutCubic } as const;

/** Видимый экземпляр брони: таблица и карточки рендерятся вместе, одно из двух скрыто. */
function findVisibleBookingElement(code: string): HTMLElement | null {
  const nodes = document.querySelectorAll<HTMLElement>(`[data-ticket-code="${code}"]`);
  for (const node of nodes) if (node.getClientRects().length > 0) return node;
  return null;
}

interface Options {
  /** Админка открыта, брони загружены. */
  ready: boolean;
  bookings: Pick<Booking, 'ticketCode'>[];
  /** Показать список броней без фильтров. */
  onReveal: () => void;
}

export function useBookingFocus({ ready, bookings, onReveal }: Options): void {
  const [params] = useSearchParams();
  const code  = focusCodeFromParams(params);
  const found = code !== null && hasBookingWithCode(bookings, code);
  const done  = useRef<string | null>(null);
  const reveal = useRef(onReveal);
  useEffect(() => { reveal.current = onReveal; });

  useEffect(() => {
    if (!ready || !code || !found || done.current === code) return;
    reveal.current();

    let timer: ReturnType<typeof setTimeout>;
    let attempts = 0;
    const run = () => {
      const el = findVisibleBookingElement(code);
      if (!el) {
        if (++attempts < MAX_RETRIES) timer = setTimeout(run, RETRY_MS);
        return;
      }
      done.current = code;
      scrollToElement(el, SCROLL_OPTIONS);
      el.dataset.flash = 'true';
      timer = setTimeout(() => { delete el.dataset.flash; }, FLASH_MS);
    };
    timer = setTimeout(run, START_DELAY_MS);
    return () => clearTimeout(timer);
  }, [ready, code, found]);
}
