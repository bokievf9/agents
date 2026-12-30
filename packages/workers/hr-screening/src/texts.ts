import { escapeHtml } from '@fir/core';
import type { HrConfig } from './config.js';
import type { Check, Stats } from './types.js';

const first = (from: string): string => from.trim().split(/\s+/)[0] ?? '';

/** Invitation: a fixed template. No pay, no terms, no promises, no dates. */
export function inviteText(from: string, cfg: HrConfig): string {
  const name = first(from);
  const line = cfg.inviteLine ? ` ${cfg.inviteLine}` : '';
  if (cfg.language === 'en') {
    return `${name ? `${name}, hello` : 'Hello'}! Thank you for applying for the ${cfg.vacancy} vacancy at ${cfg.businessName}. We invite you to meet us. Write when it suits you and we will confirm the time.${line}`;
  }
  return `${name ? `${name}, здравствуйте` : 'Здравствуйте'}! Спасибо за отклик на вакансию «${cfg.vacancy}» в «${cfg.businessName}». Приглашаем вас познакомиться. Напишите, когда вам удобно, и мы подтвердим время.${line}`;
}

/** Polite answer without a reason. Goes out only when the owner decided and pressed the button. */
export function declineText(from: string, cfg: HrConfig): string {
  const name = first(from);
  if (cfg.language === 'en') {
    return `${name ? `${name}, hello` : 'Hello'}! Thank you for your interest in the ${cfg.vacancy} vacancy at ${cfg.businessName}. This time we are not moving forward. We wish you success.`;
  }
  return `${name ? `${name}, здравствуйте` : 'Здравствуйте'}! Спасибо за интерес к вакансии «${cfg.vacancy}» в «${cfg.businessName}». В этот раз мы не будем продолжать. Желаем вам успехов.`;
}

const mark = (c: Check): string => (c.verdict === 'fit' ? 'подходит' : 'не видно, спросить');

/** The card note: only the owner's requirement labels and verdicts, never the application text and never personal traits. */
export function cardNote(checks: Check[]): string {
  return checks.map((c) => `${c.label}${c.must ? ' (обязательно)' : ''}: ${mark(c)}`).join('; ') + '. Решение о кандидате за вами.';
}

export function escalationText(from: string, id: string): string {
  return [`🙋 <b>Нужен человек</b> (отклик ${escapeHtml(id)})`, `От: ${escapeHtml(from)}`, 'Кандидат пишет об оплате, договоре или праве. Агент ничего не отвечал и карточку не готовил.'].join('\n');
}

export function slowText(items: { id: string; from: string; ageH: number }[]): string {
  return [`⏱ <b>Кандидаты ждут вашего решения: ${items.length}</b>`, ...items.slice(0, 10).map((i) => `${escapeHtml(i.id)} · ${escapeHtml(i.from)} · ${i.ageH} ч`)].join('\n');
}

export function weeklyText(s: Stats, cfg: HrConfig): string {
  return [
    `🧑‍💼 <b>Отбор на «${escapeHtml(cfg.vacancy)}»: неделя</b>`,
    `Откликов ${s.received}, приглашено ${s.invited}, отказов по вашему решению ${s.declined}, передано вам ${s.escalated}. Ждут решения ${s.waiting}.`,
  ].join('\n');
}
