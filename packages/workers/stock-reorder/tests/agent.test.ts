import { ApprovalQueue, MemoryMessenger, openDb } from '@fir/core';
import { describe, expect, it } from 'vitest';
import {
  StockReorder, KIND_ORDER, ManualSource, OwnerRelayChannel, RecordingChannel, accessTable, coverDays, emailChannel, inWorkHours,
  moyskladSource, needsReorder, onecSource, orderQty, parseConfig, parseStock, whatsappChannel,
} from '../src/index.js';

const OWNER = 42;
// 07:00 UTC is 12:00 in Asia/Almaty: inside working hours.
const START = Date.UTC(2027, 0, 5, 7, 0);
const clock = { t: START };
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const cfg = parseConfig({
  shopName: 'Тихий дом', ownerChatId: OWNER, bufferDays: 3, targetDays: 21, slaHours: 24, reproposeDays: 3,
  suppliers: [{ id: 's1', name: 'Оптовик Юг', leadDays: 5 }, { id: 's2', name: 'Фабрика Восток', leadDays: 10 }],
  items: [
    { sku: 'A', name: 'Кружка', supplierId: 's1', packSize: 6 },
    { sku: 'B', name: 'Блюдце', supplierId: 's1', packSize: 12 },
    { sku: 'C', name: 'Чайник', supplierId: 's1', packSize: 10, maxOrder: 60 },
    { sku: 'D', name: 'Сахарница', supplierId: 's2', minOrder: 20 },
  ],
});

function setup(opts: { channel?: RecordingChannel } = {}) {
  clock.t = START;
  const db = openDb(':memory:');
  const messenger = new MemoryMessenger();
  const queue = new ApprovalQueue(db, messenger, OWNER, 3);
  const channel = opts.channel ?? new RecordingChannel('whatsapp');
  const agent = new StockReorder({ cfg, db, messenger, queue, sources: [new ManualSource()], channels: [channel], channel: 'whatsapp', now: () => clock.t });
  return { agent, messenger, queue, channel };
}

describe('parsing and config', () => {
  it('parses the stock list and skips broken lines', () => {
    const r = parseStock('A; 10; 14\nB; 5; 0,5\nC; -1; 3\nD; 4\nX; a; b');
    expect(r.lines).toEqual([{ sku: 'A', stock: 10, soldPerWeek: 14 }, { sku: 'B', stock: 5, soldPerWeek: 0.5 }]);
    expect(r.skipped).toBe(3);
  });
  it('rejects an item with an unknown supplier and a minimum above the ceiling', () => {
    expect(() => parseConfig({ shopName: 'x', ownerChatId: 1, suppliers: [{ id: 's', name: 'Sup', leadDays: 1 }], items: [{ sku: 'a', name: 'bb', supplierId: 'zz' }] })).toThrow();
    expect(() => parseConfig({ shopName: 'x', ownerChatId: 1, suppliers: [{ id: 's', name: 'Sup', leadDays: 1 }], items: [{ sku: 'a', name: 'bb', supplierId: 's', minOrder: 50, maxOrder: 10 }] })).toThrow();
  });
});

describe('rules by code', () => {
  it('cover and the reorder moment', () => {
    expect(coverDays(10, 14)).toBe(5);
    expect(coverDays(10, 0)).toBe(Infinity);
    expect(needsReorder(10, 14, 5, 3)).toBe(true);
    expect(needsReorder(20, 7, 5, 3)).toBe(false);
    expect(needsReorder(0, 0, 5, 3)).toBe(false);
  });
  it('quantity: rounded to the pack, under the ceiling, over the minimum, zero without sales', () => {
    expect(orderQty(cfg.items[0]!, 10, 14, 5, 21)).toBe(42);
    expect(orderQty(cfg.items[2]!, 6, 21, 5, 21)).toBe(60);
    expect(orderQty(cfg.items[3]!, 1, 7, 10, 21)).toBe(30);
    expect(orderQty(cfg.items[3]!, 0, 0.1, 10, 21)).toBe(20);
    expect(orderQty(cfg.items[0]!, 500, 14, 5, 21)).toBe(0);
    expect(orderQty(cfg.items[0]!, 0, 0, 5, 21)).toBe(0);
  });
  it('working hours follow the configured zone', () => {
    expect(inWorkHours(START, cfg)).toBe(true);
    expect(inWorkHours(Date.UTC(2027, 0, 5, 20, 0), cfg)).toBe(false);
  });
});

describe('proposals', () => {
  it('one locked card per supplier with the goods that will not last, nothing for the rest', async () => {
    const { agent, queue, messenger, channel } = setup();
    const r = await agent.updateStock([
      { sku: 'A', stock: 10, soldPerWeek: 14 }, { sku: 'B', stock: 20, soldPerWeek: 7 }, { sku: 'C', stock: 6, soldPerWeek: 21 },
      { sku: 'D', stock: 100, soldPerWeek: 7 }, { sku: 'ZZZ', stock: 0, soldPerWeek: 9 },
    ]);
    expect(r).toEqual({ proposals: 1, low: 2, unknown: 1 });
    const cards = queue.pending();
    expect(cards).toHaveLength(1);
    expect(cards[0]!.kind).toBe(KIND_ORDER);
    const text = String(cards[0]!.payload.text);
    expect(text).toContain('Кружка (A): 42');
    expect(text).toContain('Чайник (C): 60');
    expect(text).not.toContain('Блюдце');
    expect(text).not.toMatch(/\$|USD|сом|тенге|₸/);
    expect(channel.sent).toHaveLength(0);
    expect(messenger.sent.some((m) => m.text.includes('Скоро закончится: 2'))).toBe(true);
  });
  it('two suppliers give two cards; a product nobody buys gives none', async () => {
    const { agent, queue } = setup();
    const r = await agent.updateStock([{ sku: 'A', stock: 1, soldPerWeek: 14 }, { sku: 'D', stock: 0, soldPerWeek: 7 }, { sku: 'B', stock: 0, soldPerWeek: 0 }]);
    expect(r.proposals).toBe(2);
    expect(queue.pending()).toHaveLength(2);
  });
  it('nothing leaves before the button, the edited text goes out once', async () => {
    const { agent, queue, channel } = setup();
    await agent.updateStock([{ sku: 'A', stock: 10, soldPerWeek: 14 }]);
    expect(channel.sent).toHaveLength(0);
    const card = queue.pending()[0]!;
    await queue.handle('approve', card.id, OWNER);
    expect(channel.sent).toHaveLength(1);
    expect(channel.sent[0]!.supplierId).toBe('s1');
    expect(agent.store.stats().sent).toBe(1);
  });
  it('an open request is not repeated; after the window or a rejection it can come again', async () => {
    const { agent, queue } = setup();
    const line = [{ sku: 'A', stock: 10, soldPerWeek: 14 }];
    await agent.updateStock(line);
    expect((await agent.updateStock(line)).proposals).toBe(0);
    clock.t += 4 * DAY;
    expect((await agent.updateStock(line)).proposals).toBe(1);
    expect(queue.pending().length).toBeGreaterThan(0);
    const id = agent.store.waiting().at(-1)!.id;
    expect(agent.reject(id)).toBe(true);
    expect(agent.reject(id)).toBe(false);
    expect((await agent.updateStock(line)).proposals).toBe(1);
  });
  it('the low-stock alert comes once while the product stays low', async () => {
    const { agent, messenger } = setup();
    await agent.updateStock([{ sku: 'A', stock: 10, soldPerWeek: 14 }]);
    await agent.updateStock([{ sku: 'A', stock: 9, soldPerWeek: 14 }]);
    expect(messenger.sent.filter((m) => m.text.includes('Скоро закончится'))).toHaveLength(1);
    await agent.updateStock([{ sku: 'A', stock: 200, soldPerWeek: 14 }]);
    await agent.updateStock([{ sku: 'A', stock: 1, soldPerWeek: 14 }]);
    expect(messenger.sent.filter((m) => m.text.includes('Скоро закончится'))).toHaveLength(2);
  });
  it('money card: stays manual after many approvals', async () => {
    const { agent, queue, channel } = setup();
    for (let i = 0; i < 25; i++) {
      clock.t += 4 * DAY;
      await agent.updateStock([{ sku: 'A', stock: 1, soldPerWeek: 14 }]);
      const c = queue.pending().at(-1);
      if (!c) break;
      await queue.handle('approve', c.id, OWNER);
    }
    expect(channel.sent.length).toBeGreaterThan(20);
    clock.t += 4 * DAY;
    await agent.updateStock([{ sku: 'A', stock: 1, soldPerWeek: 14 }]);
    expect(queue.pending()).toHaveLength(1);
  });
  it('a failing channel keeps the request open and tells the owner', async () => {
    const { agent, queue, messenger } = setup({ channel: new RecordingChannel('whatsapp', true) });
    await agent.updateStock([{ sku: 'A', stock: 10, soldPerWeek: 14 }]);
    await queue.handle('approve', queue.pending()[0]!.id, OWNER);
    expect(agent.store.stats().sent).toBe(0);
    expect(messenger.sent.some((m) => m.text.includes('Не удалось'))).toBe(true);
  });
  it('the store keeps no supplier text', async () => {
    const { agent } = setup();
    await agent.updateStock([{ sku: 'A', stock: 10, soldPerWeek: 14 }]);
    const row = agent.store.waiting()[0]!;
    expect(JSON.stringify(row)).not.toContain('Кружка');
  });
});

describe('waiting alert and report', () => {
  it('flags old requests once, only inside working hours', async () => {
    const { agent, messenger } = setup();
    await agent.updateStock([{ sku: 'A', stock: 10, soldPerWeek: 14 }]);
    clock.t += 25 * HOUR;
    expect(await agent.slaTick()).toBe(1);
    expect(await agent.slaTick()).toBe(0);
    expect(messenger.sent.some((m) => m.text.includes('ждут вашего решения'))).toBe(true);
  });
  it('is silent at night', async () => {
    const { agent } = setup();
    await agent.updateStock([{ sku: 'A', stock: 10, soldPerWeek: 14 }]);
    clock.t = Date.UTC(2027, 0, 6, 20, 0);
    expect(await agent.slaTick()).toBe(0);
  });
  it('the weekly report holds counters only', async () => {
    const { agent, messenger } = setup();
    await agent.updateStock([{ sku: 'A', stock: 10, soldPerWeek: 14 }]);
    await agent.sendWeekly();
    const last = messenger.sent.at(-1)!.text;
    expect(last).toContain('Товаров под наблюдением 1');
    expect(last).not.toContain('Кружка');
  });
});

describe('stubs and access', () => {
  it('stubs do not throw, answer ok false and name the access', async () => {
    for (const s of [moyskladSource(), onecSource()]) {
      expect((await s.fetch()).ok).toBe(false);
      expect(s.access.needs.length).toBeGreaterThan(0);
    }
    for (const c of [whatsappChannel(), emailChannel()]) {
      expect((await c.send({ supplierId: 's1', text: 't' })).ok).toBe(false);
      expect(c.access.needs.length).toBeGreaterThan(0);
    }
    expect(Object.keys(accessTable())).toEqual(['moysklad', 'onec', 'whatsapp', 'email']);
  });
  it('sync reports a stub error and still reads the manual list', async () => {
    const db = openDb(':memory:');
    const messenger = new MemoryMessenger();
    const queue = new ApprovalQueue(db, messenger, OWNER, 3);
    const manual = new ManualSource();
    manual.importList('A; 10; 14');
    const agent = new StockReorder({ cfg, db, messenger, queue, sources: [moyskladSource(), manual], channels: [], now: () => clock.t });
    const r = await agent.sync(['moysklad', 'owner']);
    expect(r.errors).toHaveLength(1);
    expect(r.proposals).toBe(1);
  });
  it('the owner relay channel hands the approved text to the owner', async () => {
    const got: unknown[] = [];
    const relay = new OwnerRelayChannel(async (w) => { got.push(w); });
    expect(await relay.send({ supplierId: 's1', text: 't' })).toEqual({ ok: true });
    expect(got).toHaveLength(1);
  });
});
