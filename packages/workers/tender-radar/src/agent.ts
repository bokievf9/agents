import { ApprovalQueue, errMsg, escapeHtml, log, schedule, type Db, type LlmClient, type Messenger, type Payload } from '@fir/core';
import type { TenderRadarConfig } from './config.js';
import { scoreLot } from './score.js';
import { TenderStore, type StoredLot } from './store.js';
import { draftApplication } from './texts.js';
import type { Lot, LotSource, PortalId } from './types.js';

export const KIND_APPLICATION = 'tender_application_draft';
const DAY = 24 * 3600 * 1000;

export interface TenderRadarDeps {
  cfg: TenderRadarConfig;
  db: Db;
  messenger: Messenger;
  llm: LlmClient;
  queue: ApprovalQueue;
  sources: LotSource[];
  now?: () => number;
}

const SRC: Record<PortalId, string> = { manual: 'вручную', 'zakup-kz': 'zakup.gov.kz', 'goszakup-uz': 'портал Узбекистана', 'tender-kg': 'портал Кыргызстана', 'zakup-tj': 'портал Таджикистана' };
const money = (l: Pick<Lot, 'budget' | 'currency'>): string => (l.budget === null ? 'бюджет не указан' : `${Math.round(l.budget).toLocaleString('ru-RU')} ${l.currency}`);
const dateOf = (ms: number | null, tz: string): string => (ms === null ? 'срок не указан' : new Date(ms).toLocaleDateString('ru-RU', { timeZone: tz }));

export class TenderRadarAgent {
  readonly store: TenderStore;
  private readonly now: () => number;
  private readonly sources = new Map<PortalId, LotSource>();

  constructor(private readonly d: TenderRadarDeps) {
    this.store = new TenderStore(d.db);
    this.now = d.now ?? Date.now;
    for (const s of d.sources) this.sources.set(s.id, s);
    // The approved draft only goes back to the owner, who submits it himself. The agent never submits, never sets a price or a term.
    d.queue.register(KIND_APPLICATION, { initialLevel: 0, keepManual: true, locked: true, execute: (p) => this.handOver(p) });
  }

  /** Takes lots from any portal: dedupes, scores by rules, alerts at once on a strong match with a draft for approval. */
  async ingest(lots: Lot[]): Promise<{ added: number; strong: number }> {
    let added = 0;
    let strong = 0;
    for (const l of lots) {
      const s = scoreLot(l, this.d.cfg, this.now());
      const isStrong = !s.stopped && s.score >= this.d.cfg.strongScore;
      if (!this.store.insert(l, s.score, isStrong, this.now())) continue;
      added++;
      if (!isStrong) continue;
      strong++;
      await this.alert(l, s.score, s.reasons);
      await this.proposeDraft(l);
    }
    if (added) log('info', 'tender-radar ingest', { added, strong });
    return { added, strong };
  }

  private async alert(l: Lot, score: number, reasons: string[]): Promise<void> {
    const body = [
      `🎯 <b>Сильное совпадение</b> · ${SRC[l.source]} · ${score} из 100`,
      `${escapeHtml(l.title)}`,
      `${escapeHtml(l.buyer)}${l.region ? `, ${escapeHtml(l.region)}` : ''}`,
      `${money(l)} · подача до ${dateOf(l.deadline, this.d.cfg.tz)}`,
      reasons.length ? `Почему: ${escapeHtml(reasons.join('; '))}` : '',
      l.url ? escapeHtml(l.url) : '',
      'Черновик заявки придёт следующим сообщением на одобрение. Цену и срок впишете вы.',
    ].filter(Boolean).join('\n');
    await this.d.messenger.send(this.d.cfg.ownerChatId, body, undefined, { html: true });
  }

  /** Proposes the draft application for one stored lot (also callable by hand for a lot below the strong line). */
  async proposeDraft(l: Lot): Promise<{ id: number }> {
    const text = await draftApplication(this.d.llm, l, this.d.cfg);
    this.store.markDrafted(l.source, l.externalId);
    const { id } = await this.d.queue.propose(
      KIND_APPLICATION,
      { text, source: l.source, externalId: l.externalId },
      `Черновик заявки: лот ${l.externalId}, ${l.title.slice(0, 80)}`,
    );
    return { id };
  }

  /** One polling round over every portal. A failing portal is reported, never throws. */
  async poll(): Promise<{ added: number; errors: string[] }> {
    const errors: string[] = [];
    let added = 0;
    for (const id of this.d.cfg.sources) {
      const src = this.sources.get(id);
      if (!src) { errors.push(`${id}: адаптер не подключён`); continue; }
      const key = `last_poll_${id}`;
      const since = Number(this.store.getState(key) ?? 0);
      const t = this.now();
      let res;
      try {
        res = await src.fetch(since);
      } catch (e) {
        res = { ok: false as const, error: errMsg(e) };
      }
      if (!res.ok) { errors.push(res.error); log('warn', 'tender-radar source failed', { source: id }); continue; }
      added += (await this.ingest(res.lots)).added;
      this.store.setState(key, String(t));
    }
    return { added, errors };
  }

  /** After the owner approves: he receives the final text to submit by himself on the portal. */
  private async handOver(p: Payload): Promise<void> {
    const lot = this.store.get(p.source as PortalId, String(p.externalId));
    await this.d.messenger.send(
      this.d.cfg.ownerChatId,
      `Черновик одобрен. Впишите цену и срок вместо [цена] и [срок] и подайте заявку на портале сами: агент ничего не отправляет.\n\n${escapeHtml(String(p.text ?? ''))}${lot?.url ? `\n\n${escapeHtml(lot.url)}` : ''}`,
      undefined,
      { html: true },
    );
  }

  /** Daily digest text (HTML): new lots, strong ones, best lines, deadlines in the next 3 days. */
  digestText(): string {
    const to = this.now();
    const day: StoredLot[] = this.store.seenSince(to - DAY);
    const lines = [`📋 <b>Тендерный радар «${escapeHtml(this.d.cfg.businessName)}»: сутки</b>`];
    if (!day.length) {
      lines.push('За сутки новых лотов нет.');
      return lines.join('\n');
    }
    const relevant = day.filter((l) => l.score >= this.d.cfg.minScore);
    lines.push(`Новых лотов: ${day.length} · подходящих: ${relevant.length} · сильных: ${day.filter((l) => l.strong).length}`);
    for (const l of relevant.slice(0, 5)) {
      lines.push(`• ${l.score} · ${escapeHtml(l.title.slice(0, 90))} · ${money(l)} · до ${dateOf(l.deadline, this.d.cfg.tz)}`);
    }
    const soon = day.filter((l) => l.score >= this.d.cfg.minScore && l.deadline !== null && l.deadline >= to && l.deadline - to <= 3 * DAY);
    if (soon.length) lines.push(`Срок подачи в ближайшие 3 дня: ${soon.length}`);
    return lines.join('\n');
  }

  async sendDigest(): Promise<void> {
    await this.d.messenger.send(this.d.cfg.ownerChatId, this.digestText(), undefined, { html: true });
  }

  /** Cron: portals every `pollMinutes`, digest once a day at `digestHour`. */
  start(): void {
    const { tz, pollMinutes, digestHour } = this.d.cfg;
    schedule('tender-radar-poll', `*/${pollMinutes} * * * *`, tz, async () => {
      await this.poll();
    });
    schedule('tender-radar-digest', `0 ${digestHour} * * *`, tz, () => this.sendDigest());
  }
}
