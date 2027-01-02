import type { Item, ReorderConfig } from './config.js';

/** Days the stock lasts at the last week's pace. No sales means no pace: Infinity, never an order. */
export function coverDays(stock: number, soldPerWeek: number): number {
  if (!(soldPerWeek > 0)) return Infinity;
  return stock / (soldPerWeek / 7);
}

/** Time to order: the stock will not outlast the delivery time plus the spare days. */
export function needsReorder(stock: number, soldPerWeek: number, leadDays: number, bufferDays: number): boolean {
  return coverDays(stock, soldPerWeek) <= leadDays + bufferDays;
}

/**
 * Quantity by code: what sells during delivery plus the target days, minus what is on the shelf, rounded up to the pack,
 * never under the supplier minimum and never over the owner's ceiling. 0 when nothing is needed. The model never names a number.
 */
export function orderQty(item: Pick<Item, 'packSize' | 'minOrder' | 'maxOrder'>, stock: number, soldPerWeek: number, leadDays: number, targetDays: number): number {
  if (!(soldPerWeek > 0)) return 0;
  const need = Math.ceil((soldPerWeek / 7) * (leadDays + targetDays) - stock);
  if (need <= 0) return 0;
  const packed = Math.ceil(need / item.packSize) * item.packSize;
  const ceiling = Math.floor(item.maxOrder / item.packSize) * item.packSize;
  const capped = Math.min(packed, Math.max(ceiling, item.packSize));
  return Math.max(capped, Math.ceil(item.minOrder / item.packSize) * item.packSize);
}

export function inWorkHours(ms: number, cfg: Pick<ReorderConfig, 'tz' | 'workStart' | 'workEnd'>): boolean {
  const h = Number(new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hourCycle: 'h23', timeZone: cfg.tz }).format(new Date(ms)));
  return h >= cfg.workStart && h < cfg.workEnd;
}
