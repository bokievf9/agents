import { ApprovalQueue, MemoryMessenger, MockLlm, OffLlm, openDb, type LlmClient } from '@fir/core';
import { describe, expect, it } from 'vitest';
import {
  FixtureSource, ManualSource, RealtyAgent, RecordingChannel, acceptableIntro, accessTable, crmSource, fits, googleSheetsSource, listingsFromCsv,
  parseConfig, portalSource, telegramChannel, whatsappChannel, wishesFromCsv, type ClientChannel, type Listing, type Wish,
} from '../src/index.js';

const OWNER = 42;
const DAY = 24 * 3600 * 1000;
const T0 = Date.UTC(2026, 11, 23, 9, 0);
const cfg = parseConfig({ agencyName: 'Дом Плюс', ownerChatId: OWNER, viewingHint: 'Записаться на просмотр можно у менеджера.' });

const listing = (over: Partial<Listing> = {}): Listing => ({
  id: 'l1', kind: 'rent', title: 'Квартира у парка', district: 'Центр', rooms: 2, priceUsd: 400, areaM2: 54, url: '', active: true, ...over,
});
const wish = (over: Partial<Wish> = {}): Wish => ({
  externalId: 'w1', name: 'Азиза', contact: '@aziza', channel: 'telegram', kind: 'rent', districts: ['Центр'], minRooms: 2, maxRooms: 3, maxPriceUsd: 450, optedOut: false, ...over,
});

function setup(opts: { llm?: LlmClient; channels?: ClientChannel[] } = {}) {
  const db = openDb(':memory:');
  const messenger = new MemoryMessenger();
  const queue = new ApprovalQueue(db, messenger, OWNER, 3);
  const channel = new RecordingChannel('telegram');
  const clock = { t: T0 };
  const agent = new RealtyAgent({ cfg, db, messenger, queue, llm: opts.llm ?? new OffLlm(), sources: [new ManualSource()], channels: opts.channels ?? [channel], now: () => clock.t });
  return { agent, messenger, queue, channel, clock };
}

describe('import', () => {
  it('parses listings and requests from CSV; bad rows are skipped', () => {
    const l = listingsFromCsv('id,kind,title,district,rooms,price_usd,area_m2,url,active\n1,аренда,Студия,Центр,1,"1 200",30,https://a.example/1,\n2,sale,,Юг,2,50000,,,\n3,sale,Дом,Юг,4,90000,x,javascript:1,продан\n');
    expect(l).toHaveLength(2);
    expect(l[0]).toMatchObject({ id: '1', kind: 'rent', priceUsd: 1200, areaM2: 30, url: 'https://a.example/1', active: true });
    expect(l[1]).toMatchObject({ kind: 'sale', url: '', areaM2: null, active: false });
    const w = wishesFromCsv('id,name,contact,channel,kind,districts,min_rooms,max_rooms,max_price_usd,opt_out\n7,Алишер,@ali,telegram,rent,Центр/Юг,2,3,500,\n8,Зарина,,,sale,,,,,да\n');
    expect(w[0]).toMatchObject({ externalId: '7', districts: ['Центр', 'Юг'], minRooms: 2, maxRooms: 3, maxPriceUsd: 500 });
    expect(w[1]).toMatchObject({ channel: 'manual', kind: 'sale', optedOut: true, maxRooms: 99 });
  });
  it('dedupes, refreshes a listing (sold), a source never lifts an opt-out', () => {
    const { agent } = setup();
    expect(agent.ingest({ listings: [listing()], wishes: [wish()] })).toEqual({ listings: 1, wishes: 1 });
    expect(agent.ingest({ listings: [listing({ active: false })], wishes: [wish()] })).toEqual({ listings: 0, wishes: 0 });
    expect(agent.store.listing('l1')!.active).toBe(false);
    agent.optOut('w1');
    agent.ingest({ wishes: [wish()] });
    expect(agent.store.wish('w1')!.optedOut).toBe(true);
  });
  it('a manual source hands content over once', async () => {
    const src = new ManualSource();
    src.importListings('title,district,price_usd\nДом,Юг,70000\n');
    src.importWishes('name\nАня\n');
    expect((await src.fetch()).listings).toHaveLength(1);
    expect((await src.fetch()).listings).toHaveLength(0);
  });
});

describe('matching rules', () => {
  it('kind, rooms, district and price decide; the price slack is explicit', () => {
    const slack = { priceSlackPercent: 0 };
    expect(fits(wish(), listing(), slack)).toBe(true);
    expect(fits(wish(), listing({ kind: 'sale' }), slack)).toBe(false);
    expect(fits(wish(), listing({ rooms: 1 }), slack)).toBe(false);
    expect(fits(wish(), listing({ district: 'Юг' }), slack)).toBe(false);
    expect(fits(wish({ districts: [] }), listing({ district: 'Юг' }), slack)).toBe(true);
    expect(fits(wish(), listing({ priceUsd: 460 }), slack)).toBe(false);
    expect(fits(wish(), listing({ priceUsd: 460 }), { priceSlackPercent: 5 })).toBe(true);
    expect(fits(wish({ maxPriceUsd: 0 }), listing({ priceUsd: 9000 }), slack)).toBe(true);
    expect(fits(wish(), listing({ active: false }), slack)).toBe(false);
  });
});

describe('offers go through the owner', () => {
  it('proposes one draft with listing lines from data, sends nothing before the button', async () => {
    const { agent, queue, messenger, channel } = setup();
    agent.ingest({ listings: [listing(), listing({ id: 'l2', title: 'Дорогая', priceUsd: 900 })], wishes: [wish()] });
    expect(await agent.plan()).toEqual({ proposed: 1, waiting: 0 });
    const text = String(queue.pending()[0]!.payload.text);
    expect(text).toContain('Квартира у парка: 2-комн., 54 м², Центр, $400 в месяц.');
    expect(text).not.toContain('Дорогая');
    expect(text).toContain('Записаться на просмотр');
    expect(messenger.sent.at(-1)!.text).toContain('пока вы не одобрите');
    expect(channel.sent).toHaveLength(0);
  });
  it('after approval the text goes out and the listing is never offered to this client again', async () => {
    const { agent, queue, channel, clock } = setup();
    agent.ingest({ listings: [listing()], wishes: [wish()] });
    await agent.plan();
    await queue.handle('approve', queue.pending()[0]!.id, OWNER);
    expect(channel.sent).toHaveLength(1);
    expect(channel.sent[0]!.contact).toBe('@aziza');
    expect(agent.store.wish('w1')!.lastSent).not.toBeNull();
    expect(agent.store.offersSince(0)).toEqual({ proposed: 1, sent: 1 });
    clock.t += 5 * DAY;
    expect(await agent.plan()).toEqual({ proposed: 0, waiting: 0 });
    agent.ingest({ listings: [listing({ id: 'l3', title: 'Новая' })] });
    expect(await agent.plan()).toEqual({ proposed: 1, waiting: 0 });
  });
  it('never writes to: opted out, inside the cooldown, nothing new fits', async () => {
    const { agent, clock } = setup();
    agent.ingest({ listings: [listing()], wishes: [wish()] });
    await agent.plan();
    agent.ingest({ listings: [listing({ id: 'l2', title: 'Ещё одна' })] });
    expect(agent.candidates()).toHaveLength(0);
    clock.t += 3 * DAY;
    expect(agent.candidates()).toHaveLength(1);
    agent.optOut('w1');
    expect(agent.candidates()).toHaveLength(0);
  });
  it('at most maxPerMessage listings per message, cheapest first', async () => {
    const { agent, queue } = setup();
    agent.ingest({ listings: [1, 2, 3, 4, 5].map((i) => listing({ id: `m${i}`, title: `Объект ${i}`, priceUsd: 450 - i * 10 })), wishes: [wish()] });
    await agent.plan();
    const ids = queue.pending()[0]!.payload.listingIds as string[];
    expect(ids).toEqual(['m5', 'm4', 'm3']);
  });
  it('trust level never turns automatic after many approvals', async () => {
    const { agent, queue, clock } = setup();
    agent.ingest({ wishes: [wish()] });
    for (let i = 0; i < 25; i++) {
      agent.ingest({ listings: [listing({ id: `n${i}` })] });
      clock.t += 3 * DAY;
      await agent.plan();
      const p = queue.pending()[0];
      if (p) await queue.handle('approve', p.id, OWNER);
    }
    agent.ingest({ listings: [listing({ id: 'last' })] });
    clock.t += 3 * DAY;
    await agent.plan();
    expect(queue.pending().length).toBeGreaterThan(0);
  });
  it('a failing channel tells the owner and does not mark the client', async () => {
    const { agent, queue, messenger } = setup({ channels: [new RecordingChannel('telegram', true)] });
    agent.ingest({ listings: [listing()], wishes: [wish()] });
    await agent.plan();
    await queue.handle('approve', queue.pending()[0]!.id, OWNER);
    expect(messenger.sent.at(-1)!.text).toContain('Не удалось отправить');
    expect(agent.store.wish('w1')!.lastSent).toBeNull();
  });
});

describe('text rules', () => {
  it('a model intro with a number, link, price talk or pressure falls back to the template', async () => {
    for (const bad of ['Азиза, есть квартира за 400 долларов, берите!', 'Смотрите https://x.example прямо сейчас', 'Срочно, выгодное предложение только для вас!']) {
      const { agent, queue } = setup({ llm: new MockLlm(() => bad) });
      agent.ingest({ listings: [listing()], wishes: [wish()] });
      await agent.plan();
      expect(String(queue.pending()[0]!.payload.text)).toContain('появились варианты под ваш запрос');
    }
    expect(acceptableIntro('Азиза, для вас появились подходящие варианты.')).toBe(true);
    expect(acceptableIntro('Цена 400')).toBe(false);
  });
  it('a clean model intro is kept, the lines stay from code', async () => {
    const { agent, queue } = setup({ llm: new MockLlm(() => 'Азиза, для вас появились подходящие варианты, посмотрите.') });
    agent.ingest({ listings: [listing()], wishes: [wish()] });
    await agent.plan();
    const text = String(queue.pending()[0]!.payload.text);
    expect(text).toContain('подходящие варианты, посмотрите');
    expect(text).toContain('$400 в месяц');
  });
});

describe('report and sources', () => {
  it('weekly report: counts from the store, requests with no fitting listing named', async () => {
    const { agent, messenger } = setup();
    agent.ingest({ listings: [listing()], wishes: [wish(), wish({ externalId: 'w2', name: 'Рустам', districts: ['Север'] })] });
    await agent.plan();
    await agent.sendReport();
    const text = messenger.sent.at(-1)!.text;
    expect(text).toContain('Объектов в базе: 1, новых за неделю: 1');
    expect(text).toContain('Запросов клиентов: 2');
    expect(text).toContain('Подборок подготовлено: 1, отправлено после одобрения: 0');
    expect(text).toContain('нет ни одного объекта: 1 (Рустам)');
  });
  it('stub sources and channels answer ok:false and describe the access, never throw', async () => {
    for (const s of [googleSheetsSource(), portalSource(), crmSource()]) {
      expect((await s.fetch()).ok).toBe(false);
      expect(s.access.needs.length).toBeGreaterThan(0);
    }
    for (const c of [telegramChannel(), whatsappChannel()]) expect((await c.send('x', 'y')).ok).toBe(false);
    expect(Object.keys(accessTable())).toHaveLength(5);
  });
  it('sync reports a stub as an error and ingests a working source', async () => {
    const db = openDb(':memory:');
    const messenger = new MemoryMessenger();
    const agent = new RealtyAgent({
      cfg, db, messenger, queue: new ApprovalQueue(db, messenger, OWNER, 3), llm: new OffLlm(),
      sources: [new FixtureSource([listing()], [wish()]), portalSource()], channels: [],
    });
    const r = await agent.sync(['manual', 'portal', 'crm']);
    expect(r).toMatchObject({ listings: 1, wishes: 1 });
    expect(r.errors).toHaveLength(2);
  });
});
