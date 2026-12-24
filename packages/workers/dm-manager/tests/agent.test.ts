import { ApprovalQueue, MemoryMessenger, MockLlm, OffLlm, openDb, type LlmClient } from '@fir/core';
import { describe, expect, it } from 'vitest';
import {
  DmAgent, FixtureSource, ManualSource, RecordingChannel, accessTable, acceptableLine, classify, findPhone, instagramChannel, instagramSource,
  parseConfig, whatsappChannel, whatsappSource, type Dm, type ReplyChannel,
} from '../src/index.js';

const OWNER = 42;
const HOUR = 3600 * 1000;
const T0 = Date.UTC(2026, 11, 24, 9, 0);
const cfg = parseConfig({
  businessName: 'Студия Лотос', ownerChatId: OWNER, contactAsk: 'Оставьте, пожалуйста, номер телефона.',
  faq: [{ intent: 'hours', answer: 'Мы работаем по графику, который указан в профиле.' }, { intent: 'booking', answer: 'Запись ведёт менеджер.' }],
});

let n = 0;
const dm = (text: string, over: Partial<Dm> = {}): Dm => ({ id: `m${++n}`, channel: 'instagram', threadId: 't1', name: 'Мадина', contact: '@madina', text, at: T0, ...over });

function setup(opts: { llm?: LlmClient; channels?: ReplyChannel[] } = {}) {
  const db = openDb(':memory:');
  const messenger = new MemoryMessenger();
  const queue = new ApprovalQueue(db, messenger, OWNER, 3);
  const channel = new RecordingChannel('instagram');
  const clock = { t: T0 };
  const agent = new DmAgent({ cfg, db, messenger, queue, llm: opts.llm ?? new OffLlm(), sources: [new ManualSource()], channels: opts.channels ?? [channel], now: () => clock.t });
  return { agent, messenger, queue, channel, clock };
}

describe('intent rules', () => {
  it('keywords decide the topic; stop and complaint win', () => {
    expect(classify('Сколько стоит стрижка?')).toBe('price');
    expect(classify('Хочу записаться на завтра')).toBe('booking');
    expect(classify('До скольки вы работаете?')).toBe('hours');
    expect(classify('Где вы находитесь, какой адрес')).toBe('location');
    expect(classify('Хочу заказать доставку')).toBe('order');
    expect(classify('Это обман, верните деньги, сколько стоит жалоба')).toBe('complaint');
    expect(classify('стоп')).toBe('stop');
    expect(classify('привет')).toBe('other');
  });
  it('finds a phone number and ignores short digit runs', () => {
    expect(findPhone('Мой номер +992 90 123 45 67, звоните')).toBe('+992901234567');
    expect(findPhone('нужно 2 места на 15 число')).toBeNull();
  });
});

describe('replies go through the owner', () => {
  it('drafts the owner FAQ answer and sends nothing before the button', async () => {
    const { agent, queue, channel } = setup();
    expect(await agent.receive(dm('До скольки работаете?'))).toBe('drafted');
    const text = String(queue.pending()[0]!.payload.text);
    expect(text).toContain('Мы работаем по графику');
    expect(channel.sent).toHaveLength(0);
  });
  it('a topic without an owner answer is a plain handoff line, no invented price', async () => {
    const { agent, queue } = setup();
    await agent.receive(dm('Сколько стоит окрашивание?'));
    const text = String(queue.pending()[0]!.payload.text);
    expect(text).toContain('Менеджер ответит вам');
    expect(text).not.toMatch(/\$|сомони|₸|руб/);
  });
  it('after approval the text goes out through the channel of the thread', async () => {
    const { agent, queue, channel } = setup();
    await agent.receive(dm('Режим работы?'));
    await queue.handle('approve', queue.pending()[0]!.id, OWNER);
    expect(channel.sent).toHaveLength(1);
    expect(channel.sent[0]!.threadId).toBe('t1');
    expect(agent.store.thread('instagram', 't1')!.lastReplySent).not.toBeNull();
  });
  it('trust level never turns automatic after many approvals', async () => {
    const { agent, queue } = setup();
    for (let i = 0; i < 25; i++) {
      await agent.receive(dm('до скольки работаете', { threadId: `x${i}` }));
      await queue.handle('approve', queue.pending()[0]!.id, OWNER);
    }
    await agent.receive(dm('до скольки работаете', { threadId: 'last' }));
    expect(queue.pending().length).toBeGreaterThan(0);
  });
  it('a failing channel tells the owner and does not mark the thread as answered', async () => {
    const { agent, queue, messenger } = setup({ channels: [new RecordingChannel('instagram', true)] });
    await agent.receive(dm('график?'));
    await queue.handle('approve', queue.pending()[0]!.id, OWNER);
    expect(messenger.sent.at(-1)!.text).toContain('Не удалось отправить');
    expect(agent.store.thread('instagram', 't1')!.lastReplySent).toBeNull();
  });
});

describe('dedup, leads, stop, complaints', () => {
  it('the same message is handled once', async () => {
    const { agent } = setup();
    const m = dm('график?');
    expect(await agent.receive(m)).toBe('drafted');
    expect(await agent.receive(m)).toBe('duplicate');
  });
  it('a booking becomes a lead, the owner is told, the contact is asked once when missing', async () => {
    const { agent, queue, messenger } = setup();
    await agent.receive(dm('Хочу записаться на завтра'));
    expect(messenger.sent.some((s) => s.text.includes('Новая заявка'))).toBe(true);
    expect(String(queue.pending()[0]!.payload.text)).toContain('номер телефона');
    expect(agent.store.thread('instagram', 't1')!.lead).toBe(true);
  });
  it('a phone in the message makes a lead and the contact is not asked again', async () => {
    const { agent, queue } = setup();
    await agent.receive(dm('Запишите меня, +992 90 123 45 67'));
    expect(String(queue.pending()[0]!.payload.text)).not.toContain('номер телефона');
    expect(agent.store.thread('instagram', 't1')!.phone).toBe('+992901234567');
  });
  it('a complaint gets no draft, only a signal to the owner', async () => {
    const { agent, queue, messenger } = setup();
    expect(await agent.receive(dm('Это обман, верните деньги'))).toBe('complaint');
    expect(queue.pending()).toHaveLength(0);
    expect(messenger.sent.at(-1)!.text).toContain('Жалоба');
  });
  it('stop closes the thread for good, even after a later question', async () => {
    const { agent, queue } = setup();
    expect(await agent.receive(dm('стоп'))).toBe('opted_out');
    expect(await agent.receive(dm('а сколько стоит?'))).toBe('opted_out');
    expect(queue.pending()).toHaveLength(0);
  });
  it('an approval that comes after a stop sends nothing', async () => {
    const { agent, queue, channel } = setup();
    await agent.receive(dm('график?'));
    agent.optOut('instagram', 't1');
    await queue.handle('approve', queue.pending()[0]!.id, OWNER);
    expect(channel.sent).toHaveLength(0);
  });
  it('the daily limit holds back further drafts', async () => {
    const db = openDb(':memory:');
    const messenger = new MemoryMessenger();
    const agent = new DmAgent({
      cfg: parseConfig({ businessName: 'X', ownerChatId: OWNER, maxPerDay: 2 }), db, messenger, queue: new ApprovalQueue(db, messenger, OWNER, 3),
      llm: new OffLlm(), sources: [], channels: [], now: () => T0,
    });
    const r = await agent.receiveAll([dm('привет', { threadId: 'a' }), dm('привет', { threadId: 'b' }), dm('привет', { threadId: 'c' })]);
    expect(r).toMatchObject({ drafted: 2, limit: 1 });
  });
});

describe('follow-up', () => {
  it('a silent lead gets one follow-up draft after the delay, never twice', async () => {
    const { agent, queue, clock } = setup();
    await agent.receive(dm('Хочу записаться'));
    await queue.handle('approve', queue.pending()[0]!.id, OWNER);
    expect(await agent.followups()).toBe(0);
    clock.t += 25 * HOUR;
    expect(await agent.followups()).toBe(1);
    expect(queue.pending()[0]!.kind).toBe('dm_followup');
    expect(await agent.followups()).toBe(0);
  });
  it('no follow-up when the client wrote back, was not a lead, or opted out', async () => {
    const { agent, queue, clock } = setup();
    await agent.receive(dm('Хочу записаться', { threadId: 'a' }));
    await agent.receive(dm('график?', { threadId: 'b' }));
    for (const p of [...queue.pending()]) await queue.handle('approve', p.id, OWNER);
    clock.t += 1 * HOUR;
    await agent.receive(dm('а на субботу можно?', { threadId: 'a', at: clock.t }));
    await queue.handle('reject', queue.pending()[0]!.id, OWNER);
    clock.t += 30 * HOUR;
    expect(await agent.followups()).toBe(0);
  });
});

describe('text rules', () => {
  it('a model lead-in with a number, link, price talk or pressure falls back to the greeting', async () => {
    for (const bad of ['Мадина, у нас скидка 20 процентов!', 'Смотрите https://x.example сейчас', 'Срочно, выгодное предложение для вас!']) {
      const { agent, queue } = setup({ llm: new MockLlm(() => bad) });
      await agent.receive(dm('график?'));
      expect(String(queue.pending()[0]!.payload.text)).toContain('Здравствуйте, Мадина');
    }
    expect(acceptableLine('Мадина, спасибо за ваше сообщение.')).toBe(true);
    expect(acceptableLine('Цена 400')).toBe(false);
  });
  it('a clean model lead-in is kept, the body stays the owner answer', async () => {
    const { agent, queue } = setup({ llm: new MockLlm(() => 'Мадина, спасибо, что написали нам.') });
    await agent.receive(dm('график?'));
    const text = String(queue.pending()[0]!.payload.text);
    expect(text).toContain('спасибо, что написали');
    expect(text).toContain('Мы работаем по графику');
  });
});

describe('report and sources', () => {
  it('weekly report: counts from the store, topics without an answer named', async () => {
    const { agent, messenger } = setup();
    await agent.receive(dm('Сколько стоит?', { threadId: 'a' }));
    await agent.receive(dm('Хочу записаться', { threadId: 'b' }));
    await agent.sendReport();
    const text = messenger.sent.at(-1)!.text;
    expect(text).toContain('Сообщений: 2, заявок: 1');
    expect(text).toContain('Ответов подготовлено: 2');
    expect(text).toContain('Темы без готового ответа');
    expect(text).toContain('price 1');
  });
  it('the database keeps no message text', async () => {
    const { agent } = setup();
    await agent.receive(dm('секретная фраза про цену'));
    const dump = JSON.stringify(agent.store.threads()) + JSON.stringify(agent.store.countsSince(0));
    expect(dump).not.toContain('секретная');
  });
  it('the manual source parses lines and hands them over once', async () => {
    const src = new ManualSource();
    expect(src.importLines('Аня: сколько стоит\nбез двоеточия\nБоря: график?', T0)).toBe(2);
    expect((await src.fetch()).messages).toHaveLength(2);
    expect((await src.fetch()).messages).toHaveLength(0);
  });
  it('stub sources and channels answer ok:false and describe the access, never throw', async () => {
    for (const s of [instagramSource(), whatsappSource()]) {
      expect((await s.fetch()).ok).toBe(false);
      expect(s.access.needs.length).toBeGreaterThan(0);
    }
    for (const c of [instagramChannel(), whatsappChannel()]) expect((await c.send('x', 'y')).ok).toBe(false);
    expect(Object.keys(accessTable())).toHaveLength(2);
  });
  it('sync reports a stub as an error and takes a working source', async () => {
    const db = openDb(':memory:');
    const messenger = new MemoryMessenger();
    const agent = new DmAgent({
      cfg, db, messenger, queue: new ApprovalQueue(db, messenger, OWNER, 3), llm: new OffLlm(),
      sources: [new FixtureSource([dm('график?', { channel: 'manual' })]), instagramSource()], channels: [],
    });
    const r = await agent.sync(['manual', 'instagram', 'whatsapp']);
    expect(r.messages).toBe(1);
    expect(r.errors).toHaveLength(2);
  });
});
