import { ApprovalQueue, errMsg, escapeHtml, log, schedule, type Db, type LlmClient, type Messenger, type Payload } from '@fir/core';
import type { DmConfig } from './config.js';
import { faqFor } from './config.js';
import { classify, findPhone } from './intent.js';
import { DmStore } from './store.js';
import { draftReply, followupText } from './texts.js';
import type { ChannelId, Dm, DmSource, Intent, ReplyChannel, SourceId } from './types.js';

export const KIND_REPLY = 'dm_reply';
export const KIND_FOLLOWUP = 'dm_followup';
const HOUR_MS = 3600 * 1000;
const DAY_MS = 24 * HOUR_MS;

export interface DmDeps {
  cfg: DmConfig;
  db: Db;
  messenger: Messenger;
  llm: LlmClient;
  queue: ApprovalQueue;
  sources: DmSource[];
  channels: ReplyChannel[];
  now?: () => number;
}

export type Outcome = 'duplicate' | 'opted_out' | 'complaint' | 'drafted' | 'limit';

export class DmAgent {
  readonly store: DmStore;
  private readonly now: () => number;
  private readonly sources = new Map<SourceId, DmSource>();
  private readonly channels = new Map<ChannelId, ReplyChannel>();

  constructor(private readonly d: DmDeps) {
    this.store = new DmStore(d.db);
    this.now = d.now ?? Date.now;
    for (const s of d.sources) this.sources.set(s.id, s);
    for (const c of d.channels) this.channels.set(c.id, c);
    // Every message goes out in the business's name: always the owner's button, never automatic.
    d.queue.register(KIND_REPLY, { initialLevel: 0, keepManual: true, execute: (p) => this.deliver(p) });
    d.queue.register(KIND_FOLLOWUP, { initialLevel: 0, keepManual: true, execute: (p) => this.deliver(p) });
  }

  private async tell(html: string): Promise<void> {
    await this.d.messenger.send(this.d.cfg.ownerChatId, html, undefined, { html: true });
  }

  /** One incoming message: classify by rules, keep facts only, prepare a draft for the owner. Sends nothing to the client. */
  async receive(m: Dm): Promise<Outcome> {
    if (this.store.seen(m.channel, m.id)) return 'duplicate';
    const intent = classify(m.text);
    const phone = findPhone(m.text);
    this.store.record(m, intent, phone);
    const t = this.store.thread(m.channel, m.threadId)!;
    log('info', 'dm received', { channel: m.channel, intent });
    if (intent === 'stop' || t.optedOut) {
      if (intent === 'stop') await this.tell(`🛑 Клиент ${escapeHtml(m.name)} (${m.channel}) просит не писать. Агент больше не готовит ему сообщений.`);
      return 'opted_out';
    }
    if (intent === 'complaint') {
      this.store.markLead(m.channel, m.threadId);
      await this.tell(`⚠️ Жалоба от клиента ${escapeHtml(m.name)} (${m.channel}). Агент не отвечает на жалобы сам: ответьте лично.`);
      return 'complaint';
    }
    if (this.store.proposedSince(this.now() - DAY_MS) >= this.d.cfg.maxPerDay) return 'limit';
    const isLead = intent === 'booking' || intent === 'order' || phone !== null;
    if (isLead && !t.lead) {
      this.store.markLead(m.channel, m.threadId);
      await this.tell(`🔔 Новая заявка: ${escapeHtml(m.name)} (${m.channel}), тема: ${intent === 'order' ? 'заказ' : intent === 'booking' ? 'запись' : 'контакт'}${phone ? ', оставил телефон' : ''}.`);
    }
    const needContact = isLead && !t.phone;
    const { text } = await draftReply(this.d.llm, m.name, intent, needContact, this.d.cfg);
    this.store.markProposed(m.channel, m.threadId, this.now());
    await this.d.queue.propose(
      KIND_REPLY,
      { text, channel: m.channel, threadId: m.threadId },
      `Ответ клиенту ${m.name}: ${faqFor(this.d.cfg, intent) ? 'готовый ответ владельца' : 'передача менеджеру'}`,
    );
    return 'drafted';
  }

  async receiveAll(messages: Dm[]): Promise<Record<Outcome, number>> {
    const out: Record<Outcome, number> = { duplicate: 0, opted_out: 0, complaint: 0, drafted: 0, limit: 0 };
    for (const m of [...messages].sort((a, b) => a.at - b.at)) out[await this.receive(m)]++;
    return out;
  }

  async sync(sourceIds: SourceId[]): Promise<{ messages: number; errors: string[] }> {
    const errors: string[] = [];
    let messages = 0;
    for (const id of sourceIds) {
      const src = this.sources.get(id);
      if (!src) { errors.push(`${id}: адаптер не подключён`); continue; }
      let res;
      try {
        res = await src.fetch();
      } catch (e) {
        res = { ok: false as const, error: errMsg(e) };
      }
      if (!res.ok) { errors.push(res.error); log('warn', 'dm source failed', { source: id }); continue; }
      const r = await this.receiveAll(res.messages);
      messages += r.drafted + r.complaint + r.opted_out;
    }
    return { messages, errors };
  }

  /** Leads that went silent after our reply: one follow-up draft each, never twice, never to an opted-out client. */
  async followups(): Promise<number> {
    const now = this.now();
    let n = 0;
    for (const t of this.store.threads()) {
      if (!t.lead || t.optedOut || t.followedUp || t.lastReplySent === null) continue;
      if (t.lastIn > t.lastReplySent) continue;
      if (now - t.lastReplySent < this.d.cfg.followupHours * HOUR_MS) continue;
      this.store.markFollowedUp(t.channel, t.threadId);
      await this.d.queue.propose(KIND_FOLLOWUP, { text: followupText(t.name, this.d.cfg), channel: t.channel, threadId: t.threadId }, `Напоминание клиенту ${t.name}`);
      n++;
    }
    if (n) await this.tell(`💬 <b>«${escapeHtml(this.d.cfg.businessName)}»</b>: подготовил напоминаний заявкам без ответа: ${n}. Они ждут вашего решения.`);
    return n;
  }

  /** After the owner approves: the text goes through the client's channel. A failure is told to the owner. */
  private async deliver(p: Payload): Promise<void> {
    const channel = String(p.channel) as ChannelId;
    const threadId = String(p.threadId);
    const t = this.store.thread(channel, threadId);
    if (!t) return;
    if (t.optedOut) {
      await this.tell(`Клиент ${escapeHtml(t.name)} просил не писать, сообщение не отправлено.`);
      return;
    }
    const ch = this.channels.get(channel) ?? this.channels.get('manual');
    const res = ch ? await ch.send(threadId, String(p.text ?? '')) : { ok: false as const, error: `${channel}: канал не подключён` };
    if (res.ok) {
      this.store.markSent(channel, threadId, this.now());
      log('info', 'dm sent', { channel: ch!.id });
      return;
    }
    log('warn', 'dm send failed', { channel });
    await this.tell(`Не удалось отправить ответ клиенту ${escapeHtml(t.name)}: ${escapeHtml(res.error)}`);
  }

  optOut(channel: ChannelId, threadId: string): void {
    this.store.optOut(channel, threadId);
  }

  /** Weekly report. Numbers only from the store; intents without an owner answer show which answers to write next. */
  reportText(): string {
    const since = this.now() - 7 * DAY_MS;
    const c = this.store.countsSince(since);
    const leads = this.store.threads().filter((t) => t.lead && t.lastIn >= since).length;
    const gaps: Intent[] = (Object.keys(c.byIntent) as Intent[]).filter((i) => i !== 'stop' && i !== 'complaint' && !faqFor(this.d.cfg, i));
    const lines = [
      `💬 <b>Менеджер сообщений «${escapeHtml(this.d.cfg.businessName)}»: неделя</b>`,
      `Сообщений: ${c.messages}, заявок: ${leads}`,
      `Ответов подготовлено: ${this.store.proposedSince(since)}, отправлено после одобрения: ${this.store.sentSince(since)}`,
    ];
    if (gaps.length) lines.push(`Темы без готового ответа (пишите их в FAQ): ${gaps.map((i) => `${i} ${c.byIntent[i]}`).join(', ')}`);
    return lines.join('\n');
  }

  async sendReport(): Promise<void> {
    await this.tell(this.reportText());
  }

  /** Cron: follow-ups daily at `followupHour`, weekly report on `reportWeekday`. Incoming messages arrive through `receive` or `sync`. */
  start(): void {
    const { tz, followupHour, reportWeekday } = this.d.cfg;
    schedule('dm-followups', `0 ${followupHour} * * *`, tz, async () => {
      await this.followups();
    });
    schedule('dm-report', `30 ${followupHour} * * ${reportWeekday}`, tz, () => this.sendReport());
  }
}
