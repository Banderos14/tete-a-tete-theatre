import { useState, useEffect, useRef, useCallback, useId } from 'react';
import { useScrollLock } from '../../../../hooks/useScrollLock';
import { useModalA11y } from '../../../../hooks/useModalA11y';
import { createPortal } from 'react-dom';
import {
  PUBLISHED_REPERTOIRE, PUBLISHED_SHOWS, isShowPast, productionRepresentative, upcomingSessions,
} from '../../../../data/shows';
import { productionIdOf } from '../../../../../shared/catalog/shows';
import { fetchAllAvailability } from '../../../../services/availabilityService';
import { SessionPicker } from '../../components/SessionPicker';
import { useLang } from '../../../../i18n/LangContext';
import { PosterPlaceholder } from '../../components/PosterPlaceholder';
import { ShowModal } from '../../components/ShowModal';
import type { RepertoireItem, Show, TicketTypeId } from '../../../../types';
import { getShowIdFromLocation } from '../../../../utils/showUrl';
import { getTariffFromLocation, resolveBookingDeepLink } from '../../../../utils/bookingDeepLink';
import { isShowSalesPaused } from '../../../../../shared/catalog/salesMode';
import styles from './Repertoire.module.scss';

// Постер спектакля: показываем фото если есть, иначе цветной плейсхолдер
function ShowPoster({
  image, imagePosition, palette, title, lazy = true, contain = false,
}: {
  image?: string; imagePosition?: string; palette: string; title: string; lazy?: boolean;
  /** Афиша целиком (модалка, официальная афиша с датами): без обрезки и затемнения. */
  contain?: boolean;
}) {
  const { t } = useLang();
  const [err, setErr] = useState(false);
  if (image && contain && !err) {
    // Обёртка нулевой высоты прилипает к середине окна; картинка центрируется
    // относительно неё — так афиша по центру при любой длине описания.
    return (
      <span className={styles.posterCenter}>
        <img
          src={image}
          alt={t.showModal.posterAlt(title)}
          loading={lazy ? 'lazy' : 'eager'}
          onError={() => { console.warn('[show image failed]', title, image); setErr(true); }}
          className={`${styles.posterImgEl} ${styles.posterImgContain}`}
        />
      </span>
    );
  }
  if (image && !err) {
    return (
      <>
        <img
          src={image}
          alt={t.showModal.posterAlt(title)}
          loading={lazy ? 'lazy' : 'eager'}
          onError={() => { console.warn('[show image failed]', title, image); setErr(true); }}
          className={styles.posterImgEl}
          style={imagePosition ? { objectPosition: imagePosition } : undefined}
        />
        <div className={styles.posterImgOverlay} aria-hidden="true" />
      </>
    );
  }
  return <PosterPlaceholder palette={palette} title={title} kind="rep" />;
}

interface ModalProps {
  item: RepertoireItem;
  onClose: () => void;
  onBook: (show: Show) => void;
}

function RepertoireModal({ item, onClose, onBook }: ModalProps) {
  const { lang, t } = useLang();
  const desc     = lang === 'FR' ? (item.descriptionFR ?? item.description) : item.description;
  const title    = lang === 'FR' ? (item.titleFR    ?? item.title)    : item.title;
  const author   = lang === 'FR' ? (item.authorFR   ?? item.author)   : item.author;
  const duration = lang === 'FR' ? (item.durationFR ?? item.duration) : item.duration;

  const notice   = lang === 'FR' ? (item.noticeFR ?? item.notice) : item.notice;

  // Сеанс, которым представлена постановка: ближайший предстоящий (или
  // последний, если все прошли). У спектакля с одним показом — он сам.
  const [mountedAtMs] = useState(() => Date.now());
  const representative = item.status === 'active' ? productionRepresentative(item.id, mountedAtMs) : null;
  const sessions = item.status === 'active' ? upcomingSessions(item.id, mountedAtMs) : [];
  const [sessionId, setSessionId] = useState<string | null>(representative?.id ?? null);
  const [seatsById, setSeatsById] = useState<Record<string, number> | null>(null);
  const hasSessionChoice = sessions.length > 1;
  const linkedShow = hasSessionChoice
    ? (sessions.find(s => s.id === sessionId) ?? sessions[0]!)
    : representative;

  // Остаток мест — только когда есть выбор сеанса: у каждого он свой.
  useEffect(() => {
    if (!hasSessionChoice) return;
    let cancelled = false;
    void fetchAllAvailability().then((all) => { if (!cancelled) setSeatsById(all); });
    return () => { cancelled = true; };
  }, [hasSessionChoice]);

  // Фокус-ловушка, Escape и возврат фокуса на карточку, открывшую модалку.
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useModalA11y(true, onClose, panelRef);

  useScrollLock(true);

  return createPortal(
    <div
      className={styles.modalBackdrop}
      onClick={e => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className={`${styles.modalPanel} ${item.imageFit === 'contain' && item.image ? styles.modalPanelPoster : ''}`} ref={panelRef} role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <button className={styles.modalClose} onClick={onClose} aria-label={lang === 'FR' ? 'Fermer' : 'Закрыть'}>✕</button>

        <div className={`${styles.modalPoster} ${item.imageFit === 'contain' && item.image ? styles.modalPosterContain : ''}`}>
          <ShowPoster image={item.image} imagePosition={item.imagePosition} palette={item.palette} title={title} lazy={false}
            contain={item.imageFit === 'contain'} />
        </div>

        <div className={styles.modalInfo}>
          <div className={styles.modalMeta}>
            <span className={styles.modalTag}>{t.showTags[item.tag] ?? item.tag}</span>
            {/* Возраст неизвестен (материалы ещё не пришли) — пустой штамп не рисуем. */}
            {item.age && <span className={styles.modalAge}>{item.age}</span>}
          </div>

          <h3 id={titleId} className={styles.modalTitle}>{title}</h3>
          <div className={styles.modalAuthor}>{author}</div>

          {duration && (
            <div className={styles.modalDuration}>
              <span className={styles.modalDurationLabel}>{t.showModal.labelDuration}</span>
              <span>{duration}</span>
            </div>
          )}

          {notice && <p className={styles.modalNotice}>{notice}</p>}

          {desc && <p className={styles.modalDesc}>{desc}</p>}

          {hasSessionChoice && linkedShow && (
            <SessionPicker
              sessions={sessions}
              selectedId={linkedShow.id}
              onSelect={setSessionId}
              seatsLeft={isShowSalesPaused(linkedShow.id) ? null : seatsById}
              lang={lang}
              t={t}
            />
          )}

          {linkedShow && (
            // Прошедший спектакль забронировать нельзя — см. проверку на сервере.
            isShowPast(linkedShow)
              ? <p className={styles.modalDesc}>{t.showModal.showPast}</p>
              // Ограниченный режим продаж — тот же признак, что у Афиши и сервера.
              : isShowSalesPaused(linkedShow.id) ? (
                <div className={styles.modalPaused}>
                  <button type="button" className={styles.modalPausedBtn} disabled aria-describedby="rep-sales-paused">
                    {t.sales.unavailableCta}
                  </button>
                  <span id="rep-sales-paused" className={styles.modalPausedStatus}>{t.sales.pausedStatus}</span>
                </div>
              ) : (
                <button
                  className={styles.modalBuyBtn}
                  onClick={() => { onClose(); onBook(linkedShow); }}
                  type="button"
                >
                  <span>{t.showModal.book}</span>
                  <span>→</span>
                </button>
              )
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}

interface Props {
  onBook: (show: Show, initialTicketType?: TicketTypeId) => void;
}

export function Repertoire({ onBook }: Props) {
  const { lang, t } = useLang();
  const [selected,      setSelected]      = useState<RepertoireItem | null>(null);
  const [deepLinkShow,  setDeepLinkShow]  = useState<Show | null>(null);
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const [allForceVisible, setAllForceVisible] = useState(false);
  const cardRefs = useRef<Map<string, HTMLButtonElement>>(new Map());

  const handleClose = useCallback(() => setSelected(null), []);

  // Скролл к спектаклю, подсветка и открытие модалки по ?show= в URL/HashRouter.
  useEffect(() => {
    const rawSlug = getShowIdFromLocation();
    // Ссылка может вести на постановку (?show=funtik) или на конкретный сеанс
    // (?show=funtik-2026-12-13-1800): карточка Репертуара одна — постановки.
    const slug = rawSlug ? productionIdOf(rawSlug) : null;
    const linkedItem = slug ? PUBLISHED_REPERTOIRE.find(item => item.id === slug) : null;
    const linkedShow = rawSlug
      ? PUBLISHED_SHOWS.find(show => show.id === rawSlug) ?? (slug ? productionRepresentative(slug) : null)
      : null;
    // ?show=…&tariff=… — сразу форма брони с этим тарифом. Тариф чужой,
    // спектакль прошёл или закрыт для продаж — обычная карточка спектакля.
    const linkedBooking = resolveBookingDeepLink(linkedShow, getTariffFromLocation());
    if (!slug || !linkedItem) return;

    let handled = false;

    const doScroll = () => {
      if (handled) return;
      const el = cardRefs.current.get(slug);
      if (!el) return;
      handled = true;

      // Делаем все карточки видимыми через React, чтобы className не терял 'visible'
      setAllForceVisible(true);
      setHighlightedId(slug);
      if (linkedBooking) onBook(linkedBooking.show, linkedBooking.ticketType);
      else if (linkedShow) setDeepLinkShow(linkedShow);
      setTimeout(() => setHighlightedId(null), 2000);

      // Небольшая задержка через rAF, чтобы React закоммитил visible-стейт перед скроллом
      requestAnimationFrame(() => {
        el.scrollIntoView({ behavior: 'smooth', block: 'end' });
      });
    };

    const timer = window.setTimeout(doScroll, 0);
    window.addEventListener('theatre:intro-done', doScroll);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('theatre:intro-done', doScroll);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps -- ссылка разбирается один раз при загрузке

  return (
    <section className={styles.repertoire} id="repertoire" aria-labelledby="repertoire-title">
      <div className="section-head reveal">
        <div className="num">{t.repertoire.num}</div>
        <h2 id="repertoire-title">{t.repertoire.title} <span className="it">{t.repertoire.titleIt}</span></h2>
        <div className="meta">{t.repertoire.metaShows(PUBLISHED_REPERTOIRE.length)}<br />{t.repertoire.metaSeason}</div>
      </div>

      <div className={styles.grid}>
        {PUBLISHED_REPERTOIRE.map((item) => {
          const cardTitle  = lang === 'FR' ? (item.titleFR  ?? item.title)  : item.title;
          const cardAuthor = lang === 'FR' ? (item.authorFR ?? item.author) : item.author;
          const cardTag    = t.showTags[item.tag] ?? item.tag;
          // Постановка с несколькими сеансами — по ближайшему из них.
          const linkedShow = item.status === 'active' ? productionRepresentative(item.id) : null;
          // Прошедший показ сезона остаётся в Репертуаре, но без цены: красная
          // плашка выглядела как приглашение купить. «Временно недоступно» —
          // только у будущих: прошедший спектакль не «приостановлен».
          const linkedPast  = !!linkedShow && isShowPast(linkedShow);
          const linkedPrice = linkedShow && !linkedPast
            ? (lang === 'FR' ? (linkedShow.priceFR ?? linkedShow.price) : linkedShow.price)
            : null;
          const linkedDate = linkedShow?.date ?? null;
          const salesPaused = !!linkedShow && !linkedPast && isShowSalesPaused(linkedShow.id);
          return (
          <button
            key={item.id}
            ref={el => {
              if (el) cardRefs.current.set(item.id, el);
              else cardRefs.current.delete(item.id);
            }}
            className={[
              styles.item,
              'reveal',
              allForceVisible ? 'visible' : '',
              highlightedId === item.id ? styles.highlighted : '',
              item.status === 'past' ? styles.pastItem : '',
            ].filter(Boolean).join(' ')}
            onClick={() => setSelected(item)}
            type="button"
          >
            <div className={styles.poster}>
              <ShowPoster image={item.image} imagePosition={item.imagePosition} palette={item.palette} title={cardTitle} />
              {item.age && (
                <span className={[
                  styles.mobilePosterAge,
                  item.status !== 'active' ? styles.mobilePosterAgePast : '',
                ].filter(Boolean).join(' ')}>
                  {item.age}
                </span>
              )}
            </div>
            <div className={styles.meta}>
              <span>{cardTag}</span>
              {item.age && <span>{item.age}</span>}
            </div>
            <div className={styles.title}>{cardTitle}</div>
            <div className={styles.author}>{cardAuthor}</div>

            {item.status === 'active' ? (
              <div className={styles.activeBadge}>{t.repertoire.statusActive}</div>
            ) : (
              <div className={styles.pastBadge}>{t.repertoire.statusPast}</div>
            )}
            {salesPaused && (
              <div className={styles.pausedNote}>{t.sales.pausedStatus}</div>
            )}

            <div className={styles.arrow}>
              {t.repertoire.more} <span className="arrow">→</span>
            </div>

            {/* мобильный блок — скрыт на десктопе */}
            <div className={styles.mobileInfo}>
              <div className={styles.mobileGenre}>{cardTag}</div>
              <div className={styles.mobileTitle}>{cardTitle}</div>
              <div className={styles.mobileFooter}>
                <span className={styles.mobileDate}>
                  {item.status === 'past'
                    ? t.repertoire.statusPast
                    : (linkedDate ?? (lang === 'FR' ? 'bientôt' : 'скоро'))}
                </span>
                {linkedPrice && (
                  <span className={styles.mobilePrice}>{linkedPrice}</span>
                )}
              </div>
              {salesPaused && (
                <div className={styles.mobilePaused}>{t.sales.unavailableCta}</div>
              )}
            </div>
          </button>
          );
        })}
      </div>

      {selected && (
        <RepertoireModal item={selected} onClose={handleClose} onBook={onBook} />
      )}
      <ShowModal show={deepLinkShow} onClose={() => setDeepLinkShow(null)} onBook={onBook} />
    </section>
  );
}
