import type { HrConfig } from './config.js';
import type { Check } from './types.js';

const norm = (s: string): string => s.toLowerCase().replace(/ё/g, 'е');

/** Code decides the route, never the model: pay, contract and legal words always go to the owner. */
export function mustEscalate(text: string, cfg: Pick<HrConfig, 'escalateWords'>): boolean {
  const t = norm(text);
  return cfg.escalateWords.some((w) => t.includes(norm(w)));
}

/** Checks the application against the owner's requirements only. Never returns a refusal. */
export function screen(text: string, cfg: Pick<HrConfig, 'requirements'>): Check[] {
  const t = norm(text);
  return cfg.requirements.map((r) => ({
    id: r.id,
    label: r.label,
    must: r.must,
    verdict: r.keywords.some((k) => t.includes(norm(k))) ? 'fit' : 'unclear',
  }));
}

/** Cards are ordered by visible must-haves first, then by all visible requirements. This only orders the owner's reading. */
export function rank(checks: Check[]): number {
  return checks.reduce((n, c) => n + (c.verdict === 'fit' ? (c.must ? 10 : 1) : 0), 0);
}

/** How many ignored personal-trait words the text holds. A count only: the words are never shown or stored. */
export function ignoredTraits(text: string, cfg: Pick<HrConfig, 'ignoredTraitWords'>): number {
  const t = norm(text);
  return cfg.ignoredTraitWords.filter((w) => t.includes(norm(w))).length;
}

/** Is `ms` inside the owner's working hours in the configured zone? */
export function inWorkHours(ms: number, cfg: Pick<HrConfig, 'tz' | 'workStart' | 'workEnd'>): boolean {
  const h = Number(new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hourCycle: 'h23', timeZone: cfg.tz }).format(new Date(ms)));
  return h >= cfg.workStart && h < cfg.workEnd;
}
