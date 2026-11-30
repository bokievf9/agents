import { ApprovalQueue, errMsg, escapeHtml, log, schedule, type Db, type LlmClient, type Messenger, type Payload } from '@fir/core';
import type { ReputationConfig } from './config.js';
import { ReputationStore, type StoredReview } from './store.js';
import { draftReply, isNegative, reviewRequestText } from './texts.js';
import type { Review, ReviewSource, SourceId } from './types.js';

export const KIND_REPLY = 'reputation_reply';
export const KIND_REQUEST = 'reputation_review_request';
const WEEK = 7 * 24 * 3600 * 1000;
const DAY = 24 * 3600 * 1000;
const COOLDOWN = 90 * DAY;

/** Sends a message to a client by his contact (Telegram chat id, WhatsApp, SMS: the client's deployment decides). */
export type ClientSender = (contact: string, text: string) => Promise<void>;

export interface ReputationDeps {
  cfg: ReputationConfig;
  db: Db;
  messenger: Messenger;
  llm: LlmClient;
  queue: ApprovalQueue;
  sources: ReviewSource[];
  /** Needed for review requests; without it `requestReview` refuses. */
  sendToClient?: ClientSender;
  now?: () => number;
}

const stars = (n: number): string => (n > 0 ? '★'.repeat(n) + '☆'.repeat(5 - n) : 'без оценки');
const SRC: Record<SourceId, string> = { manual: 'вручную', '2gis': '2GIS', google: 'Google Maps', instagram: 'Instagram' };

export class ReputationAgent {
  readonly store: ReputationStore;
  private readonly now: () => number;
  private readonly sources = new Map<SourceId, ReviewSource>();

  constructor(private readonly d: ReputationDeps) {
    this.store = new ReputationStore(d.db);
    this.now = d.now ?? Date.now;
    for (const s of d.sources) this.sources.set(s.id, s);
    // Replies are public text: every one waits for the owner; the counter never promotes it to automatic.
    d.queue.register(KIND_REPLY, { initialLevel: 0, keepManual: true, execute: (p) => this.publishReply(p) });
    // A message to a client in the business's name: always the owner's button.
    d.queue.register(KIND_REQUEST, { initialLevel: 0, keepManual: true, execute: (p) => this.deliverRequest(p) });
  }

  /** Takes reviews from any source: dedupes, alerts at once on a negative one, drafts a reply for approval. */
  async ingest(reviews: Review[]): Promise<{ added: number; negative: number }> {
    let added = 0;
    let negative = 0;
    for (const r of reviews) {
      const neg = isNegative(r, this.d.cfg);
      if (!this.store.insert(r, neg, this.now())) continue;
      added++;
      if (neg) {
        negative++;
        await this.alert(r);
      }
      const text = await draftReply(this.d.llm, r, this.d.cfg, neg);
      await this.d.queue.propose(
        KIND_REPLY,
        { text, source: r.source, externalId: r.externalId },
        `Ответ на отзыв ${stars(r.rating)} (${SRC[r.source]}) от ${r.author}`,
      );
    }
    if (added) log('info', 'reputation ingest', { added, negative });
    return { added, negative };
  }

  private async alert(r: Review): Promise<void> {
    const body = [
      `⚠️ <b>Негативный отзыв</b> · ${SRC[r.source]} · ${stars(r.rating)}`,
      `${escapeHtml(r.author)}: ${escapeHtml(r.text.slice(0, 600))}`,
      r.url ? escapeHtml(r.url) : '',
      'Черновик ответа придёт следующим сообщением на одобрение.',
    ].filter(Boolean).join('\n');
    await this.d.messenger.send(this.d.cfg.ownerChatId, body, undefined, { html: true });
  }

  /** One polling round over every source. A failing source is reported once per change, never throws. */
  async poll(): Promise<{ added: number; errors: string[] }> {
    const errors: string[] = [];
    let added = 0;
    for (const id of this.d.cfg.sources) {
      const src = this.sources.get(id);
      if (!src) { errors.push(`${id}: адаптер не подключён`); continue; }
      const key = `last_poll_${id}`;
      const since = Number(this.store.getState(key) ?? 0);
      const t = this.now();
      let res;
      try {
        res = await src.fetch(since);
      } catch (e) {
        res = { ok: false as const, error: errMsg(e) };
      }
      if (!res.ok) { errors.push(res.error); log('warn', 'reputation source failed', { source: id }); continue; }
      added += (await this.ingest(res.reviews)).added;
      this.store.setState(key, String(t));
    }
    return { added, errors };
  }

  private async publishReply(p: Payload): Promise<void> {
    const source = p.source as SourceId;
    const externalId = String(p.externalId);
    const text = String(p.text ?? '');
    const review = this.store.since(0).find((r) => r.source === source && r.externalId === externalId);
    const src = this.sources.get(source);
    if (review && src?.postReply) {
      const res = await src.postReply(review, text);
      if (!res.ok) throw new Error(res.error);
    } else {
      // No API to answer with: the owner posts the approved text himself.
      await this.d.messenger.send(
        this.d.cfg.ownerChatId,
        `Ответ одобрен. Вставьте его под отзывом (${SRC[source]}) вручную:\n\n${escapeHtml(text)}${review?.url ? `\n\n${escapeHtml(review.url)}` : ''}`,
        undefined,
        { html: true },
      );
    }
    this.store.markReplied(source, externalId);
  }

  /** Proposes the «please leave a review» message to a happy client after a visit. Returns false when it must not be sent. */
  async requestReview(contact: string, name: string): Promise<{ ok: true; id: number } | { ok: false; reason: string }> {
    if (!this.d.cfg.reviewLink) return { ok: false, reason: 'в настройках нет ссылки на отзыв (reviewLink)' };
    if (!this.d.sendToClient) return { ok: false, reason: 'не подключён канал отправки клиенту' };
    if (this.store.askedRecently(contact, this.now() - COOLDOWN)) return { ok: false, reason: 'этого клиента уже просили об отзыве за последние 90 дней' };
    const { id } = await this.d.queue.propose(
      KIND_REQUEST,
      { text: reviewRequestText(name, this.d.cfg), contact },
      `Просьба об отзыве: ${name}`,
    );
    return { ok: true, id };
  }

  private async deliverRequest(p: Payload): Promise<void> {
    const contact = String(p.contact);
    if (!this.d.sendToClient) throw new Error('нет канала отправки клиенту');
    await this.d.sendToClient(contact, String(p.text ?? ''));
    this.store.noteRequest(contact, this.now());
  }

  /** Weekly digest text (HTML): rating, count, by source, negatives, unanswered, requests sent. */
  digestText(): string {
    const to = this.now();
    const week: StoredReview[] = this.store.since(to - WEEK);
    const prev: StoredReview[] = this.store.since(to - 2 * WEEK).filter((r) => r.at < to - WEEK);
    const avg = (rs: StoredReview[]): number | null => {
      const rated = rs.filter((r) => r.rating > 0);
      return rated.length ? rated.reduce((s, r) => s + r.rating, 0) / rated.length : null;
    };
    const a = avg(week);
    const b = avg(prev);
    const trend = a !== null && b !== null ? (a > b + 0.05 ? ' ↑' : a < b - 0.05 ? ' ↓' : ' →') : '';
    const bySource = new Map<SourceId, number>();
    for (const r of week) bySource.set(r.source, (bySource.get(r.source) ?? 0) + 1);
    const negatives = week.filter((r) => r.negative);
    const lines = [
      `📊 <b>Репутация «${escapeHtml(this.d.cfg.businessName)}»: неделя</b>`,
      week.length ? `Отзывов: ${week.length}${a !== null ? ` · средняя оценка ${a.toFixed(1)}${trend}` : ''}` : 'За неделю новых отзывов нет.',
    ];
    if (bySource.size) lines.push('Откуда: ' + [...bySource].map(([s, n]) => `${SRC[s]} ${n}`).join(', '));
    if (negatives.length) {
      lines.push(`Негативных: ${negatives.length}`);
      for (const r of negatives.slice(0, 3)) lines.push(`• ${stars(r.rating)} ${escapeHtml(r.author)}: ${escapeHtml(r.text.slice(0, 120))}`);
    }
    const open = this.store.unrepliedCount();
    if (open) lines.push(`Без ответа: ${open}`);
    const asked = this.store.requestsSince(to - WEEK);
    if (asked) lines.push(`Просьб об отзыве отправлено: ${asked}`);
    return lines.join('\n');
  }

  async sendDigest(): Promise<void> {
    await this.d.messenger.send(this.d.cfg.ownerChatId, this.digestText(), undefined, { html: true });
  }

  /** Cron: sources every `pollMinutes`, digest once on its weekday and hour. */
  start(): void {
    const { tz, pollMinutes, digestDow, digestHour } = this.d.cfg;
    schedule('reputation-poll', `*/${pollMinutes} * * * *`, tz, async () => {
      await this.poll();
    });
    schedule('reputation-digest', `0 ${digestHour} * * ${digestDow}`, tz, () => this.sendDigest());
  }
}

