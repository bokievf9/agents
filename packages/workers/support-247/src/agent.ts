import { ApprovalQueue, errMsg, escapeHtml, log, schedule, type Db, type LlmClient, type Messenger, type Payload } from '@fir/core';
import type { SupportConfig } from './config.js';
import { inWorkHours, routeOf } from './route.js';
import { InquiryStore } from './store.js';
import { cardNote, draftReply, escalationText, faqReply, slowText, weeklyText } from './texts.js';
import type { Inquiry, InquirySource, InquirySourceId, ReplySender } from './types.js';

export const KIND_REPLY = 'support247_reply';
const MIN = 60 * 1000;

export interface SupportDeps {
  cfg: SupportConfig;
  db: Db;
  messenger: Messenger;
  queue: ApprovalQueue;
  llm: LlmClient;
  sources: InquirySource[];
  /** Senders by id; `owner` is the fallback (the owner hands the answer over). */
  senders: ReplySender[];
  /** Which sender delivers approved answers. Default `owner`. */
  sender?: ReplySender['id'];
  now?: () => number;
}

export class Support247 {
  readonly store: InquiryStore;
  private readonly now: () => number;
  private readonly sources = new Map<InquirySourceId, InquirySource>();

  constructor(private readonly d: SupportDeps) {
    this.store = new InquiryStore(d.db);
    this.now = d.now ?? Date.now;
    for (const s of d.sources) this.sources.set(s.id, s);
    // A message to a client in the business's name: only the owner's button, never automatic.
    d.queue.register(KIND_REPLY, { initialLevel: 0, keepManual: true, execute: (p) => this.deliver(p) });
  }

  private async tell(html: string): Promise<void> {
    await this.d.messenger.send(this.d.cfg.ownerChatId, html, undefined, { html: true });
  }

  /** One card per inquiry; a repeat is ignored. Sensitive topics go to a person with no draft at all. */
  async ingest(sourceId: string, inquiries: Inquiry[]): Promise<{ drafted: number; escalated: number; duplicates: number }> {
    let drafted = 0;
    let escalated = 0;
    let duplicates = 0;
    for (const q of inquiries) {
      if (this.store.has(sourceId, q.id)) { duplicates++; continue; }
      const { route, match } = routeOf(q.text, this.d.cfg);
      const key = `${sourceId}:${q.id}`;
      if (route === 'escalate') {
        this.store.add({ source: sourceId, id: q.id, from: q.from, contact: q.contact, route, status: 'escalated', receivedAt: q.receivedAt });
        await this.tell(escalationText(q.from, q.text, key));
        escalated++;
        continue;
      }
      let text: string;
      if (route === 'faq' && match) {
        text = faqReply(match.entry.answer, q.from, this.d.cfg);
      } else {
        text = (await draftReply(this.d.llm, q.text, q.from, this.d.cfg)).text;
      }
      this.store.add({ source: sourceId, id: q.id, from: q.from, contact: q.contact, route, status: 'new', receivedAt: q.receivedAt });
      await this.d.queue.propose(KIND_REPLY, { source: sourceId, inquiryId: q.id, text, to: q.contact }, `Ответ клиенту ${q.from}. ${cardNote(route, q.text, match?.entry.id)}`);
      drafted++;
    }
    log('info', 'inquiries ingested', { source: sourceId, drafted, escalated, duplicates });
    return { drafted, escalated, duplicates };
  }

  async sync(ids: InquirySourceId[]): Promise<{ drafted: number; escalated: number; duplicates: number; errors: string[] }> {
    const errors: string[] = [];
    let drafted = 0;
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
      if (!res.ok) { errors.push(res.error); log('warn', 'inquiry source failed', { source: id }); continue; }
      const r = await this.ingest(id, res.inquiries);
      drafted += r.drafted;
      escalated += r.escalated;
      duplicates += r.duplicates;
    }
    return { drafted, escalated, duplicates, errors };
  }

  /** The owner answered an escalated inquiry himself: it is no longer open. */
  closeInquiry(source: string, id: string): boolean {
    const row = this.store.get(source, id);
    if (!row || row.status === 'answered' || row.status === 'closed') return false;
    this.store.close(source, id);
    return true;
  }

  /** Inside working hours: one alert for inquiries open longer than the limit, each flagged once. Outside hours nothing is sent. */
  async slaTick(): Promise<number> {
    const t = this.now();
    if (!inWorkHours(t, this.d.cfg)) return 0;
    const slow = this.store.open().filter((r) => !r.flagged && t - r.received_at > this.d.cfg.slaMinutes * MIN);
    if (!slow.length) return 0;
    for (const r of slow) this.store.flag(r.source, r.inquiry_id);
    await this.tell(slowText(slow.map((r) => ({ id: `${r.source}:${r.inquiry_id}`, from: r.from_name, ageMin: Math.round((t - r.received_at) / MIN) }))));
    return slow.length;
  }

  private async deliver(p: Payload): Promise<void> {
    const source = String(p.source ?? '');
    const id = String(p.inquiryId ?? '');
    const row = this.store.get(source, id);
    if (!row || row.status === 'answered' || row.status === 'closed') {
      await this.tell(`Не отправлено ${escapeHtml(source)}:${escapeHtml(id)}: обращение уже закрыто или не найдено.`);
      return;
    }
    // The owner may have edited the text: the edited text goes out, never the first draft.
    const text = String(p.text ?? '');
    const to = String(p.to ?? '');
    const wanted = to ? (this.d.sender ?? 'owner') : 'owner';
    const sender = this.d.senders.find((x) => x.id === wanted) ?? this.d.senders.find((x) => x.id === 'owner');
    const res = sender ? await sender.send(to, { inquiryId: id, text }) : { ok: false as const, error: 'канал отправки не подключён' };
    if (res.ok) {
      this.store.markAnswered(source, id, this.now());
      log('info', 'reply delivered', { sender: sender?.id });
      return;
    }
    log('warn', 'reply send failed');
    await this.tell(`Не удалось отправить ответ ${escapeHtml(source)}:${escapeHtml(id)}: ${escapeHtml(res.error)}`);
  }

  async sendWeekly(): Promise<void> {
    await this.tell(weeklyText(this.store.stats(this.now(), this.d.cfg.slaMinutes * MIN), this.d.cfg));
  }

  /** Cron: the response-time check every 15 minutes, the report on `reportWeekday`. Inquiries arrive through `ingest` or `sync`. */
  start(): void {
    const { tz, reportHour, reportWeekday } = this.d.cfg;
    schedule('support247-sla', '*/15 * * * *', tz, async () => {
      await this.slaTick();
    });
    schedule('support247-weekly', `0 ${reportHour} * * ${reportWeekday}`, tz, () => this.sendWeekly());
  }
}
