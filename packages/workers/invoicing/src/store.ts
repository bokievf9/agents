import { migrate, type Db } from '@fir/core';
import type { DocKind, DocStatus, Stats } from './types.js';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS iv_docs (
  source TEXT NOT NULL, deal_id TEXT NOT NULL, number TEXT NOT NULL UNIQUE, kind TEXT NOT NULL,
  client TEXT NOT NULL, contact TEXT NOT NULL, total REAL NOT NULL, status TEXT NOT NULL,
  issued_at INTEGER NOT NULL, due_at INTEGER NOT NULL, sent_at INTEGER, paid_at INTEGER,
  reminders INTEGER NOT NULL DEFAULT 0, last_reminder_at INTEGER,
  PRIMARY KEY (source, deal_id)
);
`;

export interface DocRow {
  source: string; deal_id: string; number: string; kind: DocKind; client: string; contact: string; total: number;
  status: DocStatus; issued_at: number; due_at: number; sent_at: number | null; paid_at: number | null;
  reminders: number; last_reminder_at: number | null;
}

export class DocStore {
  constructor(private readonly db: Db) {
    migrate(db, SCHEMA);
  }

  has(source: string, dealId: string): boolean {
    return Boolean(this.db.prepare('SELECT 1 FROM iv_docs WHERE source = ? AND deal_id = ?').get(source, dealId));
  }

  /** Next number of the year, e.g. INV-2026-0003. */
  nextNumber(prefix: string, year: number): string {
    const like = `${prefix}-${year}-%`;
    const n = (this.db.prepare('SELECT COUNT(*) AS n FROM iv_docs WHERE number LIKE ?').get(like) as { n: number }).n;
    return `${prefix}-${year}-${String(n + 1).padStart(4, '0')}`;
  }

  add(r: { source: string; dealId: string; number: string; kind: DocKind; client: string; contact: string; total: number; issuedAt: number; dueAt: number }): void {
    this.db.prepare("INSERT INTO iv_docs (source, deal_id, number, kind, client, contact, total, status, issued_at, due_at) VALUES (?,?,?,?,?,?,?,'draft',?,?)")
      .run(r.source, r.dealId, r.number, r.kind, r.client, r.contact, r.total, r.issuedAt, r.dueAt);
  }

  byNumber(number: string): DocRow | undefined {
    return this.db.prepare('SELECT * FROM iv_docs WHERE number = ?').get(number) as DocRow | undefined;
  }

  mark(number: string, status: DocStatus, at: number): void {
    const col = status === 'sent' ? 'sent_at' : status === 'paid' ? 'paid_at' : null;
    if (col) this.db.prepare(`UPDATE iv_docs SET status = ?, ${col} = ? WHERE number = ?`).run(status, at, number);
    else this.db.prepare('UPDATE iv_docs SET status = ? WHERE number = ?').run(status, number);
  }

  /** Sent invoices past their date whose next reminder is due. */
  overdue(now: number): DocRow[] {
    return this.db.prepare("SELECT * FROM iv_docs WHERE kind = 'invoice' AND status = 'sent' AND due_at < ? ORDER BY due_at").all(now) as DocRow[];
  }

  remind(number: string, at: number): void {
    this.db.prepare('UPDATE iv_docs SET reminders = reminders + 1, last_reminder_at = ? WHERE number = ?').run(at, number);
  }

  stats(now: number): Stats {
    const all = this.db.prepare('SELECT status, kind, total, due_at FROM iv_docs').all() as { status: DocStatus; kind: DocKind; total: number; due_at: number }[];
    const open = all.filter((r) => r.kind === 'invoice' && r.status === 'sent');
    return {
      issued: all.length,
      sent: all.filter((r) => r.status === 'sent' || r.status === 'paid').length,
      paid: all.filter((r) => r.status === 'paid').length,
      overdue: open.filter((r) => r.due_at < now).length,
      unpaidTotal: open.reduce((a, r) => a + r.total, 0),
    };
  }
}
