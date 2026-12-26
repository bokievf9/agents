import { ApprovalQueue, errMsg, escapeHtml, log, schedule, type Db, type LlmClient, type Messenger, type Payload } from '@fir/core';
import type { ClientSearchConfig } from './config.js';
import { scoreCandidate } from './score.js';
import { CandidateStore } from './store.js';
import { digestText, firstMessage, opener, weeklyText } from './texts.js';
import type { Candidate, CandidateSource, OutreachChannel, SourceId } from './types.js';

export const KIND_OUTREACH = 'client_search_outreach';
const DAY_MS = 24 * 3600 * 1000;

export interface ClientSearchDeps {
  cfg: ClientSearchConfig;
  db: Db;
  messenger: Messenger;
  llm: LlmClient;
  queue: ApprovalQueue;
  sources: CandidateSource[];
  /** Channels for the approved message by candidate channel; `owner` is the fallback (the owner sends by hand). */
  channels: OutreachChannel[];
  now?: () => number;
}

export class ClientSearch {
  readonly store: CandidateStore;
  private readonly now: () => number;
  private readonly sources = new Map<SourceId, CandidateSource>();

  constructor(private readonly d: ClientSearchDeps) {
    this.store = new CandidateStore(d.db);
    this.now = d.now ?? Date.now;
    for (const s of d.sources) this.sources.set(s.id, s);
    // A first message to a stranger in the business's name: always the owner's button, never automatic.
    d.queue.register(KIND_OUTREACH, { initialLevel: 0, keepManual: true, execute: (p) => this.deliver(p) });
  }

  private async tell(html: string): Promise<void> {
    await this.d.messenger.send(this.d.cfg.ownerChatId, html, undefined, { html: true });
  }

  /** Scores and stores candidates. A repeat or the same contact from another directory is not stored twice. */
  ingest(sourceId: string, list: Candidate[]): { added: number; duplicates: number; excluded: number } {
    let added = 0;
    let duplicates = 0;
    let excluded = 0;
    for (const c of list) {
      const s = scoreCandidate(c, this.d.cfg);
      const r = this.store.add(sourceId, c, s.score, s.excluded, this.now());
      if (r === 'new') { added++; if (s.excluded) excluded++; } else duplicates++;
    }
    log('info', 'candidates ingested', { source: sourceId, added, duplicates, excluded });
    return { added, duplicates, excluded };
  }

  async sync(ids: SourceId[]): Promise<{ added: number; duplicates: number; errors: string[] }> {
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
      if (!res.ok) { errors.push(res.error); log('warn', 'candidate source failed', { source: id }); continue; }
      const r = this.ingest(id, res.candidates);
      added += r.added;
      duplicates += r.duplicates;
    }
    return { added, duplicates, errors };
  }

  /** Daily: the best new candidates up to the limit, minus what was already prepared today. One approval card each. */
  async dailyDigest(): Promise<number> {
    const { cfg } = this.d;
    const left = Math.max(0, cfg.dailyLimit - this.store.listedSince(this.now() - DAY_MS));
    const picks = left ? this.store.topNew(cfg.minScore, left) : [];
    await this.tell(digestText(picks.map((p) => ({ name: p.name, category: p.category, city: p.city, score: p.score, contact: p.contact })), cfg));
    for (const p of picks) {
      this.store.setStatus(p.source, p.id, 'listed', undefined, this.now());
      const text = firstMessage(p, cfg, await opener(this.d.llm, p, cfg));
      await this.d.queue.propose(KIND_OUTREACH, { source: p.source, id: p.id, contact: p.contact, channel: p.channel, text }, `Первое сообщение: ${p.name}`);
    }
    return picks.length;
  }

  /** The candidate asked not to be written to: every entry with this contact is closed for good. */
  optOut(contact: string): number {
    return this.store.optOut(contact);
  }

  markReplied(source: string, id: string): void {
    this.store.setStatus(source, id, 'replied');
  }

  private async deliver(p: Payload): Promise<void> {
    const source = String(p.source ?? '');
    const id = String(p.id ?? '');
    const row = this.store.get(source, id);
    if (!row || row.status === 'optout') {
      await this.tell('Сообщение не отправлено: компания попросила не писать или записи больше нет.');
      return;
    }
    const channel = this.d.channels.find((c) => c.id === row.channel) ?? this.d.channels.find((c) => c.id === 'owner');
    const res = channel ? await channel.send(row.contact, String(p.text ?? '')) : { ok: false as const, error: 'канал отправки не подключён' };
    if (res.ok) {
      this.store.setStatus(source, id, 'sent', this.now());
      log('info', 'outreach sent', { channel: channel?.id });
      return;
    }
    log('warn', 'outreach failed');
    await this.tell(`Не удалось отправить сообщение компании «${escapeHtml(row.name)}»: ${escapeHtml(res.error)}`);
  }

  async sendWeekly(): Promise<void> {
    await this.tell(weeklyText(this.store.stats(), this.store.sentSince(this.now() - 7 * DAY_MS), this.d.cfg));
  }

  /** Cron: the daily list at `digestHour`, the weekly report on `reportWeekday`. Candidates arrive through `ingest` or `sync`. */
  start(): void {
    const { tz, digestHour, reportWeekday } = this.d.cfg;
    schedule('client-search-daily', `0 ${digestHour} * * *`, tz, async () => {
      await this.dailyDigest();
    });
    schedule('client-search-weekly', `30 ${digestHour} * * ${reportWeekday}`, tz, () => this.sendWeekly());
  }
}
