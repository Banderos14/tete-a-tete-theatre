import { useEffect, useState } from 'react';
import { useInView } from '../../../../hooks/useInView';

interface Source {
  src: string;
  type: string;
}

interface Props {
  className: string;
  poster: string;
  sources: Source[];
  style?: React.CSSProperties;
}

// На мобильных (тот же breakpoint, что у styles/mixins.scss::mobile) скролл к карточке
// обычно быстрее, чем на desktop, поэтому даём IntersectionObserver больше запаса по высоте.
const ROOT_MARGIN =
  typeof window !== 'undefined' && window.matchMedia('(max-width: 900px)').matches
    ? '1200px'
    : '800px';

// Фоновое автовоспроизводимое видео карточки. Источники монтируются только
// когда карточка реально попадает в viewport — на iPhone Safari одновременный
// autoplay у многих <video> на странице упирается в лимит аппаратных
// видео-декодеров, и часть карточек получает decode-ошибку вместо проигрывания.
//
// poster на <video preload="none"> в iOS Safari иногда не загружается заранее —
// Safari трактует preload="none" как сигнал отложить вообще любую загрузку, включая
// постер, до момента, пока видео не понадобится, и до того карточка рисует пустой
// чёрный прямоугольник вместо постера. Поэтому постер дублируется отдельным
// <img>, лежащим ПОВЕРХ видео (выше по z-index): он не зависит от
// preload видео и гарантированно показывает кадр карточки. Скрываем его только
// после события "playing" — то есть когда видео реально показывает кадры, а не
// просто "может начать" — иначе на медленной сети возможен чёрный кадр между
// скрытием постера и первым отрисованным кадром видео.
//
// Постер при этом грузится лениво: все карточки видео ниже первого экрана, а
// раньше их постеры (~0,6 МБ) качались сразу при открытии сайта и отнимали канал
// у шрифтов и скриптов. <img loading="lazy"> браузер запрашивает заранее, на
// подходе к viewport; атрибут poster у <video> Chrome грузит сразу, поэтому он
// ставится только после первого попадания в зону наблюдения — до этого кадр
// всё равно показывает <img> поверх видео.
export function LazyBgVideo({ className, poster, sources, style }: Props) {
  const { ref, isIntersecting, hasBeenInView } = useInView<HTMLVideoElement>(ROOT_MARGIN);
  const [videoPlaying, setVideoPlaying] = useState(false);
  // «Уменьшить движение» в системе: фоновое видео не запускается (WCAG 2.2.2, 2.3.3),
  // вместо него остаётся постер. Заодно не качаем файлы, которые не проиграем.
  const [reduceMotion] = useState(
    () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  );

  useEffect(() => {
    const el = ref.current;
    if (!el || reduceMotion) return;
    if (isIntersecting) el.play().catch(() => {});
    else el.pause();
  }, [isIntersecting, ref, reduceMotion]);

  return (
    <>
      <video
        ref={ref}
        className={className}
        autoPlay={!reduceMotion}
        muted
        loop
        playsInline
        preload="none"
        poster={hasBeenInView ? poster : undefined}
        style={style}
        aria-hidden="true"
        onPlaying={() => setVideoPlaying(true)}
      >
        {hasBeenInView && !reduceMotion && sources.map(s => <source key={s.src} src={s.src} type={s.type} />)}
      </video>
      {!videoPlaying && (
        <img
          src={poster}
          alt=""
          aria-hidden="true"
          className={className}
          style={{ ...style, zIndex: 1 }}
          loading="lazy"
          decoding="async"
        />
      )}
    </>
  );
}
