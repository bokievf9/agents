import type { Product, SellerConfig } from './config.js';

const norm = (s: string): string => s.toLowerCase().replace(/ё/g, 'е');

/** Code decides the route: money, return, defect and legal words always go to the owner. */
export function mustEscalate(text: string, cfg: Pick<SellerConfig, 'escalateWords'>): boolean {
  const t = norm(text);
  return cfg.escalateWords.some((w) => t.includes(norm(w)));
}

/** The owner's own answer for a question, or undefined. Nothing is invented and no number is added. */
export function ownerAnswer(text: string, product: Pick<Product, 'answers'>): string | undefined {
  const t = norm(text);
  return product.answers.find((a) => a.keywords.some((k) => t.includes(norm(k))))?.answer;
}

/**
 * Price idea by code: under the cheapest competitor by `undercut`, never under the floor, only when it lowers the current price.
 * Returns undefined when there is nothing to propose. The owner presses the button; the agent never sets a price itself.
 */
export function priceIdea(product: Pick<Product, 'price' | 'floorPrice'>, competitor: number, undercut: number): number | undefined {
  if (!(competitor > 0)) return undefined;
  const target = Math.max(product.floorPrice, Math.round(competitor - undercut));
  return target < product.price ? target : undefined;
}

export function inWorkHours(ms: number, cfg: Pick<SellerConfig, 'tz' | 'workStart' | 'workEnd'>): boolean {
  const h = Number(new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hourCycle: 'h23', timeZone: cfg.tz }).format(new Date(ms)));
  return h >= cfg.workStart && h < cfg.workEnd;
}
