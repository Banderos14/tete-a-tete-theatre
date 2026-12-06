import { useEffect } from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';
import { useLang } from '../../i18n/LangContext';
import { LEGAL } from '../../constants/legal';
import { getLegalDoc, isLegalDocId, LEGAL_DOC_IDS } from './legalContent';
import styles from './LegalPage.module.scss';

// Юридические страницы (mentions légales, confidentialité, CGV): один маршрут
// /legal/:doc. Тексты и реквизиты — в legalContent.ts и constants/legal.ts.
export function LegalPage() {
  const { doc } = useParams();
  const { lang, t } = useLang();
  const isFR = lang === 'FR';

  useEffect(() => { window.scrollTo(0, 0); }, [doc]);

  if (!isLegalDocId(doc)) return <Navigate to="/" replace />;
  const content = getLegalDoc(doc, lang);
  const names: Record<(typeof LEGAL_DOC_IDS)[number], string> = {
    'mentions-legales': t.footer.legal,
    confidentialite: t.footer.privacy,
    cgv: t.footer.terms,
  };

  return (
    <main className={styles.page}>
      <div className={styles.inner}>
        <Link to="/" className={styles.back}>← {isFR ? 'Retour au site' : 'На сайт'}</Link>
        <h1 className={styles.title}>{content.title}</h1>
        <p className={styles.updated}>
          {isFR ? 'Dernière mise à jour' : 'Обновлено'} : {LEGAL.updatedAt}
        </p>
        {content.sections.map((s, i) => (
          <section key={s.h} className={styles.section}>
            <h2>{i + 1}. {s.h}</h2>
            {s.p.map(text => <p key={text}>{text}</p>)}
          </section>
        ))}
        {!isFR && (
          <p className={styles.note}>
            Текст на русском — справочный перевод. Юридически значима французская версия.
          </p>
        )}
        <nav className={styles.nav} aria-label={isFR ? 'Documents juridiques' : 'Юридические документы'}>
          {LEGAL_DOC_IDS.filter(id => id !== doc).map(id => (
            <Link key={id} to={`/legal/${id}`}>{names[id]}</Link>
          ))}
        </nav>
      </div>
    </main>
  );
}
