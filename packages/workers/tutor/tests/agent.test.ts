import { ApprovalQueue, MemoryMessenger, MockLlm, OffLlm, openDb, type LlmClient } from '@fir/core';
import { describe, expect, it } from 'vitest';
import {
  FixtureSource, ManualSource, RecordingChannel, TutorAgent, acceptableReminder, accessTable, cardsFromCsv, googleSheetsSource, intervalDays, lmsSource,
  parseConfig, review, studentsFromCsv, telegramChannel, whatsappChannel, type Card, type Student, type StudentChannel,
} from '../src/index.js';

const OWNER = 42;
const DAY = 24 * 3600 * 1000;
const T0 = Date.UTC(2026, 11, 22, 9, 0);
const cfg = parseConfig({ schoolName: 'Лингва', ownerChatId: OWNER, minDueToRemind: 2, newPerDay: 3, sessionSize: 6, practiceHint: 'Занятия в боте школы.' });

const cards = (n: number): Card[] => Array.from({ length: n }, (_, i) => ({ id: `k${i}`, deck: 'unit1', front: `Слово ${i}`, back: `Перевод ${i}` }));
const student = (over: Partial<Student> = {}): Student => ({ externalId: 's1', name: 'Мадина', contact: '@madina', channel: 'telegram', optedOut: false, ...over });

function setup(opts: { llm?: LlmClient; channels?: StudentChannel[] } = {}) {
  const db = openDb(':memory:');
  const messenger = new MemoryMessenger();
  const queue = new ApprovalQueue(db, messenger, OWNER, 3);
  const channel = new RecordingChannel('telegram');
  const clock = { t: T0 };
  const agent = new TutorAgent({ cfg, db, messenger, queue, llm: opts.llm ?? new OffLlm(), sources: [new ManualSource()], channels: opts.channels ?? [channel], now: () => clock.t });
  return { agent, messenger, queue, channel, clock };
}

describe('import', () => {
  it('parses cards and students from CSV with quotes and separators', () => {
    const c = cardsFromCsv('id,deck,front,back\n1,u1,"Привет, мир",Hello world\n,,,\n2,,cat,кошка\n');
    expect(c).toHaveLength(2);
    expect(c[0]).toMatchObject({ id: '1', front: 'Привет, мир' });
    expect(c[1]!.deck).toBe('general');
    const s = studentsFromCsv('id,name,contact,channel,opt_out\n7,Алишер,@ali,telegram,\n8,Зарина,,,да\n');
    expect(s[0]).toMatchObject({ externalId: '7', channel: 'telegram', optedOut: false });
    expect(s[1]).toMatchObject({ channel: 'manual', optedOut: true });
  });
  it('dedupes, keeps progress on refresh, a source never lifts an opt-out', () => {
    const { agent } = setup();
    expect(agent.ingest({ cards: cards(3), students: [student()] })).toEqual({ cards: 3, students: 1 });
    agent.answer('s1', 'k0', 3);
    expect(agent.ingest({ cards: cards(3), students: [student({ name: 'Мадина К.' })] })).toEqual({ cards: 0, students: 0 });
    expect(agent.store.memory('s1', 'k0')).not.toBeNull();
    agent.optOut('s1');
    agent.ingest({ students: [student()] });
    expect(agent.store.student('s1')!.optedOut).toBe(true);
  });
  it('a manual source hands content over once', async () => {
    const src = new ManualSource();
    src.importCards('front,back\na,b\n');
    src.importStudents('name\nАня\n');
    const first = await src.fetch();
    expect(first.cards).toHaveLength(1);
    expect((await src.fetch()).cards).toHaveLength(0);
  });
});

describe('spaced repetition', () => {
  it('a good answer pushes the card days ahead, again brings it back in minutes', () => {
    const { agent, clock } = setup();
    agent.ingest({ cards: cards(2), students: [student()] });
    const good = agent.answer('s1', 'k0', 3)!;
    expect(good.dueAt).toBeGreaterThan(clock.t + DAY);
    const again = agent.answer('s1', 'k1', 1)!;
    expect(again.dueAt - clock.t).toBeLessThanOrEqual(15 * 60_000);
    expect(intervalDays(review(null, 3, 0).stability)).toBeGreaterThanOrEqual(3);
  });
  it('a session is due cards first, then new ones within the daily limit', () => {
    const { agent, clock } = setup();
    agent.ingest({ cards: cards(10), students: [student()] });
    expect(agent.session('s1')).toHaveLength(3);
    for (const c of agent.session('s1')) agent.answer('s1', c.id, 3);
    expect(agent.session('s1')).toHaveLength(0);
    clock.t += 6 * DAY;
    const next = agent.session('s1');
    expect(next.map((c) => c.id).slice(0, 3)).toEqual(['k0', 'k1', 'k2']);
    expect(next.length).toBeLessThanOrEqual(6);
  });
  it('unknown student or card is ignored, not thrown', () => {
    const { agent } = setup();
    expect(agent.answer('nobody', 'k0', 3)).toBeNull();
  });
});

describe('reminders go through the owner', () => {
  function ready() {
    const s = setup();
    s.agent.ingest({ cards: cards(8), students: [student()] });
    for (const c of cards(4)) s.agent.answer('s1', c.id, 3);
    s.clock.t += 6 * DAY;
    return s;
  }
  it('proposes one draft, tells the owner, sends nothing before the button', async () => {
    const { agent, queue, messenger, channel } = ready();
    expect(await agent.plan()).toEqual({ proposed: 1, waiting: 0 });
    expect(queue.pending()).toHaveLength(1);
    expect(queue.pending()[0]!.payload.text).toContain('Карточек на сегодня: 4');
    expect(messenger.sent.at(-1)!.text).toContain('пока вы не одобрите');
    expect(channel.sent).toHaveLength(0);
  });
  it('after approval the text goes to the student through the channel', async () => {
    const { agent, queue, channel } = ready();
    await agent.plan();
    await queue.handle('approve', queue.pending()[0]!.id, OWNER);
    expect(channel.sent).toHaveLength(1);
    expect(channel.sent[0]!.contact).toBe('@madina');
    expect(channel.sent[0]!.text).toContain('Занятия в боте школы.');
    expect(agent.store.student('s1')!.lastSent).not.toBeNull();
  });
  it('never reminds: opted out, practised today, inside the cooldown, too few cards', async () => {
    const { agent, clock } = ready();
    await agent.plan();
    expect(await agent.plan()).toEqual({ proposed: 0, waiting: 0 });
    clock.t += 3 * DAY;
    agent.answer('s1', 'k0', 3);
    expect(agent.remindable()).toHaveLength(0);
    clock.t += 30 * DAY;
    agent.optOut('s1');
    expect(agent.remindable()).toHaveLength(0);
  });
  it('trust level never turns automatic after many approvals', async () => {
    const { agent, queue } = ready();
    for (let i = 0; i < 25; i++) {
      agent.store.markProposed('s1', 0);
      await agent.plan();
      const p = queue.pending()[0];
      if (p) await queue.handle('approve', p.id, OWNER);
    }
    agent.store.markProposed('s1', 0);
    agent.store.markSent('s1', 0);
    await agent.plan();
    expect(queue.pending().length).toBeGreaterThan(0);
  });
  it('a failing channel tells the owner and does not mark the student', async () => {
    const { agent, queue, messenger } = setup({ channels: [new RecordingChannel('telegram', true)] });
    agent.ingest({ cards: cards(8), students: [student()] });
    for (const c of cards(4)) agent.answer('s1', c.id, 3);
    (agent as unknown as { now: () => number }).now = () => T0 + 6 * DAY;
    await agent.plan();
    await queue.handle('approve', queue.pending()[0]!.id, OWNER);
    expect(messenger.sent.at(-1)!.text).toContain('Не удалось отправить');
    expect(agent.store.student('s1')!.lastSent).toBeNull();
  });
});

describe('text rules', () => {
  it('a model text with a number, a link or a promise falls back to the template', async () => {
    for (const bad of ['Привет, сдашь экзамен на отлично, не сомневайся!', 'Зайди по ссылке https://x.example сегодня же', 'Только сегодня скидка на урок для вас всех']) {
      const { agent, queue } = setup({ llm: new MockLlm(() => bad) });
      agent.ingest({ cards: cards(8), students: [student()] });
      for (const c of cards(4)) agent.answer('s1', c.id, 3);
      (agent as unknown as { now: () => number }).now = () => T0 + 6 * DAY;
      await agent.plan();
      expect(String(queue.pending()[0]!.payload.text)).toContain('Пора на короткое повторение');
    }
    expect(acceptableReminder('Пора вспомнить пройденное, это займёт пару минут.')).toBe(true);
    expect(acceptableReminder('Вы получите 5 баллов')).toBe(false);
  });
  it('a clean model text is kept, the count is added by code', async () => {
    const { agent, queue } = setup({ llm: new MockLlm(() => 'Мадина, пора вспомнить пройденное, это займёт пару минут.') });
    agent.ingest({ cards: cards(8), students: [student()] });
    for (const c of cards(4)) agent.answer('s1', c.id, 3);
    (agent as unknown as { now: () => number }).now = () => T0 + 6 * DAY;
    await agent.plan();
    expect(String(queue.pending()[0]!.payload.text)).toContain('Карточек на сегодня: 4');
  });
});

describe('report and sources', () => {
  it('weekly report: activity, accuracy, silent students, hardest cards, from the log only', async () => {
    const { agent, messenger, clock } = setup();
    agent.ingest({ cards: cards(4), students: [student(), student({ externalId: 's2', name: 'Рустам' })] });
    agent.answer('s2', 'k0', 3);
    clock.t += 9 * DAY;
    agent.answer('s1', 'k1', 1);
    agent.answer('s1', 'k2', 3);
    await agent.sendReport();
    const text = messenger.sent.at(-1)!.text;
    expect(text).toContain('занимались на этой неделе: 1');
    expect(text).toContain('Ответов за неделю: 2, из них верных (хорошо и легко): 1');
    expect(text).toContain('Рустам');
    expect(text).toContain('Слово 1');
  });
  it('stub sources and channels answer ok:false and describe the access, never throw', async () => {
    for (const s of [googleSheetsSource(), lmsSource()]) {
      const r = await s.fetch();
      expect(r.ok).toBe(false);
      expect(s.access.needs.length).toBeGreaterThan(0);
    }
    for (const c of [telegramChannel(), whatsappChannel()]) expect((await c.send('x', 'y')).ok).toBe(false);
    expect(Object.keys(accessTable())).toHaveLength(4);
  });
  it('sync reports a stub as an error and ingests a working source', async () => {
    const db = openDb(':memory:');
    const messenger = new MemoryMessenger();
    const agent = new TutorAgent({
      cfg, db, messenger, queue: new ApprovalQueue(db, messenger, OWNER, 3), llm: new OffLlm(),
      sources: [new FixtureSource(cards(2), [student()]), googleSheetsSource()], channels: [],
    });
    const r = await agent.sync(['manual', 'google-sheets', 'lms']);
    expect(r.cards).toBe(2);
    expect(r.errors).toHaveLength(2);
  });
});
