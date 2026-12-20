import { useEffect, useRef } from 'react';

/**
 * Страж «вернулись из окна Google, а вход так и не завершился».
 *
 * На телефоне вход Google открывается отдельной вкладкой. Если закрыть её или
 * нажать «назад», Firebase не всегда сообщает об отмене — обещание входа так и
 * висит, а кнопка остаётся с тремя точками навсегда. Когда пользователь снова
 * видит нашу страницу, а вход не закончился за delayMs, считаем окно закрытым:
 * вызывается onStall, и форма снова доступна. Успешный вход при этом не теряется —
 * его подхватит onAuthStateChanged.
 *
 * Только visibilitychange, не focus: на компьютере окно Google — отдельное окно,
 * и клик по странице под ним не должен прерывать ввод пароля.
 */
export function usePopupReturnGuard(pending: boolean, onStall: () => void, delayMs = 4000): void {
  const stallRef = useRef(onStall);
  useEffect(() => { stallRef.current = onStall; });

  useEffect(() => {
    if (!pending) return;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const onVisibility = () => {
      clearTimeout(timer);
      if (document.visibilityState !== 'visible') return;
      timer = setTimeout(() => stallRef.current(), delayMs);
    };

    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [pending, delayMs]);
}
