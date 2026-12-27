import type { BlogPublisher, Topic, TopicSource, Article } from '../types.js';

export interface ImportResult { topics: Topic[]; skipped: number }

/** Pasted list, one idea per line: `phrase` or `phrase; note`. The id is the phrase. Lines under 4 characters are skipped and counted. */
export function parseTopics(text: string): ImportResult {
  const topics: Topic[] = [];
  let skipped = 0;
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const [k, ...rest] = line.split(';').map((x) => x.trim());
    if (!k || k.length < 4) { skipped++; continue; }
    topics.push({ id: k.toLowerCase(), keyword: k, note: rest.join('; ') });
  }
  return { topics, skipped };
}

/** Works today: the owner pastes search phrases. */
export class ManualSource implements TopicSource {
  readonly id = 'manual' as const;
  readonly access = { summary: 'Ничего не нужно: поисковые фразы вставляются вручную.', needs: [] };
  private pending: Topic[] = [];
  skipped = 0;
  importList(text: string): number {
    const r = parseTopics(text);
    this.pending.push(...r.topics);
    this.skipped += r.skipped;
    return r.topics.length;
  }
  fetch(): Promise<{ ok: true; topics: Topic[] }> {
    const topics = this.pending;
    this.pending = [];
    return Promise.resolve({ ok: true, topics });
  }
}

/** Works today: the approved article goes to the owner, who posts it by hand. */
export class OwnerRelayPublisher implements BlogPublisher {
  readonly id = 'owner' as const;
  readonly access = { summary: 'Ничего не нужно: одобренная статья приходит владельцу, он публикует сам.', needs: [] };
  constructor(private readonly relay: (a: Article) => Promise<void>) {}
  async publish(a: Article): Promise<{ ok: true }> {
    await this.relay(a);
    return { ok: true };
  }
}

/** Records what would be published. For tests and demos. */
export class RecordingPublisher implements BlogPublisher {
  readonly published: Article[] = [];
  readonly access = { summary: 'Запись в память: только для тестов и демо.', needs: [] };
  constructor(readonly id: BlogPublisher['id'] = 'wordpress', private readonly fail = false) {}
  publish(a: Article): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
    if (this.fail) return Promise.resolve({ ok: false, error: 'сайт недоступен' });
    this.published.push(a);
    return Promise.resolve({ ok: true, url: `https://example.test/blog/${this.published.length}` });
  }
}
