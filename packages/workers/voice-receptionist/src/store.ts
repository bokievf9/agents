import { migrate, type Db } from '@fir/core';
import type { CallStatus, Intent, Stats } from './types.js';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS vr_calls (
  channel TEXT NOT NULL, call_id TEXT NOT NULL, intent TEXT NOT NULL, status TEXT NOT NULL,
  received_at INTEGER NOT NULL, decided_at INTEGER, flagged INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (channel, call_id)
);
`;

export interface CallRow { channel: string; call_id: string; intent: Intent; status: CallStatus; received_at: number; decided_at: number | null; flagged: number }

/** Stores ids, intent, status and counters. Names, phones and transcripts are never stored. */
export class VoiceStore {
  constructor(private readonly db: Db) {
    migrate(db, SCHEMA);
  }
  has(channel: string, id: string): boolean {
    return Boolean(this.db.prepare('SELECT 1 FROM vr_calls WHERE channel = ? AND call_id = ?').get(channel, id));
  }
  add(channel: string, id: string, intent: Intent, status: CallStatus, at: number): void {
    this.db.prepare('INSERT INTO vr_calls (channel, call_id, intent, status, received_at) VALUES (?,?,?,?,?)').run(channel, id, intent, status, at);
  }
  get(channel: string, id: string): CallRow | undefined {
    return this.db.prepare('SELECT * FROM vr_calls WHERE channel = ? AND call_id = ?').get(channel, id) as CallRow | undefined;
  }
  setStatus(channel: string, id: string, status: CallStatus, at: number): void {
    this.db.prepare('UPDATE vr_calls SET status = ?, decided_at = ? WHERE channel = ? AND call_id = ?').run(status, at, channel, id);
  }
  waiting(): CallRow[] {
    return this.db.prepare("SELECT * FROM vr_calls WHERE status = 'new' ORDER BY received_at").all() as CallRow[];
  }
  flag(channel: string, id: string): void {
    this.db.prepare('UPDATE vr_calls SET flagged = 1 WHERE channel = ? AND call_id = ?').run(channel, id);
  }
  stats(now: number, slaMs: number): Stats {
    const r = this.db.prepare('SELECT intent, status, received_at FROM vr_calls').all() as { intent: Intent; status: CallStatus; received_at: number }[];
    const waiting = r.filter((x) => x.status === 'new');
    return {
      calls: r.length, followed: r.filter((x) => x.status === 'followed').length, escalated: r.filter((x) => x.status === 'escalated').length,
      waiting: waiting.length, slowWaiting: waiting.filter((x) => now - x.received_at > slaMs).length,
      booking: r.filter((x) => x.intent === 'booking').length, question: r.filter((x) => x.intent === 'question').length, callback: r.filter((x) => x.intent === 'callback').length,
    };
  }
}
