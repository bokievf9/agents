import { storeFor } from '@fir/worker-content-maker';
import { assemblePacks, renderItemMessage } from '@fir/worker-publisher';
import { TrendStore } from '@fir/worker-trend-scout';
import { describe, expect, it } from 'vitest';
import { catalogueFetcher, launchOrders, parseCatalogue } from '../src/marketing-daily.js';
import { world } from './helpers.js';

const DAY = '2026-11-18';
const TRENDS = [
  { hook: 'Клиент пишет ночью, а салон закрыт', format: 'рилс с субтитрами', why: 'узнаваемая боль', source: 'youtube', url: 'https://example.com/a', direction: null },
  { hook: 'Три ошибки в скриптах продаж', format: 'список', why: 'польза за 10 секунд', source: 'youtube', url: 'https://example.com/b', direction: null },
];
const AGENTS = [
  { id: 'prospector', name: 'Поиск клиентов', pain: 'нет времени искать клиентов', does: 'находит и пишет первым', result: '30 тёплых контактов в неделю', url: 'https://firtech.pro/ru/ai-team/agent/prospector', launchedAt: '2026-11-18' },
  { id: 'monitoring', name: 'Мониторинг' },
];

const run = async (w: ReturnType<typeof world>, routine: string) => {
  const t = w.hq.runRoutine(routine)!;
  await w.marketing.onHeartbeat();
  await w.marketing.onHeartbeat();
  return t;
};

describe('marketing-trend-reel-daily', () => {
  it('orders ONE reel from the best unused trend, marked «Тренд дня», through the usual approval; once a day; next day the next trend', async () => {
    const w = world();
    new TrendStore(w.db, w.hq.now).saveDay(DAY, TRENDS);
    const t = await run(w, 'marketing-trend-reel-daily');
    expect(w.hq.task(t.id)).toMatchObject({ status: 'done' });
    const kids = w.hq.tasks({ parentId: t.id });
    expect(kids).toHaveLength(1);
    expect(kids[0]!.meta).toMatchObject({ action: 'topic', type: 'clip', label: 'Тренд дня', plannedDate: DAY });
    expect(kids[0]!.status).toBe('approval');
    const store = storeFor({ db: w.db, now: w.hq.now });
    const approvalRow = w.hq.db.prepare("SELECT json_extract(payload, '$.itemId') id FROM task_approvals WHERE task_id = ?").get(kids[0]!.id) as { id: number };
    const item = store.item(approvalRow.id)!;
    expect(item).toMatchObject({ type: 'clip', label: 'Тренд дня', plannedDate: DAY });
    expect(item.topicText).toContain('Клиент пишет ночью');

    // same day again: nothing new
    const again = await run(w, 'marketing-trend-reel-daily');
    expect(w.hq.task(again.id)!.result).toContain('уже заказан');
    expect(w.hq.tasks({ parentId: again.id })).toHaveLength(0);

    // next day: the first trend is used, the second one goes
    w.clock.t += 86_400_000;
    new TrendStore(w.db, w.hq.now).saveDay('2026-11-19', TRENDS);
    const next = await run(w, 'marketing-trend-reel-daily');
    const order = w.hq.tasks({ parentId: next.id })[0]!;
    expect(order.meta.trendItemId).not.toBe(kids[0]!.meta.trendItemId);
    expect(String(order.meta.topic)).toContain('Клиент пишет ночью'); // the new day's rank 1 is a new row, not the used one
  });

  it('no trends: skips gracefully, no order', async () => {
    const w = world();
    const t = await run(w, 'marketing-trend-reel-daily');
    expect(w.hq.task(t.id)).toMatchObject({ status: 'done' });
    expect(w.hq.task(t.id)!.result).toContain('трендов нет');
    expect(w.hq.tasks({ parentId: t.id })).toHaveLength(0);
  });

  it('the morning pack message carries the label', async () => {
    const w = world();
    new TrendStore(w.db, w.hq.now).saveDay(DAY, TRENDS);
    await run(w, 'marketing-trend-reel-daily');
    await w.director.sendApprovalBatch(false);
    const approval = w.queue.pending().find((r) => r.kind === 'content_item')!;
    await w.decide('approve', approval.id);
    const packs = assemblePacks({ db: w.db, now: w.hq.now }, DAY);
    expect(packs.length).toBeGreaterThan(0);
    expect(packs[0]!.label).toBe('Тренд дня');
    expect(renderItemMessage(packs.filter((p) => p.itemId === packs[0]!.itemId), DAY)).toMatch(/^\[Тренд дня\] Публикуем/);
  });
});

describe('marketing-agent-launch-daily', () => {
  const worldWith = (agents: () => unknown) => world({ catalogue: () => Promise.resolve(agents()) });

  it('first pull: agents already on the site are recorded without a pack, a fresh launchedAt gets one; reel + post + carousel + story marked «Запуск агента»', async () => {
    const w = worldWith(() => ({ agents: AGENTS }));
    const t = await run(w, 'marketing-agent-launch-daily');
    expect(w.hq.task(t.id)!.result).toContain('Поиск клиентов');
    expect(w.hq.task(t.id)!.result).toContain('Уже были на сайте, пакет не нужен: 1');
    const kids = w.hq.tasks({ parentId: t.id });
    expect(kids.map((k) => k.meta.type).sort()).toEqual(['carousel', 'clip', 'post', 'story']);
    expect(kids.every((k) => k.meta.label === 'Запуск агента' && k.meta.agentId === 'prospector' && k.meta.plannedDate === DAY)).toBe(true);
    const story = kids.find((k) => k.meta.type === 'story')!;
    expect(String(story.meta.topic)).toContain('https://firtech.pro/ru/ai-team/agent/prospector');
    const items = storeFor({ db: w.db, now: w.hq.now });
    const rows = w.hq.db.prepare("SELECT json_extract(payload, '$.itemId') id FROM task_approvals WHERE kind = 'content_item'").all() as { id: number }[];
    expect(rows).toHaveLength(4);
    expect(rows.every((r) => items.item(r.id)?.label === 'Запуск агента')).toBe(true);
  });

  it('idempotent per agent id; a new id the next day gets its own pack; two per run at most', async () => {
    let list: unknown = { agents: [AGENTS[0]] };
    const w = worldWith(() => list);
    await run(w, 'marketing-agent-launch-daily');
    const again = await run(w, 'marketing-agent-launch-daily');
    expect(w.hq.tasks({ parentId: again.id })).toHaveLength(0);
    expect(w.hq.task(again.id)!.result).toContain('Новых агентов в каталоге нет');

    list = { agents: [AGENTS[0], { id: 'a1' }, { id: 'a2' }, { id: 'a3' }] };
    const next = await run(w, 'marketing-agent-launch-daily');
    expect(new Set(w.hq.tasks({ parentId: next.id }).map((k) => k.meta.agentId))).toEqual(new Set(['a1', 'a2']));
    expect(w.hq.task(next.id)!.result).toContain('В очереди на завтра: 1');
    const third = await run(w, 'marketing-agent-launch-daily');
    expect(new Set(w.hq.tasks({ parentId: third.id }).map((k) => k.meta.agentId))).toEqual(new Set(['a3']));
  });

  it('catalogue down or broken: skipped, retried next day, nothing recorded', async () => {
    let body: unknown = null;
    const w = worldWith(() => body);
    const t = await run(w, 'marketing-agent-launch-daily');
    expect(w.hq.task(t.id)!.result).toContain('недоступен');
    expect(w.hq.tasks({ parentId: t.id })).toHaveLength(0);
    body = { agents: [{ id: 'bad id!' }, { id: 'ok-1', launchedAt: DAY }] };
    const t2 = await run(w, 'marketing-agent-launch-daily');
    expect(w.hq.tasks({ parentId: t2.id }).map((k) => k.meta.agentId)).toEqual(['ok-1', 'ok-1', 'ok-1', 'ok-1']);
  });
});

describe('catalogue helpers', () => {
  it('parseCatalogue skips broken and duplicate entries, rejects a broken body', () => {
    expect(parseCatalogue({ agents: [{ id: 'a' }, { id: 'a' }, { id: '' }, 5, { id: 'b', launchedAt: 'yesterday' }] })!.map((a) => a.id)).toEqual(['a']);
    expect(parseCatalogue(null)).toBeNull();
    expect(parseCatalogue({ agents: 'x' })).toBeNull();
  });
  it('fetcher goes only to the site host; non-200 is null', async () => {
    const calls: { url: string; hosts: string[] }[] = [];
    const get = (url: string, o: { allowHosts: string[] }) => {
      calls.push({ url, hosts: o.allowHosts });
      return Promise.resolve({ ok: true as const, status: url.includes('good') ? 200 : 404, body: { agents: [] } });
    };
    expect(await catalogueFetcher('https://good.example/', get)()).toEqual({ agents: [] });
    expect(calls[0]).toEqual({ url: 'https://good.example/agents.json', hosts: ['good.example'] });
    expect(await catalogueFetcher('https://bad.example', get)()).toBeNull();
    expect(await catalogueFetcher('not a url', get)()).toBeNull();
  });
  it('launch orders carry facts, link and label for all four formats', () => {
    const o = launchOrders({ id: 'x', name: 'Икс', pain: 'боль' }, DAY, 'https://firtech.pro/');
    expect(o).toHaveLength(4);
    expect(String(o[0]!.meta.topic).length).toBeLessThanOrEqual(300);
    expect(o.every((x) => x.meta.sourceUrl === 'https://firtech.pro/ru/ai-team/agent/x')).toBe(true);
  });
});
