import { migrate, type Db } from '@fir/core';
import { contactKey } from './score.js';
import type { CandStatus, Candidate, ContactChannel, Stats } from './types.js';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS cs_cands (
  source TEXT NOT NULL, id TEXT NOT NULL, name TEXT NOT NULL, category TEXT NOT NULL, city TEXT NOT NULL,
  channel TEXT NOT NULL, contact TEXT NOT NULL, ckey TEXT NOT NULL, note TEXT NOT NULL,
  score INTEGER NOT NULL, status TEXT NOT NULL, at INTEGER NOT NULL, listed_at INTEGER, sent_at INTEGER,
  PRIMARY KEY (source, id)
);
CREATE INDEX IF NOT EXISTS cs_cands_ckey ON cs_cands (ckey);
`;

export interface Row extends Candidate { source: string; ckey: string; score: number; status: CandStatus; at: number; listed_at: number | null; sent_at: number | null }

export class CandidateStore {
  constructor(private readonly db: Db) {
    migrate(db, SCHEMA);
  }

  /** 'new' is stored; 'same' is a repeat from the same source; 'duplicate' is the same contact already known from another entry. */
  add(source: string, c: Candidate, score: number, excluded: boolean, at: number): 'new' | 'same' | 'duplicate' {
    if (this.db.prepare('SELECT 1 FROM cs_cands WHERE source = ? AND id = ?').get(source, c.id)) return 'same';
    const ckey = contactKey(c.contact);
    if (ckey && this.db.prepare('SELECT 1 FROM cs_cands WHERE ckey = ?').get(ckey)) return 'duplicate';
    this.db.prepare('INSERT INTO cs_cands (source, id, name, category, city, channel, contact, ckey, note, score, status, at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
      .run(source, c.id, c.name, c.category, c.city, c.channel, c.contact, ckey, c.note, score, excluded ? 'excluded' : 'new', at);
    return 'new';
  }

  get(source: string, id: string): Row | undefined {
    return this.db.prepare('SELECT * FROM cs_cands WHERE source = ? AND id = ?').get(source, id) as Row | undefined;
  }

  /** Best new candidates first. */
  topNew(minScore: number, limit: number): Row[] {
    return this.db.prepare("SELECT * FROM cs_cands WHERE status = 'new' AND score >= ? ORDER BY score DESC, at, id LIMIT ?").all(minScore, limit) as Row[];
  }

  setStatus(source: string, id: string, status: CandStatus, sentAt?: number, listedAt?: number): void {
    this.db.prepare('UPDATE cs_cands SET status = ?, sent_at = COALESCE(?, sent_at), listed_at = COALESCE(?, listed_at) WHERE source = ? AND id = ?')
      .run(status, sentAt ?? null, listedAt ?? null, source, id);
  }

  listedSince(since: number): number {
    return (this.db.prepare('SELECT COUNT(*) AS n FROM cs_cands WHERE listed_at IS NOT NULL AND listed_at >= ?').get(since) as { n: number }).n;
  }

  /** Opt-out by contact: nobody who asked to be left alone is listed or written to again, whichever directory they come from. */
  optOut(contact: string): number {
    const key = contactKey(contact);
    if (!key) return 0;
    return this.db.prepare("UPDATE cs_cands SET status = 'optout' WHERE ckey = ?").run(key).changes;
  }

  sentSince(since: number): number {
    return (this.db.prepare("SELECT COUNT(*) AS n FROM cs_cands WHERE sent_at IS NOT NULL AND sent_at >= ?").get(since) as { n: number }).n;
  }

  stats(): Stats {
    const rows = this.db.prepare('SELECT status, COUNT(*) AS n FROM cs_cands GROUP BY status').all() as { status: CandStatus; n: number }[];
    const by = (s: CandStatus): number => rows.find((r) => r.status === s)?.n ?? 0;
    const found = rows.reduce((a, r) => a + r.n, 0);
    return { found, listed: by('listed'), sent: by('sent'), replied: by('replied'), optout: by('optout'), excluded: by('excluded') };
  }
}

export type { ContactChannel };
