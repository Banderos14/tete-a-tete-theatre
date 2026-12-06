// Реквизиты организации для юридических страниц (mentions légales, confidentialité, CGV).
// Всё, что начинается с TODO_PREFIX, — данные, которых нет в репозитории: их должны
// прислать режиссёры/руководство театра. Пока значение не заполнено, на странице
// видна пометка «[À COMPLÉTER …]» — чтобы пробел нельзя было пропустить.
// Заполнять только здесь: страницы подставляют значения сами.

const TODO_PREFIX = '[À COMPLÉTER';
const todo = (what: string) => `${TODO_PREFIX} : ${what}]`;

export const LEGAL = {
  /** Полное юридическое название, как в Journal Officiel / Kbis / SIRENE */
  entityName:          todo('dénomination exacte de l’association/société'),
  /** association loi 1901 | SAS | SARL | … */
  entityForm:          todo('forme juridique'),
  /** SIRET из SIRENE */
  siret:               todo('numéro SIRET'),
  /** Номер RNA (W…) — только для ассоциации */
  rna:                 todo('numéro RNA (si association)'),
  /** Для организаций с НДС; иначе — «TVA non applicable» */
  vat:                 todo('n° de TVA intracommunautaire ou « TVA non applicable »'),
  /** Юридический адрес (может отличаться от адреса зала) */
  registeredAddress:   todo('siège social'),
  /** Директор публикации — физическое лицо */
  publicationDirector: todo('nom du directeur de la publication'),
  /** Ответственный за обработку данных (RGPD) */
  dataController:      todo('responsable du traitement (nom et qualité)'),
  /** Медиатор потребления — обязателен для B2C-продаж (L.612-1 Code de la consommation) */
  mediator:            todo('médiateur de la consommation (nom, site, adresse)'),
  /** Дата последней редакции текстов */
  updatedAt:           '2026-12-03',
} as const;

export const LEGAL_HOST = {
  name:    'Vercel Inc.',
  address: '440 N Barranca Ave #4133, Covina, CA 91723, États-Unis',
  site:    'https://vercel.com',
} as const;

/** Остались ли в реквизитах незаполненные поля — для проверки перед выкладкой. */
export function hasLegalPlaceholders(): boolean {
  return Object.values(LEGAL).some(v => v.startsWith(TODO_PREFIX));
}
