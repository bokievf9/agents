import { ApprovalQueue, errMsg, escapeHtml, log, schedule, type Db, type LlmClient, type Messenger, type Payload } from '@fir/core';
import type { RealtyConfig } from './config.js';
import { matchesFor } from './match.js';
import { RealtyStore, type StoredWish } from './store.js';
import { draftOffer } from './texts.js';
import type { ChannelId, ClientChannel, Listing, RealtySource, SourceId, Wish } from './types.js';

export const KIND_OFFER = 'realty_offer';
const DAY_MS = 24 * 3600 * 1000;

export interface RealtyDeps {
  cfg: RealtyConfig;
  db: Db;
  messenger: Messenger;
  llm: LlmClient;
  queue: ApprovalQueue;
  sources: RealtySource[];
  channels: ClientChannel[];
  now?: () => number;
}

export class RealtyAgent {
  readonly store: RealtyStore;
  private readonly now: () => number;
  private readonly sources = new Map<SourceId, RealtySource>();
  private readonly channels = new Map<ChannelId, ClientChannel>();

  constructor(private readonly d: RealtyDeps) {
    this.store = new RealtyStore(d.db);
    this.now = d.now ?? Date.now;
    for (const s of d.sources) this.sources.set(s.id, s);
    for (const c of d.channels) this.channels.set(c.id, c);
    // A message to a client goes out in the agency's name: always the owner's button, never automatic.
    d.queue.register(KIND_OFFER, { initialLevel: 0, keepManual: true, execute: (p) => this.deliver(p) });
  }

  /** Takes listings and requests from any source: adds new ones, refreshes known ones, keeps all history. */
  ingest(content: { listings?: Listing[]; wishes?: Wish[] }): { listings: number; wishes: number } {
    const at = this.now();
    let listings = 0;
    let wishes = 0;
    for (const l of content.listings ?? []) if (this.store.upsertListing(l, at) === 'added') listings++;
    for (const w of content.wishes ?? []) if (this.store.upsertWish(w, at) === 'added') wishes++;
    if (listings || wishes) log('info', 'realty ingest', { listings, wishes });
    return { listings, wishes };
  }

  async sync(sourceIds: SourceId[]): Promise<{ listings: number; wishes: number; errors: string[] }> {
    const errors: string[] = [];
    let listings = 0;
    let wishes = 0;
    for (const id of sourceIds) {
      const src = this.sources.get(id);
      if (!src) { errors.push(`${id}: адаптер не подключён`); continue; }
      let res;
      try {
        res = await src.fetch();
      } catch (e) {
        res = { ok: false as const, error: errMsg(e) };
      }
      if (!res.ok) { errors.push(res.error); log('warn', 'realty source failed', { source: id }); continue; }
      const r = this.ingest(res);
      listings += r.listings;
      wishes += r.wishes;
    }
    return { listings, wishes, errors };
  }

  /** Active listings that fit the request and were never offered to this client before. */
  freshMatches(w: StoredWish): Listing[] {
    const seen = this.store.offered(w.externalId);
    return matchesFor(w, this.store.listings(), this.d.cfg).filter((l) => !seen.has(l.id));
  }

  /** Clients worth a message now: not opted out, outside the cooldown, with at least one new fitting listing. */
  candidates(): { wish: StoredWish; matches: Listing[] }[] {
    const now = this.now();
    const out: { wish: StoredWish; matches: Listing[] }[] = [];
    for (const w of this.store.wishes()) {
      if (w.optedOut) continue;
      const last = Math.max(w.lastProposed ?? 0, w.lastSent ?? 0);
      if (last && now - last < this.d.cfg.cooldownDays * DAY_MS) continue;
      const matches = this.freshMatches(w);
      if (matches.length) out.push({ wish: w, matches });
    }
    return out.sort((a, b) => b.matches.length - a.matches.length);
  }

  /** Daily plan: up to `maxPerDay` drafts to the approval queue, one line to the owner. Nothing goes to clients yet. */
  async plan(): Promise<{ proposed: number; waiting: number }> {
    const list = this.candidates();
    const batch = list.slice(0, this.d.cfg.maxPerDay);
    for (const x of batch) {
      const shown = x.matches.slice(0, this.d.cfg.maxPerMessage);
      const text = await draftOffer(this.d.llm, x.wish, shown, this.d.cfg);
      const at = this.now();
      this.store.markProposed(x.wish.externalId, at);
      for (const l of shown) this.store.recordOffer(x.wish.externalId, l.id, at);
      await this.d.queue.propose(
        KIND_OFFER,
        { text, wishId: x.wish.externalId, listingIds: shown.map((l) => l.id), channel: x.wish.channel },
        `Подборка клиенту ${x.wish.name}: объектов ${shown.length}`,
      );
    }
    const waiting = list.length - batch.length;
    if (batch.length) {
      await this.d.messenger.send(
        this.d.cfg.ownerChatId,
        `🏠 <b>Агент недвижимости «${escapeHtml(this.d.cfg.agencyName)}»</b>\nПодготовил подборок: ${batch.length}. Они ждут вашего решения: пока вы не одобрите, клиентам ничего не уходит.${waiting ? `\nЕщё ${waiting} в очереди на завтра.` : ''}`,
        undefined,
        { html: true },
      );
      log('info', 'realty plan', { proposed: batch.length, waiting });
    }
    return { proposed: batch.length, waiting };
  }

  /** After the owner approves: the text goes through the client's channel. A failure is told to the owner. */
  private async deliver(p: Payload): Promise<void> {
    const w = this.store.wish(String(p.wishId));
    if (!w) return;
    if (w.optedOut) {
      await this.d.messenger.send(this.d.cfg.ownerChatId, `Клиент ${escapeHtml(w.name)} отказался от сообщений, подборка не отправлена.`, undefined, { html: true });
      return;
    }
    const ch = this.channels.get(w.channel) ?? this.channels.get('manual');
    const res = ch ? await ch.send(w.contact, String(p.text ?? '')) : { ok: false as const, error: `${w.channel}: канал не подключён` };
    if (res.ok) {
      const at = this.now();
      this.store.markSent(w.externalId, at);
      this.store.markOfferSent(w.externalId, Array.isArray(p.listingIds) ? p.listingIds.map(String) : [], at);
      log('info', 'realty sent', { channel: ch!.id });
      return;
    }
    log('warn', 'realty send failed', { channel: w.channel });
    await this.d.messenger.send(this.d.cfg.ownerChatId, `Не удалось отправить подборку клиенту ${escapeHtml(w.name)}: ${escapeHtml(res.error)}`, undefined, { html: true });
  }

  /** The client asked to stop: never written to again, also after a new import. */
  optOut(wishId: string): void {
    this.store.optOut(wishId);
  }

  /** Weekly report. Numbers only from the store; requests without any fitting listing show where demand has no supply. */
  reportText(): string {
    const since = this.now() - 7 * DAY_MS;
    const listings = this.store.listings();
    const wishes = this.store.wishes().filter((w) => !w.optedOut);
    const offers = this.store.offersSince(since);
    const noMatch = wishes.filter((w) => !matchesFor(w, listings, this.d.cfg).length);
    const lines = [
      `🏠 <b>Агент недвижимости «${escapeHtml(this.d.cfg.agencyName)}»: неделя</b>`,
      `Объектов в базе: ${listings.filter((l) => l.active).length}, новых за неделю: ${this.store.listingsAddedSince(since)}`,
      `Запросов клиентов: ${wishes.length}`,
      `Подборок подготовлено: ${offers.proposed}, отправлено после одобрения: ${offers.sent}`,
    ];
    if (noMatch.length) lines.push(`Запросы, под которые нет ни одного объекта: ${noMatch.length} (${noMatch.slice(0, 8).map((w) => escapeHtml(w.name)).join(', ')})`);
    return lines.join('\n');
  }

  async sendReport(): Promise<void> {
    await this.d.messenger.send(this.d.cfg.ownerChatId, this.reportText(), undefined, { html: true });
  }

  /** Cron: daily plan at `planHour`, weekly report on `reportWeekday`. */
  start(): void {
    const { tz, planHour, reportWeekday } = this.d.cfg;
    schedule('realty-plan', `0 ${planHour} * * *`, tz, async () => {
      await this.plan();
    });
    schedule('realty-report', `30 ${planHour} * * ${reportWeekday}`, tz, () => this.sendReport());
  }
}
