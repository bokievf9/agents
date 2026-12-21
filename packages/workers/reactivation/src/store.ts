import { migrate, type Db } from '@fir/core';
import type { ChannelId, Client } from './types.js';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS ra_clients (
  external_id TEXT PRIMARY KEY, name TEXT NOT NULL, contact TEXT NOT NULL, channel TEXT NOT NULL, last_visit INTEGER,
  service TEXT NOT NULL, visits INTEGER NOT NULL DEFAULT 0, opted_out INTEGER NOT NULL DEFAULT 0,
  last_proposed INTEGER, last_sent INTEGER, returned_at INTEGER
);
CREATE TABLE IF NOT EXISTS ra_state (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`;

export interface StoredClient extends Client {
  lastProposed: number | null;
  lastSent: number | null;
  returnedAt: number | null;
}

interface Row { external_id: string; name: string; contact: string; channel: ChannelId; last_visit: number | null; service: string; visits: number; opted_out: number; last_proposed: number | null; last_sent: number | null; returned_at: number | null }
const fromRow = (r: Row): StoredClient => ({
  externalId: r.external_id, name: r.name, contact: r.contact, channel: r.channel, lastVisit: r.last_visit, service: r.service,
  visits: r.visits, optedOut: !!r.opted_out, lastProposed: r.last_proposed, lastSent: r.last_sent, returnedAt: r.returned_at,
});

export class ClientStore {
  constructor(private readonly db: Db) {
    migrate(db, SCHEMA);
  }

  /** Adds or refreshes a client from the source; reminder history is kept. A new opt-out is never lifted by a source. */
  upsert(c: Client): 'added' | 'updated' {
    const had = this.get(c.externalId);
    this.db
      .prepare(`INSERT INTO ra_clients (external_id, name, contact, channel, last_visit, service, visits, opted_out) VALUES (?,?,?,?,?,?,?,?)
        ON CONFLICT(external_id) DO UPDATE SET name = excluded.name, contact = excluded.contact, channel = excluded.channel,
        last_visit = excluded.last_visit, service = excluded.service, visits = excluded.visits, opted_out = MAX(opted_out, excluded.opted_out)`)
      .run(c.externalId, c.name, c.contact, c.channel, c.lastVisit, c.service, c.visits, c.optedOut ? 1 : 0);
    return had ? 'updated' : 'added';
  }

  get(id: string): StoredClient | null {
    const r = this.db.prepare('SELECT * FROM ra_clients WHERE external_id = ?').get(id) as Row | undefined;
    return r ? fromRow(r) : null;
  }

  all(): StoredClient[] {
    return (this.db.prepare('SELECT * FROM ra_clients ORDER BY last_visit ASC').all() as Row[]).map(fromRow);
  }

  markProposed(id: string, at: number): void {
    this.db.prepare('UPDATE ra_clients SET last_proposed = ? WHERE external_id = ?').run(at, id);
  }
  markSent(id: string, at: number): void {
    this.db.prepare('UPDATE ra_clients SET last_sent = ? WHERE external_id = ?').run(at, id);
  }
  optOut(id: string): void {
    this.db.prepare('UPDATE ra_clients SET opted_out = 1 WHERE external_id = ?').run(id);
  }
  markReturned(id: string, visitAt: number): void {
    this.db.prepare('UPDATE ra_clients SET last_visit = ?, visits = visits + 1, returned_at = ? WHERE external_id = ?').run(visitAt, visitAt, id);
  }

  getState(key: string): string | null {
    return (this.db.prepare('SELECT value FROM ra_state WHERE key = ?').get(key) as { value: string } | undefined)?.value ?? null;
  }
  setState(key: string, value: string): void {
    this.db.prepare('INSERT INTO ra_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
  }
}
