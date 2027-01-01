import type { VoiceConfig } from './config.js';
import type { Intent } from './types.js';

const norm = (s: string): string => s.toLowerCase().replace(/ё/g, 'е');

/** Code decides the route: emergency, money, complaint and legal words always go to the owner. */
export function mustEscalate(text: string, cfg: Pick<VoiceConfig, 'escalateWords'>): boolean {
  const t = norm(text);
  return cfg.escalateWords.some((w) => t.includes(norm(w)));
}

/** The owner's own answer for a call, or undefined. Nothing is invented and no number is added. */
export function ownerAnswer(text: string, cfg: Pick<VoiceConfig, 'answers'>): string | undefined {
  const t = norm(text);
  return cfg.answers.find((a) => a.keywords.some((k) => t.includes(norm(k))))?.answer;
}

export function intentOf(text: string, cfg: Pick<VoiceConfig, 'answers' | 'bookingWords'>): Intent {
  const t = norm(text);
  if (!t.trim()) return 'callback';
  if (cfg.bookingWords.some((w) => t.includes(norm(w)))) return 'booking';
  if (ownerAnswer(text, cfg)) return 'question';
  return 'other';
}

export function inWorkHours(ms: number, cfg: Pick<VoiceConfig, 'tz' | 'workStart' | 'workEnd'>): boolean {
  const h = Number(new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hourCycle: 'h23', timeZone: cfg.tz }).format(new Date(ms)));
  return h >= cfg.workStart && h < cfg.workEnd;
}
