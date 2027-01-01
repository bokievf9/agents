import { ApprovalQueue, errMsg, escapeHtml, log, schedule, type Db, type Messenger, type Payload } from '@fir/core';
import type { VoiceConfig } from './config.js';
import { inWorkHours, intentOf, mustEscalate, ownerAnswer } from './rules.js';
import { VoiceStore } from './store.js';
import { escalationText, followupText, slowText, weeklyText } from './texts.js';
import type { Call, CallSource, ChannelId, FollowupChannel } from './types.js';

export const KIND_FOLLOWUP = 'voice_followup';
const HOUR = 60 * 60 * 1000;

export interface VoiceDeps {
  cfg: VoiceConfig;
  db: Db;
  messenger: Messenger;
  queue: ApprovalQueue;
  sources: CallSource[];
  /** Follow-up channels by id; `owner` is the fallback (the owner sends the text himself). */
  channels: FollowupChannel[];
  /** Which channel sends approved texts. Default `owner`. */
  channel?: FollowupChannel['id'];
  now?: () => number;
}

/**
 * Voice receptionist (template, 2026-01-01): takes call notes or transcripts, decides the intent by code, prepares one
 * follow-up text per call and waits for the owner's button. The live voice (answering the phone) is a separate pilot.
 */
export class VoiceReceptionist {
  readonly store: VoiceStore;
  private readonly now: () => number;
  private readonly sources = new Map<ChannelId, CallSource>();

  constructor(private readonly d: VoiceDeps) {
    this.store = new VoiceStore(d.db);
    this.now = d.now ?? Date.now;
    for (const s of d.sources) this.sources.set(s.id, s);
    // A text in the business name: only the owner's button, never automatic.
    d.queue.register(KIND_FOLLOWUP, { initialLevel: 0, keepManual: true, execute: (p) => this.deliver(p) });
  }

  private async tell(html: string): Promise<void> {
    await this.d.messenger.send(this.d.cfg.ownerChatId, html, undefined, { html: true });
  }

  /** One card per call; a repeat is ignored. Emergency, money and complaint words go to the owner with no draft. */
  async ingest(channelId: string, calls: Call[]): Promise<{ carded: number; escalated: number; duplicates: number }> {
    let carded = 0;
    let escalated = 0;
    let duplicates = 0;
    for (const c of calls) {
      if (this.store.has(channelId, c.id)) { duplicates++; continue; }
      if (mustEscalate(c.transcript, this.d.cfg)) {
        this.store.add(channelId, c.id, 'other', 'escalated', c.receivedAt);
        await this.tell(escalationText(c.id));
        escalated++;
        continue;
      }
      const intent = intentOf(c.transcript, this.d.cfg);
      this.store.add(channelId, c.id, intent, 'new', c.receivedAt);
      const answer = ownerAnswer(c.transcript, this.d.cfg);
      const text = followupText(c.from, intent, answer, this.d.cfg);
      const label = { booking: 'Просьба о записи', question: 'Вопрос, ответ взят из ваших ответов', callback: 'Пропущенный звонок', other: 'Звонок, вашего ответа на это нет' }[intent];
      await this.d.queue.propose(
        KIND_FOLLOWUP,
        { channel: channelId, callId: c.id, phone: c.phone, text },
        `${label}. Текст звонившему уйдёт после вашей кнопки; время записи и цену агент не называет.`,
      );
      carded++;
    }
    log('info', 'calls ingested', { channel: channelId, carded, escalated, duplicates });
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
      if (!res.ok) { errors.push(res.error); log('warn', 'call source failed', { channel: id }); continue; }
      const r = await this.ingest(id, res.calls);
      carded += r.carded;
      escalated += r.escalated;
      duplicates += r.duplicates;
    }
    return { carded, escalated, duplicates, errors };
  }

  /** The owner called back himself: the waiting call is closed and stops the slow alert. */
  closeCall(channel: string, id: string): boolean {
    const row = this.store.get(channel, id);
    if (!row || row.status !== 'new') return false;
    this.store.setStatus(channel, id, 'closed', this.now());
    return true;
  }

  /** Inside working hours: one alert for calls waiting longer than the limit, each flagged once. Outside hours nothing is sent. */
  async slaTick(): Promise<number> {
    const t = this.now();
    if (!inWorkHours(t, this.d.cfg)) return 0;
    const slow = this.store.waiting().filter((r) => !r.flagged && t - r.received_at > this.d.cfg.slaHours * HOUR);
    if (!slow.length) return 0;
    for (const r of slow) this.store.flag(r.channel, r.call_id);
    await this.tell(slowText(slow.map((r) => ({ id: r.call_id, ageH: Math.round((t - r.received_at) / HOUR) }))));
    return slow.length;
  }

  private pickChannel(): FollowupChannel | undefined {
    const wanted = this.d.channel ?? 'owner';
    return this.d.channels.find((x) => x.id === wanted) ?? this.d.channels.find((x) => x.id === 'owner');
  }

  private async deliver(p: Payload): Promise<void> {
    const channel = String(p.channel ?? '');
    const id = String(p.callId ?? '');
    const row = this.store.get(channel, id);
    if (!row || row.status !== 'new') {
      await this.tell(`Не отправлено ${escapeHtml(id)}: звонок уже обработан или не найден.`);
      return;
    }
    // The owner may have edited the text: the edited text goes out, never the first draft.
    const ch = this.pickChannel();
    const res = ch ? await ch.send({ callId: id, phone: String(p.phone ?? ''), text: String(p.text ?? '') }) : { ok: false as const, error: 'канал отправки не подключён' };
    if (res.ok) {
      this.store.setStatus(channel, id, 'followed', this.now());
      log('info', 'followup delivered', { channel: ch?.id });
      return;
    }
    log('warn', 'followup send failed');
    await this.tell(`Не удалось отправить текст по звонку ${escapeHtml(id)}: ${escapeHtml(res.error)}`);
  }

  async sendWeekly(): Promise<void> {
    await this.tell(weeklyText(this.store.stats(this.now(), this.d.cfg.slaHours * HOUR), this.d.cfg));
  }

  /** Cron: the waiting check every hour, the report on `reportWeekday`. Calls arrive through `ingest` and `sync`. */
  start(): void {
    const { tz, reportHour, reportWeekday } = this.d.cfg;
    schedule('voice-sla', '0 * * * *', tz, async () => {
      await this.slaTick();
    });
    schedule('voice-weekly', `0 ${reportHour} * * ${reportWeekday}`, tz, () => this.sendWeekly());
  }
}
