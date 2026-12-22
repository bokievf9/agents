import { ApprovalQueue, errMsg, escapeHtml, log, schedule, type Db, type LlmClient, type Messenger, type Payload } from '@fir/core';
import type { TutorConfig } from './config.js';
import { DAY_MS, dueAt, review, type Grade } from './fsrs.js';
import { TutorStore, type StoredStudent } from './store.js';
import { draftReminder } from './texts.js';
import type { Card, ChannelId, ContentId, ContentSource, Student, StudentChannel } from './types.js';

export const KIND_REMINDER = 'student_reminder';

export interface TutorDeps {
  cfg: TutorConfig;
  db: Db;
  messenger: Messenger;
  llm: LlmClient;
  queue: ApprovalQueue;
  sources: ContentSource[];
  channels: StudentChannel[];
  now?: () => number;
}

export class TutorAgent {
  readonly store: TutorStore;
  private readonly now: () => number;
  private readonly sources = new Map<ContentId, ContentSource>();
  private readonly channels = new Map<ChannelId, StudentChannel>();

  constructor(private readonly d: TutorDeps) {
    this.store = new TutorStore(d.db);
    this.now = d.now ?? Date.now;
    for (const s of d.sources) this.sources.set(s.id, s);
    for (const c of d.channels) this.channels.set(c.id, c);
    // A message to a student goes out in the school's name: always the owner's button, never automatic.
    d.queue.register(KIND_REMINDER, { initialLevel: 0, keepManual: true, execute: (p) => this.deliver(p) });
  }

  /** Takes cards and students from any source: adds new ones, refreshes known ones, keeps all progress. */
  ingest(content: { cards?: Card[]; students?: Student[] }): { cards: number; students: number } {
    let cards = 0;
    let students = 0;
    let seq = this.store.cardCount();
    for (const c of content.cards ?? []) if (this.store.upsertCard(c, seq++) === 'added') cards++;
    for (const s of content.students ?? []) if (this.store.upsertStudent(s) === 'added') students++;
    if (cards || students) log('info', 'tutor ingest', { cards, students });
    return { cards, students };
  }

  async sync(sourceIds: ContentId[]): Promise<{ cards: number; students: number; errors: string[] }> {
    const errors: string[] = [];
    let cards = 0;
    let students = 0;
    for (const id of sourceIds) {
      const src = this.sources.get(id);
      if (!src) { errors.push(`${id}: адаптер не подключён`); continue; }
      let res;
      try {
        res = await src.fetch();
      } catch (e) {
        res = { ok: false as const, error: errMsg(e) };
      }
      if (!res.ok) { errors.push(res.error); log('warn', 'tutor source failed', { source: id }); continue; }
      const r = this.ingest(res);
      cards += r.cards;
      students += r.students;
    }
    return { cards, students, errors };
  }

  /** Cards the student has seen and that are due now, most overdue first. */
  dueCards(studentId: string): Card[] {
    const now = this.now();
    return this.store.memories(studentId)
      .filter((m) => m.due <= now)
      .sort((a, b) => a.due - b.due)
      .map((m) => this.store.card(m.cardId))
      .filter((c): c is Card & { seq: number } => c !== null);
  }

  /** Cards in the course order the student has not met yet. */
  newCards(studentId: string): Card[] {
    const seen = new Set(this.store.memories(studentId).map((m) => m.cardId));
    return this.store.cards().filter((c) => !seen.has(c.id));
  }

  /** New cards the student may still meet today (limit per local day). */
  private newLeftToday(studentId: string): number {
    const since = this.now() - DAY_MS;
    const metToday = this.store.memories(studentId).filter((m) => m.reps > 0 && m.lastReview >= since && m.reps === 1).length;
    return Math.max(0, this.d.cfg.newPerDay - metToday);
  }

  /** One practice session: due cards first, then new ones within the daily limit. */
  session(studentId: string): Card[] {
    const size = this.d.cfg.sessionSize;
    const due = this.dueCards(studentId).slice(0, size);
    const fresh = this.newCards(studentId).slice(0, Math.min(this.newLeftToday(studentId), size - due.length));
    return [...due, ...fresh];
  }

  /** The student's answer to one card: 1 again, 2 hard, 3 good, 4 easy. Returns when it comes back. */
  answer(studentId: string, cardId: string, grade: Grade): { dueAt: number } | null {
    if (!this.store.student(studentId) || !this.store.card(cardId)) return null;
    const now = this.now();
    const prev = this.store.memory(studentId, cardId);
    const elapsed = prev ? (now - prev.lastReview) / DAY_MS : 0;
    const mem = review(prev, grade, elapsed);
    const due = dueAt(mem, grade, now, this.d.cfg.tz);
    this.store.saveMemory({ ...mem, studentId, cardId, due, lastReview: now });
    this.store.logAnswer(studentId, cardId, now, grade);
    return { dueAt: due };
  }

  /** Students worth a reminder now: enough cards waiting, not practised today, outside the cooldown. */
  remindable(): { student: StoredStudent; dueCount: number }[] {
    const now = this.now();
    const out: { student: StoredStudent; dueCount: number }[] = [];
    for (const s of this.store.students()) {
      if (s.optedOut) continue;
      const dueCount = this.dueCards(s.externalId).length;
      if (dueCount < this.d.cfg.minDueToRemind) continue;
      const last = Math.max(s.lastProposed ?? 0, s.lastSent ?? 0);
      if (last && now - last < this.d.cfg.cooldownDays * DAY_MS) continue;
      const practised = this.store.lastAnswer(s.externalId);
      if (practised !== null && now - practised < DAY_MS) continue;
      out.push({ student: s, dueCount });
    }
    return out.sort((a, b) => b.dueCount - a.dueCount);
  }

  /** Daily plan: up to `maxPerDay` drafts to the approval queue, one line to the owner. Nothing goes to students yet. */
  async plan(): Promise<{ proposed: number; waiting: number }> {
    const list = this.remindable();
    const batch = list.slice(0, this.d.cfg.maxPerDay);
    for (const x of batch) {
      const text = await draftReminder(this.d.llm, x.student, x.dueCount, this.d.cfg);
      this.store.markProposed(x.student.externalId, this.now());
      await this.d.queue.propose(
        KIND_REMINDER,
        { text, studentId: x.student.externalId, channel: x.student.channel },
        `Напоминание ученику ${x.student.name}: карточек на повторение ${x.dueCount}`,
      );
    }
    const waiting = list.length - batch.length;
    if (batch.length) {
      await this.d.messenger.send(
        this.d.cfg.ownerChatId,
        `📚 <b>Репетитор «${escapeHtml(this.d.cfg.schoolName)}»</b>\nПодготовил напоминаний: ${batch.length}. Они ждут вашего решения: пока вы не одобрите, ученикам ничего не уходит.${waiting ? `\nЕщё ${waiting} в очереди на завтра.` : ''}`,
        undefined,
        { html: true },
      );
      log('info', 'tutor plan', { proposed: batch.length, waiting });
    }
    return { proposed: batch.length, waiting };
  }

  /** After the owner approves: the text goes through the student's channel. A failure is told to the owner. */
  private async deliver(p: Payload): Promise<void> {
    const s = this.store.student(String(p.studentId));
    if (!s) return;
    if (s.optedOut) {
      await this.d.messenger.send(this.d.cfg.ownerChatId, `Ученик ${escapeHtml(s.name)} отказался от сообщений, напоминание не отправлено.`, undefined, { html: true });
      return;
    }
    const ch = this.channels.get(s.channel) ?? this.channels.get('manual');
    const res = ch ? await ch.send(s.contact, String(p.text ?? '')) : { ok: false as const, error: `${s.channel}: канал не подключён` };
    if (res.ok) {
      this.store.markSent(s.externalId, this.now());
      log('info', 'tutor sent', { channel: ch!.id });
      return;
    }
    log('warn', 'tutor send failed', { channel: s.channel });
    await this.d.messenger.send(this.d.cfg.ownerChatId, `Не удалось отправить напоминание ученику ${escapeHtml(s.name)}: ${escapeHtml(res.error)}`, undefined, { html: true });
  }

  /** The student (or a parent) asked to stop: never written to again, also after a new import. */
  optOut(studentId: string): void {
    this.store.optOut(studentId);
  }

  /** Weekly teacher report: activity, accuracy, silent students, the hardest cards. Numbers only from the log. */
  reportText(): string {
    const now = this.now();
    const answers = this.store.answersSince(now - 7 * DAY_MS);
    const active = new Set(answers.map((a) => a.studentId));
    const good = answers.filter((a) => a.grade >= 3).length;
    const students = this.store.students().filter((s) => !s.optedOut);
    const silent = students.filter((s) => {
      const last = this.store.lastAnswer(s.externalId);
      return last !== null && now - last >= this.d.cfg.silentAfterDays * DAY_MS;
    });
    const lapses = new Map<string, number>();
    for (const m of this.store.allMemories()) if (m.lapses > 0) lapses.set(m.cardId, (lapses.get(m.cardId) ?? 0) + m.lapses);
    const hardest = [...lapses.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3)
      .map(([id]) => this.store.card(id)?.front).filter((x): x is string => !!x);
    const lines = [
      `🎓 <b>Репетитор «${escapeHtml(this.d.cfg.schoolName)}»: неделя</b>`,
      `Учеников в базе: ${students.length}, занимались на этой неделе: ${active.size}`,
      `Ответов за неделю: ${answers.length}, из них верных (хорошо и легко): ${good}`,
    ];
    if (silent.length) lines.push(`Давно не занимались: ${silent.slice(0, 10).map((s) => escapeHtml(s.name)).join(', ')}`);
    if (hardest.length) lines.push(`Чаще всего забывают: ${hardest.map((t) => `«${escapeHtml(t)}»`).join('; ')}`);
    return lines.join('\n');
  }

  async sendReport(): Promise<void> {
    await this.d.messenger.send(this.d.cfg.ownerChatId, this.reportText(), undefined, { html: true });
  }

  /** Cron: daily plan at `planHour`, weekly report on `reportWeekday`. */
  start(): void {
    const { tz, planHour, reportWeekday } = this.d.cfg;
    schedule('tutor-plan', `0 ${planHour} * * *`, tz, async () => {
      await this.plan();
    });
    schedule('tutor-report', `30 ${planHour} * * ${reportWeekday}`, tz, () => this.sendReport());
  }
}
