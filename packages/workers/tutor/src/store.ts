import { migrate, type Db } from '@fir/core';
import type { Memory } from './fsrs.js';
import type { Card, ChannelId, Student } from './types.js';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS tu_cards (id TEXT PRIMARY KEY, deck TEXT NOT NULL, front TEXT NOT NULL, back TEXT NOT NULL, seq INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS tu_students (
  external_id TEXT PRIMARY KEY, name TEXT NOT NULL, contact TEXT NOT NULL, channel TEXT NOT NULL,
  opted_out INTEGER NOT NULL DEFAULT 0, last_proposed INTEGER, last_sent INTEGER
);
CREATE TABLE IF NOT EXISTS tu_memory (
  student_id TEXT NOT NULL, card_id TEXT NOT NULL, stability REAL NOT NULL, difficulty REAL NOT NULL,
  reps INTEGER NOT NULL, lapses INTEGER NOT NULL, due INTEGER NOT NULL, last_review INTEGER NOT NULL,
  PRIMARY KEY (student_id, card_id)
);
CREATE TABLE IF NOT EXISTS tu_answers (student_id TEXT NOT NULL, card_id TEXT NOT NULL, at INTEGER NOT NULL, grade INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS tu_answers_at ON tu_answers (at);
`;

export interface StoredStudent extends Student {
  lastProposed: number | null;
  lastSent: number | null;
}
export interface MemoryRow extends Memory {
  studentId: string;
  cardId: string;
  due: number;
  lastReview: number;
}

interface SRow { external_id: string; name: string; contact: string; channel: ChannelId; opted_out: number; last_proposed: number | null; last_sent: number | null }
interface MRow { student_id: string; card_id: string; stability: number; difficulty: number; reps: number; lapses: number; due: number; last_review: number }
const toStudent = (r: SRow): StoredStudent => ({ externalId: r.external_id, name: r.name, contact: r.contact, channel: r.channel, optedOut: !!r.opted_out, lastProposed: r.last_proposed, lastSent: r.last_sent });
const toMem = (r: MRow): MemoryRow => ({ studentId: r.student_id, cardId: r.card_id, stability: r.stability, difficulty: r.difficulty, reps: r.reps, lapses: r.lapses, due: r.due, lastReview: r.last_review });

export class TutorStore {
  constructor(private readonly db: Db) {
    migrate(db, SCHEMA);
  }

  /** Adds or refreshes a card; student progress on it is kept. */
  upsertCard(c: Card, seq: number): 'added' | 'updated' {
    const had = this.card(c.id);
    this.db.prepare(`INSERT INTO tu_cards (id, deck, front, back, seq) VALUES (?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET deck = excluded.deck, front = excluded.front, back = excluded.back`).run(c.id, c.deck, c.front, c.back, seq);
    return had ? 'updated' : 'added';
  }
  card(id: string): (Card & { seq: number }) | null {
    return (this.db.prepare('SELECT * FROM tu_cards WHERE id = ?').get(id) as (Card & { seq: number }) | undefined) ?? null;
  }
  cards(): (Card & { seq: number })[] {
    return this.db.prepare('SELECT * FROM tu_cards ORDER BY seq').all() as (Card & { seq: number })[];
  }
  cardCount(): number {
    return (this.db.prepare('SELECT COUNT(*) AS n FROM tu_cards').get() as { n: number }).n;
  }

  /** A source never lifts an opt-out. */
  upsertStudent(s: Student): 'added' | 'updated' {
    const had = this.student(s.externalId);
    this.db.prepare(`INSERT INTO tu_students (external_id, name, contact, channel, opted_out) VALUES (?,?,?,?,?)
      ON CONFLICT(external_id) DO UPDATE SET name = excluded.name, contact = excluded.contact, channel = excluded.channel, opted_out = MAX(opted_out, excluded.opted_out)`)
      .run(s.externalId, s.name, s.contact, s.channel, s.optedOut ? 1 : 0);
    return had ? 'updated' : 'added';
  }
  student(id: string): StoredStudent | null {
    const r = this.db.prepare('SELECT * FROM tu_students WHERE external_id = ?').get(id) as SRow | undefined;
    return r ? toStudent(r) : null;
  }
  students(): StoredStudent[] {
    return (this.db.prepare('SELECT * FROM tu_students ORDER BY name').all() as SRow[]).map(toStudent);
  }
  markProposed(id: string, at: number): void {
    this.db.prepare('UPDATE tu_students SET last_proposed = ? WHERE external_id = ?').run(at, id);
  }
  markSent(id: string, at: number): void {
    this.db.prepare('UPDATE tu_students SET last_sent = ? WHERE external_id = ?').run(at, id);
  }
  optOut(id: string): void {
    this.db.prepare('UPDATE tu_students SET opted_out = 1 WHERE external_id = ?').run(id);
  }

  memory(studentId: string, cardId: string): MemoryRow | null {
    const r = this.db.prepare('SELECT * FROM tu_memory WHERE student_id = ? AND card_id = ?').get(studentId, cardId) as MRow | undefined;
    return r ? toMem(r) : null;
  }
  memories(studentId: string): MemoryRow[] {
    return (this.db.prepare('SELECT * FROM tu_memory WHERE student_id = ?').all(studentId) as MRow[]).map(toMem);
  }
  allMemories(): MemoryRow[] {
    return (this.db.prepare('SELECT * FROM tu_memory').all() as MRow[]).map(toMem);
  }
  saveMemory(m: MemoryRow): void {
    this.db.prepare(`INSERT INTO tu_memory (student_id, card_id, stability, difficulty, reps, lapses, due, last_review) VALUES (?,?,?,?,?,?,?,?)
      ON CONFLICT(student_id, card_id) DO UPDATE SET stability = excluded.stability, difficulty = excluded.difficulty, reps = excluded.reps,
      lapses = excluded.lapses, due = excluded.due, last_review = excluded.last_review`)
      .run(m.studentId, m.cardId, m.stability, m.difficulty, m.reps, m.lapses, m.due, m.lastReview);
  }
  logAnswer(studentId: string, cardId: string, at: number, grade: number): void {
    this.db.prepare('INSERT INTO tu_answers (student_id, card_id, at, grade) VALUES (?,?,?,?)').run(studentId, cardId, at, grade);
  }
  answersSince(since: number): { studentId: string; cardId: string; at: number; grade: number }[] {
    return (this.db.prepare('SELECT student_id AS studentId, card_id AS cardId, at, grade FROM tu_answers WHERE at >= ?').all(since)) as { studentId: string; cardId: string; at: number; grade: number }[];
  }
  lastAnswer(studentId: string): number | null {
    return (this.db.prepare('SELECT MAX(at) AS t FROM tu_answers WHERE student_id = ?').get(studentId) as { t: number | null }).t;
  }
}
