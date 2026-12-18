import { migrate, type Db } from '@fir/core';
import type { Lot, PortalId } from './types.js';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS tr_lots (
  source TEXT NOT NULL, external_id TEXT NOT NULL, title TEXT NOT NULL, buyer TEXT NOT NULL, region TEXT NOT NULL,
  budget REAL, currency TEXT NOT NULL, deadline INTEGER, description TEXT NOT NULL, at INTEGER NOT NULL, url TEXT,
  seen_at INTEGER NOT NULL, score INTEGER NOT NULL DEFAULT 0, strong INTEGER NOT NULL DEFAULT 0,
  drafted INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (source, external_id)
);
CREATE INDEX IF NOT EXISTS tr_lots_seen ON tr_lots (seen_at);
CREATE TABLE IF NOT EXISTS tr_state (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`;

export interface StoredLot extends Lot {
  score: number;
  strong: boolean;
  drafted: boolean;
  seenAt: number;
}

interface Row { source: PortalId; external_id: string; title: string; buyer: string; region: string; budget: number | null; currency: string; deadline: number | null; description: string; at: number; url: string | null; seen_at: number; score: number; strong: number; drafted: number }
const fromRow = (r: Row): StoredLot => ({
  source: r.source, externalId: r.external_id, title: r.title, buyer: r.buyer, region: r.region, budget: r.budget, currency: r.currency,
  deadline: r.deadline, description: r.description, at: r.at, ...(r.url ? { url: r.url } : {}),
  score: r.score, strong: !!r.strong, drafted: !!r.drafted, seenAt: r.seen_at,
});

export class TenderStore {
  constructor(private readonly db: Db) {
    migrate(db, SCHEMA);
  }

  /** true when the lot is new (not seen before). */
  insert(l: Lot, score: number, strong: boolean, now: number): boolean {
    const res = this.db
      .prepare('INSERT OR IGNORE INTO tr_lots (source, external_id, title, buyer, region, budget, currency, deadline, description, at, url, seen_at, score, strong) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
      .run(l.source, l.externalId, l.title, l.buyer, l.region, l.budget, l.currency, l.deadline, l.description, l.at, l.url ?? null, now, score, strong ? 1 : 0);
    return res.changes > 0;
  }

  get(source: PortalId, externalId: string): StoredLot | null {
    const r = this.db.prepare('SELECT * FROM tr_lots WHERE source = ? AND external_id = ?').get(source, externalId) as Row | undefined;
    return r ? fromRow(r) : null;
  }

  markDrafted(source: PortalId, externalId: string): void {
    this.db.prepare('UPDATE tr_lots SET drafted = 1 WHERE source = ? AND external_id = ?').run(source, externalId);
  }

  seenSince(ms: number): StoredLot[] {
    return (this.db.prepare('SELECT * FROM tr_lots WHERE seen_at >= ? ORDER BY score DESC, at DESC').all(ms) as Row[]).map(fromRow);
  }

  getState(key: string): string | null {
    return (this.db.prepare('SELECT value FROM tr_state WHERE key = ?').get(key) as { value: string } | undefined)?.value ?? null;
  }
  setState(key: string, value: string): void {
    this.db.prepare('INSERT INTO tr_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
  }
}
