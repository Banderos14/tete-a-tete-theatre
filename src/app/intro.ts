// Параметры вступительной анимации.
//
// На мобильных занавес не играем: он съедает первые секунды на медленной сети,
// а прокрутка всё равно блокируется на время анимации.

// Занавес не играем и при системной настройке «уменьшить движение» (WCAG 2.3.3):
// имя IS_MOBILE историческое — флаг означает «без вступительной анимации».
export const IS_MOBILE = typeof window !== 'undefined'
  && (window.matchMedia('(max-width: 900px)').matches
    || window.matchMedia('(prefers-reduced-motion: reduce)').matches);

export const INTRO_SPEED = IS_MOBILE ? 0 : 2.2;
