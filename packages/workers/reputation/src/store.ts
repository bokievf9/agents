import { migrate, type Db } from '@fir/core';
import type { Review, SourceId } from './types.js';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS rp_reviews (
  source TEXT NOT NULL, external_id TEXT NOT NULL, author TEXT NOT NULL, rating INTEGER NOT NULL, text TEXT NOT NULL,
  at INTEGER NOT NULL, url TEXT, seen_at INTEGER NOT NULL, negative INTEGER NOT NULL DEFAULT 0,
  replied INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (source, external_id)
);
CREATE INDEX IF NOT EXISTS rp_reviews_at ON rp_reviews (at);
CREATE TABLE IF NOT EXISTS rp_requests (id INTEGER PRIMARY KEY AUTOINCREMENT, contact TEXT NOT NULL, sent_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS rp_state (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`;

export interface StoredReview extends Review {
  negative: boolean;
  replied: boolean;
}

interface Row { source: SourceId; external_id: string; author: string; rating: number; text: string; at: number; url: string | null; negative: number; replied: number }
const fromRow = (r: Row): StoredReview => ({
  source: r.source, externalId: r.external_id, author: r.author, rating: r.rating, text: r.text, at: r.at,
  ...(r.url ? { url: r.url } : {}), negative: !!r.negative, replied: !!r.replied,
});

export class ReputationStore {
  constructor(private readonly db: Db) {
    migrate(db, SCHEMA);
  }

  /** true when the review is new (not seen before). */
  insert(r: Review, negative: boolean, now: number): boolean {
    const res = this.db
      .prepare('INSERT OR IGNORE INTO rp_reviews (source, external_id, author, rating, text, at, url, seen_at, negative) VALUES (?,?,?,?,?,?,?,?,?)')
      .run(r.source, r.externalId, r.author, r.rating, r.text, r.at, r.url ?? null, now, negative ? 1 : 0);
    return res.changes > 0;
  }

  markReplied(source: SourceId, externalId: string): void {
    this.db.prepare('UPDATE rp_reviews SET replied = 1 WHERE source = ? AND external_id = ?').run(source, externalId);
  }

  since(ms: number): StoredReview[] {
    return (this.db.prepare('SELECT * FROM rp_reviews WHERE at >= ? ORDER BY at').all(ms) as Row[]).map(fromRow);
  }

  unrepliedCount(): number {
    return (this.db.prepare('SELECT COUNT(*) AS n FROM rp_reviews WHERE replied = 0').get() as { n: number }).n;
  }

  noteRequest(contact: string, now: number): void {
    this.db.prepare('INSERT INTO rp_requests (contact, sent_at) VALUES (?, ?)').run(contact, now);
  }

  /** Review requests sent since `ms`, and whether this contact was already asked in the last `cooldownMs`. */
  requestsSince(ms: number): number {
    return (this.db.prepare('SELECT COUNT(*) AS n FROM rp_requests WHERE sent_at >= ?').get(ms) as { n: number }).n;
  }
  askedRecently(contact: string, sinceMs: number): boolean {
    return !!this.db.prepare('SELECT 1 FROM rp_requests WHERE contact = ? AND sent_at >= ?').get(contact, sinceMs);
  }

  getState(key: string): string | null {
    return (this.db.prepare('SELECT value FROM rp_state WHERE key = ?').get(key) as { value: string } | undefined)?.value ?? null;
  }
  setState(key: string, value: string): void {
    this.db.prepare('INSERT INTO rp_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
  }
}
