import type { ClientSearchConfig } from './config.js';
import type { Candidate, Scored } from './types.js';

const has = (hay: string, words: string[]): string | undefined => words.find((w) => hay.includes(w.toLowerCase()));

/** Fit to the owner's target, 0 to 100, by plain rules. The model never scores. */
export function scoreCandidate(c: Candidate, cfg: Pick<ClientSearchConfig, 'targetCategories' | 'targetCities' | 'keywords' | 'excludeWords'>): Scored {
  const hay = `${c.name} ${c.category} ${c.note}`.toLowerCase();
  const out = has(hay, cfg.excludeWords);
  if (out) return { score: 0, excluded: true, reasons: [`исключено: «${out}»`] };
  let score = 0;
  const reasons: string[] = [];
  if (has(`${c.category} ${c.name}`.toLowerCase(), cfg.targetCategories)) { score += 40; reasons.push('подходит по категории'); }
  if (!cfg.targetCities.length) score += 15;
  else if (has(c.city.toLowerCase(), cfg.targetCities)) { score += 30; reasons.push('нужный город'); }
  if (c.contact.trim()) { score += 20; reasons.push('есть публичный контакт'); }
  if (cfg.keywords.length && has(hay, cfg.keywords)) { score += 10; reasons.push('совпало ключевое слово'); }
  return { score: Math.min(100, score), excluded: false, reasons };
}

/** Same business from two directories: handles, links and phones are compared without punctuation and case. */
export function contactKey(contact: string): string {
  return contact.toLowerCase().replace(/^https?:\/\/(www\.)?/, '').replace(/^@/, '').replace(/[\s()+\-/.]/g, '');
}
