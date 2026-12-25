import { ApprovalQueue, errMsg, escapeHtml, log, schedule, type Db, type LlmClient, type Messenger, type Payload } from '@fir/core';
import { analyse, stuckDeals } from './analysis.js';
import type { SalesConfig } from './config.js';
import { SalesStore } from './store.js';
import { dropAlert, ownerReport, remark, teamDigest } from './texts.js';
import type { PeriodReport, Sale, SalesSource, SourceId, TeamChannel } from './types.js';

export const KIND_TEAM_DIGEST = 'sales_team_digest';
const DAY_MS = 24 * 3600 * 1000;

export interface SalesDeps {
  cfg: SalesConfig;
  db: Db;
  messenger: Messenger;
  llm: LlmClient;
  queue: ApprovalQueue;
  sources: SalesSource[];
  /** Delivery of the approved digest to the team. Without one the digest is only ever shown to the owner. */
  team?: TeamChannel;
  now?: () => number;
}

export class SalesAnalyst {
  readonly store: SalesStore;
  private readonly now: () => number;
  private readonly sources = new Map<SourceId, SalesSource>();

  constructor(private readonly d: SalesDeps) {
    this.store = new SalesStore(d.db);
    this.now = d.now ?? Date.now;
    for (const s of d.sources) this.sources.set(s.id, s);
    // The digest goes to other people in the business's name: always the owner's button, never automatic.
    d.queue.register(KIND_TEAM_DIGEST, { initialLevel: 0, keepManual: true, execute: (p) => this.deliver(p) });
  }

  private async tell(html: string): Promise<void> {
    await this.d.messenger.send(this.d.cfg.ownerChatId, html, undefined, { html: true });
  }

  /** Stores deals (numbers only). A deal seen again is updated, never counted twice. */
  ingest(sourceId: string, sales: Sale[]): { added: number; changed: number } {
    let added = 0;
    let changed = 0;
    for (const s of sales) {
      const r = this.store.upsert(sourceId, s);
      if (r === 'new') added++;
      else if (r === 'changed') changed++;
    }
    log('info', 'sales ingested', { source: sourceId, added, changed });
    return { added, changed };
  }

  async sync(ids: SourceId[]): Promise<{ added: number; changed: number; errors: string[] }> {
    const errors: string[] = [];
    let added = 0;
    let changed = 0;
    for (const id of ids) {
      const src = this.sources.get(id);
      if (!src) { errors.push(`${id}: адаптер не подключён`); continue; }
      let res;
      try {
        res = await src.fetch();
      } catch (e) {
        res = { ok: false as const, error: errMsg(e) };
      }
      if (!res.ok) { errors.push(res.error); log('warn', 'sales source failed', { source: id }); continue; }
      const r = this.ingest(id, res.sales);
      added += r.added;
      changed += r.changed;
    }
    return { added, changed, errors };
  }

  /** The week that ended now against the week before it. */
  report(): PeriodReport {
    return analyse(this.store.all(), this.now(), 7, this.d.cfg);
  }

  async reportText(): Promise<string> {
    const r = this.report();
    const note = await remark(this.d.llm, r.flags, this.d.cfg);
    return ownerReport(r, stuckDeals(this.store.all(), this.now(), this.d.cfg.stuckDays), this.d.cfg, note);
  }

  /** Weekly: the report goes to the owner (it is internal). The team digest, if a team chat exists, waits for the button. */
  async sendReport(): Promise<void> {
    await this.tell(await this.reportText());
    const { teamChatId } = this.d.cfg;
    if (teamChatId !== undefined && this.d.team) {
      await this.d.queue.propose(KIND_TEAM_DIGEST, { text: teamDigest(this.report(), this.d.cfg) }, 'Итоги недели для команды продаж');
    }
  }

  /** Daily: tells the owner about a drop of revenue, once per week. Returns true when an alert was sent. */
  async checkAlerts(): Promise<boolean> {
    const now = this.now();
    const r = this.report();
    if (!r.flags.includes('drop')) return false;
    const key = `drop:${Math.floor(now / (7 * DAY_MS))}`;
    if (this.store.alertedRecently(key, now - 7 * DAY_MS)) return false;
    this.store.markAlerted(key, now);
    await this.tell(dropAlert(r, this.d.cfg));
    return true;
  }

  private async deliver(p: Payload): Promise<void> {
    const text = String(p.text ?? '');
    const res = this.d.team ? await this.d.team.send(text) : { ok: false as const, error: 'канал команды не подключён' };
    if (res.ok) {
      log('info', 'sales digest sent', { channel: this.d.team?.id });
      return;
    }
    log('warn', 'sales digest failed');
    await this.tell(`Не удалось отправить итоги команде: ${escapeHtml(res.error)}`);
  }

  /** Cron: alert check daily at `reportHour`, weekly report on `reportWeekday`. Deals arrive through `ingest` or `sync`. */
  start(): void {
    const { tz, reportHour, reportWeekday } = this.d.cfg;
    schedule('sales-alerts', `0 ${reportHour} * * *`, tz, async () => {
      await this.checkAlerts();
    });
    schedule('sales-report', `30 ${reportHour} * * ${reportWeekday}`, tz, () => this.sendReport());
  }
}
