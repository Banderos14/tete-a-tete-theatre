import { LEGAL, LEGAL_HOST } from '../../constants/legal';
import { LINKS, ADDRESS } from '../../constants/links';

export type LegalDocId = 'mentions-legales' | 'confidentialite' | 'cgv';
export const LEGAL_DOC_IDS: readonly LegalDocId[] = ['mentions-legales', 'confidentialite', 'cgv'];

export interface LegalSection { h: string; p: string[] }
export interface LegalDoc { title: string; sections: LegalSection[] }

const addr = `${ADDRESS.street}, ${ADDRESS.city}`;
const L = LEGAL;

const FR: Record<LegalDocId, LegalDoc> = {
  'mentions-legales': {
    title: 'Mentions légales',
    sections: [
      { h: 'Éditeur du site', p: [
        `${L.entityName} — ${L.entityForm}.`,
        `Nom commercial : Théâtre Tête-à-Tête. Salle : ${addr}.`,
        `Siège social : ${L.registeredAddress}.`,
        `SIRET : ${L.siret}. RNA : ${L.rna}. TVA : ${L.vat}.`,
        `Contact : ${LINKS.email} · ${LINKS.phone}.`,
        `Directeur de la publication : ${L.publicationDirector}.`,
      ] },
      { h: 'Hébergement', p: [
        `${LEGAL_HOST.name}, ${LEGAL_HOST.address} — ${LEGAL_HOST.site}.`,
      ] },
      { h: 'Propriété intellectuelle', p: [
        'Les textes, affiches, photographies, logos et vidéos présents sur le site sont la propriété du Théâtre Tête-à-Tête ou de leurs auteurs. Toute reproduction sans autorisation écrite préalable est interdite.',
      ] },
      { h: 'Responsabilité', p: [
        'Les informations (dates, horaires, distribution, tarifs) sont données à titre indicatif et peuvent être modifiées. Le théâtre ne peut être tenu responsable des contenus de sites tiers vers lesquels le site renvoie.',
      ] },
      { h: 'Données personnelles et cookies', p: [
        'Voir la politique de confidentialité.',
      ] },
    ],
  },
  confidentialite: {
    title: 'Politique de confidentialité',
    sections: [
      { h: 'Responsable du traitement', p: [
        `${L.entityName}, ${L.registeredAddress}. Responsable : ${L.dataController}. Contact : ${LINKS.email}.`,
      ] },
      { h: 'Données collectées', p: [
        'Compte : nom, adresse e-mail, langue, identifiant de connexion (e-mail/mot de passe ou compte Google), date de naissance (facultative).',
        'Réservation : spectacle, billets, montant, mode de paiement, numéro de téléphone, commentaire, code du billet, statut de présence.',
        'Paiement en ligne : traité par Stripe ; le théâtre ne voit et ne conserve jamais les numéros de carte.',
        'Mesure d’audience (Google Analytics 4) : uniquement après votre consentement.',
      ] },
      { h: 'Finalités et bases légales', p: [
        'Gérer les réservations, billets, paiements, remboursements et le contrôle à l’entrée (exécution du contrat).',
        'Envoyer les e-mails liés à votre réservation (billet, annulation) (exécution du contrat).',
        'Programme de fidélité : une réduction tous les 5 spectacles vus (exécution du contrat / intérêt légitime).',
        'Informations sur la programmation (newsletter) : si les notifications sont activées dans votre profil (consentement, retirable à tout moment).',
        'Statistiques de fréquentation : consentement.',
        'Obligations comptables et légales (obligation légale).',
      ] },
      { h: 'Destinataires et sous-traitants', p: [
        'Google Firebase (authentification et base de données), Vercel (hébergement), Stripe (paiement en ligne), Resend (envoi d’e-mails), Google Analytics (mesure d’audience, avec consentement).',
        'Ces prestataires peuvent traiter des données hors de l’Union européenne ; les transferts s’appuient sur les clauses contractuelles types ou le Data Privacy Framework.',
        'Vos données ne sont ni vendues ni cédées à des fins commerciales.',
      ] },
      { h: 'Durées de conservation', p: [
        'Compte : jusqu’à sa suppression, puis effacement ou anonymisation.',
        'Réservations et pièces comptables : 10 ans (obligations comptables).',
        'Données de prospection : 3 ans après le dernier contact ou jusqu’au retrait du consentement.',
        'Choix relatif aux cookies : 6 mois.',
      ] },
      { h: 'Vos droits', p: [
        `Accès, rectification, effacement, limitation, opposition, portabilité, retrait du consentement : écrivez à ${LINKS.email}. Réponse sous un mois.`,
        'Vous pouvez introduire une réclamation auprès de la CNIL (www.cnil.fr).',
      ] },
      { h: 'Cookies', p: [
        'Le site utilise le stockage local de votre navigateur pour la langue, le thème et votre choix de cookies, et — uniquement si vous acceptez — des cookies de mesure d’audience. Vous pouvez refuser sans conséquence sur l’usage du site.',
      ] },
    ],
  },
  cgv: {
    title: 'Conditions générales de vente',
    sections: [
      { h: 'Objet', p: [
        `Les présentes conditions régissent la vente de billets de spectacle par ${L.entityName} (Théâtre Tête-à-Tête, ${addr}) via le site.`,
      ] },
      { h: 'Billets et tarifs', p: [
        'Les prix sont indiqués en euros, toutes taxes comprises. Le tarif applicable est celui affiché au moment de la réservation. Les places ne sont pas numérotées sauf mention contraire.',
        'Le billet (code et QR code) est envoyé par e-mail et disponible dans votre compte ; il est personnel et valable uniquement pour la représentation indiquée.',
      ] },
      { h: 'Réservation et paiement', p: [
        'Paiement en ligne par carte (Stripe, paiement sécurisé), par virement ou sur place selon les options proposées. Une réservation à régler par virement ou sur place peut être annulée automatiquement si le paiement n’est pas reçu à temps.',
        'La réservation est confirmée à l’envoi de l’e-mail de confirmation, dans la limite des places disponibles.',
      ] },
      { h: 'Annulation et remboursement', p: [
        'Conformément à l’article L.221-28 12° du Code de la consommation, les billets de spectacle à date déterminée ne bénéficient pas du droit de rétractation.',
        'Une réservation non payée peut être annulée par vous jusqu’au début du spectacle. Une réservation payée n’est pas annulable par le spectateur ; en cas de difficulté, contactez le théâtre.',
        'En cas d’annulation du spectacle par le théâtre, les billets sont remboursés par le même moyen de paiement (en ligne : sous 5 à 10 jours ouvrés).',
      ] },
      { h: 'Report et modification', p: [
        'Le théâtre peut modifier la distribution ou l’horaire pour des raisons indépendantes de sa volonté ; vous en serez informé par e-mail.',
      ] },
      { h: 'Accès à la salle', p: [
        'Le placement est assuré jusqu’à l’heure indiquée sur le billet ; l’accès peut être refusé aux retardataires pour ne pas perturber la représentation. Les enregistrements audio et vidéo sont interdits.',
      ] },
      { h: 'Réclamations et médiation', p: [
        `Réclamation : ${LINKS.email}. À défaut de solution amiable, vous pouvez recourir gratuitement au médiateur de la consommation : ${L.mediator}.`,
      ] },
      { h: 'Droit applicable', p: [
        'Droit français. Tribunaux compétents selon les règles légales applicables aux consommateurs.',
      ] },
    ],
  },
};

const RU: Record<LegalDocId, LegalDoc> = {
  'mentions-legales': {
    title: 'Правовая информация',
    sections: [
      { h: 'Издатель сайта', p: [
        `${L.entityName} — ${L.entityForm}.`,
        `Торговое название: Théâtre Tête-à-Tête. Зал: ${addr}.`,
        `Юридический адрес: ${L.registeredAddress}.`,
        `SIRET: ${L.siret}. RNA: ${L.rna}. НДС: ${L.vat}.`,
        `Контакты: ${LINKS.email} · ${LINKS.phone}.`,
        `Ответственный за публикацию: ${L.publicationDirector}.`,
      ] },
      { h: 'Хостинг', p: [`${LEGAL_HOST.name}, ${LEGAL_HOST.address} — ${LEGAL_HOST.site}.`] },
      { h: 'Интеллектуальная собственность', p: [
        'Тексты, афиши, фотографии, логотипы и видео на сайте принадлежат театру или их авторам. Воспроизведение без письменного разрешения запрещено.',
      ] },
      { h: 'Ответственность', p: [
        'Даты, время, состав и цены носят информационный характер и могут меняться. Театр не отвечает за содержимое сторонних сайтов, на которые ведут ссылки.',
      ] },
      { h: 'Персональные данные и cookie', p: ['См. политику конфиденциальности.'] },
    ],
  },
  confidentialite: {
    title: 'Политика конфиденциальности',
    sections: [
      { h: 'Оператор данных', p: [
        `${L.entityName}, ${L.registeredAddress}. Ответственный: ${L.dataController}. Контакт: ${LINKS.email}.`,
      ] },
      { h: 'Какие данные собираем', p: [
        'Аккаунт: имя, e-mail, язык, данные входа (e-mail/пароль или аккаунт Google), дата рождения (необязательно).',
        'Бронирование: спектакль, билеты, сумма, способ оплаты, телефон, комментарий, код билета, отметка о посещении.',
        'Онлайн-оплата проходит через Stripe; номера карт театру недоступны и нигде не хранятся.',
        'Аналитика посещаемости (Google Analytics 4) — только с вашего согласия.',
      ] },
      { h: 'Цели и основания', p: [
        'Бронирование, билеты, оплата, возвраты и проход в зал — исполнение договора.',
        'Письма о вашей брони (билет, отмена) — исполнение договора.',
        'Программа лояльности: скидка за каждые 5 посещённых спектаклей.',
        'Новости афиши — только если уведомления включены в профиле (согласие, можно отозвать в любой момент).',
        'Статистика посещаемости — согласие.',
        'Бухгалтерские и юридические обязанности — требование закона.',
      ] },
      { h: 'Кому передаются данные', p: [
        'Google Firebase (вход и база данных), Vercel (хостинг), Stripe (онлайн-оплата), Resend (отправка писем), Google Analytics (с согласия).',
        'Эти сервисы могут обрабатывать данные за пределами ЕС на основании стандартных договорных положений или Data Privacy Framework.',
        'Данные не продаются и не передаются в коммерческих целях.',
      ] },
      { h: 'Сроки хранения', p: [
        'Аккаунт — до удаления, затем данные стираются или обезличиваются.',
        'Брони и бухгалтерские документы — 10 лет.',
        'Данные для рассылки — 3 года после последнего контакта или до отзыва согласия.',
        'Выбор по cookie — 6 месяцев.',
      ] },
      { h: 'Ваши права', p: [
        `Доступ, исправление, удаление, ограничение, возражение, переносимость, отзыв согласия: ${LINKS.email}. Ответ в течение месяца.`,
        'Можно подать жалобу в CNIL (www.cnil.fr).',
      ] },
      { h: 'Cookie', p: [
        'Сайт хранит в браузере язык, тему и ваш выбор по cookie, а аналитические cookie ставит только после согласия. Отказ не влияет на работу сайта.',
      ] },
    ],
  },
  cgv: {
    title: 'Условия продажи билетов',
    sections: [
      { h: 'Предмет', p: [
        `Условия регулируют продажу билетов на спектакли через сайт: ${L.entityName} (Théâtre Tête-à-Tête, ${addr}).`,
      ] },
      { h: 'Билеты и цены', p: [
        'Цены указаны в евро, с учётом налогов, по тарифу на момент бронирования. Места не нумеруются, если не указано иное.',
        'Билет (код и QR) приходит на e-mail и доступен в кабинете; он именной и действует только на указанный спектакль.',
      ] },
      { h: 'Бронь и оплата', p: [
        'Оплата картой онлайн (Stripe), переводом или на месте — по доступным вариантам. Неоплаченная бронь с оплатой переводом или на месте может быть автоматически отменена, если оплата не поступила вовремя.',
        'Бронь подтверждается письмом; в пределах свободных мест.',
      ] },
      { h: 'Отмена и возврат', p: [
        'По ст. L.221-28 12° Code de la consommation билеты на мероприятие с определённой датой не подпадают под право отказа в течение 14 дней.',
        'Неоплаченную бронь можно отменить до начала спектакля. Оплаченную бронь зритель сам отменить не может — при проблемах напишите в театр.',
        'Если спектакль отменил театр, билеты возвращаются тем же способом (онлайн — за 5–10 рабочих дней).',
      ] },
      { h: 'Перенос и изменения', p: [
        'Театр может изменить состав или время по независящим от него причинам — вы получите письмо.',
      ] },
      { h: 'Вход в зал', p: [
        'Посадка — до времени, указанного на билете; опоздавших могут не пустить. Аудио- и видеозапись запрещены.',
      ] },
      { h: 'Претензии и медиация', p: [
        `Претензии: ${LINKS.email}. Если договориться не удалось, можно бесплатно обратиться к медиатору: ${L.mediator}.`,
      ] },
      { h: 'Применимое право', p: ['Французское право; суд определяется по правилам защиты потребителей.'] },
    ],
  },
};

export function getLegalDoc(id: LegalDocId, lang: 'RU' | 'FR'): LegalDoc {
  return (lang === 'FR' ? FR : RU)[id];
}

export function isLegalDocId(v: string | undefined): v is LegalDocId {
  return !!v && (LEGAL_DOC_IDS as readonly string[]).includes(v);
}
