import { ApprovalQueue, errMsg, escapeHtml, log, schedule, type Db, type LlmClient, type Messenger, type Payload } from '@fir/core';
import type { ReactivationConfig } from './config.js';
import { dueFor } from './due.js';
import { ClientStore, type StoredClient } from './store.js';
import { draftReminder } from './texts.js';
import type { ChannelId, Client, ClientChannel, ClientSource, CrmId } from './types.js';

export const KIND_REMINDER = 'client_reminder';
const DAY = 24 * 3600 * 1000;
/** A visit within this many days after a reminder counts as a returned client. */
const RETURN_WINDOW_DAYS = 30;

export interface ReactivationDeps {
  cfg: ReactivationConfig;
  db: Db;
  messenger: Messenger;
  llm: LlmClient;
  queue: ApprovalQueue;
  sources: ClientSource[];
  channels: ClientChannel[];
  now?: () => number;
}

export class ReactivationAgent {
  readonly store: ClientStore;
  private readonly now: () => number;
  private readonly sources = new Map<CrmId, ClientSource>();
  private readonly channels = new Map<ChannelId, ClientChannel>();

  constructor(private readonly d: ReactivationDeps) {
    this.store = new ClientStore(d.db);
    this.now = d.now ?? Date.now;
    for (const s of d.sources) this.sources.set(s.id, s);
    for (const c of d.channels) this.channels.set(c.id, c);
    // A message to a client goes out in the business's name: always the owner's button, never automatic.
    d.queue.register(KIND_REMINDER, { initialLevel: 0, keepManual: true, execute: (p) => this.deliver(p) });
  }

  /** Takes a client list from any source: adds new clients, refreshes known ones, keeps reminder history. */
  ingest(clients: Client[]): { added: number; updated: number } {
    let added = 0;
    let updated = 0;
    for (const c of clients) {
      if (this.store.upsert(c) === 'added') added++;
      else updated++;
    }
    if (added || updated) log('info', 'reactivation ingest', { added, updated });
    return { added, updated };
  }

  /** One round over the configured sources (the stub ones are reported, never throw). */
  async sync(sourceIds: CrmId[]): Promise<{ added: number; errors: string[] }> {
    const errors: string[] = [];
    let added = 0;
    for (const id of sourceIds) {
      const src = this.sources.get(id);
      if (!src) { errors.push(`${id}: адаптер не подключён`); continue; }
      let res;
      try {
        res = await src.fetch();
      } catch (e) {
        res = { ok: false as const, error: errMsg(e) };
      }
      if (!res.ok) { errors.push(res.error); log('warn', 'reactivation source failed', { source: id }); continue; }
      added += this.ingest(res.clients).added;
    }
    return { added, errors };
  }

  /** Clients due for a reminder now, most overdue first, without those in the cooldown or already waiting for the owner. */
  dueClients(): { client: StoredClient; overdueDays: number; lapsed: boolean }[] {
    const now = this.now();
    const out: { client: StoredClient; overdueDays: number; lapsed: boolean }[] = [];
    for (const c of this.store.all()) {
      const due = dueFor(c, this.d.cfg, now);
      if (!due) continue;
      const last = Math.max(c.lastProposed ?? 0, c.lastSent ?? 0);
      if (last && now - last < this.d.cfg.cooldownDays * DAY) continue;
      out.push({ client: c, overdueDays: due.overdueDays, lapsed: due.lapsed });
    }
    return out.sort((a, b) => b.overdueDays - a.overdueDays);
  }

  /** Daily plan: up to `maxPerDay` drafts to the approval queue and one line to the owner. Nothing goes to clients yet. */
  async plan(): Promise<{ proposed: number; waiting: number }> {
    const due = this.dueClients();
    const batch = due.slice(0, this.d.cfg.maxPerDay);
    for (const x of batch) {
      const dueInfo = dueFor(x.client, this.d.cfg, this.now())!;
      const text = await draftReminder(this.d.llm, x.client, dueInfo, this.d.cfg);
      this.store.markProposed(x.client.externalId, this.now());
      await this.d.queue.propose(
        KIND_REMINDER,
        { text, clientId: x.client.externalId, channel: x.client.channel },
        `Напоминание клиенту ${x.client.name}: не был ${x.overdueDays + dueInfo.intervalDays} дн.`,
      );
    }
    const waiting = due.length - batch.length;
    if (batch.length) {
      await this.d.messenger.send(
        this.d.cfg.ownerChatId,
        `🔔 <b>Возврат клиентов «${escapeHtml(this.d.cfg.businessName)}»</b>\nПодготовил напоминаний: ${batch.length}. Они ждут вашего решения: пока вы не одобрите, клиентам ничего не уходит.${waiting ? `\nЕщё ${waiting} в очереди на завтра.` : ''}`,
        undefined,
        { html: true },
      );
    }
    if (batch.length) log('info', 'reactivation plan', { proposed: batch.length, waiting });
    return { proposed: batch.length, waiting };
  }

  /** After the owner approves: the text goes through the client's channel. A failure is told to the owner, the client is not marked. */
  private async deliver(p: Payload): Promise<void> {
    const c = this.store.get(String(p.clientId));
    if (!c) return;
    if (c.optedOut) {
      await this.d.messenger.send(this.d.cfg.ownerChatId, `Клиент ${escapeHtml(c.name)} отказался от сообщений, напоминание не отправлено.`, undefined, { html: true });
      return;
    }
    const ch = this.channels.get(c.channel) ?? this.channels.get('manual');
    const res = ch ? await ch.send(c.contact, String(p.text ?? '')) : { ok: false as const, error: `${c.channel}: канал не подключён` };
    if (res.ok) {
      this.store.markSent(c.externalId, this.now());
      log('info', 'reactivation sent', { channel: ch!.id });
      return;
    }
    log('warn', 'reactivation send failed', { channel: c.channel });
    await this.d.messenger.send(this.d.cfg.ownerChatId, `Не удалось отправить напоминание клиенту ${escapeHtml(c.name)}: ${escapeHtml(res.error)}`, undefined, { html: true });
  }

  /** The client asked to stop ("стоп"): never written to again, also after a new import. */
  optOut(clientId: string): void {
    this.store.optOut(clientId);
  }

  /** A visit from the CRM. Counts as a returned client when it follows a reminder within the window. */
  recordVisit(clientId: string, at: number = this.now()): { returned: boolean } {
    const c = this.store.get(clientId);
    if (!c) return { returned: false };
    const sentAt = c.lastSent;
    this.store.markReturned(clientId, at);
    return { returned: sentAt !== null && at >= sentAt && at - sentAt <= RETURN_WINDOW_DAYS * DAY };
  }

  /** Weekly numbers: reminders sent, clients who came back after one, clients due now. */
  reportText(): string {
    const to = this.now();
    const all = this.store.all();
    const week = all.filter((c) => c.lastSent !== null && to - c.lastSent <= 7 * DAY).length;
    const back = all.filter((c) => c.lastSent !== null && c.returnedAt !== null && c.returnedAt >= c.lastSent && c.returnedAt - c.lastSent <= RETURN_WINDOW_DAYS * DAY).length;
    return [
      `📈 <b>Возврат клиентов «${escapeHtml(this.d.cfg.businessName)}»: неделя</b>`,
      `Клиентов в базе: ${all.length}`,
      `Напоминаний отправлено за неделю: ${week}`,
      `Вернулись после напоминания (всего): ${back}`,
      `Пора напомнить сейчас: ${this.dueClients().length}`,
    ].join('\n');
  }

  async sendReport(): Promise<void> {
    await this.d.messenger.send(this.d.cfg.ownerChatId, this.reportText(), undefined, { html: true });
  }

  /** Cron: daily plan at `planHour`, weekly report on `reportWeekday`. */
  start(): void {
    const { tz, planHour, reportWeekday } = this.d.cfg;
    schedule('reactivation-plan', `0 ${planHour} * * *`, tz, async () => {
      await this.plan();
    });
    schedule('reactivation-report', `30 ${planHour} * * ${reportWeekday}`, tz, () => this.sendReport());
  }
}
