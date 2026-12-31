import { ApprovalQueue, MemoryMessenger, openDb } from '@fir/core';
import { describe, expect, it } from 'vitest';
import {
  MarketplaceSeller, KIND_PRICE, KIND_REPLY, ManualSource, OwnerRelayChannel, RecordingChannel, accessTable, inWorkHours, kaspiChannel,
  kaspiSource, mustEscalate, ownerAnswer, parseConfig, parseQuestions, parseStock, priceIdea, uzumChannel, uzumSource,
} from '../src/index.js';

const OWNER = 42;
// 07:00 UTC is 12:00 in Asia/Almaty: inside working hours.
const clock = { t: Date.UTC(2026, 11, 31, 7, 0) };
const HOUR = 60 * 60 * 1000;
const cfg = parseConfig({
  shopName: 'Тихий дом', ownerChatId: OWNER, lowStock: 5, undercut: 100, slaHours: 6,
  products: [
    { sku: 'LMP-1', name: 'Настольная лампа', price: 9000, floorPrice: 7500, answers: [{ keywords: ['гарантия'], answer: 'На лампу действует гарантия магазина, талон в коробке.' }] },
    { sku: 'CUP-2', name: 'Кружка', price: 2000, floorPrice: 1800 },
  ],
});

function setup(opts: { channel?: RecordingChannel } = {}) {
  const db = openDb(':memory:');
  const messenger = new MemoryMessenger();
  const queue = new ApprovalQueue(db, messenger, OWNER, 3);
  const channel = opts.channel ?? new RecordingChannel('kaspi');
  const agent = new MarketplaceSeller({ cfg, db, messenger, queue, sources: [new ManualSource(() => clock.t)], channels: [channel], channel: 'kaspi', now: () => clock.t });
  return { agent, messenger, queue, channel };
}
const q = (id: string, text: string, sku = 'LMP-1') => ({ id, sku, from: 'Мадина Ахмедова', text, receivedAt: clock.t });

describe('parsing', () => {
  it('parses questions, counts bad lines, the same line twice is one question', async () => {
    const r = parseQuestions('LMP-1; Мадина; Есть гарантия?\nплохая\nCUP-2; Али; Какой объём?', clock.t);
    expect(r.questions).toHaveLength(2);
    expect(r.skipped).toBe(1);
    const { agent } = setup();
    expect(await agent.ingest('kaspi', r.questions)).toMatchObject({ carded: 2, duplicates: 0 });
    expect(await agent.ingest('kaspi', r.questions)).toMatchObject({ carded: 0, duplicates: 2 });
  });
  it('parses the stock list and skips broken lines', () => {
    const r = parseStock('LMP-1; 3; 9000\nCUP-2; -1; 2000\nX; a; 1');
    expect(r.lines).toEqual([{ sku: 'LMP-1', stock: 3, price: 9000 }]);
    expect(r.skipped).toBe(2);
  });
});

describe('config', () => {
  it('rejects a floor above the price', () => {
    expect(() => parseConfig({ shopName: 'x', ownerChatId: 1, products: [{ sku: 'a', name: 'bb', price: 10, floorPrice: 20 }] })).toThrow();
  });
});

describe('replies', () => {
  it('uses the owner answer when it exists, a neutral holding text when not', async () => {
    const { agent, queue } = setup();
    await agent.ingest('kaspi', [q('1', 'А гарантия есть?'), q('2', 'Какой цвет провода?')]);
    const [a, b] = queue.pending();
    expect(a!.payload.text).toContain('гарантия магазина');
    expect(b!.payload.text).toContain('Уточним и ответим');
    expect(b!.summary).toContain('Вашего ответа на это нет');
    expect(String(b!.payload.text)).not.toMatch(/\d{3,}/);
  });
  it('money, return and defect words go to the owner with no card', async () => {
    expect(mustEscalate('Верните деньги, лампа сломана', cfg)).toBe(true);
    expect(mustEscalate('Какой цвет?', cfg)).toBe(false);
    const { agent, queue, messenger } = setup();
    expect(await agent.ingest('kaspi', [q('1', 'Хочу возврат, брак')])).toMatchObject({ carded: 0, escalated: 1 });
    expect(queue.pending()).toHaveLength(0);
    expect(messenger.sent.some((m) => m.text.includes('Нужен человек'))).toBe(true);
  });
  it('nothing leaves before the button, the edited text goes out once, and it never turns automatic', async () => {
    const { agent, queue, channel } = setup();
    await agent.ingest('kaspi', [q('1', 'Есть гарантия?')]);
    expect(channel.replies).toHaveLength(0);
    const card = queue.pending()[0]!;
    await queue.handle('approve', card.id, OWNER);
    expect(channel.replies).toHaveLength(1);
    expect(agent.store.getQuestion('kaspi', '1')?.status).toBe('answered');
    for (let i = 0; i < 25; i++) {
      await agent.ingest('kaspi', [q(`n${i}`, 'Какой цвет?')]);
      await queue.handle('approve', queue.pending().at(-1)!.id, OWNER);
    }
    await agent.ingest('kaspi', [q('last', 'Какой цвет?')]);
    expect(queue.pending()).toHaveLength(1);
    expect(channel.replies).toHaveLength(26);
  });
  it('a failing channel keeps the question waiting and tells the owner', async () => {
    const { agent, queue, messenger } = setup({ channel: new RecordingChannel('kaspi', true) });
    await agent.ingest('kaspi', [q('1', 'Есть гарантия?')]);
    await queue.handle('approve', queue.pending()[0]!.id, OWNER);
    expect(agent.store.getQuestion('kaspi', '1')?.status).toBe('new');
    expect(messenger.sent.some((m) => m.text.includes('Не удалось'))).toBe(true);
  });
  it('question text and buyer name are not stored', async () => {
    const { agent } = setup();
    await agent.ingest('kaspi', [q('1', 'Мадина просит про гарантию')]);
    expect(JSON.stringify(agent.store.getQuestion('kaspi', '1'))).not.toContain('Мадина');
  });
});

describe('stock', () => {
  it('alerts once while low, again after the stock rises and falls', async () => {
    const { agent, messenger } = setup();
    expect(await agent.updateStock([{ sku: 'LMP-1', stock: 3, price: 9000 }])).toMatchObject({ alerts: 1 });
    expect(await agent.updateStock([{ sku: 'LMP-1', stock: 2, price: 9000 }])).toMatchObject({ alerts: 0 });
    await agent.updateStock([{ sku: 'LMP-1', stock: 20, price: 9000 }]);
    expect(await agent.updateStock([{ sku: 'LMP-1', stock: 0, price: 9000 }])).toMatchObject({ alerts: 1 });
    expect(messenger.sent.filter((m) => m.text.includes('закончился'))).toHaveLength(1);
  });
  it('an unknown sku is counted, not guessed', async () => {
    const { agent } = setup();
    expect(await agent.updateStock([{ sku: 'ZZZ', stock: 0, price: 1 }])).toEqual({ alerts: 0, unknown: 1 });
  });
});

describe('price is money: locked, never under the floor', () => {
  it('priceIdea clamps to the floor and only lowers', () => {
    expect(priceIdea(cfg.products[0]!, 8000, 100)).toBe(7900);
    expect(priceIdea(cfg.products[0]!, 6000, 100)).toBe(7500);
    expect(priceIdea(cfg.products[0]!, 12000, 100)).toBeUndefined();
    expect(priceIdea(cfg.products[0]!, 0, 100)).toBeUndefined();
  });
  it('proposes once, the card is locked, the button applies it', async () => {
    const { agent, queue, channel } = setup();
    expect(await agent.considerCompetitor('LMP-1', 8000)).toBe(7900);
    expect(await agent.considerCompetitor('LMP-1', 7000)).toBeUndefined();
    expect(channel.prices).toHaveLength(0);
    const card = queue.pending()[0]!;
    expect(card.kind).toBe(KIND_PRICE);
    await queue.handle('approve', card.id, OWNER);
    expect(channel.prices).toEqual([{ sku: 'LMP-1', price: 7900 }]);
    expect(agent.store.stats(clock.t, HOUR, 5).priceApplied).toBe(1);
  });
  it('stays manual after many approvals', async () => {
    const { agent, queue, channel } = setup();
    for (let i = 0; i < 25; i++) {
      await agent.considerCompetitor('CUP-2', 1900 - i * 0);
      const c = queue.pending()[0];
      if (!c) break;
      await queue.handle('approve', c.id, OWNER);
    }
    expect(channel.prices.length).toBeGreaterThan(0);
    expect(KIND_REPLY).toBe('marketplace_reply');
    await agent.considerCompetitor('LMP-1', 8000);
    expect(queue.pending()).toHaveLength(1);
  });
  it('an unknown sku gets no proposal', async () => {
    const { agent } = setup();
    expect(await agent.considerCompetitor('ZZZ', 100)).toBeUndefined();
  });
});

describe('waiting alert and report', () => {
  it('flags old questions once, only inside working hours', async () => {
    const { agent, messenger } = setup();
    await agent.ingest('kaspi', [q('1', 'Какой цвет?')]);
    clock.t += 7 * HOUR;
    expect(await agent.slaTick()).toBe(1);
    expect(await agent.slaTick()).toBe(0);
    expect(messenger.sent.some((m) => m.text.includes('ждут ответа'))).toBe(true);
    clock.t = Date.UTC(2026, 11, 31, 7, 0);
  });
  it('working hours follow the configured zone', () => {
    expect(inWorkHours(Date.UTC(2026, 11, 31, 7, 0), cfg)).toBe(true);
    expect(inWorkHours(Date.UTC(2026, 11, 31, 20, 0), cfg)).toBe(false);
  });
  it('the weekly report holds counters only', async () => {
    const { agent, messenger } = setup();
    await agent.ingest('kaspi', [q('1', 'Какой цвет?')]);
    await agent.sendWeekly();
    const last = messenger.sent.at(-1)!.text;
    expect(last).toContain('Вопросов 1');
    expect(last).not.toContain('цвет');
  });
});

describe('stubs and access', () => {
  it('stubs do not throw, answer ok false and name the access', async () => {
    for (const s of [kaspiSource(), uzumSource()]) {
      const r = await s.fetch();
      expect(r.ok).toBe(false);
      expect(s.access.needs.length).toBeGreaterThan(0);
    }
    for (const c of [kaspiChannel(), uzumChannel()]) {
      expect((await c.reply({ sku: 'a', questionId: '1', text: 't' })).ok).toBe(false);
      expect((await c.setPrice({ sku: 'a', price: 1 })).ok).toBe(false);
    }
    expect(Object.keys(accessTable())).toEqual(['kaspi', 'uzum']);
  });
  it('sync reports a stub error and does not stop the others', async () => {
    const db = openDb(':memory:');
    const messenger = new MemoryMessenger();
    const queue = new ApprovalQueue(db, messenger, OWNER, 3);
    const manual = new ManualSource(() => clock.t);
    manual.importList('LMP-1; Али; Какой цвет?');
    const agent = new MarketplaceSeller({ cfg, db, messenger, queue, sources: [kaspiSource(), manual], channels: [], now: () => clock.t });
    const r = await agent.sync(['kaspi', 'owner']);
    expect(r.errors).toHaveLength(1);
    expect(r.carded).toBe(1);
  });
  it('the owner relay channel hands the approved text and price to the owner', async () => {
    const got: unknown[] = [];
    const relay = new OwnerRelayChannel(async (w) => { got.push(w); });
    expect(await relay.reply({ sku: 'a', text: 't' })).toEqual({ ok: true });
    expect(await relay.setPrice({ sku: 'a', price: 5 })).toEqual({ ok: true });
    expect(got).toHaveLength(2);
    expect(ownerAnswer('гарантия?', cfg.products[0]!)).toContain('гарантия');
  });
});
