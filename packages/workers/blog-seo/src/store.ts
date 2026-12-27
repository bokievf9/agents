import { migrate, type Db } from '@fir/core';
import { normKeyword } from './lint.js';
import type { Stats, Topic, TopicStatus } from './types.js';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS bs_topics (
  source TEXT NOT NULL, id TEXT NOT NULL, keyword TEXT NOT NULL, nkey TEXT NOT NULL, note TEXT NOT NULL,
  status TEXT NOT NULL, at INTEGER NOT NULL, drafted_at INTEGER, published_at INTEGER, url TEXT,
  PRIMARY KEY (source, id)
);
CREATE INDEX IF NOT EXISTS bs_topics_nkey ON bs_topics (nkey);
`;

export interface Row extends Topic { source: string; nkey: string; status: TopicStatus; at: number; drafted_at: number | null; published_at: number | null; url: string | null }

export class TopicStore {
  constructor(private readonly db: Db) {
    migrate(db, SCHEMA);
  }

  /** 'new' is stored; 'same' is a repeat from the same source; 'duplicate' is the same phrase already known (case and punctuation ignored). */
  add(source: string, t: Topic, at: number): 'new' | 'same' | 'duplicate' {
    if (this.db.prepare('SELECT 1 FROM bs_topics WHERE source = ? AND id = ?').get(source, t.id)) return 'same';
    const nkey = normKeyword(t.keyword);
    if (!nkey) return 'same';
    if (this.db.prepare('SELECT 1 FROM bs_topics WHERE nkey = ?').get(nkey)) return 'duplicate';
    this.db.prepare("INSERT INTO bs_topics (source, id, keyword, nkey, note, status, at) VALUES (?,?,?,?,?,'new',?)").run(source, t.id, t.keyword, nkey, t.note, at);
    return 'new';
  }

  get(source: string, id: string): Row | undefined {
    return this.db.prepare('SELECT * FROM bs_topics WHERE source = ? AND id = ?').get(source, id) as Row | undefined;
  }

  /** Oldest first: the owner's list is a queue. */
  queue(limit: number): Row[] {
    return this.db.prepare("SELECT * FROM bs_topics WHERE status = 'new' ORDER BY at, id LIMIT ?").all(limit) as Row[];
  }

  setStatus(source: string, id: string, status: TopicStatus, at: number, url?: string): void {
    const col = status === 'drafted' ? 'drafted_at' : status === 'published' ? 'published_at' : null;
    if (col) this.db.prepare(`UPDATE bs_topics SET status = ?, ${col} = ?, url = COALESCE(?, url) WHERE source = ? AND id = ?`).run(status, at, url ?? null, source, id);
    else this.db.prepare('UPDATE bs_topics SET status = ? WHERE source = ? AND id = ?').run(status, source, id);
  }

  draftedSince(since: number): number {
    return (this.db.prepare('SELECT COUNT(*) AS n FROM bs_topics WHERE drafted_at IS NOT NULL AND drafted_at >= ?').get(since) as { n: number }).n;
  }

  publishedSince(since: number): number {
    return (this.db.prepare('SELECT COUNT(*) AS n FROM bs_topics WHERE published_at IS NOT NULL AND published_at >= ?').get(since) as { n: number }).n;
  }

  stats(): Stats {
    const rows = this.db.prepare('SELECT status, COUNT(*) AS n FROM bs_topics GROUP BY status').all() as { status: TopicStatus; n: number }[];
    const by = (s: TopicStatus): number => rows.find((r) => r.status === s)?.n ?? 0;
    return { topics: rows.reduce((a, r) => a + r.n, 0), drafted: by('drafted'), published: by('published'), skipped: by('skipped'), waiting: by('drafted') };
  }
}
