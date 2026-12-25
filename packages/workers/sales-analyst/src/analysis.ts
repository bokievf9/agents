import type { Ranked, PeriodReport, Sale, Totals } from './types.js';

const DAY_MS = 24 * 3600 * 1000;

const round = (n: number): number => Math.round(n);

export function totals(sales: Sale[]): Totals {
  const won = sales.filter((s) => s.status === 'won');
  const lost = sales.filter((s) => s.status === 'lost').length;
  const open = sales.filter((s) => s.status === 'open').length;
  const revenue = won.reduce((a, s) => a + s.amount, 0);
  const closed = won.length + lost;
  return { revenue, deals: won.length, lost, open, avgCheck: won.length ? round(revenue / won.length) : 0, winRate: closed ? round((won.length / closed) * 100) : null };
}

/** Revenue of won deals grouped by a key, biggest first, ties by name so the order is stable. */
export function rank(sales: Sale[], key: (s: Sale) => string): Ranked[] {
  const map = new Map<string, Ranked>();
  for (const s of sales) {
    if (s.status !== 'won') continue;
    const name = key(s).trim() || '—';
    const r = map.get(name) ?? { name, revenue: 0, deals: 0 };
    r.revenue += s.amount;
    r.deals += 1;
    map.set(name, r);
  }
  return [...map.values()].sort((a, b) => b.revenue - a.revenue || a.name.localeCompare(b.name));
}

export interface AnalysisOpts { dropAlertPct: number; concentrationPct: number }

/** Compares the window [to - days, to) with the window before it. Every figure and every flag is code, never a model guess. */
export function analyse(sales: Sale[], to: number, days: number, opts: AnalysisOpts): PeriodReport {
  const from = to - days * DAY_MS;
  const prevFrom = from - days * DAY_MS;
  const cur = sales.filter((s) => s.at >= from && s.at < to);
  const prev = sales.filter((s) => s.at >= prevFrom && s.at < from);
  const current = totals(cur);
  const previous = totals(prev);
  const revenueChangePct = previous.revenue > 0 ? round(((current.revenue - previous.revenue) / previous.revenue) * 100) : null;
  const products = rank(cur, (s) => s.product);
  const managers = rank(cur, (s) => s.manager);
  const channels = rank(cur, (s) => s.channel);
  const topProductShare = current.revenue > 0 && products[0] ? round((products[0].revenue / current.revenue) * 100) : null;
  const flags: string[] = [];
  if (revenueChangePct !== null && revenueChangePct <= -opts.dropAlertPct) flags.push('drop');
  if (topProductShare !== null && products.length > 1 && topProductShare >= opts.concentrationPct) flags.push('product_dependency');
  const topChannelShare = current.revenue > 0 && channels[0] ? round((channels[0].revenue / current.revenue) * 100) : null;
  if (topChannelShare !== null && channels.length > 1 && topChannelShare >= opts.concentrationPct) flags.push('channel_dependency');
  if (previous.winRate !== null && current.winRate !== null && previous.winRate - current.winRate >= 15) flags.push('winrate_down');
  return { current, previous, revenueChangePct, products, managers, channels, topProductShare, flags };
}

/** Open deals older than `stuckDays` at `now`, oldest first. */
export function stuckDeals(sales: Sale[], now: number, stuckDays: number): Sale[] {
  return sales.filter((s) => s.status === 'open' && now - s.at >= stuckDays * DAY_MS).sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
}
