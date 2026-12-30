import { migrate, type Db } from '@fir/core';
import type { CandidateStatus, Stats } from './types.js';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS hr_candidates (
  source TEXT NOT NULL, application_id TEXT NOT NULL, from_name TEXT NOT NULL, contact TEXT NOT NULL,
  status TEXT NOT NULL, score INTEGER NOT NULL DEFAULT 0, received_at INTEGER NOT NULL, decided_at INTEGER,
  flagged INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (source, application_id)
);
`;

export interface CandidateRow {
  source: string; application_id: string; from_name: string; contact: string; status: CandidateStatus;
  score: number; received_at: number; decided_at: number | null; flagged: number;
}

/** Stores ids, names, contacts, a score and a status. The application text is never stored. */
export class CandidateStore {
  constructor(private readonly db: Db) {
    migrate(db, SCHEMA);
  }
  has(source: string, id: string): boolean {
    return Boolean(this.db.prepare('SELECT 1 FROM hr_candidates WHERE source = ? AND application_id = ?').get(source, id));
  }
  add(r: { source: string; id: string; from: string; contact: string; status: CandidateStatus; score: number; receivedAt: number }): void {
    this.db.prepare('INSERT INTO hr_candidates (source, application_id, from_name, contact, status, score, received_at) VALUES (?,?,?,?,?,?,?)')
      .run(r.source, r.id, r.from, r.contact, r.status, r.score, r.receivedAt);
  }
  get(source: string, id: string): CandidateRow | undefined {
    return this.db.prepare('SELECT * FROM hr_candidates WHERE source = ? AND application_id = ?').get(source, id) as CandidateRow | undefined;
  }
  setStatus(source: string, id: string, status: CandidateStatus, at: number): void {
    this.db.prepare('UPDATE hr_candidates SET status = ?, decided_at = ? WHERE source = ? AND application_id = ?').run(status, at, source, id);
  }
  /** Waiting for the owner: cards not decided yet. */
  waiting(): CandidateRow[] {
    return this.db.prepare("SELECT * FROM hr_candidates WHERE status = 'new' ORDER BY received_at").all() as CandidateRow[];
  }
  flag(source: string, id: string): void {
    this.db.prepare('UPDATE hr_candidates SET flagged = 1 WHERE source = ? AND application_id = ?').run(source, id);
  }
  stats(now: number, slaMs: number): Stats {
    const all = this.db.prepare('SELECT status, received_at FROM hr_candidates').all() as { status: CandidateStatus; received_at: number }[];
    const waiting = all.filter((r) => r.status === 'new');
    const count = (s: CandidateStatus): number => all.filter((r) => r.status === s).length;
    return {
      received: all.length, invited: count('invited'), declined: count('declined'), escalated: count('escalated'),
      waiting: waiting.length, slowWaiting: waiting.filter((r) => now - r.received_at > slaMs).length,
    };
  }
}
