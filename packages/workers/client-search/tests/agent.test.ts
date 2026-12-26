import { ApprovalQueue, MemoryMessenger, MockLlm, OffLlm, openDb, type LlmClient } from '@fir/core';
import { describe, expect, it } from 'vitest';
import {
  ClientSearch, FixtureSource, ManualSource, OwnerRelayChannel, RecordingChannel, acceptableOpener, accessTable, contactKey, emailChannel, firstMessage,
  gisSource, gmapsSource, instagramSource, parseConfig, parseList, scoreCandidate, telegramChannel, whatsappChannel, KIND_OUTREACH, type Candidate,
} from '../src/index.js';

const OWNER = 42;
const NOW = Date.UTC(2026, 11, 26, 9, 0);
const cfg = parseConfig({
  businessName: 'Студия Лотос', offer: 'Делаем сайты и записи через Telegram для салонов.', targetCategories: ['салон', 'барбершоп'],
  targetCities: ['Душанбе'], keywords: ['без сайта'], excludeWords: ['сеть', 'франшиза'], dailyLimit: 2, ownerChatId: OWNER,
});

const cand = (id: string, over: Partial<Candidate> = {}): Candidate => ({
  id, name: `Салон ${id}`, category: 'Салон красоты', city: 'Душанбе', channel: 'telegram', contact: `@salon_${id}`, note: '', ...over,
});

function setup(opts: { llm?: LlmClient; channels?: RecordingChannel[] } = {}) {
  const db = openDb(':memory:');
  const messenger = new MemoryMessenger();
  const queue = new ApprovalQueue(db, messenger, OWNER, 3);
  const tg = new RecordingChannel('telegram');
  const agent = new ClientSearch({
    cfg, db, messenger, queue, llm: opts.llm ?? new OffLlm(), sources: [new ManualSource()], channels: opts.channels ?? [tg], now: () => NOW,
  });
  return { agent, messenger, queue, tg, db };
}

describe('list import', () => {
  it('parses lines, normalises channels, skips and counts bad lines', () => {
    const r = parseList(['a1; Салон Роза; Салон красоты; Душанбе; Telegram; @rosa; без сайта', 'a2; Барбер; Барбершоп; Худжанд; инстаграм; barber_hj', 'bad', 'a3; Без контакта; Салон; Душанбе; tg; '].join('\n'));
    expect(r.candidates).toHaveLength(2);
    expect(r.candidates[0]).toMatchObject({ id: 'a1', channel: 'telegram', note: 'без сайта' });
    expect(r.candidates[1]).toMatchObject({ channel: 'instagram', note: '' });
    expect(r.skipped).toBe(2);
  });
});

describe('scoring is code', () => {
  it('adds points for category, city, contact and keyword', () => {
    expect(scoreCandidate(cand('1', { note: 'без сайта' }), cfg)).toMatchObject({ score: 100, excluded: false });
    expect(scoreCandidate(cand('2', { city: 'Худжанд' }), cfg).score).toBe(60);
    expect(scoreCandidate(cand('3', { name: 'Аптека 3', category: 'Аптека', contact: '' }), cfg).score).toBe(30);
  });
  it('an exclude word drops the candidate to zero', () => {
    expect(scoreCandidate(cand('4', { name: 'Салон сеть Роза' }), cfg)).toMatchObject({ score: 0, excluded: true });
  });
  it('contact keys ignore case, at-sign, links and punctuation', () => {
    expect(contactKey('@Salon_Rosa')).toBe(contactKey('https://www.salon_rosa'));
    expect(contactKey('+992 (90) 123-45-67')).toBe('992901234567');
  });
});

describe('ingest', () => {
  it('stores once, and the same contact from another directory is a duplicate', () => {
    const { agent } = setup();
    expect(agent.ingest('manual', [cand('1')])).toEqual({ added: 1, duplicates: 0, excluded: 0 });
    expect(agent.ingest('manual', [cand('1')]).duplicates).toBe(1);
    expect(agent.ingest('2gis', [cand('9', { contact: 'SALON_1' })]).duplicates).toBe(1);
    expect(agent.store.stats().found).toBe(1);
  });
  it('sync reads a source; stubs answer with the access they need and do not throw', async () => {
    const db = openDb(':memory:');
    const messenger = new MemoryMessenger();
    const agent = new ClientSearch({
      cfg, db, messenger, queue: new ApprovalQueue(db, messenger, OWNER, 3), llm: new OffLlm(), channels: [],
      sources: [new FixtureSource([cand('1'), cand('2')]), gisSource()], now: () => NOW,
    });
    const r = await agent.sync(['manual', '2gis', 'gmaps']);
    expect(r.added).toBe(2);
    expect(r.errors).toHaveLength(2);
    expect(r.errors[0]).toContain('2gis');
    for (const s of [gisSource(), gmapsSource(), instagramSource()]) {
      expect((await s.fetch()).ok).toBe(false);
      expect(s.access.needs.length).toBeGreaterThan(0);
    }
    for (const c of [telegramChannel(), whatsappChannel(), emailChannel()]) {
      expect((await c.send('x', 'y')).ok).toBe(false);
      expect(c.access.needs.length).toBeGreaterThan(0);
    }
    expect(Object.keys(accessTable())).toHaveLength(6);
  });
  it('a failing source is reported, not thrown', async () => {
    const db = openDb(':memory:');
    const messenger = new MemoryMessenger();
    const broken = { id: 'gmaps' as const, access: { summary: '', needs: [] }, fetch: () => Promise.reject(new Error('boom')) };
    const agent = new ClientSearch({ cfg, db, messenger, queue: new ApprovalQueue(db, messenger, OWNER, 3), llm: new OffLlm(), sources: [broken], channels: [], now: () => NOW });
    expect((await agent.sync(['gmaps'])).errors).toEqual(['boom']);
  });
});

describe('daily list and approval', () => {
  it('lists the best candidates up to the daily limit and sends nothing before the button', async () => {
    const { agent, messenger, tg } = setup();
    agent.ingest('manual', [cand('1'), cand('2', { city: 'Худжанд' }), cand('3', { note: 'без сайта' }), cand('4', { name: 'Аптека 4', category: 'Аптека' })]);
    expect(await agent.dailyDigest()).toBe(2);
    expect(tg.sent).toEqual([]);
    const text = messenger.sent.map((m) => m.text).join('\n');
    expect(text).toContain('Салон 3');
    expect(text).toContain('Салон 1');
    expect(text).not.toContain('Аптека');
    // the limit holds for the whole day
    expect(await agent.dailyDigest()).toBe(0);
  });
  it('the first message goes out only after approval, once, and the status becomes sent', async () => {
    const { agent, queue, tg } = setup();
    agent.ingest('manual', [cand('1')]);
    await agent.dailyDigest();
    const pending = queue.pending();
    expect(pending).toHaveLength(1);
    expect(pending[0]!.kind).toBe(KIND_OUTREACH);
    await queue.handle('approve', pending[0]!.id, OWNER);
    expect(tg.sent).toHaveLength(1);
    expect(tg.sent[0]!.contact).toBe('@salon_1');
    expect(tg.sent[0]!.text).toContain('Студия Лотос');
    expect(tg.sent[0]!.text).toContain('больше не побеспокоим');
    expect(agent.store.get('manual', '1')!.status).toBe('sent');
  });
  it('rejecting sends nothing, and approvals never switch to automatic', async () => {
    const { agent, queue, tg } = setup();
    agent.ingest('manual', Array.from({ length: 2 }, (_, i) => cand(String(i + 1))));
    await agent.dailyDigest();
    for (const p of queue.pending()) await queue.handle('reject', p.id, OWNER);
    expect(tg.sent).toEqual([]);
    expect(queue.level(KIND_OUTREACH)).toBe(0);
  });
  it('a candidate who opted out is never written to, even if the card was already prepared', async () => {
    const { agent, queue, tg, messenger } = setup();
    agent.ingest('manual', [cand('1')]);
    await agent.dailyDigest();
    expect(agent.optOut('@SALON_1')).toBe(1);
    await queue.handle('approve', queue.pending()[0]!.id, OWNER);
    expect(tg.sent).toEqual([]);
    expect(messenger.sent.at(-1)!.text).toContain('попросила не писать');
  });
  it('without a matching channel the owner relay is used; a failing channel is reported', async () => {
    const relayed: string[] = [];
    const relay = new OwnerRelayChannel((c, t) => { relayed.push(`${c}|${t}`); return Promise.resolve(); });
    const a = setup({ channels: [relay as unknown as RecordingChannel] });
    a.agent.ingest('manual', [cand('1', { channel: 'phone', contact: '+992901234567' })]);
    await a.agent.dailyDigest();
    await a.queue.handle('approve', a.queue.pending()[0]!.id, OWNER);
    expect(relayed[0]).toContain('+992901234567|');
    const b = setup({ channels: [new RecordingChannel('telegram', true)] });
    b.agent.ingest('manual', [cand('1')]);
    await b.agent.dailyDigest();
    await b.queue.handle('approve', b.queue.pending()[0]!.id, OWNER);
    expect(b.messenger.sent.at(-1)!.text).toContain('Не удалось отправить');
    expect(b.agent.store.get('manual', '1')!.status).toBe('listed');
  });
  it('weekly report counts come from the store', async () => {
    const { agent, messenger } = setup();
    agent.ingest('manual', [cand('1'), cand('2', { name: 'Салон франшиза' })]);
    await agent.sendWeekly();
    expect(messenger.sent.at(-1)!.text).toContain('Всего найдено компаний: 2');
    expect(messenger.sent.at(-1)!.text).toContain('отсеяно правилами 1');
  });
});

describe('texts', () => {
  it('the opener is used only when it is short and free of figures, links and promises', async () => {
    expect(acceptableOpener('Пишем вам, потому что вы работаете в сфере красоты.')).toBe(true);
    expect(acceptableOpener('Мы дадим скидку 20% и больше клиентов')).toBe(false);
    expect(acceptableOpener('Смотрите https://x.y')).toBe(false);
    const good = setup({ llm: new MockLlm(() => 'Пишем вам, потому что вы работаете в сфере красоты.') });
    good.agent.ingest('manual', [cand('1')]);
    await good.agent.dailyDigest();
    expect(JSON.stringify(good.queue.pending()[0]!.payload)).toContain('сфере красоты');
    const bad = setup({ llm: new MockLlm(() => 'Гарантируем рост, скидка 50%!') });
    bad.agent.ingest('manual', [cand('1')]);
    await bad.agent.dailyDigest();
    expect(JSON.stringify(bad.queue.pending()[0]!.payload)).toContain('Пишем компаниям вашей сферы');
  });
  it('the offer is inserted as written and the English text works', () => {
    expect(firstMessage(cand('1'), cfg, null)).toContain(cfg.offer);
    expect(firstMessage(cand('1'), { ...cfg, language: 'en' }, null)).toContain('we will not write again');
  });
});
