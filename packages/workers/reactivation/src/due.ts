import type { ReactivationConfig } from './config.js';
import type { Client } from './types.js';

const DAY = 24 * 3600 * 1000;
const norm = (s: string): string => s.toLowerCase().replace(/ё/g, 'е');

export interface Due {
  intervalDays: number;
  overdueDays: number;
  /** Silent far longer than usual: the text is softer. */
  lapsed: boolean;
}

/** Interval for the client's last service: first matching rule, else the default. */
export function intervalFor(c: Pick<Client, 'service'>, cfg: Pick<ReactivationConfig, 'rules' | 'defaultIntervalDays'>): number {
  const s = norm(c.service);
  return cfg.rules.find((r) => s.includes(norm(r.match)))?.days ?? cfg.defaultIntervalDays;
}

/** Rules only, no model: due when the interval since the last visit has passed. Opted out or never visited is never due. */
export function dueFor(c: Client, cfg: Pick<ReactivationConfig, 'rules' | 'defaultIntervalDays' | 'lapsedAfterIntervals'>, now: number): Due | null {
  if (c.optedOut || c.lastVisit === null) return null;
  const intervalDays = intervalFor(c, cfg);
  const overdueDays = Math.floor((now - c.lastVisit) / DAY) - intervalDays;
  if (overdueDays < 0) return null;
  return { intervalDays, overdueDays, lapsed: (now - c.lastVisit) / DAY > intervalDays * cfg.lapsedAfterIntervals };
}
