import { migrate, type Db } from '@fir/core';
import type { Sale, SaleStatus } from './types.js';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS sa_sales (
  source TEXT NOT NULL, id TEXT NOT NULL, at INTEGER NOT NULL, amount INTEGER NOT NULL, product TEXT NOT NULL,
  manager TEXT NOT NULL, channel TEXT NOT NULL, status TEXT NOT NULL,
  PRIMARY KEY (source, id)
);
CREATE TABLE IF NOT EXISTS sa_alerts (key TEXT PRIMARY KEY, at INTEGER NOT NULL);
`;

interface Row { id: string; at: number; amount: number; product: string; manager: string; channel: string; status: SaleStatus }

export class SalesStore {
  constructor(private readonly db: Db) {
    migrate(db, SCHEMA);
  }

  /** Inserts a deal or updates it when its status, amount or date changed. Returns 'new', 'changed' or 'same'. */
  upsert(source: string, s: Sale): 'new' | 'changed' | 'same' {
    const old = this.db.prepare('SELECT * FROM sa_sales WHERE source = ? AND id = ?').get(source, s.id) as Row | undefined;
    if (!old) {
      this.db.prepare('INSERT INTO sa_sales (source, id, at, amount, product, manager, channel, status) VALUES (?,?,?,?,?,?,?,?)')
        .run(source, s.id, s.at, s.amount, s.product, s.manager, s.channel, s.status);
      return 'new';
    }
    if (old.at === s.at && old.amount === s.amount && old.status === s.status && old.product === s.product && old.manager === s.manager && old.channel === s.channel) return 'same';
    this.db.prepare('UPDATE sa_sales SET at = ?, amount = ?, product = ?, manager = ?, channel = ?, status = ? WHERE source = ? AND id = ?')
      .run(s.at, s.amount, s.product, s.manager, s.channel, s.status, source, s.id);
    return 'changed';
  }

  all(): Sale[] {
    return (this.db.prepare('SELECT * FROM sa_sales ORDER BY at, id').all() as Row[]).map((r) => ({ ...r }));
  }

  /** One alert per key (for example a flag in a given week) so the owner is not told twice. */
  alertedRecently(key: string, since: number): boolean {
    return !!this.db.prepare('SELECT 1 FROM sa_alerts WHERE key = ? AND at >= ?').get(key, since);
  }
  markAlerted(key: string, at: number): void {
    this.db.prepare('INSERT INTO sa_alerts (key, at) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET at = excluded.at').run(key, at);
  }
}
