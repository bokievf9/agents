import { ApprovalQueue, errMsg, escapeHtml, log, schedule, type Db, type Messenger, type Payload } from '@fir/core';
import type { HrConfig } from './config.js';
import { ignoredTraits, inWorkHours, mustEscalate, rank, screen } from './screen.js';
import { CandidateStore } from './store.js';
import { cardNote, declineText, escalationText, inviteText, slowText, weeklyText } from './texts.js';
import type { Application, ApplicationSource, ApplicationSourceId, MessageSender } from './types.js';

export const KIND_INVITE = 'hrscreening_invite';
export const KIND_DECLINE = 'hrscreening_decline';
const HOUR = 60 * 60 * 1000;

export interface HrDeps {
  cfg: HrConfig;
  db: Db;
  messenger: Messenger;
  queue: ApprovalQueue;
  sources: ApplicationSource[];
  /** Senders by id; `owner` is the fallback (the owner hands the message over). */
  senders: MessageSender[];
  /** Which sender delivers approved messages. Default `owner`. */
  sender?: MessageSender['id'];
  now?: () => number;
}

export class HrScreening {
  readonly store: CandidateStore;
  private readonly now: () => number;
  private readonly sources = new Map<ApplicationSourceId, ApplicationSource>();

  constructor(private readonly d: HrDeps) {
    this.store = new CandidateStore(d.db);
    this.now = d.now ?? Date.now;
    for (const s of d.sources) this.sources.set(s.id, s);
    // A message to a candidate in the business's name: only the owner's button, never automatic, for both kinds.
    d.queue.register(KIND_INVITE, { initialLevel: 0, keepManual: true, execute: (p) => this.deliver(p, 'invited') });
    d.queue.register(KIND_DECLINE, { initialLevel: 0, keepManual: true, execute: (p) => this.deliver(p, 'declined') });
  }

  private async tell(html: string): Promise<void> {
    await this.d.messenger.send(this.d.cfg.ownerChatId, html, undefined, { html: true });
  }

  /**
   * One card per application; a repeat is ignored. Pay, contract and legal words go to the owner with no card.
   * The agent only checks the owner's requirements and proposes an invitation: it never refuses anyone.
   */
  async ingest(sourceId: string, applications: Application[]): Promise<{ carded: number; escalated: number; duplicates: number }> {
    let carded = 0;
    let escalated = 0;
    let duplicates = 0;
    const ordered = applications.map((a) => ({ a, checks: screen(a.text, this.d.cfg) })).sort((x, y) => rank(y.checks) - rank(x.checks));
    for (const { a, checks } of ordered) {
      if (this.store.has(sourceId, a.id)) { duplicates++; continue; }
      const key = `${sourceId}:${a.id}`;
      if (mustEscalate(a.text, this.d.cfg)) {
        this.store.add({ source: sourceId, id: a.id, from: a.from, contact: a.contact, status: 'escalated', score: 0, receivedAt: a.receivedAt });
        await this.tell(escalationText(a.from, key));
        escalated++;
        continue;
      }
      this.store.add({ source: sourceId, id: a.id, from: a.from, contact: a.contact, status: 'new', score: rank(checks), receivedAt: a.receivedAt });
      const ignored = ignoredTraits(a.text, this.d.cfg);
      log('info', 'application carded', { source: sourceId, ignoredTraits: ignored });
      await this.d.queue.propose(
        KIND_INVITE,
        { source: sourceId, applicationId: a.id, text: inviteText(a.from, this.d.cfg), to: a.contact },
        `Кандидат ${a.from}, вакансия «${this.d.cfg.vacancy}». ${cardNote(checks)}`,
      );
      carded++;
    }
    log('info', 'applications ingested', { source: sourceId, carded, escalated, duplicates });
    return { carded, escalated, duplicates };
  }

  async sync(ids: ApplicationSourceId[]): Promise<{ carded: number; escalated: number; duplicates: number; errors: string[] }> {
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
      if (!res.ok) { errors.push(res.error); log('warn', 'application source failed', { source: id }); continue; }
      const r = await this.ingest(id, res.applications);
      carded += r.carded;
      escalated += r.escalated;
      duplicates += r.duplicates;
    }
    return { carded, escalated, duplicates, errors };
  }

  /** Only the owner decides to say no: this proposes a polite answer, which still needs the button. Never called by the agent itself. */
  async proposeDecline(source: string, applicationId: string): Promise<boolean> {
    const row = this.store.get(source, applicationId);
    if (!row || row.status !== 'new') return false;
    await this.d.queue.propose(
      KIND_DECLINE,
      { source, applicationId, text: declineText(row.from_name, this.d.cfg), to: row.contact },
      `Вежливый ответ кандидату ${row.from_name} по вашему решению.`,
    );
    return true;
  }

  /** The owner handled the candidate himself: it is no longer waiting. */
  closeCandidate(source: string, id: string): boolean {
    const row = this.store.get(source, id);
    if (!row || row.status === 'invited' || row.status === 'declined' || row.status === 'closed') return false;
    this.store.setStatus(source, id, 'closed', this.now());
    return true;
  }

  /** Inside working hours: one alert for candidates waiting longer than the limit, each flagged once. Outside hours nothing is sent. */
  async slaTick(): Promise<number> {
    const t = this.now();
    if (!inWorkHours(t, this.d.cfg)) return 0;
    const slow = this.store.waiting().filter((r) => !r.flagged && t - r.received_at > this.d.cfg.slaHours * HOUR);
    if (!slow.length) return 0;
    for (const r of slow) this.store.flag(r.source, r.application_id);
    await this.tell(slowText(slow.map((r) => ({ id: `${r.source}:${r.application_id}`, from: r.from_name, ageH: Math.round((t - r.received_at) / HOUR) }))));
    return slow.length;
  }

  private async deliver(p: Payload, outcome: 'invited' | 'declined'): Promise<void> {
    const source = String(p.source ?? '');
    const id = String(p.applicationId ?? '');
    const row = this.store.get(source, id);
    if (!row || row.status !== 'new') {
      await this.tell(`Не отправлено ${escapeHtml(source)}:${escapeHtml(id)}: кандидат уже обработан или не найден.`);
      return;
    }
    // The owner may have edited the text: the edited text goes out, never the first draft.
    const text = String(p.text ?? '');
    const to = String(p.to ?? '');
    const wanted = to ? (this.d.sender ?? 'owner') : 'owner';
    const sender = this.d.senders.find((x) => x.id === wanted) ?? this.d.senders.find((x) => x.id === 'owner');
    const res = sender ? await sender.send(to, { applicationId: id, text }) : { ok: false as const, error: 'канал отправки не подключён' };
    if (res.ok) {
      this.store.setStatus(source, id, outcome, this.now());
      log('info', 'message delivered', { sender: sender?.id, outcome });
      return;
    }
    log('warn', 'message send failed');
    await this.tell(`Не удалось отправить ${escapeHtml(source)}:${escapeHtml(id)}: ${escapeHtml(res.error)}`);
  }

  async sendWeekly(): Promise<void> {
    await this.tell(weeklyText(this.store.stats(this.now(), this.d.cfg.slaHours * HOUR), this.d.cfg));
  }

  /** Cron: the waiting check every hour, the report on `reportWeekday`. Applications arrive through `ingest` or `sync`. */
  start(): void {
    const { tz, reportHour, reportWeekday } = this.d.cfg;
    schedule('hrscreening-sla', '0 * * * *', tz, async () => {
      await this.slaTick();
    });
    schedule('hrscreening-weekly', `0 ${reportHour} * * ${reportWeekday}`, tz, () => this.sendWeekly());
  }
}
