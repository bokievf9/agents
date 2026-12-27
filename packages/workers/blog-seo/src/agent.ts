import { ApprovalQueue, errMsg, escapeHtml, log, schedule, type Db, type LlmClient, type Messenger, type Payload } from '@fir/core';
import type { BlogSeoConfig } from './config.js';
import { TopicStore } from './store.js';
import { draftArticle, planText, weeklyText } from './texts.js';
import type { BlogPublisher, Topic, TopicSource, TopicSourceId } from './types.js';

export const KIND_POST = 'blog_seo_post';
const DAY_MS = 24 * 3600 * 1000;

export interface BlogSeoDeps {
  cfg: BlogSeoConfig;
  db: Db;
  messenger: Messenger;
  llm: LlmClient;
  queue: ApprovalQueue;
  sources: TopicSource[];
  /** Publishers by id; `owner` is the fallback (the owner posts by hand). */
  publishers: BlogPublisher[];
  /** Which publisher posts approved articles. Default `owner`. */
  publisher?: BlogPublisher['id'];
  now?: () => number;
}

export class BlogSeo {
  readonly store: TopicStore;
  private readonly now: () => number;
  private readonly sources = new Map<TopicSourceId, TopicSource>();

  constructor(private readonly d: BlogSeoDeps) {
    this.store = new TopicStore(d.db);
    this.now = d.now ?? Date.now;
    for (const s of d.sources) this.sources.set(s.id, s);
    // A public text in the business's name: always the owner's button, never automatic.
    d.queue.register(KIND_POST, { initialLevel: 0, keepManual: true, execute: (p) => this.deliver(p) });
  }

  private async tell(html: string): Promise<void> {
    await this.d.messenger.send(this.d.cfg.ownerChatId, html, undefined, { html: true });
  }

  /** Stores ideas. A repeat, or the same phrase with other case or punctuation, is not stored twice. */
  ingest(sourceId: string, list: Topic[]): { added: number; duplicates: number } {
    let added = 0;
    let duplicates = 0;
    for (const t of list) {
      if (this.store.add(sourceId, t, this.now() + added) === 'new') added++; else duplicates++;
    }
    log('info', 'topics ingested', { source: sourceId, added, duplicates });
    return { added, duplicates };
  }

  async sync(ids: TopicSourceId[]): Promise<{ added: number; duplicates: number; errors: string[] }> {
    const errors: string[] = [];
    let added = 0;
    let duplicates = 0;
    for (const id of ids) {
      const src = this.sources.get(id);
      if (!src) { errors.push(`${id}: адаптер не подключён`); continue; }
      let res;
      try {
        res = await src.fetch();
      } catch (e) {
        res = { ok: false as const, error: errMsg(e) };
      }
      if (!res.ok) { errors.push(res.error); log('warn', 'topic source failed', { source: id }); continue; }
      const r = this.ingest(id, res.topics);
      added += r.added;
      duplicates += r.duplicates;
    }
    return { added, duplicates, errors };
  }

  /** Weekly: drafts for the next topics in the queue, up to `postsPerWeek` minus what was drafted in the last 7 days. One approval card each. */
  async weeklyPlan(): Promise<number> {
    const { cfg } = this.d;
    const left = Math.max(0, cfg.postsPerWeek - this.store.draftedSince(this.now() - 7 * DAY_MS));
    const picks = left ? this.store.queue(left) : [];
    const items: { keyword: string; issues: string[] }[] = [];
    const drafts = [];
    for (const p of picks) {
      const r = await draftArticle(this.d.llm, p, cfg);
      items.push({ keyword: p.keyword, issues: r.issues });
      drafts.push({ p, r });
    }
    await this.tell(planText(items, cfg));
    for (const { p, r } of drafts) {
      this.store.setStatus(p.source, p.id, 'drafted', this.now());
      const text = `${r.article.title}\n\n${r.article.meta}\n\n${r.article.body}`;
      const note = r.issues.length ? ` (нужны правки: ${r.issues.join('; ')})` : ' (проверка пройдена)';
      await this.d.queue.propose(KIND_POST, { source: p.source, id: p.id, text }, `Статья: ${p.keyword}${note}`);
    }
    return picks.length;
  }

  /** The owner dropped the idea. */
  skip(source: string, id: string): void {
    this.store.setStatus(source, id, 'skipped', this.now());
  }

  private async deliver(p: Payload): Promise<void> {
    const source = String(p.source ?? '');
    const id = String(p.id ?? '');
    const row = this.store.get(source, id);
    if (!row || row.status === 'published') {
      await this.tell('Статья не опубликована: записи больше нет или она уже вышла.');
      return;
    }
    // The owner may have edited the text: the edited text is what goes out, never the first draft.
    const text = String(p.text ?? '');
    const [title = '', meta = '', ...rest] = text.split(/\n\n/);
    const article = { title, meta, body: rest.join('\n\n') };
    const pub = this.d.publishers.find((x) => x.id === (this.d.publisher ?? 'owner')) ?? this.d.publishers.find((x) => x.id === 'owner');
    const res = pub ? await pub.publish(article) : { ok: false as const, error: 'канал публикации не подключён' };
    if (res.ok) {
      this.store.setStatus(source, id, 'published', this.now(), res.url);
      log('info', 'article published', { publisher: pub?.id });
      return;
    }
    log('warn', 'article publish failed');
    await this.tell(`Не удалось опубликовать «${escapeHtml(row.keyword)}»: ${escapeHtml(res.error)}`);
  }

  async sendWeekly(): Promise<void> {
    await this.tell(weeklyText(this.store.stats(), this.store.publishedSince(this.now() - 7 * DAY_MS), this.d.cfg));
  }

  /** Cron: the plan on `planWeekday` at `planHour`, the report on `reportWeekday`. Ideas arrive through `ingest` or `sync`. */
  start(): void {
    const { tz, planHour, planWeekday, reportWeekday } = this.d.cfg;
    schedule('blog-seo-plan', `0 ${planHour} * * ${planWeekday}`, tz, async () => {
      await this.weeklyPlan();
    });
    schedule('blog-seo-weekly', `30 ${planHour} * * ${reportWeekday}`, tz, () => this.sendWeekly());
  }
}
