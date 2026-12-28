import { escapeHtml } from '@fir/core';
import type { InvoicingConfig } from './config.js';
import { itemsTotal } from './lint.js';
import type { Deal, Rendered, Stats } from './types.js';

const money = (n: number, cur: string): string => `${n.toFixed(2).replace(/\.00$/, '')} ${cur}`;
const date = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

/** The document text is built by code from the owner's numbers and requisites. No model touches an amount. */
export function renderDoc(d: Deal, number: string, issuedAt: number, cfg: InvoicingConfig): Rendered {
  const ru = cfg.language === 'ru';
  const total = itemsTotal(d);
  const due = d.dueDays ?? cfg.defaultDueDays;
  const rows = d.items.map((i, n) => `${n + 1}. ${i.title}: ${i.qty} x ${money(i.price, cfg.currency)} = ${money(i.qty * i.price, cfg.currency)}`);
  const head = d.kind === 'invoice' ? (ru ? 'Счёт' : 'Invoice') : (ru ? 'Акт выполненных работ' : 'Completion act');
  const lines = [
    `${head} № ${number} от ${date(issuedAt)}`,
    `${ru ? 'Исполнитель' : 'Contractor'}: ${cfg.businessName}`,
    ...cfg.requisites,
    `${ru ? 'Клиент' : 'Client'}: ${d.client}`,
    '',
    ...rows,
    `${ru ? 'Итого' : 'Total'}: ${money(total, cfg.currency)}`,
  ];
  if (d.kind === 'invoice') lines.push(ru ? `Оплатить в течение ${due} дн.` : `Pay within ${due} days.`);
  if (d.note) lines.push(`${ru ? 'Примечание' : 'Note'}: ${d.note}`);
  return { number, kind: d.kind, client: d.client, contact: d.contact, text: lines.join('\n'), total };
}

/** A calm reminder from a fixed template: the amount is the stored one, the wording never threatens. */
export function reminderText(r: { number: string; client: string; total: number; dueAt: number }, cfg: InvoicingConfig): string {
  return cfg.language === 'ru'
    ? `Здравствуйте, ${r.client}! Напоминаем о счёте № ${r.number} на ${money(r.total, cfg.currency)}, срок оплаты был ${date(r.dueAt)}. Если уже оплатили, просто сообщите нам, и мы отметим. Если нужен новый срок или есть вопрос, напишите, договоримся. ${cfg.businessName}`
    : `Hello, ${r.client}! A reminder about invoice ${r.number} for ${money(r.total, cfg.currency)}, due on ${date(r.dueAt)}. If you have already paid, just tell us and we will mark it. If you need a new date or have a question, write to us. ${cfg.businessName}`;
}

export function cardNote(issues: string[]): string {
  return issues.length ? ` (проверьте: ${issues.join('; ')})` : ' (проверка пройдена)';
}

export function weeklyText(s: Stats, cfg: InvoicingConfig): string {
  return [
    `📑 <b>Документы «${escapeHtml(cfg.businessName)}»: неделя</b>`,
    `Выставлено ${s.issued}, отправлено ${s.sent}, оплачено ${s.paid}, просрочено ${s.overdue}. Не оплачено на сумму ${money(s.unpaidTotal, cfg.currency)}.`,
  ].join('\n');
}
