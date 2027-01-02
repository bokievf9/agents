import { ApprovalQueue, errMsg, escapeHtml, log, schedule, type Db, type Messenger, type Payload } from '@fir/core';
import type { ReorderConfig } from './config.js';
import { inWorkHours, needsReorder, orderQty, coverDays } from './rules.js';
import { ReorderStore } from './store.js';
import { lowCoverText, orderSummary, slowText, supplierText, weeklyText } from './texts.js';
import type { OrderLine, StockLine, StockSource, SourceId, SupplierChannel } from './types.js';

/** A request to a supplier is money: locked, only the owner's decision, never raised to automatic. */
export const KIND_ORDER = 'reorder_request';
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

export interface ReorderDeps {
  cfg: ReorderConfig;
  db: Db;
  messenger: Messenger;
  queue: ApprovalQueue;
  sources: StockSource[];
  /** Channels by id; `owner` is the fallback (the owner forwards the text himself). */
  channels: SupplierChannel[];
  /** Which channel sends approved requests. Default `owner`. */
  channel?: SupplierChannel['id'];
  now?: () => number;
}

export class StockReorder {
  readonly store: ReorderStore;
  private readonly now: () => number;
  private readonly sources = new Map<SourceId, StockSource>();

  constructor(private readonly d: ReorderDeps) {
    this.store = new ReorderStore(d.db);
    this.now = d.now ?? Date.now;
    for (const s of d.sources) this.sources.set(s.id, s);
    d.queue.register(KIND_ORDER, { initialLevel: 0, locked: true, execute: (p) => this.deliver(p) });
  }

  private async tell(html: string): Promise<void> {
    await this.d.messenger.send(this.d.cfg.ownerChatId, html, undefined, { html: true });
  }

  /**
   * The stock list: by code, the goods that will not last until delivery are grouped by supplier, one locked card per supplier.
   * A sku with an open request, a sku nobody sells (no pace) and an unknown sku never make a card; unknown ones are counted.
   */
  async updateStock(lines: StockLine[]): Promise<{ proposals: number; low: number; unknown: number }> {
    const cfg = this.d.cfg;
    const t = this.now();
    const open = this.store.openSkus(t, cfg.reproposeDays * DAY);
    const bySupplier = new Map<string, OrderLine[]>();
    const lowNow: { name: string; sku: string; days: number }[] = [];
    let unknown = 0;
    for (const l of lines) {
      const item = cfg.items.find((i) => i.sku === l.sku);
      if (!item) { unknown++; continue; }
      const supplier = cfg.suppliers.find((s) => s.id === item.supplierId)!;
      const low = needsReorder(l.stock, l.soldPerWeek, supplier.leadDays, cfg.bufferDays);
      const wasLow = this.store.isLow(l.sku);
      this.store.saveStock(l.sku, l.stock, l.soldPerWeek, low);
      if (!low) continue;
      if (!wasLow) lowNow.push({ name: item.name, sku: item.sku, days: Math.max(0, Math.floor(coverDays(l.stock, l.soldPerWeek))) });
      if (open.has(l.sku)) continue;
      const qty = orderQty(item, l.stock, l.soldPerWeek, supplier.leadDays, cfg.targetDays);
      if (qty <= 0) continue;
      const list = bySupplier.get(supplier.id) ?? [];
      list.push({ sku: item.sku, name: item.name, qty });
      bySupplier.set(supplier.id, list);
    }
    if (lowNow.length) await this.tell(lowCoverText(lowNow));
    let proposals = 0;
    for (const [supplierId, order] of bySupplier) {
      const supplier = cfg.suppliers.find((s) => s.id === supplierId)!;
      const orderId = this.store.addOrder(supplierId, order.map((o) => o.sku), t);
      await this.d.queue.propose(KIND_ORDER, { orderId, supplierId, text: supplierText(supplier, order, cfg) }, orderSummary(supplier, order));
      proposals++;
    }
    log('info', 'stock updated', { proposals, low: lowNow.length, unknown });
    return { proposals, low: lowNow.length, unknown };
  }

  async sync(ids: SourceId[]): Promise<{ proposals: number; errors: string[] }> {
    const errors: string[] = [];
    let proposals = 0;
    for (const id of ids) {
      const src = this.sources.get(id);
      if (!src) { errors.push(`${id}: адаптер не подключён`); continue; }
      let res;
      try {
        res = await src.fetch();
      } catch (e) {
        res = { ok: false as const, error: errMsg(e) };
      }
      if (!res.ok) { errors.push(res.error); log('warn', 'stock source failed', { source: id }); continue; }
      proposals += (await this.updateStock(res.lines)).proposals;
    }
    return { proposals, errors };
  }

  /** The owner declined: the request is closed and the goods can be proposed again after the window. */
  reject(orderId: number): boolean {
    const row = this.store.getOrder(orderId);
    if (!row || row.status !== 'proposed') return false;
    this.store.setStatus(orderId, 'rejected');
    return true;
  }

  /** Inside working hours: one alert for requests waiting longer than the limit, each flagged once. Outside hours nothing is sent. */
  async slaTick(): Promise<number> {
    const t = this.now();
    if (!inWorkHours(t, this.d.cfg)) return 0;
    const slow = this.store.waiting().filter((r) => !r.flagged && t - r.at > this.d.cfg.slaHours * HOUR);
    if (!slow.length) return 0;
    for (const r of slow) this.store.flag(r.id);
    const name = (id: string) => this.d.cfg.suppliers.find((s) => s.id === id)?.name ?? id;
    await this.tell(slowText(slow.map((r) => ({ id: r.id, supplier: name(r.supplier_id), ageH: Math.round((t - r.at) / HOUR) }))));
    return slow.length;
  }

  private pickChannel(): SupplierChannel | undefined {
    const wanted = this.d.channel ?? 'owner';
    return this.d.channels.find((x) => x.id === wanted) ?? this.d.channels.find((x) => x.id === 'owner');
  }

  private async deliver(p: Payload): Promise<void> {
    const orderId = Number(p.orderId);
    const row = this.store.getOrder(orderId);
    if (!row || row.status !== 'proposed') {
      await this.tell(`Заказ №${escapeHtml(String(p.orderId ?? ''))} не отправлен: он уже обработан или не найден.`);
      return;
    }
    // The owner may have edited the text or the quantities: the edited text goes out, never the first draft.
    const ch = this.pickChannel();
    const res = ch ? await ch.send({ supplierId: row.supplier_id, text: String(p.text ?? '') }) : { ok: false as const, error: 'канал отправки не подключён' };
    if (res.ok) {
      this.store.setStatus(orderId, 'sent');
      log('info', 'order delivered', { channel: ch?.id });
      return;
    }
    log('warn', 'order send failed');
    await this.tell(`Не удалось отправить заказ №${orderId}: ${escapeHtml(res.error)}`);
  }

  async sendWeekly(): Promise<void> {
    await this.tell(weeklyText(this.store.stats(), this.d.cfg));
  }

  /** Cron: the waiting check every hour, the report on `reportWeekday`. The stock list arrives through `updateStock` or `sync`. */
  start(): void {
    const { tz, reportHour, reportWeekday } = this.d.cfg;
    schedule('reorder-sla', '0 * * * *', tz, async () => {
      await this.slaTick();
    });
    schedule('reorder-weekly', `0 ${reportHour} * * ${reportWeekday}`, tz, () => this.sendWeekly());
  }
}
