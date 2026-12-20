import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { HashRouter } from 'react-router-dom';
import { Analytics } from '@vercel/analytics/react';
import { SpeedInsights } from '@vercel/speed-insights/react';
import './styles/globals.scss';
import App from './app/App.tsx';
import { ErrorBoundary, RootErrorScreen } from './components/ui/ErrorBoundary';

// После деплоя у открытой вкладки хеши чанков устаревают: ленивая страница или
// модалка просит файл, которого уже нет (Vercel отдаёт вместо него index.html),
// и вместо экрана приходила ошибка «обновите страницу». Один раз тихо
// перезагружаемся и получаем свежую сборку; флаг на минуту защищает от цикла,
// если чанк недоступен по другой причине (блокировщик, обрыв сети).
window.addEventListener('vite:preloadError', (event) => {
  const KEY = 'chunk-reload-at';
  try {
    const last = Number(sessionStorage.getItem(KEY) ?? 0);
    if (Date.now() - last < 60_000) return;
    sessionStorage.setItem(KEY, String(Date.now()));
  } catch {
    return; // sessionStorage недоступен — без флага цикл возможен, поэтому не перезагружаем
  }
  event.preventDefault();
  window.location.reload();
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary label="root" fallback={<RootErrorScreen />}>
      <HashRouter>
        <App />
      </HashRouter>
    </ErrorBoundary>
    <Analytics />
    <SpeedInsights />
  </StrictMode>,
);
