import { migrate, type Db } from '@fir/core';
import type { PriceStatus, QuestionStatus, Stats } from './types.js';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS ms_questions (
  channel TEXT NOT NULL, question_id TEXT NOT NULL, sku TEXT NOT NULL, status TEXT NOT NULL,
  received_at INTEGER NOT NULL, decided_at INTEGER, flagged INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (channel, question_id)
);
CREATE TABLE IF NOT EXISTS ms_prices (
  id INTEGER PRIMARY KEY AUTOINCREMENT, sku TEXT NOT NULL, price REAL NOT NULL, status TEXT NOT NULL, at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS ms_stock (sku TEXT PRIMARY KEY, stock INTEGER NOT NULL, alerted INTEGER NOT NULL DEFAULT 0);
`;

export interface QuestionRow { channel: string; question_id: string; sku: string; status: QuestionStatus; received_at: number; decided_at: number | null; flagged: number }

/** Stores ids, sku, status and counters. Buyer names and question texts are never stored. */
export class SellerStore {
  constructor(private readonly db: Db) {
    migrate(db, SCHEMA);
  }
  hasQuestion(channel: string, id: string): boolean {
    return Boolean(this.db.prepare('SELECT 1 FROM ms_questions WHERE channel = ? AND question_id = ?').get(channel, id));
  }
  addQuestion(channel: string, id: string, sku: string, status: QuestionStatus, at: number): void {
    this.db.prepare('INSERT INTO ms_questions (channel, question_id, sku, status, received_at) VALUES (?,?,?,?,?)').run(channel, id, sku, status, at);
  }
  getQuestion(channel: string, id: string): QuestionRow | undefined {
    return this.db.prepare('SELECT * FROM ms_questions WHERE channel = ? AND question_id = ?').get(channel, id) as QuestionRow | undefined;
  }
  setQuestionStatus(channel: string, id: string, status: QuestionStatus, at: number): void {
    this.db.prepare('UPDATE ms_questions SET status = ?, decided_at = ? WHERE channel = ? AND question_id = ?').run(status, at, channel, id);
  }
  waiting(): QuestionRow[] {
    return this.db.prepare("SELECT * FROM ms_questions WHERE status = 'new' ORDER BY received_at").all() as QuestionRow[];
  }
  flag(channel: string, id: string): void {
    this.db.prepare('UPDATE ms_questions SET flagged = 1 WHERE channel = ? AND question_id = ?').run(channel, id);
  }
  addPrice(sku: string, price: number, at: number): number {
    return Number(this.db.prepare("INSERT INTO ms_prices (sku, price, status, at) VALUES (?,?,'proposed',?)").run(sku, price, at).lastInsertRowid);
  }
  hasOpenPrice(sku: string): boolean {
    return Boolean(this.db.prepare("SELECT 1 FROM ms_prices WHERE sku = ? AND status = 'proposed'").get(sku));
  }
  setPriceStatus(id: number, status: PriceStatus): void {
    this.db.prepare('UPDATE ms_prices SET status = ? WHERE id = ?').run(status, id);
  }
  priceStatus(id: number): PriceStatus | undefined {
    return (this.db.prepare('SELECT status FROM ms_prices WHERE id = ?').get(id) as { status: PriceStatus } | undefined)?.status;
  }
  /** One alert per sku while it stays low; the flag resets when the stock rises again. */
  stockState(sku: string): { stock: number; alerted: number } | undefined {
    return this.db.prepare('SELECT stock, alerted FROM ms_stock WHERE sku = ?').get(sku) as { stock: number; alerted: number } | undefined;
  }
  saveStock(sku: string, stock: number, alerted: boolean): void {
    this.db.prepare('INSERT INTO ms_stock (sku, stock, alerted) VALUES (?,?,?) ON CONFLICT(sku) DO UPDATE SET stock = excluded.stock, alerted = excluded.alerted').run(sku, stock, alerted ? 1 : 0);
  }
  stats(now: number, slaMs: number, lowStock: number): Stats {
    const q = this.db.prepare('SELECT status, received_at FROM ms_questions').all() as { status: QuestionStatus; received_at: number }[];
    const waiting = q.filter((r) => r.status === 'new');
    const p = this.db.prepare('SELECT status FROM ms_prices').all() as { status: PriceStatus }[];
    const s = this.db.prepare('SELECT stock FROM ms_stock').all() as { stock: number }[];
    return {
      questions: q.length, answered: q.filter((r) => r.status === 'answered').length, escalated: q.filter((r) => r.status === 'escalated').length,
      waiting: waiting.length, slowWaiting: waiting.filter((r) => now - r.received_at > slaMs).length,
      priceProposed: p.filter((r) => r.status === 'proposed').length, priceApplied: p.filter((r) => r.status === 'applied').length,
      lowStock: s.filter((r) => r.stock < lowStock || r.stock === 0).length,
    };
  }
}
