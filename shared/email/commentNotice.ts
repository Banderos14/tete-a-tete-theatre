// Письмо сотруднику театра: зритель оставил комментарий к брони.
//
// Получатель — служебный ящик театра (COMMENT_NOTIFY_EMAIL), поэтому письмо
// только на русском. Собирает его сервер (server/email/commentNotice.service.ts)
// по документу брони. Комментарий и все пользовательские поля экранируются:
// их вводит зритель.

import { localizedShowTitle } from '../catalog/showTitle.js';
import { ticketTypeLabel } from '../catalog/ticketTypes.js';
import { bookingTicketLines, bookingGiftsCount } from '../domain/ticketBasket.js';
import {
  escapeEmailHtml, localeDate, wrapHtml, infoTable, codeBlock, linkButton,
  THEATRE_NAME, THEATRE_ADDRESS,
} from './layout.js';

/** Поля брони, нужные письму. Всё берётся из Firestore, не из запроса. */
export interface CommentNoticeBooking {
  userName:      string;
  userEmail:     string;
  userPhone:     string;
  comment:       string;
  showId?:       string;
  showTitle:     string;
  showDate:      string;
  showTime:      string;
  ticketsCount:  number;
  seatsCount?:   number;
  ticketType:    string;
  ticketItems?:  unknown;
  giftsCount?:   number;
  totalAmount:   number;
  ticketCode:    string;
  paymentMethod: string;
  paymentStatus: string;
  /** Когда создана бронь, уже отформатированно (Europe/Paris); '' — неизвестно. */
  bookedAt:      string;
}

const PAYMENT_METHOD_RU: Record<string, string> = {
  online:        'Онлайн',
  on_site:       'На месте',
  venue:         'На месте',
  cash:          'На месте',
  bank_transfer: 'Банковский перевод',
};

function paymentLabel(b: CommentNoticeBooking): string {
  const method = PAYMENT_METHOD_RU[b.paymentMethod] ?? (b.paymentMethod || '—');
  return `${method} · ${b.paymentStatus === 'paid' ? 'оплачено' : 'не оплачено'}`;
}

/** Текст комментария для HTML: экранирован, переносы строк сохранены. */
function commentHtml(comment: string): string {
  return escapeEmailHtml(comment.trim()).replace(/\r?\n/g, '<br>');
}

export function buildCommentNoticeEmail(
  b: CommentNoticeBooking, siteBase: string,
): { subject: string; html: string; text: string } {
  const title = localizedShowTitle(b, 'RU');
  const date  = localeDate(b.showDate, 'RU');
  const seats = b.seatsCount && b.seatsCount > 0 ? b.seatsCount : b.ticketsCount;
  const gifts = bookingGiftsCount(b);
  const lines = bookingTicketLines(b);
  // Ссылка ведёт прямо к этой брони: админка плавно прокрутит к ней (useBookingFocus).
  const adminUrl = `${siteBase.replace(/\/$/, '')}/#/admin?booking=${encodeURIComponent(b.ticketCode)}`;

  const subject = `Комментарий к брони ${b.ticketCode} · ${title}, ${date}`;
  const header  = 'Зритель оставил комментарий к брони';

  const phone = b.userPhone.trim();
  const email = b.userEmail.trim();
  const link  = (href: string, label: string) =>
    `<a href="${escapeEmailHtml(href)}" style="color:#c9a96e;text-decoration:none;">${escapeEmailHtml(label)}</a>`;

  const rows: [string, string][] = [
    ['Зритель',       escapeEmailHtml(b.userName || '—')],
    ['Телефон',       phone ? link(`tel:${phone.replace(/[^\d+]/g, '')}`, phone) : '—'],
    ['Email',         email ? link(`mailto:${email}`, email) : '—'],
    ['Спектакль',     escapeEmailHtml(title)],
    ['Дата и время',  `${escapeEmailHtml(date)} · ${escapeEmailHtml(b.showTime)}`],
    ['Билеты',        lines.map(l => `${l.quantity} × ${escapeEmailHtml(ticketTypeLabel(l.type, 'RU'))}`).join('<br>')],
    ['Мест',          gifts > 0 ? `${seats} · подарков: ${gifts}` : String(seats)],
    ['Сумма',         `${b.totalAmount}&nbsp;€`],
    ['Оплата',        escapeEmailHtml(paymentLabel(b))],
    ...(b.bookedAt ? [['Забронировано', escapeEmailHtml(b.bookedAt)] as [string, string]] : []),
  ];

  const bodyHtml = `
    <p style="margin:0 0 10px;font-size:11px;color:#999;letter-spacing:2px;text-transform:uppercase;font-family:Arial,sans-serif;">Комментарий</p>
    <div style="background:#f9f6f0;border-left:3px solid #c9a96e;padding:14px 18px;margin:0 0 22px;">
      <p style="margin:0;font-size:16px;color:#222;line-height:1.6;font-style:italic;">${commentHtml(b.comment)}</p>
    </div>
    ${codeBlock(escapeEmailHtml(b.ticketCode), 'Код брони')}
    ${infoTable(rows)}
    ${linkButton(adminUrl, 'Открыть бронь в админке')}
    <p style="margin:14px 0 0;font-size:12px;color:#888;line-height:1.6;font-family:Arial,sans-serif;">
      Чтобы ответить зрителю, напишите ему на указанный email или позвоните.</p>`;

  const html = wrapHtml('ru', subject, header, bodyHtml);

  const text = [
    THEATRE_NAME, '', header.toUpperCase(), '',
    'Комментарий:', b.comment.trim(), '',
    `Код брони: ${b.ticketCode}`,
    `Зритель: ${b.userName || '—'}`,
    `Телефон: ${phone || '—'}`,
    `Email: ${email || '—'}`,
    `Спектакль: ${title}`,
    `Дата и время: ${date} · ${b.showTime}`,
    `Билеты: ${lines.map(l => `${l.quantity} × ${ticketTypeLabel(l.type, 'RU')}`).join(', ')}`,
    `Мест: ${seats}${gifts > 0 ? ` · подарков: ${gifts}` : ''}`,
    `Сумма: ${b.totalAmount} €`,
    `Оплата: ${paymentLabel(b)}`,
    ...(b.bookedAt ? [`Забронировано: ${b.bookedAt}`] : []),
    '', `Открыть бронь в админке: ${adminUrl}`, '', THEATRE_ADDRESS,
  ].join('\n');

  return { subject, html, text };
}
