import type { RealtyConfig } from './config.js';
import type { Listing, Wish } from './types.js';

const norm = (s: string): string => s.trim().toLowerCase().replace(/ё/g, 'е');

/** Pure rule match. Every listing field comes from the agency's data; no model decides what fits. */
export function fits(w: Wish, l: Listing, cfg: Pick<RealtyConfig, 'priceSlackPercent'>): boolean {
  if (!l.active || l.kind !== w.kind) return false;
  if (l.rooms < w.minRooms || l.rooms > w.maxRooms) return false;
  if (w.districts.length && !w.districts.some((d) => norm(d) === norm(l.district))) return false;
  if (w.maxPriceUsd > 0 && l.priceUsd > w.maxPriceUsd * (1 + cfg.priceSlackPercent / 100)) return false;
  return true;
}

/** Cheapest first: the client reads the best offer on top. */
export function matchesFor(w: Wish, listings: Listing[], cfg: Pick<RealtyConfig, 'priceSlackPercent'>): Listing[] {
  return listings.filter((l) => fits(w, l, cfg)).sort((a, b) => a.priceUsd - b.priceUsd);
}
