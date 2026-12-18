import type { TenderRadarConfig } from './config.js';
import type { Lot } from './types.js';

export interface Score {
  score: number;
  /** Short reasons for the owner, e.g. «слово: охрана». */
  reasons: string[];
  stopped: boolean;
}

const norm = (s: string): string => s.toLowerCase().replace(/ё/g, 'е');
const DAY = 24 * 3600 * 1000;

/** Rules only, no model: keyword in title +30, in text +15 (best 2 words count), region +15, budget in range +15, deadline left +10. */
export function scoreLot(lot: Lot, cfg: Pick<TenderRadarConfig, 'keywords' | 'stopWords' | 'regions' | 'minBudget' | 'maxBudget'>, now: number): Score {
  const title = norm(lot.title);
  const body = norm(`${lot.description} ${lot.buyer}`);
  const reasons: string[] = [];
  let score = 0;
  let hits = 0;
  for (const k of cfg.keywords) {
    const w = norm(k);
    if (hits >= 2) break;
    if (title.includes(w)) { score += 30; hits++; reasons.push(`в названии: ${k}`); }
    else if (body.includes(w)) { score += 15; hits++; reasons.push(`в тексте: ${k}`); }
  }
  const stop = cfg.stopWords.find((w) => `${title} ${body}`.includes(norm(w)));
  if (stop) return { score: 0, reasons: [`стоп-слово: ${stop}`], stopped: true };
  if (hits === 0) return { score: 0, reasons: [], stopped: false };
  if (cfg.regions.length) {
    const reg = norm(lot.region);
    if (cfg.regions.some((r) => reg.includes(norm(r)))) { score += 15; reasons.push(`регион: ${lot.region}`); }
  } else score += 15;
  if (lot.budget !== null) {
    const okMin = !cfg.minBudget || lot.budget >= cfg.minBudget;
    const okMax = !cfg.maxBudget || lot.budget <= cfg.maxBudget;
    if (okMin && okMax) { score += 15; reasons.push('бюджет в вашем диапазоне'); }
    else reasons.push('бюджет вне диапазона');
  }
  if (lot.deadline !== null && lot.deadline - now >= 2 * DAY) { score += 10; reasons.push('срок подачи ещё есть'); }
  else if (lot.deadline !== null && lot.deadline < now) { score = Math.min(score, 10); reasons.push('срок подачи прошёл'); }
  return { score: Math.min(100, score), reasons, stopped: false };
}
