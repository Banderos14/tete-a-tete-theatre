import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  CONTRAST_ATTRIBUTE,
  CONTRAST_HIGH,
  CONTRAST_STORAGE_KEY,
  parseContrast,
  serializeContrast,
} from '../../src/utils/a11yPrefs';

const read = (p: string) => readFileSync(resolve(__dirname, '../..', p), 'utf8');

describe('режим высокого контраста', () => {
  it('по умолчанию выключен: нет сохранённого значения или мусор → false', () => {
    expect(parseContrast(null)).toBe(false);
    expect(parseContrast('')).toBe(false);
    expect(parseContrast('true')).toBe(false);
    expect(parseContrast('{"contrast":true}')).toBe(false);
  });

  it('включается только значением "high", сохранение и разбор симметричны', () => {
    expect(parseContrast(serializeContrast(true))).toBe(true);
    expect(parseContrast(CONTRAST_HIGH)).toBe(true);
    expect(serializeContrast(false)).toBeNull();
  });

  it('ранний скрипт index.html читает тот же ключ и ставит тот же атрибут', () => {
    const html = read('index.html');
    expect(html).toContain(`localStorage.getItem('${CONTRAST_STORAGE_KEY}')`);
    expect(html).toContain(CONTRAST_ATTRIBUTE);
    expect(html).toContain(`'${CONTRAST_HIGH}'`);
  });

  it('стили режима заданы переменными и общим слоем', () => {
    expect(read('src/styles/variables.scss')).toContain("html[data-contrast='high']");
    expect(read('src/styles/globals.scss')).toContain("html[data-contrast='high']");
  });

  it('сайт без включения тумблера не меняется: глобальных правил вне режима нет', () => {
    const globals = read('src/styles/globals.scss');
    // Никаких глобальных изменений вида: размер текста, шрифт. (skip-link спрятан за экраном.)
    expect(globals).not.toContain('data-text-size');
    expect(globals).not.toContain('data-font');
    expect(globals).not.toMatch(/^:where\(/m);
  });
});

describe('скринридеры и клавиатура: контракт исходников', () => {
  const dialogs: [string, string][] = [
    ['ShowModal', 'src/pages/HomePage/components/ShowModal/ShowModal.tsx'],
    ['RepertoireModal', 'src/pages/HomePage/sections/Repertoire/Repertoire.tsx'],
    ['ConfirmDialog', 'src/components/ui/ConfirmDialog/ConfirmDialog.tsx'],
  ];
  for (const [name, path] of dialogs) {
    it(`${name}: диалог с именем и фокус-ловушкой`, () => {
      const src = read(path);
      expect(src).toContain('useModalA11y(');
      expect(src).toMatch(/role="(alert)?dialog"/);
      expect(src).toContain('aria-labelledby');
    });
  }

  it('навигация шапки без role="menu"/"menuitem"; закрытое меню inert', () => {
    const header = read('src/pages/HomePage/sections/Header/Header.tsx');
    expect(header).not.toContain('role="menu"');
    expect(header).not.toContain('role="menuitem"');
    expect(header).toContain('inert={!menuOpen}');
    expect(header).toContain('aria-pressed={lang === l}');
  });

  it('автопрокрутка афиши: пауза, фокус и reduced-motion; копии карточек скрыты', () => {
    const slider = read('src/pages/HomePage/sections/Afisha/AfishaSlider.tsx');
    expect(slider).toContain('prefers-reduced-motion');
    expect(slider).toContain('togglePaused');
    expect(slider).toContain('aria-hidden={isCopy || undefined}');
  });

  it('фоновое видео не запускается при «уменьшить движение»', () => {
    expect(read('src/pages/HomePage/components/LazyBgVideo/LazyBgVideo.tsx')).toContain('prefers-reduced-motion');
  });

  it('ошибка входа озвучивается и связана с полями', () => {
    const auth = read('src/components/ui/AuthModal/AuthModal.tsx');
    expect(auth).toContain('role="alert"');
    expect(auth).toContain("aria-describedby={error ? 'auth-error' : undefined}");
  });

  it('у каждой секции лендинга есть имя через aria-labelledby', () => {
    for (const s of ['Afisha/Afisha', 'About/About', 'Contacts/Contacts', 'Socials/Socials', 'Repertoire/Repertoire', 'Team/Team']) {
      expect(read(`src/pages/HomePage/sections/${s}.tsx`), s).toContain('aria-labelledby=');
    }
  });
});

describe('контраст режима высокого контраста', () => {
  const lum = (hex: string) => {
    const c = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
  };
  const ratio = (a: string, b: string) => {
    const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
    return (hi! + 0.05) / (lo! + 0.05);
  };

  it('текст и акцентный текст на чёрных подложках ≥ 7:1', () => {
    for (const bg of ['#000000', '#0a0a0a', '#141414']) {
      expect(ratio('#ffffff', bg)).toBeGreaterThanOrEqual(7);
      expect(ratio('#e6e6e6', bg)).toBeGreaterThanOrEqual(7);
      expect(ratio('#ffd400', bg)).toBeGreaterThanOrEqual(7);
    }
  });

  it('иконка тумблера: чёрный на жёлтом ≥ 7:1', () => {
    expect(ratio('#000000', '#ffd400')).toBeGreaterThanOrEqual(7);
  });
});
