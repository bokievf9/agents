import { ApprovalQueue, MemoryMessenger, openDb } from '@fir/core';
import { describe, expect, it } from 'vitest';
import {
  HrScreening, KIND_DECLINE, KIND_INVITE, ManualSource, OwnerRelaySender, RecordingSender, accessTable, cardNote, emailSource,
  ignoredTraits, inWorkHours, instagramSource, jobsiteSource, mustEscalate, parseApplications, parseConfig, rank, screen, telegramSender, telegramSource,
} from '../src/index.js';

const OWNER = 42;
// 07:00 UTC is 12:00 in Asia/Almaty: inside working hours.
const clock = { t: Date.UTC(2026, 11, 30, 7, 0) };
const HOUR = 60 * 60 * 1000;
const cfg = parseConfig({
  businessName: 'Чинара', vacancy: 'Официант', ownerChatId: OWNER, slaHours: 24,
  requirements: [
    { id: 'exp', label: 'Опыт официанта', keywords: ['официант', 'зал'], must: true },
    { id: 'shift', label: 'Вечерние смены', keywords: ['вечер'], must: true },
    { id: 'cash', label: 'Работа с кассой', keywords: ['касс'] },
  ],
});

function setup(opts: { sender?: RecordingSender } = {}) {
  const db = openDb(':memory:');
  const messenger = new MemoryMessenger();
  const queue = new ApprovalQueue(db, messenger, OWNER, 3);
  const sender = opts.sender ?? new RecordingSender('telegram');
  const agent = new HrScreening({ cfg, db, messenger, queue, sources: [new ManualSource(() => clock.t)], senders: [sender], sender: 'telegram', now: () => clock.t });
  return { agent, messenger, queue, sender };
}
const app = (id: string, text: string, extra: object = {}) => ({ id, from: 'Мадина Ахмедова', contact: '555', text, receivedAt: clock.t, ...extra });

describe('parsing', () => {
  it('parses lines, counts bad ones, the same line twice is one application', async () => {
    const r = parseApplications('Мадина; 555; Работала официанткой, вечерние смены\nплохая строка\nАли; ; Был в зале', clock.t);
    expect(r.applications).toHaveLength(2);
    expect(r.skipped).toBe(1);
    const { agent } = setup();
    expect(await agent.ingest('manual', r.applications)).toMatchObject({ carded: 2, duplicates: 0 });
    expect(await agent.ingest('manual', r.applications)).toMatchObject({ carded: 0, duplicates: 2 });
  });
});

describe('screening is code and never refuses', () => {
  it('marks each owner requirement fit or unclear, never no', () => {
    const checks = screen('Работала официанткой, готова на вечерние смены', cfg);
    expect(checks.map((c) => c.verdict)).toEqual(['fit', 'fit', 'unclear']);
    expect(screen('Просто интересно', cfg).every((c) => c.verdict === 'unclear')).toBe(true);
  });
  it('visible must-haves rank higher', () => {
    expect(rank(screen('официант вечер', cfg))).toBeGreaterThan(rank(screen('касса', cfg)));
  });
  it('pay, contract and legal words escalate', () => {
    expect(mustEscalate('Какая зарплата и будет ли договор?', cfg)).toBe(true);
    expect(mustEscalate('Могу в вечерние смены', cfg)).toBe(false);
  });
  it('working hours follow the configured zone', () => {
    expect(inWorkHours(Date.UTC(2026, 11, 30, 7, 0), cfg)).toBe(true);
    expect(inWorkHours(Date.UTC(2026, 11, 30, 20, 0), cfg)).toBe(false);
  });
});

describe('personal traits are not used', () => {
  it('traits are counted, never shown on the card nor stored', async () => {
    const text = 'Мне 45 лет, замужем, двое детей. Работала официанткой, вечерние смены.';
    expect(ignoredTraits(text, cfg)).toBeGreaterThan(0);
    const { agent, queue } = setup();
    await agent.ingest('manual', [app('1', text)]);
    const card = queue.pending()[0]!;
    expect(card.summary).not.toMatch(/замужем|лет|дет/);
    expect(card.summary).not.toContain('45');
    expect(card.summary).toContain('Опыт официанта (обязательно): подходит');
    expect(JSON.stringify(agent.store.get('manual', '1'))).not.toContain('замужем');
  });
  it('the card note holds labels and verdicts only', () => {
    expect(cardNote(screen('официант', cfg))).toContain('Работа с кассой: не видно, спросить');
  });
});

describe('approval', () => {
  it('nothing leaves before the button, then the owner text goes out once', async () => {
    const { agent, queue, sender } = setup();
    await agent.ingest('manual', [app('1', 'Работала официанткой, могу вечером')]);
    expect(sender.sent).toEqual([]);
    const p = queue.pending();
    expect(p).toHaveLength(1);
    expect(p[0]!.kind).toBe(KIND_INVITE);
    await queue.handle('approve', p[0]!.id, OWNER);
    expect(sender.sent).toHaveLength(1);
    expect(sender.sent[0]!.to).toBe('555');
    expect(sender.sent[0]!.text).toContain('Приглашаем');
    expect(sender.sent[0]!.text).not.toMatch(/\d/);
    expect(agent.store.get('manual', '1')!.status).toBe('invited');
  });
  it('the agent never proposes a refusal on its own, only the owner can ask for it', async () => {
    const { agent, queue, sender } = setup();
    await agent.ingest('manual', [app('1', 'Просто интересно, опыта нет')]);
    expect(queue.pending().every((p) => p.kind === KIND_INVITE)).toBe(true);
    expect(await agent.proposeDecline('manual', '1')).toBe(true);
    const decline = queue.pending().find((p) => p.kind === KIND_DECLINE)!;
    expect(sender.sent).toEqual([]);
    await queue.handle('approve', decline.id, OWNER);
    expect(sender.sent[0]!.text).toContain('не будем продолжать');
    expect(agent.store.get('manual', '1')!.status).toBe('declined');
    expect(await agent.proposeDecline('manual', '1')).toBe(false);
  });
  it('automatic mode never switches on, even after many approvals', async () => {
    const { agent, queue, sender } = setup();
    for (let i = 0; i < 6; i++) {
      await agent.ingest('manual', [app(`a${i}`, 'официант вечер')]);
      await queue.handle('approve', queue.pending()[0]!.id, OWNER);
    }
    await agent.ingest('manual', [app('last', 'официант вечер')]);
    expect(queue.pending()).toHaveLength(1);
    expect(sender.sent).toHaveLength(6);
  });
  it('an edited text is what goes out', async () => {
    const { agent, queue, sender } = setup();
    await agent.ingest('manual', [app('1', 'официант')]);
    const id = queue.pending()[0]!.id;
    await queue.handle('edit', id, OWNER);
    expect(await queue.submitEdit(OWNER, 'Приходите в среду, спросите Анвара.')).toBe(true);
    await queue.handle('approve', queue.pending()[0]!.id, OWNER);
    expect(sender.sent).toHaveLength(1);
    expect(sender.sent[0]!.text).toBe('Приходите в среду, спросите Анвара.');
  });
  it('without a contact the text comes to the owner', async () => {
    const relayed: string[] = [];
    const db = openDb(':memory:');
    const messenger = new MemoryMessenger();
    const queue = new ApprovalQueue(db, messenger, OWNER, 3);
    const agent = new HrScreening({ cfg, db, messenger, queue, sources: [], senders: [new OwnerRelaySender((_to, m) => { relayed.push(m.text); return Promise.resolve(); })], now: () => clock.t });
    await agent.ingest('manual', [app('1', 'официант', { contact: '' })]);
    await queue.handle('approve', queue.pending()[0]!.id, OWNER);
    expect(relayed).toHaveLength(1);
  });
  it('a failed send keeps the candidate waiting and tells the owner', async () => {
    const { agent, queue, messenger } = setup({ sender: new RecordingSender('telegram', true) });
    await agent.ingest('manual', [app('1', 'официант')]);
    await queue.handle('approve', queue.pending()[0]!.id, OWNER);
    expect(agent.store.get('manual', '1')!.status).toBe('new');
    expect(messenger.sent.some((m) => m.text.includes('Не удалось отправить'))).toBe(true);
  });
});

describe('escalation', () => {
  it('a question about pay gets no card and no draft, the owner is told', async () => {
    const { agent, queue, messenger } = setup();
    const r = await agent.ingest('manual', [app('1', 'Сколько платите? Какая зарплата?')]);
    expect(r).toMatchObject({ carded: 0, escalated: 1 });
    expect(queue.pending()).toHaveLength(0);
    expect(messenger.sent.some((m) => m.text.includes('Нужен человек'))).toBe(true);
    expect(agent.store.get('manual', '1')!.status).toBe('escalated');
  });
});

describe('waiting alert and report', () => {
  it('flags a waiting candidate once, inside working hours only', async () => {
    const { agent, messenger } = setup();
    await agent.ingest('manual', [app('1', 'официант')]);
    clock.t += 25 * HOUR;
    expect(await agent.slaTick()).toBe(1);
    expect(await agent.slaTick()).toBe(0);
    expect(messenger.sent.some((m) => m.text.includes('ждут вашего решения'))).toBe(true);
    clock.t = Date.UTC(2026, 11, 30, 7, 0);
  });
  it('is silent at night', async () => {
    const { agent } = setup();
    await agent.ingest('manual', [app('n1', 'официант')]);
    clock.t = Date.UTC(2026, 11, 31, 20, 0);
    expect(await agent.slaTick()).toBe(0);
    clock.t = Date.UTC(2026, 11, 30, 7, 0);
  });
  it('the weekly report holds counts only', async () => {
    const { agent, messenger } = setup();
    await agent.ingest('manual', [app('1', 'официант Мадина вечер')]);
    await agent.sendWeekly();
    const last = messenger.sent.at(-1)!.text;
    expect(last).toContain('Откликов 1');
    expect(last).not.toContain('Мадина');
  });
});

describe('stubs say what is needed and never throw', () => {
  it('sources answer ok:false with the access they need', async () => {
    for (const s of [jobsiteSource(), emailSource(), telegramSource(), instagramSource()]) {
      const r = await s.fetch();
      expect(r.ok).toBe(false);
      expect(s.access.needs.length).toBeGreaterThan(0);
    }
    expect((await telegramSender().send('1', { applicationId: 'x', text: 'x' })).ok).toBe(false);
    expect(Object.keys(accessTable())).toHaveLength(4);
  });
  it('sync reports a stub as an error and carries on', async () => {
    const db = openDb(':memory:');
    const messenger = new MemoryMessenger();
    const queue = new ApprovalQueue(db, messenger, OWNER, 3);
    const manual = new ManualSource(() => clock.t);
    manual.importList('Али; 777; официант вечер');
    const agent = new HrScreening({ cfg, db, messenger, queue, sources: [jobsiteSource(), manual], senders: [], now: () => clock.t });
    const r = await agent.sync(['jobsite', 'manual', 'email']);
    expect(r.carded).toBe(1);
    expect(r.errors).toHaveLength(2);
  });
});
