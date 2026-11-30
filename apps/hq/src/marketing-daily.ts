import { safeGetJson, type SafeGetResult } from '@fir/core';
import type { ContentStore } from '@fir/worker-content-maker';
import type { TrendItem } from '@fir/worker-trend-scout';
import { z } from 'zod';

/** The marks the owner sees in the morning pack (`cm_items.label`). */
export const TREND_LABEL = 'Тренд дня';
export const LAUNCH_LABEL = 'Запуск агента';
/** A launch pack is four items; at most this many new agents are started per run (the rest waits for the next morning). */
export const MAX_LAUNCHES_PER_RUN = 2;

const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
const oneLine = (s: string): string => s.replace(/\s+/g, ' ').trim();

// ---- trend of the day ----

const usedKey = (id: number) => `trend_reel_used:${id}`;
const dayKey = (day: string) => `trend_reel_day:${day}`;

/** Where the trend reel of a day stands: already ordered (item id), or the best trend not used before (null: no trends or all used). */
export function pickTrendOfDay(store: Pick<ContentStore, 'getKv'>, items: TrendItem[], day: string): { done: number } | { trend: TrendItem } | { none: true } {
  const done = store.getKv(dayKey(day));
  if (done) return { done: Number(done) || 0 };
  const trend = [...items].sort((a, b) => a.day.localeCompare(b.day) * -1 || a.rank - b.rank).find((t) => !store.getKv(usedKey(t.id)));
  return trend ? { trend } : { none: true };
}

export function markTrendUsed(store: Pick<ContentStore, 'setKv'>, trend: TrendItem, day: string): void {
  store.setKv(usedKey(trend.id), day);
  store.setKv(dayKey(day), String(trend.id));
}

/** The order for the Content Maker: a reel (type clip) on the trend's hook, turned to AI for small business in Central Asia. */
export function trendReelOrder(t: TrendItem, day: string): { title: string; body: string; meta: Record<string, unknown> } {
  const topic = clip(`Тренд дня: «${oneLine(t.hook)}». Покажи этот хук на примере ИИ-агента для малого бизнеса в Центральной Азии: боль, что делает агент, результат`, 300);
  return {
    title: clip(`Рилс тренда дня: ${oneLine(t.hook)}`, 200),
    body: `Формат: ${t.format}. Почему растёт: ${t.why}. Источник: ${t.url}`,
    meta: {
      action: 'topic', type: 'clip', topic, plannedDate: day, label: TREND_LABEL, source: 'trend_reel', trendItemId: t.id,
      hint: { hook: oneLine(t.hook), format: oneLine(t.format), why: oneLine(t.why) },
    },
  };
}

// ---- launch of a new agent ----

/**
 * The catalogue the site publishes (contract with firtech.pro, `GET <SITE_URL>/agents.json`):
 * `{ "agents": [{ "id": "prospector", "name": "Поиск клиентов", "pain": "...", "does": "...", "result": "...", "url": "https://firtech.pro/ru/ai-team/agent/prospector", "launchedAt": "2026-12-02" }] }`.
 * Only `id` is required; the rest softens the brief for the Content Maker. Unknown fields are ignored.
 */
const agentSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/i),
  name: z.string().max(120).optional(),
  pain: z.string().max(400).optional(),
  does: z.string().max(400).optional(),
  result: z.string().max(400).optional(),
  url: z.string().max(300).optional(),
  launchedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});
const catalogueSchema = z.object({ agents: z.array(z.unknown()).max(500) });
export type CatalogueAgent = z.infer<typeof agentSchema>;

/** Valid agents of a catalogue body; a broken entry is skipped, a broken body is null. */
export function parseCatalogue(body: unknown): CatalogueAgent[] | null {
  const top = catalogueSchema.safeParse(body);
  if (!top.success) return null;
  const seen = new Set<string>();
  const out: CatalogueAgent[] = [];
  for (const raw of top.data.agents) {
    const a = agentSchema.safeParse(raw);
    if (!a.success || seen.has(a.data.id)) continue;
    seen.add(a.data.id);
    out.push(a.data);
  }
  return out;
}

/** The catalogue reader: only the site's own host, https, public address, 8 s, 1 MB (`safeGetJson`). null: unreachable or not JSON. */
export function catalogueFetcher(siteUrl: string, get: (url: string, o: { allowHosts: string[] }) => Promise<SafeGetResult> = safeGetJson): () => Promise<unknown> {
  const base = siteUrl.replace(/\/+$/, '');
  const host = (() => {
    try {
      return new URL(base).hostname;
    } catch {
      return '';
    }
  })();
  return async () => {
    if (!host) return null;
    const r = await get(`${base}/agents.json`, { allowHosts: [host] });
    return r.ok && r.status === 200 ? r.body : null;
  };
}

const seenKey = (id: string) => `agent_launch:${id}`;
export const launchSeen = (store: Pick<ContentStore, 'getKv'>, id: string): boolean => store.getKv(seenKey(id)) !== undefined;

/**
 * Which agents get a launch pack today. First pull ever (no baseline): every agent already on the site is recorded as seen without a pack,
 * except those whose `launchedAt` is yesterday or today. Later pulls: every unseen id is new. At most `MAX_LAUNCHES_PER_RUN` start; the rest
 * stays unseen and goes the next morning. Recording happens here, before any order is made: a crash never produces a second pack.
 */
export function newLaunches(store: Pick<ContentStore, 'getKv' | 'setKv'>, agents: CatalogueAgent[], day: string): { start: CatalogueAgent[]; waiting: number; baseline: number } {
  const first = store.getKv('agent_launch_baseline') === undefined;
  const yesterday = new Date(Date.parse(`${day}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  let baseline = 0;
  const fresh: CatalogueAgent[] = [];
  for (const a of agents) {
    if (launchSeen(store, a.id)) continue;
    if (first && !(a.launchedAt && a.launchedAt >= yesterday)) {
      store.setKv(seenKey(a.id), `baseline:${day}`);
      baseline++;
    } else fresh.push(a);
  }
  store.setKv('agent_launch_baseline', day);
  const start = fresh.slice(0, MAX_LAUNCHES_PER_RUN);
  for (const a of start) store.setKv(seenKey(a.id), day);
  return { start, waiting: fresh.length - start.length, baseline };
}

export const agentPageUrl = (a: CatalogueAgent, siteUrl: string): string => a.url && /^https:\/\//i.test(a.url) ? a.url : `${siteUrl.replace(/\/+$/, '')}/ru/ai-team/agent/${a.id}`;

const PARTS: { type: 'clip' | 'post' | 'carousel' | 'story'; head: string; format: string }[] = [
  { type: 'clip', head: 'рилс 20–30 секунд: боль, агент делает, результат', format: 'рилс 20–30 с: боль клиента, агент делает это за него, результат в цифре или в часах' },
  { type: 'post', head: 'пост: что умеет агент и кому нужен', format: 'пост: боль, решение, результат, призыв открыть страницу агента' },
  { type: 'carousel', head: 'карусель «как работает»: шаги от задачи до результата', format: 'карусель «как работает»: 5-6 слайдов, шаг за шагом' },
  { type: 'story', head: 'история со ссылкой на страницу агента', format: 'история: одна мысль и стикер-ссылка на страницу агента' },
];

/** Four orders (reel, post, carousel, story) for one launched agent, each planned for `day` and marked «Запуск агента». */
export function launchOrders(a: CatalogueAgent, day: string, siteUrl: string): { title: string; body: string; meta: Record<string, unknown> }[] {
  const name = oneLine(a.name ?? a.id);
  const url = agentPageUrl(a, siteUrl);
  const pain = oneLine(a.pain ?? '');
  const does = oneLine(a.does ?? '');
  const result = oneLine(a.result ?? '');
  const facts = [pain && `Боль: ${pain}`, does && `Агент делает: ${does}`, result && `Результат: ${result}`, `Страница агента: ${url}`].filter(Boolean).join('. ');
  return PARTS.map((p) => ({
    title: clip(`Запуск агента «${name}»: ${p.type === 'clip' ? 'рилс' : p.type === 'post' ? 'пост' : p.type === 'carousel' ? 'карусель' : 'история'}`, 200),
    body: facts,
    meta: {
      action: 'topic', type: p.type, topic: clip(`Запуск агента «${name}»: ${p.head}. Страница: ${url}`, 300), plannedDate: day, label: LAUNCH_LABEL, source: 'agent_launch', agentId: a.id,
      sourceUrl: url,
      hint: { hook: pain || `Новый ИИ-агент «${name}»`, format: p.format, why: [does, result].filter(Boolean).join('. ') || `Агент «${name}» берёт рутину на себя` },
    },
  }));
}
