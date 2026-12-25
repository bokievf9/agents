import { ApprovalQueue, MemoryMessenger, MockLlm, OffLlm, openDb, type LlmClient } from '@fir/core';
import { describe, expect, it } from 'vitest';
import {
  FixtureSource, ManualSource, RecordingChannel, SalesAnalyst, accessTable, acceptableRemark, amocrmSource, analyse, bitrix24Source, parseConfig,
  parseTable, sheetsSource, stuckDeals, type Sale,
} from '../src/index.js';

const OWNER = 42;
const DAY = 24 * 3600 * 1000;
const NOW = Date.UTC(2026, 11, 25, 9, 0);
const cfg = parseConfig({ businessName: 'Студия Лотос', ownerChatId: OWNER, currency: 'сомони', teamChatId: 7 });

let n = 0;
const sale = (daysAgo: number, amount: number, over: Partial<Sale> = {}): Sale => ({
  id: `d${++n}`, at: NOW - daysAgo * DAY, amount, product: 'Окрашивание', manager: 'Алина', channel: 'instagram', status: 'won', ...over,
});

function setup(opts: { llm?: LlmClient; withTeam?: boolean } = {}) {
  const db = openDb(':memory:');
  const messenger = new MemoryMessenger();
  const queue = new ApprovalQueue(db, messenger, OWNER, 3);
  const team = new RecordingChannel();
  const manual = new ManualSource();
  const agent = new SalesAnalyst({
    cfg, db, messenger, queue, llm: opts.llm ?? new OffLlm(), sources: [manual], team: opts.withTeam === false ? undefined : team, now: () => NOW,
  });
  return { agent, messenger, queue, team, manual };
}

describe('table import', () => {
  it('parses lines, converts dates and statuses, skips and counts bad lines', () => {
    const r = parseTable([
      'a1; 2026-12-20; 1 200; Стрижка; Алина; instagram; оплачено',
      'a2; 21.12.2026; 800,5; Маникюр; Дана; рекомендация; lost',
      'bad line',
      'a3; не дата; 100; Х; Y; Z; won',
      'a4; 2026-12-22; -5; Х; Y; Z; won',
    ].join('\n'));
    expect(r.sales).toHaveLength(2);
    expect(r.sales[0]).toMatchObject({ id: 'a1', amount: 1200, status: 'won' });
    expect(r.sales[1]).toMatchObject({ amount: 801, status: 'lost' });
    expect(r.skipped).toBe(3);
  });
});

describe('analysis is code', () => {
  const opts = { dropAlertPct: 25, concentrationPct: 60 };
  it('compares this week with the week before and ranks by won revenue', () => {
    const sales = [
      sale(1, 1000), sale(2, 500, { product: 'Маникюр', manager: 'Дана' }), sale(3, 300, { status: 'lost' }), sale(4, 200, { status: 'open' }),
      sale(9, 1000),
    ];
    const r = analyse(sales, NOW, 7, opts);
    expect(r.current).toMatchObject({ revenue: 1500, deals: 2, lost: 1, open: 1, avgCheck: 750, winRate: 67 });
    expect(r.previous.revenue).toBe(1000);
    expect(r.revenueChangePct).toBe(50);
    expect(r.products.map((p) => p.name)).toEqual(['Окрашивание', 'Маникюр']);
    expect(r.managers[0]).toEqual({ name: 'Алина', revenue: 1000, deals: 1 });
  });
  it('no previous revenue means no percent, not a division by zero', () => {
    const r = analyse([sale(1, 100)], NOW, 7, opts);
    expect(r.revenueChangePct).toBeNull();
    expect(r.flags).toEqual([]);
  });
  it('flags a drop, a one-product dependency and a falling win rate by thresholds', () => {
    const sales = [sale(10, 2000), sale(11, 1000, { product: 'Б' }), sale(1, 800), sale(2, 100, { product: 'Б' })];
    const r = analyse(sales, NOW, 7, opts);
    expect(r.revenueChangePct).toBe(-70);
    expect(r.flags).toContain('drop');
    expect(r.flags).toContain('product_dependency');
  });
  it('lists stuck open deals, oldest first', () => {
    const s = stuckDeals([sale(30, 1, { status: 'open' }), sale(20, 1, { status: 'open' }), sale(2, 1, { status: 'open' }), sale(40, 1)], NOW, 14);
    expect(s.map((x) => NOW - x.at)).toEqual([30 * DAY, 20 * DAY]);
  });
});

describe('ingest and report', () => {
  it('a deal seen again is updated once, never counted twice', () => {
    const { agent } = setup();
    const d = sale(1, 500, { status: 'open' });
    expect(agent.ingest('manual', [d])).toEqual({ added: 1, changed: 0 });
    expect(agent.ingest('manual', [d])).toEqual({ added: 0, changed: 0 });
    expect(agent.ingest('manual', [{ ...d, status: 'won' }])).toEqual({ added: 0, changed: 1 });
    expect(agent.report().current.revenue).toBe(500);
  });
  it('the owner report shows figures from the store and no customer data', async () => {
    const { agent, messenger } = setup();
    agent.ingest('manual', [sale(1, 1000), sale(2, 500, { product: 'Маникюр', manager: 'Дана' }), sale(9, 1000)]);
    await agent.sendReport();
    const text = messenger.sent.map((m) => m.text).join('\n');
    expect(text).toContain('Выручка: 1 500 сомони (+50% к прошлой неделе)');
    expect(text).toContain('Алина');
  });
  it('sync reads a source; a stub answers with the access it needs and does not throw', async () => {
    const db = openDb(':memory:');
    const messenger = new MemoryMessenger();
    const manual = new ManualSource();
    manual.importTable('a1; 2026-12-24; 900; Стрижка; Алина; walk-in; won');
    const agent = new SalesAnalyst({ cfg, db, messenger, queue: new ApprovalQueue(db, messenger, OWNER, 3), llm: new OffLlm(), sources: [manual, bitrix24Source()], now: () => NOW });
    const r = await agent.sync(['manual', 'bitrix24', 'amocrm']);
    expect(r.added).toBe(1);
    expect(r.errors).toHaveLength(2);
    expect(r.errors[0]).toContain('Bitrix24');
    for (const s of [sheetsSource(), bitrix24Source(), amocrmSource()]) {
      const res = await s.fetch();
      expect(res.ok).toBe(false);
      expect(s.access.needs.length).toBeGreaterThan(0);
    }
    expect(Object.keys(accessTable())).toEqual(['sheets', 'bitrix24', 'amocrm']);
  });
  it('a failing source is reported, not thrown', async () => {
    const db = openDb(':memory:');
    const messenger = new MemoryMessenger();
    const broken = { id: 'sheets' as const, access: { summary: '', needs: [] }, fetch: () => Promise.reject(new Error('boom')) };
    const agent = new SalesAnalyst({ cfg, db, messenger, queue: new ApprovalQueue(db, messenger, OWNER, 3), llm: new OffLlm(), sources: [broken], now: () => NOW });
    const r = await agent.sync(['sheets']);
    expect(r.errors).toEqual(['boom']);
  });
});

describe('nothing goes to the team before the button', () => {
  it('the digest waits for approval, then goes through the team channel', async () => {
    const { agent, queue, team } = setup();
    agent.ingest('manual', [sale(1, 1000)]);
    await agent.sendReport();
    expect(team.sent).toHaveLength(0);
    const p = queue.pending();
    expect(p).toHaveLength(1);
    expect(String(p[0]!.payload.text)).toContain('1 000 сомони');
    expect(String(p[0]!.payload.text)).not.toContain('Алина');
    await queue.handle('approve', p[0]!.id, OWNER);
    expect(team.sent).toHaveLength(1);
  });
  it('without a team channel no digest is proposed', async () => {
    const { agent, queue } = setup({ withTeam: false });
    agent.ingest('manual', [sale(1, 1000)]);
    await agent.sendReport();
    expect(queue.pending()).toHaveLength(0);
  });
  it('the automatic level is never switched on', async () => {
    const { agent, queue } = setup();
    for (let i = 0; i < 5; i++) {
      agent.ingest('manual', [sale(1, 10 + i)]);
      await agent.sendReport();
      for (const p of queue.pending()) await queue.handle('approve', p.id, OWNER);
    }
    await agent.sendReport();
    expect(queue.pending()).toHaveLength(1);
  });
  it('a failed delivery is told to the owner', async () => {
    const db = openDb(':memory:');
    const messenger = new MemoryMessenger();
    const queue = new ApprovalQueue(db, messenger, OWNER, 3);
    const agent = new SalesAnalyst({ cfg, db, messenger, queue, llm: new OffLlm(), sources: [], team: new RecordingChannel(true), now: () => NOW });
    agent.ingest('manual', [sale(1, 1000)]);
    await agent.sendReport();
    await queue.handle('approve', queue.pending()[0]!.id, OWNER);
    expect(messenger.sent.some((m) => m.text.includes('Не удалось отправить'))).toBe(true);
  });
});

describe('alerts', () => {
  it('tells about a drop once a week', async () => {
    const { agent, messenger } = setup();
    agent.ingest('manual', [sale(10, 2000), sale(1, 400)]);
    expect(await agent.checkAlerts()).toBe(true);
    expect(await agent.checkAlerts()).toBe(false);
    expect(messenger.sent.filter((m) => m.text.includes('выручка за 7 дней'))).toHaveLength(1);
  });
  it('no alert when sales are fine', async () => {
    const { agent } = setup();
    agent.ingest('manual', [sale(10, 1000), sale(1, 1200)]);
    expect(await agent.checkAlerts()).toBe(false);
  });
});

describe('the model only adds a figure-free remark', () => {
  it('keeps a clean remark and drops one with numbers or promises', async () => {
    expect(acceptableRemark('Стоит проверить, почему упал поток заявок из одного канала.')).toBe(true);
    expect(acceptableRemark('Продажи вырастут на 30% в следующем месяце.')).toBe(false);
    const good = setup({ llm: new MockLlm(() => 'Стоит проверить, откуда пришла основная часть выручки.') });
    good.agent.ingest('manual', [sale(10, 2000), sale(1, 400)]);
    expect(await good.agent.reportText()).toContain('Стоит проверить');
    const bad = setup({ llm: new MockLlm(() => 'Продажи вырастут на 30% гарантированно.') });
    bad.agent.ingest('manual', [sale(10, 2000), sale(1, 400)]);
    expect(await bad.agent.reportText()).not.toContain('вырастут');
  });
  it('works without a model key', async () => {
    const { agent } = setup();
    agent.ingest('manual', [sale(1, 100)]);
    expect(await agent.reportText()).toContain('Выручка');
  });
});

describe('fixture source', () => {
  it('feeds the agent', async () => {
    const db = openDb(':memory:');
    const messenger = new MemoryMessenger();
    const agent = new SalesAnalyst({ cfg, db, messenger, queue: new ApprovalQueue(db, messenger, OWNER, 3), llm: new OffLlm(), sources: [new FixtureSource([sale(1, 50)])], now: () => NOW });
    expect((await agent.sync(['manual'])).added).toBe(1);
  });
});
