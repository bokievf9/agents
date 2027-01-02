import { migrate, type Db } from '@fir/core';
import type { OrderStatus, Stats } from './types.js';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS sr_orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT, supplier_id TEXT NOT NULL, skus TEXT NOT NULL, status TEXT NOT NULL,
  at INTEGER NOT NULL, flagged INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS sr_stock (sku TEXT PRIMARY KEY, stock INTEGER NOT NULL, sold INTEGER NOT NULL, low INTEGER NOT NULL);
`;

export interface OrderRow { id: number; supplier_id: string; skus: string; status: OrderStatus; at: number; flagged: number }

/** Stores supplier ids, sku, status and counters. Supplier texts are never stored. */
export class ReorderStore {
  constructor(private readonly db: Db) {
    migrate(db, SCHEMA);
  }
  addOrder(supplierId: string, skus: string[], at: number): number {
    return Number(this.db.prepare("INSERT INTO sr_orders (supplier_id, skus, status, at) VALUES (?,?, 'proposed', ?)").run(supplierId, skus.join(','), at).lastInsertRowid);
  }
  getOrder(id: number): OrderRow | undefined {
    return this.db.prepare('SELECT * FROM sr_orders WHERE id = ?').get(id) as OrderRow | undefined;
  }
  setStatus(id: number, status: OrderStatus): void {
    this.db.prepare('UPDATE sr_orders SET status = ? WHERE id = ?').run(status, id);
  }
  /** Skus with a request that is still open and younger than the re-propose window. */
  openSkus(now: number, windowMs: number): Set<string> {
    const rows = this.db.prepare("SELECT skus FROM sr_orders WHERE status = 'proposed' AND at > ?").all(now - windowMs) as { skus: string }[];
    return new Set(rows.flatMap((r) => r.skus.split(',')));
  }
  waiting(): OrderRow[] {
    return this.db.prepare("SELECT * FROM sr_orders WHERE status = 'proposed' ORDER BY at").all() as OrderRow[];
  }
  flag(id: number): void {
    this.db.prepare('UPDATE sr_orders SET flagged = 1 WHERE id = ?').run(id);
  }
  saveStock(sku: string, stock: number, sold: number, low: boolean): void {
    this.db.prepare('INSERT INTO sr_stock (sku, stock, sold, low) VALUES (?,?,?,?) ON CONFLICT(sku) DO UPDATE SET stock = excluded.stock, sold = excluded.sold, low = excluded.low').run(sku, stock, sold, low ? 1 : 0);
  }
  isLow(sku: string): boolean {
    return (this.db.prepare('SELECT low FROM sr_stock WHERE sku = ?').get(sku) as { low: number } | undefined)?.low === 1;
  }
  stats(): Stats {
    const s = this.db.prepare('SELECT low FROM sr_stock').all() as { low: number }[];
    const o = this.db.prepare('SELECT status FROM sr_orders').all() as { status: OrderStatus }[];
    const n = (st: OrderStatus) => o.filter((r) => r.status === st).length;
    return { tracked: s.length, lowCover: s.filter((r) => r.low === 1).length, proposed: o.length, sent: n('sent'), rejected: n('rejected'), waiting: n('proposed') };
  }
}
