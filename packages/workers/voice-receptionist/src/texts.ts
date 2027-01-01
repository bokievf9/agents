import { escapeHtml } from '@fir/core';
import type { VoiceConfig } from './config.js';
import type { Intent, Stats } from './types.js';

const first = (from: string): string => from.trim().split(/\s+/)[0] ?? '';
const hello = (from: string, cfg: VoiceConfig): string => {
  const n = first(from);
  return cfg.language === 'en' ? (n ? `${n}, hello` : 'Hello') : n ? `${n}, здравствуйте` : 'Здравствуйте';
};

/**
 * Follow-up text to the caller. The owner's answer goes unchanged; a booking request gets a neutral line, because the agent
 * never names a time, a price or a term. No promise beyond the text.
 */
export function followupText(from: string, intent: Intent, answer: string | undefined, cfg: VoiceConfig): string {
  const h = hello(from, cfg);
  if (cfg.language === 'en') {
    if (answer) return `${h}! ${answer} Thank you for calling ${cfg.businessName}.`;
    if (intent === 'booking') return `${h}! We got your request for an appointment. The administrator will confirm the time in working hours.`;
    if (intent === 'callback') return `${h}! We missed your call. We will call you back in working hours.`;
    return `${h}! Thank you for calling ${cfg.businessName}. We will check and answer in working hours.`;
  }
  if (answer) return `${h}! ${answer} Спасибо, что позвонили в «${cfg.businessName}».`;
  if (intent === 'booking') return `${h}! Приняли вашу просьбу о записи. Администратор подтвердит время в рабочее время.`;
  if (intent === 'callback') return `${h}! Мы пропустили ваш звонок. Перезвоним в рабочее время.`;
  return `${h}! Спасибо, что позвонили в «${cfg.businessName}». Уточним и ответим в рабочее время.`;
}

export function escalationText(id: string): string {
  return [`🙋 <b>Нужен человек</b> (звонок ${escapeHtml(id)})`, 'В разговоре срочное дело, деньги или жалоба. Агент ничего не отвечал.'].join('\n');
}

export function slowText(items: { id: string; ageH: number }[]): string {
  return [`⏱ <b>Звонки без ответа: ${items.length}</b>`, ...items.slice(0, 10).map((i) => `${escapeHtml(i.id)} · ${i.ageH} ч`)].join('\n');
}

export function weeklyText(s: Stats, cfg: VoiceConfig): string {
  return [
    `📞 <b>${escapeHtml(cfg.businessName)}: неделя звонков</b>`,
    `Звонков ${s.calls}, ответ отправлен ${s.followed}, передано вам ${s.escalated}, ждут ${s.waiting}.`,
    `Просьб о записи ${s.booking}, вопросов ${s.question}, пропущенных ${s.callback}.`,
  ].join('\n');
}
