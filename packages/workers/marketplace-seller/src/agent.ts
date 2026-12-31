import { ApprovalQueue, errMsg, escapeHtml, log, schedule, type Db, type Messenger, type Payload } from '@fir/core';
import type { SellerConfig } from './config.js';
import { inWorkHours, mustEscalate, ownerAnswer, priceIdea } from './rules.js';
import { SellerStore } from './store.js';
import { answerText, escalationText, holdingText, priceSummary, slowText, stockAlert, weeklyText } from './texts.js';
import type { BuyerQuestion, ChannelId, MarketChannel, QuestionSource, StockLine } from './types.js';

export const KIND_REPLY = 'marketplace_reply';
export const KIND_PRICE = 'marketplace_price';
const HOUR = 60 * 60 * 1000;

export interface SellerDeps {
  cfg: SellerConfig;
  db: Db;
  messenger: Messenger;
  queue: ApprovalQueue;
  sources: QuestionSource[];
  /** Channels by id; `owner` is the fallback (the owner enters the text or price himself). */
  channels: MarketChannel[];
  /** Which channel writes approved replies and prices. Default `owner`. */
  channel?: MarketChannel['id'];
  now?: () => number;
}

export class MarketplaceSeller {
  readonly store: SellerStore;
  private readonly now: () => number;
  private readonly sources = new Map<ChannelId, QuestionSource>();

  constructor(private readonly d: SellerDeps) {
    this.store = new SellerStore(d.db);
    this.now = d.now ?? Date.now;
    for (const s of d.sources) this.sources.set(s.id, s);
    // A reply in the shop's name: only the owner's button, never automatic.
    d.queue.register(KIND_REPLY, { initialLevel: 0, keepManual: true, execute: (p) => this.deliverReply(p) });
    // A price is money: locked, only the owner's decision, never raised to automatic.
    d.queue.register(KIND_PRICE, { initialLevel: 0, locked: true, execute: (p) => this.deliverPrice(p) });
  }

  private async tell(html: string): Promise<void> {
    await this.d.messenger.send(this.d.cfg.ownerChatId, html, undefined, { html: true });
  }

  private product(sku: string) {
    return this.d.cfg.products.find((p) => p.sku === sku);
  }

  /** One card per question; a repeat is ignored. Money, return and defect words go to the owner with no draft. */
  async ingest(channelId: string, questions: BuyerQuestion[]): Promise<{ carded: number; escalated: number; duplicates: number }> {
    let carded = 0;
    let escalated = 0;
    let duplicates = 0;
    for (const q of questions) {
      if (this.store.hasQuestion(channelId, q.id)) { duplicates++; continue; }
      if (mustEscalate(q.text, this.d.cfg)) {
        this.store.addQuestion(channelId, q.id, q.sku, 'escalated', q.receivedAt);
        await this.tell(escalationText(q.sku, q.id));
        escalated++;
        continue;
      }
      this.store.addQuestion(channelId, q.id, q.sku, 'new', q.receivedAt);
      const product = this.product(q.sku);
      const answer = product ? ownerAnswer(q.text, product) : undefined;
      const text = answer ? answerText(q.from, answer, this.d.cfg) : holdingText(q.from, this.d.cfg);
      await this.d.queue.propose(
        KIND_REPLY,
        { channel: channelId, questionId: q.id, sku: q.sku, text },
        `Вопрос по товару ${product?.name ?? q.sku}. ${answer ? 'Ответ взят из ваших ответов.' : 'Вашего ответа на это нет, подготовлен нейтральный текст.'} Уйдёт после вашей кнопки.`,
      );
      carded++;
    }
    log('info', 'questions ingested', { channel: channelId, carded, escalated, duplicates });
    return { carded, escalated, duplicates };
  }

  async sync(ids: ChannelId[]): Promise<{ carded: number; escalated: number; duplicates: number; errors: string[] }> {
    const errors: string[] = [];
    let carded = 0;
    let escalated = 0;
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
      if (!res.ok) { errors.push(res.error); log('warn', 'question source failed', { channel: id }); continue; }
      const r = await this.ingest(id, res.questions);
      carded += r.carded;
      escalated += r.escalated;
      duplicates += r.duplicates;
    }
    return { carded, escalated, duplicates, errors };
  }

  /** Stock list: one alert per product while the stock stays low, reset when it rises. Unknown sku are counted, not guessed. */
  async updateStock(lines: StockLine[]): Promise<{ alerts: number; unknown: number }> {
    let alerts = 0;
    let unknown = 0;
    for (const l of lines) {
      const p = this.product(l.sku);
      if (!p) { unknown++; continue; }
      const low = l.stock === 0 || l.stock < this.d.cfg.lowStock;
      const prev = this.store.stockState(l.sku);
      if (low && !prev?.alerted) {
        await this.tell(stockAlert(p, l.stock));
        alerts++;
      }
      this.store.saveStock(l.sku, l.stock, low);
    }
    return { alerts, unknown };
  }

  /**
   * A competitor price for one product. The agent only proposes a lower price, never under the owner's floor and never when
   * one proposal is already open. The price card is locked: only the owner's button changes a price.
   */
  async considerCompetitor(sku: string, competitorPrice: number): Promise<number | undefined> {
    const p = this.product(sku);
    if (!p || this.store.hasOpenPrice(sku)) return undefined;
    const to = priceIdea(p, competitorPrice, this.d.cfg.undercut);
    if (to === undefined) return undefined;
    const priceId = this.store.addPrice(sku, to, this.now());
    await this.d.queue.propose(KIND_PRICE, { sku, priceId, price: to }, priceSummary(p, to, competitorPrice));
    return to;
  }

  closeQuestion(channel: string, id: string): boolean {
    const row = this.store.getQuestion(channel, id);
    if (!row || row.status !== 'new') return false;
    this.store.setQuestionStatus(channel, id, 'closed', this.now());
    return true;
  }

  /** Inside working hours: one alert for questions waiting longer than the limit, each flagged once. Outside hours nothing is sent. */
  async slaTick(): Promise<number> {
    const t = this.now();
    if (!inWorkHours(t, this.d.cfg)) return 0;
    const slow = this.store.waiting().filter((r) => !r.flagged && t - r.received_at > this.d.cfg.slaHours * HOUR);
    if (!slow.length) return 0;
    for (const r of slow) this.store.flag(r.channel, r.question_id);
    await this.tell(slowText(slow.map((r) => ({ id: r.question_id, sku: r.sku, ageH: Math.round((t - r.received_at) / HOUR) }))));
    return slow.length;
  }

  private pickChannel(): MarketChannel | undefined {
    const wanted = this.d.channel ?? 'owner';
    return this.d.channels.find((x) => x.id === wanted) ?? this.d.channels.find((x) => x.id === 'owner');
  }

  private async deliverReply(p: Payload): Promise<void> {
    const channel = String(p.channel ?? '');
    const id = String(p.questionId ?? '');
    const row = this.store.getQuestion(channel, id);
    if (!row || row.status !== 'new') {
      await this.tell(`Не отправлено ${escapeHtml(id)}: вопрос уже обработан или не найден.`);
      return;
    }
    // The owner may have edited the text: the edited text goes out, never the first draft.
    const ch = this.pickChannel();
    const res = ch ? await ch.reply({ sku: row.sku, questionId: id, text: String(p.text ?? '') }) : { ok: false as const, error: 'канал отправки не подключён' };
    if (res.ok) {
      this.store.setQuestionStatus(channel, id, 'answered', this.now());
      log('info', 'reply delivered', { channel: ch?.id });
      return;
    }
    log('warn', 'reply send failed');
    await this.tell(`Не удалось отправить ответ ${escapeHtml(id)}: ${escapeHtml(res.error)}`);
  }

  private async deliverPrice(p: Payload): Promise<void> {
    const sku = String(p.sku ?? '');
    const priceId = Number(p.priceId);
    const price = Number(p.price);
    const product = this.product(sku);
    if (!product || this.store.priceStatus(priceId) !== 'proposed') {
      await this.tell(`Цена не применена ${escapeHtml(sku)}: предложение устарело или не найдено.`);
      return;
    }
    // Last guard in code, whatever the card says: never under the owner's floor.
    if (!(price >= product.floorPrice)) {
      this.store.setPriceStatus(priceId, 'rejected');
      await this.tell(`Цена не применена ${escapeHtml(sku)}: ниже вашей нижней границы.`);
      return;
    }
    const ch = this.pickChannel();
    const res = ch ? await ch.setPrice({ sku, price }) : { ok: false as const, error: 'канал не подключён' };
    if (res.ok) {
      this.store.setPriceStatus(priceId, 'applied');
      log('info', 'price applied', { channel: ch?.id });
      return;
    }
    log('warn', 'price write failed');
    await this.tell(`Не удалось изменить цену ${escapeHtml(sku)}: ${escapeHtml(res.error)}`);
  }

  async sendWeekly(): Promise<void> {
    await this.tell(weeklyText(this.store.stats(this.now(), this.d.cfg.slaHours * HOUR, this.d.cfg.lowStock), this.d.cfg));
  }

  /** Cron: the waiting check every hour, the report on `reportWeekday`. Questions, stock and prices arrive through `ingest`, `sync`, `updateStock`. */
  start(): void {
    const { tz, reportHour, reportWeekday } = this.d.cfg;
    schedule('marketplace-sla', '0 * * * *', tz, async () => {
      await this.slaTick();
    });
    schedule('marketplace-weekly', `0 ${reportHour} * * ${reportWeekday}`, tz, () => this.sendWeekly());
  }
}
