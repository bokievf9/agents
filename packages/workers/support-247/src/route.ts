import type { SupportConfig } from './config.js';
import type { FaqMatch, Route } from './types.js';

const norm = (s: string): string => s.toLowerCase().replace(/ё/g, 'е');

/** Code decides the route, never the model: a sensitive word always goes to a person. */
export function mustEscalate(text: string, cfg: Pick<SupportConfig, 'escalateWords'>): boolean {
  const t = norm(text);
  return cfg.escalateWords.some((w) => t.includes(norm(w)));
}

/** Best FAQ entry by matched keywords (each keyword counts once). */
export function matchFaq(text: string, cfg: Pick<SupportConfig, 'faq'>): FaqMatch | null {
  const t = norm(text);
  let best: FaqMatch | null = null;
  for (const entry of cfg.faq) {
    const score = entry.keywords.filter((k) => t.includes(norm(k))).length;
    if (score > 0 && (!best || score > best.score)) best = { entry, score };
  }
  return best;
}

export function routeOf(text: string, cfg: SupportConfig): { route: Route; match: FaqMatch | null } {
  if (mustEscalate(text, cfg)) return { route: 'escalate', match: null };
  const match = matchFaq(text, cfg);
  if (match && match.score >= cfg.minFaqScore) return { route: 'faq', match };
  return { route: 'model', match };
}

/** Is `ms` inside the owner's working hours in the configured zone? */
export function inWorkHours(ms: number, cfg: Pick<SupportConfig, 'tz' | 'workStart' | 'workEnd'>): boolean {
  const h = Number(new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hourCycle: 'h23', timeZone: cfg.tz }).format(new Date(ms)));
  return h >= cfg.workStart && h < cfg.workEnd;
}
