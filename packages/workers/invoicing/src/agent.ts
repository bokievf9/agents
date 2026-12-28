import { ApprovalQueue, errMsg, escapeHtml, log, schedule, type Db, type Messenger, type Payload } from '@fir/core';
import type { InvoicingConfig } from './config.js';
import { lintDeal } from './lint.js';
import { DocStore } from './store.js';
import { cardNote, reminderText, renderDoc, weeklyText } from './texts.js';
import type { Deal, DealSource, DealSourceId, DocSender } from './types.js';

export const KIND_DOC = 'invoicing_doc';
export const KIND_REMIND = 'invoicing_reminder';
const DAY_MS = 24 * 3600 * 1000;

export interface InvoicingDeps {
  cfg: InvoicingConfig;
  db: Db;
  messenger: Messenger;
  queue: ApprovalQueue;
  sources: DealSource[];
  /** Senders by id; `owner` is the fallback (the owner hands the document over). */
  senders: DocSender[];
  /** Which sender delivers approved documents. Default `owner`. */
  sender?: DocSender['id'];
  now?: () => number;
}

export class Invoicing {
  readonly store: DocStore;
  private readonly now: () => number;
  private readonly sources = new Map<DealSourceId, DealSource>();

  constructor(private readonly d: InvoicingDeps) {
    this.store = new DocStore(d.db);
    this.now = d.now ?? Date.now;
    for (const s of d.sources) this.sources.set(s.id, s);
    // Money and a document in the business's name: locked, only the owner's button, never automatic.
    d.queue.register(KIND_DOC, { initialLevel: 0, locked: true, keepManual: true, execute: (p) => this.deliver(p, false) });
    d.queue.register(KIND_REMIND, { initialLevel: 0, locked: true, keepManual: true, execute: (p) => this.deliver(p, true) });
  }

  private async tell(html: string): Promise<void> {
    await this.d.messenger.send(this.d.cfg.ownerChatId, html, undefined, { html: true });
  }

  /** One document per deal: a repeat is not issued twice. Each new document goes to the owner as a card. */
  async ingest(sourceId: string, deals: Deal[]): Promise<{ issued: number; duplicates: number }> {
    let issued = 0;
    let duplicates = 0;
    for (const deal of deals) {
      if (this.store.has(sourceId, deal.id)) { duplicates++; continue; }
      const t = this.now();
      const number = this.store.nextNumber(this.d.cfg.prefix, new Date(t).getUTCFullYear());
      const doc = renderDoc(deal, number, t, this.d.cfg);
      const due = t + (deal.dueDays ?? this.d.cfg.defaultDueDays) * DAY_MS;
      this.store.add({ source: sourceId, dealId: deal.id, number, kind: deal.kind, client: deal.client, contact: deal.contact, total: doc.total, issuedAt: t, dueAt: due });
      const lint = lintDeal(deal, this.d.cfg);
      const label = deal.kind === 'invoice' ? 'Счёт' : 'Акт';
      await this.d.queue.propose(KIND_DOC, { number, text: doc.text, to: deal.contact }, `${label} ${number}, ${deal.client}${cardNote(lint.issues)}`);
      issued++;
    }
    log('info', 'deals ingested', { source: sourceId, issued, duplicates });
    return { issued, duplicates };
  }

  async sync(ids: DealSourceId[]): Promise<{ issued: number; duplicates: number; errors: string[] }> {
    const errors: string[] = [];
    let issued = 0;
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
      if (!res.ok) { errors.push(res.error); log('warn', 'deal source failed', { source: id }); continue; }
      const r = await this.ingest(id, res.deals);
      issued += r.issued;
      duplicates += r.duplicates;
    }
    return { issued, duplicates, errors };
  }

  /** The owner says the money arrived. Reminders stop at once. */
  markPaid(number: string): boolean {
    const row = this.store.byNumber(number);
    if (!row || row.status === 'paid' || row.status === 'void') return false;
    this.store.mark(number, 'paid', this.now());
    return true;
  }

  /** The owner cancels a document. */
  void(number: string): boolean {
    const row = this.store.byNumber(number);
    if (!row || row.status === 'paid') return false;
    this.store.mark(number, 'void', this.now());
    return true;
  }

  /** Daily: a reminder card per overdue invoice, limited by count and gap. Nothing goes to the client before the owner's button. */
  async remindTick(): Promise<number> {
    const { cfg } = this.d;
    const t = this.now();
    let n = 0;
    for (const r of this.store.overdue(t)) {
      if (r.reminders >= cfg.maxReminders) continue;
      if (r.last_reminder_at !== null && t - r.last_reminder_at < cfg.reminderGapDays * DAY_MS) continue;
      this.store.remind(r.number, t);
      await this.d.queue.propose(KIND_REMIND, { number: r.number, text: reminderText({ number: r.number, client: r.client, total: r.total, dueAt: r.due_at }, cfg), to: r.contact }, `Напоминание по счёту ${r.number}, ${r.client}`);
      n++;
    }
    return n;
  }

  private async deliver(p: Payload, reminder: boolean): Promise<void> {
    const number = String(p.number ?? '');
    const row = this.store.byNumber(number);
    if (!row || row.status === 'paid' || row.status === 'void') {
      await this.tell(`Не отправлено ${escapeHtml(number)}: документ оплачен, отменён или не найден.`);
      return;
    }
    // The owner may have edited the text: the edited text goes out, never the first draft.
    const text = String(p.text ?? '');
    const to = String(p.to ?? '');
    const wanted = to ? (this.d.sender ?? 'owner') : 'owner';
    const sender = this.d.senders.find((x) => x.id === wanted) ?? this.d.senders.find((x) => x.id === 'owner');
    const res = sender ? await sender.send(to, { number, text }) : { ok: false as const, error: 'канал отправки не подключён' };
    if (res.ok) {
      if (!reminder) this.store.mark(number, 'sent', this.now());
      log('info', 'document delivered', { sender: sender?.id, reminder });
      return;
    }
    log('warn', 'document send failed');
    await this.tell(`Не удалось отправить ${escapeHtml(number)}: ${escapeHtml(res.error)}`);
  }

  async sendWeekly(): Promise<void> {
    await this.tell(weeklyText(this.store.stats(this.now()), this.d.cfg));
  }

  /** Cron: reminders cards every day, the report on `reportWeekday`. Deals arrive through `ingest` or `sync`. */
  start(): void {
    const { tz, reminderHour, reportWeekday } = this.d.cfg;
    schedule('invoicing-remind', `0 ${reminderHour} * * *`, tz, async () => {
      await this.remindTick();
    });
    schedule('invoicing-weekly', `30 ${reminderHour} * * ${reportWeekday}`, tz, () => this.sendWeekly());
  }
}
