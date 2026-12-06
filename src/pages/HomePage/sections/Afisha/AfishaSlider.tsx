import { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import { useLang } from '../../../../i18n/LangContext';
import { afishaShows, upcomingSessions } from '../../../../data/shows';
import { isShowSalesPaused } from '../../../../../shared/catalog/salesMode';
import type { Show } from '../../../../types';
import styles from './AfishaSlider.module.scss';

// Предзагрузка постеров в idle — не конкурируем с LCP. setTimeout — фолбэк для Safari < 16.4.
const _schedulePreload = typeof requestIdleCallback === 'function'
  ? (fn: () => void) => requestIdleCallback(fn, { timeout: 2000 })
  : (fn: () => void) => setTimeout(fn, 200);

_schedulePreload(() => {
  // Вне браузера (юнит-тесты рендерят Афишу в Node) предзагружать нечего.
  if (typeof Image === 'undefined') return;
  afishaShows().forEach(s => {
    if (s.image) {
      const img = new Image();
      img.onerror = () => console.warn('[show image failed]', s.id, s.image);
      img.src = s.image;
    }
    const firstPhoto = s.photos?.[0];
    if (firstPhoto) {
      const detail = new Image();
      detail.src = typeof firstPhoto === 'string' ? firstPhoto : firstPhoto.src;
    }
  });
});

// Минимальное число копий набора карточек.
// Инвариант «нет чёрного поля»: copies ≥ ceil(viewport / singleWidth) + 2.
// Набор тем уже, чем короче афиша, поэтому число копий считается от замера:
//   3 спектакля × ~340px = ~1020px → desktop 1920px укладывается в MIN_COPIES;
//   2 спектакля × ~340px = ~680px  → нужно больше, увеличим динамически.
const MIN_COPIES = 5;

const DRAG_THRESHOLD  = 6;
const HORIZONTAL_BIAS = 0.7;
const AUTO_SPEED      = 0.8;
const LERP            = 0.08;

interface Props {
  onCardClick: (show: Show) => void;
}

// Системная настройка «уменьшить движение»: автопрокрутка тогда не запускается вовсе.
const prefersReducedMotion = (): boolean =>
  typeof window !== 'undefined' && typeof window.matchMedia === 'function'
  && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export function AfishaSlider({ onCardClick }: Props) {
  const { lang, t } = useLang();
  // Только предстоящие спектакли (src/data/shows.ts → afishaShows). Момент
  // фиксируется при монтировании: Date.now() нельзя дёргать прямо в рендере.
  const [mountedAtMs] = useState(() => Date.now());
  const shows = useMemo(() => afishaShows(mountedAtMs), [mountedAtMs]);
  // Сколько ещё предстоящих сеансов у постановки, кроме показанного на карточке.
  const moreSessions = useMemo(
    () => new Map(shows.map(s => [s.id, upcomingSessions(s.productionId, mountedAtMs).length - 1])),
    [shows, mountedAtMs],
  );
  const total = shows.length;

  // Число копий растёт при первом измерении если viewport шире одного набора
  const [numCopies, setNumCopies] = useState(MIN_COPIES);
  const copiesRef   = useRef(MIN_COPIES);
  const cards = useMemo(
    () => Array.from({ length: numCopies }, () => shows).flat(),
    [numCopies, shows],
  );

  const outerRef     = useRef<HTMLDivElement>(null);
  const trackRef     = useRef<HTMLDivElement>(null);
  // 0 — кадр не запланирован. Цикл автопрокрутки крутится только пока он нужен.
  const rafRef       = useRef<number>(0);
  const inViewRef    = useRef(false);
  const startLoopRef = useRef<() => void>(() => {});
  const offsetRef    = useRef(0);
  const velocityRef  = useRef(-AUTO_SPEED);
  const loopWidthRef = useRef(0); // ширина одного набора (px); 0 = ещё не измерено
  const isHoveredRef = useRef(false);
  // Фокус внутри ленты и кнопка паузы тоже останавливают движение (WCAG 2.2.2).
  const isFocusedRef = useRef(false);
  const pausedRef    = useRef(false);
  const [paused, setPaused] = useState(false);

  const drag = useRef({
    active:      false,
    pointerId:   -1,
    startX:      0,
    startY:      0,
    startOffset: 0,
    isDragging:  false,
    moved:       false,
    lastX:       0,
    lastTime:    0,
    velocity:    0,
    show:        null as Show | null,
  });

  // Диапазон offset: (-2·lw, 0).
  // При copies ≥ ceil(vw/lw)+2 правый край viewport никогда не выходит за трек.
  const applyOffset = useCallback((offset: number) => {
    const track = trackRef.current;
    if (!track) return;
    const lw = loopWidthRef.current;
    let o = offset;
    if (lw > 0) {
      while (o <= -lw * 2) o += lw;
      while (o >= 0)       o -= lw;
    }
    offsetRef.current = o;
    track.style.transform = `translate3d(${o}px,0,0)`;
  }, []);

  useEffect(() => {
    const measure = () => {
      const track = trackRef.current;
      const outer = outerRef.current;
      if (!track || !outer) return;

      const copies = copiesRef.current;
      const singleW = track.scrollWidth / copies;
      if (singleW <= 0) return;

      const vw = outer.clientWidth;
      // +3 вместо +2 — дополнительный буфер для быстрого drag и resize
      const needed = Math.max(MIN_COPIES, Math.ceil(vw / singleW) + 3);

      if (needed > copies) {
        // Нужно больше копий → увеличиваем стейт; ResizeObserver перемерит после ре-рендера
        copiesRef.current = needed;
        setNumCopies(needed);
        return;
      }

      const firstMeasure = loopWidthRef.current === 0;
      loopWidthRef.current = singleW;

      if (firstMeasure) {
        // Стартуем со второй копии — слева и справа всегда есть буферные копии
        const init = -singleW;
        offsetRef.current = init;
        track.style.transform = `translate3d(${init}px,0,0)`;
      }
    };

    // Небольшая задержка на случай, если изображения ещё не дали layout
    const raf = requestAnimationFrame(() => {
      measure();
      setTimeout(measure, 120); // fallback после загрузки шрифтов / изображений
    });

    const ro = new ResizeObserver(measure);
    if (trackRef.current) ro.observe(trackRef.current);
    if (outerRef.current) ro.observe(outerRef.current);

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, []);

  // Автопрокрутка. Раньше цикл requestAnimationFrame не останавливался никогда:
  // и когда афиша далеко за пределами экрана, и когда карточки стоят под
  // курсором, — каждый кадр (~120 раз в секунду на 120 Гц) писал transform
  // и пересчитывал стили всей страницы. Теперь кадр планируется, только если
  // слайдер виден, вкладка активна, а карточки не держат курсором/пальцем;
  // события ниже перезапускают цикл, когда условие снова выполняется.
  useEffect(() => {
    const shouldRun = () =>
      inViewRef.current && !document.hidden && !isHoveredRef.current && !drag.current.isDragging
      && !isFocusedRef.current && !pausedRef.current && !prefersReducedMotion();

    const tick = () => {
      if (!shouldRun()) { rafRef.current = 0; return; }
      velocityRef.current += (-AUTO_SPEED - velocityRef.current) * LERP;
      applyOffset(offsetRef.current + velocityRef.current);
      rafRef.current = requestAnimationFrame(tick);
    };
    // Не более одного запланированного кадра.
    const start = () => {
      if (rafRef.current === 0 && shouldRun()) rafRef.current = requestAnimationFrame(tick);
    };
    startLoopRef.current = start;

    // Запас по вертикали — лента уже едет, когда афиша появляется на экране.
    const io = new IntersectionObserver(([entry]) => {
      inViewRef.current = entry!.isIntersecting;
      start();
    }, { rootMargin: '200px 0px' });
    if (outerRef.current) io.observe(outerRef.current);
    document.addEventListener('visibilitychange', start);

    return () => {
      io.disconnect();
      document.removeEventListener('visibilitychange', start);
      cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
      startLoopRef.current = () => {};
    };
  }, [applyOffset]);

  useEffect(() => {
    const outer = outerRef.current;
    if (!outer) return;
    const onTouchMove = (e: TouchEvent) => {
      if (drag.current.isDragging) e.preventDefault();
    };
    outer.addEventListener('touchmove', onTouchMove, { passive: false });
    return () => outer.removeEventListener('touchmove', onTouchMove);
  }, []);

  const onMouseEnter = useCallback(() => { isHoveredRef.current = true;  }, []);
  const onMouseLeave = useCallback(() => { isHoveredRef.current = false; startLoopRef.current(); }, []);
  const onFocusIn    = useCallback(() => { isFocusedRef.current = true; }, []);
  const onFocusOut   = useCallback((e: React.FocusEvent) => {
    // Фокус ушёл за пределы ленты — лента снова может ехать.
    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
    isFocusedRef.current = false;
    startLoopRef.current();
  }, []);
  const togglePaused = useCallback(() => {
    const next = !pausedRef.current;
    pausedRef.current = next;
    setPaused(next);
    if (!next) startLoopRef.current();
  }, []);

  const onPointerDown = useCallback((e: React.PointerEvent) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;

    const cardEl = (e.target as HTMLElement).closest<HTMLElement>('[data-show-idx]');
    const idx    = cardEl ? parseInt(cardEl.dataset.showIdx!, 10) : -1;

    drag.current = {
      active:      true,
      pointerId:   e.pointerId,
      startX:      e.clientX,
      startY:      e.clientY,
      startOffset: offsetRef.current,
      isDragging:  false,
      moved:       false,
      lastX:       e.clientX,
      lastTime:    performance.now(),
      velocity:    0,
      // idx — глобальный по всем копиям; модуль даёт индекс в shows
      show: idx >= 0 && total > 0 ? shows[((idx % total) + total) % total] ?? null : null,
    };
  }, [shows, total]);

  const onPointerMove = useCallback((e: React.PointerEvent) => {
    const d = drag.current;
    if (!d.active || d.pointerId !== e.pointerId) return;

    const dx    = e.clientX - d.startX;
    const dy    = e.clientY - d.startY;
    const absDx = Math.abs(dx);
    const absDy = Math.abs(dy);

    if (!d.moved && absDx + absDy > DRAG_THRESHOLD) d.moved = true;

    if (!d.isDragging && absDx > DRAG_THRESHOLD && absDx > absDy * HORIZONTAL_BIAS) {
      d.isDragging = true;
      outerRef.current?.setAttribute('data-dragging', '');
      try { outerRef.current?.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    }

    if (!d.isDragging) return;

    applyOffset(d.startOffset + dx);

    const now = performance.now();
    const dt  = now - d.lastTime;
    if (dt > 8 && dt < 150) {
      const rawV = (e.clientX - d.lastX) / dt;
      d.velocity = d.velocity * 0.6 + rawV * 0.4;
    }
    d.lastX    = e.clientX;
    d.lastTime = now;
  }, [applyOffset]);

  const onPointerUp = useCallback((e: React.PointerEvent) => {
    const d = drag.current;
    if (!d.active || d.pointerId !== e.pointerId) return;
    d.active = false;
    outerRef.current?.removeAttribute('data-dragging');

    if (!d.moved && d.show) {
      onCardClick(d.show);
    } else if (d.isDragging) {
      const inertia = d.velocity * (1000 / 60);
      velocityRef.current = Math.max(-15, Math.min(15, inertia));
    }

    d.isDragging = false;
    // Инерция и автопрокрутка после перетаскивания — снова в цикле.
    startLoopRef.current();
  }, [onCardClick]);

  const onPointerCancel = useCallback((e: React.PointerEvent) => {
    const d = drag.current;
    if (!d.active || d.pointerId !== e.pointerId) return;
    d.active     = false;
    d.isDragging = false;
    outerRef.current?.removeAttribute('data-dragging');
    velocityRef.current = -AUTO_SPEED;
    startLoopRef.current();
  }, []);

  // Все спектакли сезона прошли, новых ещё нет: вместо пустой ленты — строка.
  if (total === 0) return <p className={`${styles.empty} reveal`}>{t.afisha.empty}</p>;

  return (
    <div className={`${styles.sliderWrap} reveal`}>
      {/* Пауза автопрокрутки для клавиатуры и скринридера. Глазом не виден, пока на неё
          не попали Tab'ом — внешний вид афиши не меняется. */}
      <button type="button" className={styles.pauseBtn} aria-pressed={paused} onClick={togglePaused}>
        {lang === 'FR' ? 'Mettre en pause le défilement de l’affiche' : 'Остановить прокрутку афиши'}
      </button>
      <div
        ref={outerRef}
        className={styles.outer}
        onFocus={onFocusIn}
        onBlur={onFocusOut}
        onMouseEnter={onMouseEnter}
        onMouseLeave={onMouseLeave}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
      >
        <div ref={trackRef} className={styles.track}>
          {cards.map((show, i) => {
            const month  = t.months[show.month] ?? show.month;
            const title  = lang === 'FR' ? (show.titleFR  ?? show.title)  : show.title;
            const author = lang === 'FR' ? (show.authorFR ?? show.author) : show.author;

            // Копии набора нужны только для бесшовной ленты: скринридер и Tab видят
            // один набор, иначе каждый спектакль читался бы по пять раз.
            const isCopy = i >= total;

            return (
              <div
                key={i}
                className={styles.card}
                style={{ background: show.palette }}
                data-show-idx={String(i)}
                role="button"
                tabIndex={isCopy ? -1 : 0}
                aria-hidden={isCopy || undefined}
                inert={isCopy}
                onKeyDown={ev => {
                  if (ev.key === 'Enter' || ev.key === ' ') {
                    ev.preventDefault();
                    onCardClick(show);
                  }
                }}
                aria-label={title}
              >
                {show.image && (
                  <div
                    className={styles.poster}
                    style={{
                      backgroundImage: `url(${show.image})`,
                      ...(show.imagePosition ? { backgroundPosition: show.imagePosition } : {}),
                    }}
                  />
                )}
                <div className={styles.overlay} />

                <div className={styles.body}>
                  {/* Порядковый номер «01 / 08» убран: в углу карточки его
                      читали как дату. Остался только возрастной ценз. */}
                  <div className={styles.top}>
                    {show.age && <span className={styles.age}>{show.age}</span>}
                  </div>

                  <div className={styles.middle}>
                    <div className={styles.showTitle}>{title}</div>
                    <div className={styles.showAuthor}>{author}</div>
                    {/* Ограниченный режим продаж: карточка остаётся живой,
                        но зритель сразу видит, что купить сейчас нельзя.
                        Прошедших спектаклей в Афише нет — метка всегда о будущем. */}
                    {isShowSalesPaused(show.id) && (
                      <span className={styles.salesPaused}>{t.sales.pausedStatus}</span>
                    )}
                    {/* Постановка с несколькими показами: одна карточка, на ней
                        ближайший сеанс; остальные даты — в модалке. */}
                    {(moreSessions.get(show.id) ?? 0) > 0 && (
                      <span className={styles.moreSessions}>{t.afisha.moreSessions(moreSessions.get(show.id)!)}</span>
                    )}
                  </div>

                  <div className={styles.bottom}>
                    <div className={styles.dateBlock}>
                      <span className={styles.day}>{show.day}</span>
                      <div className={styles.monthYear}>
                        <span className={styles.month}>{month}</span>
                        <span className={styles.time}>{show.time}</span>
                      </div>
                    </div>

                    <div className={styles.openHint}>
                      <span className={styles.hintText}>{t.repertoire.more}</span>
                      <span className={styles.hintArrow}>→</span>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
