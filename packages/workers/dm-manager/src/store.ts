import { migrate, type Db } from '@fir/core';
import type { ChannelId, Dm, Intent } from './types.js';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS dm_messages (
  id TEXT NOT NULL, channel TEXT NOT NULL, thread_id TEXT NOT NULL, intent TEXT NOT NULL, received_at INTEGER NOT NULL,
  PRIMARY KEY (channel, id)
);
CREATE TABLE IF NOT EXISTS dm_threads (
  channel TEXT NOT NULL, thread_id TEXT NOT NULL, name TEXT NOT NULL, contact TEXT NOT NULL, phone TEXT,
  opted_out INTEGER NOT NULL DEFAULT 0, last_in INTEGER NOT NULL, last_intent TEXT NOT NULL,
  last_reply_proposed INTEGER, last_reply_sent INTEGER, followed_up INTEGER NOT NULL DEFAULT 0, lead INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (channel, thread_id)
);
`;

export interface Thread {
  channel: ChannelId; threadId: string; name: string; contact: string; phone: string | null; optedOut: boolean;
  lastIn: number; lastIntent: Intent; lastReplyProposed: number | null; lastReplySent: number | null; followedUp: boolean; lead: boolean;
}
interface TRow { channel: ChannelId; thread_id: string; name: string; contact: string; phone: string | null; opted_out: number; last_in: number; last_intent: Intent; last_reply_proposed: number | null; last_reply_sent: number | null; followed_up: number; lead: number }
const toThread = (r: TRow): Thread => ({
  channel: r.channel, threadId: r.thread_id, name: r.name, contact: r.contact, phone: r.phone, optedOut: !!r.opted_out, lastIn: r.last_in,
  lastIntent: r.last_intent, lastReplyProposed: r.last_reply_proposed, lastReplySent: r.last_reply_sent, followedUp: !!r.followed_up, lead: !!r.lead,
});

export class DmStore {
  constructor(private readonly db: Db) {
    migrate(db, SCHEMA);
  }

  seen(channel: ChannelId, id: string): boolean {
    return !!this.db.prepare('SELECT 1 FROM dm_messages WHERE channel = ? AND id = ?').get(channel, id);
  }
  /** Stores the message facts (never its text) and refreshes the thread. A stop word is never undone by a later message. */
  record(m: Dm, intent: Intent, phone: string | null): void {
    this.db.prepare('INSERT INTO dm_messages (id, channel, thread_id, intent, received_at) VALUES (?,?,?,?,?)').run(m.id, m.channel, m.threadId, intent, m.at);
    this.db.prepare(`INSERT INTO dm_threads (channel, thread_id, name, contact, phone, opted_out, last_in, last_intent) VALUES (?,?,?,?,?,?,?,?)
      ON CONFLICT(channel, thread_id) DO UPDATE SET name = excluded.name, contact = excluded.contact, phone = COALESCE(excluded.phone, phone),
      opted_out = MAX(opted_out, excluded.opted_out), last_in = MAX(last_in, excluded.last_in), last_intent = excluded.last_intent, followed_up = 0`)
      .run(m.channel, m.threadId, m.name, m.contact, phone, intent === 'stop' ? 1 : 0, m.at, intent);
  }
  thread(channel: ChannelId, threadId: string): Thread | null {
    const r = this.db.prepare('SELECT * FROM dm_threads WHERE channel = ? AND thread_id = ?').get(channel, threadId) as TRow | undefined;
    return r ? toThread(r) : null;
  }
  threads(): Thread[] {
    return (this.db.prepare('SELECT * FROM dm_threads ORDER BY last_in, thread_id').all() as TRow[]).map(toThread);
  }
  markLead(channel: ChannelId, threadId: string): void {
    this.db.prepare('UPDATE dm_threads SET lead = 1 WHERE channel = ? AND thread_id = ?').run(channel, threadId);
  }
  markProposed(channel: ChannelId, threadId: string, at: number): void {
    this.db.prepare('UPDATE dm_threads SET last_reply_proposed = ? WHERE channel = ? AND thread_id = ?').run(at, channel, threadId);
  }
  markSent(channel: ChannelId, threadId: string, at: number): void {
    this.db.prepare('UPDATE dm_threads SET last_reply_sent = ? WHERE channel = ? AND thread_id = ?').run(at, channel, threadId);
  }
  markFollowedUp(channel: ChannelId, threadId: string): void {
    this.db.prepare('UPDATE dm_threads SET followed_up = 1 WHERE channel = ? AND thread_id = ?').run(channel, threadId);
  }
  optOut(channel: ChannelId, threadId: string): void {
    this.db.prepare('UPDATE dm_threads SET opted_out = 1 WHERE channel = ? AND thread_id = ?').run(channel, threadId);
  }
  countsSince(since: number): { messages: number; byIntent: Partial<Record<Intent, number>> } {
    const rows = this.db.prepare('SELECT intent, COUNT(*) AS n FROM dm_messages WHERE received_at >= ? GROUP BY intent').all(since) as { intent: Intent; n: number }[];
    const byIntent: Partial<Record<Intent, number>> = {};
    let messages = 0;
    for (const r of rows) { byIntent[r.intent] = r.n; messages += r.n; }
    return { messages, byIntent };
  }
  proposedSince(since: number): number {
    return (this.db.prepare('SELECT COUNT(*) AS n FROM dm_threads WHERE last_reply_proposed >= ?').get(since) as { n: number }).n;
  }
  sentSince(since: number): number {
    return (this.db.prepare('SELECT COUNT(*) AS n FROM dm_threads WHERE last_reply_sent >= ?').get(since) as { n: number }).n;
  }
}
