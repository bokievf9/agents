import { migrate, type Db } from '@fir/core';
import type { InquiryStatus, Route, Stats } from './types.js';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS sp_inquiries (
  source TEXT NOT NULL, inquiry_id TEXT NOT NULL, from_name TEXT NOT NULL, contact TEXT NOT NULL,
  route TEXT NOT NULL, status TEXT NOT NULL, received_at INTEGER NOT NULL, answered_at INTEGER,
  flagged INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (source, inquiry_id)
);
`;

export interface InquiryRow {
  source: string; inquiry_id: string; from_name: string; contact: string; route: Route; status: InquiryStatus;
  received_at: number; answered_at: number | null; flagged: number;
}

export class InquiryStore {
  constructor(private readonly db: Db) {
    migrate(db, SCHEMA);
  }
  has(source: string, id: string): boolean {
    return Boolean(this.db.prepare('SELECT 1 FROM sp_inquiries WHERE source = ? AND inquiry_id = ?').get(source, id));
  }
  add(r: { source: string; id: string; from: string; contact: string; route: Route; status: InquiryStatus; receivedAt: number }): void {
    this.db.prepare('INSERT INTO sp_inquiries (source, inquiry_id, from_name, contact, route, status, received_at) VALUES (?,?,?,?,?,?,?)')
      .run(r.source, r.id, r.from, r.contact, r.route, r.status, r.receivedAt);
  }
  get(source: string, id: string): InquiryRow | undefined {
    return this.db.prepare('SELECT * FROM sp_inquiries WHERE source = ? AND inquiry_id = ?').get(source, id) as InquiryRow | undefined;
  }
  markAnswered(source: string, id: string, at: number): void {
    this.db.prepare("UPDATE sp_inquiries SET status = 'answered', answered_at = ? WHERE source = ? AND inquiry_id = ?").run(at, source, id);
  }
  close(source: string, id: string): void {
    this.db.prepare("UPDATE sp_inquiries SET status = 'closed' WHERE source = ? AND inquiry_id = ?").run(source, id);
  }
  /** Not answered yet: new drafts waiting for the owner and escalated ones. */
  open(): InquiryRow[] {
    return this.db.prepare("SELECT * FROM sp_inquiries WHERE status IN ('new','escalated') ORDER BY received_at").all() as InquiryRow[];
  }
  flag(source: string, id: string): void {
    this.db.prepare('UPDATE sp_inquiries SET flagged = 1 WHERE source = ? AND inquiry_id = ?').run(source, id);
  }
  stats(now: number, slaMs: number): Stats {
    const all = this.db.prepare('SELECT status, received_at FROM sp_inquiries').all() as { status: InquiryStatus; received_at: number }[];
    const open = all.filter((r) => r.status === 'new' || r.status === 'escalated');
    return {
      received: all.length,
      answered: all.filter((r) => r.status === 'answered').length,
      escalated: all.filter((r) => r.status === 'escalated').length,
      open: open.length,
      slowOpen: open.filter((r) => now - r.received_at > slaMs).length,
    };
  }
}
