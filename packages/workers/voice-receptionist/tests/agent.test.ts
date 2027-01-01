import { ApprovalQueue, MemoryMessenger, openDb } from '@fir/core';
import { describe, expect, it } from 'vitest';
import {
  ManualSource, OwnerRelayChannel, RecordingChannel, VoiceReceptionist, accessTable, intentOf, mustEscalate, ownerAnswer, parseCalls,
  parseConfig, smsChannel, telephonySource, whatsappChannel,
} from '../src/index.js';

const OWNER = 42;
// 07:00 UTC is 12:00 in Asia/Almaty: inside working hours.
const clock = { t: Date.UTC(2027, 0, 1, 7, 0) };
const HOUR = 60 * 60 * 1000;
const cfg = parseConfig({
  businessName: 'Студия Лира', ownerChatId: OWNER, slaHours: 2,
  answers: [{ keywords: ['адрес', 'где вы'], answer: 'Мы на улице Светлой, дом 5, вход со двора.' }],
});

function setup(channel = new RecordingChannel('sms')) {
  const db = openDb(':memory:');
  const messenger = new MemoryMessenger();
  const queue = new ApprovalQueue(db, messenger, OWNER, 3);
  const agent = new VoiceReceptionist({ cfg, db, messenger, queue, sources: [new ManualSource(() => clock.t)], channels: [channel], channel: 'sms', now: () => clock.t });
  return { agent, messenger, queue, channel };
}
const call = (id: string, transcript: string) => ({ id, from: 'Мадина Ахмедова', phone: '+992900000001', transcript, receivedAt: clock.t });

describe('parsing and rules', () => {
  it('parses calls, counts bad lines, the same line twice is one call', async () => {
    const r = parseCalls('Мадина; +992 900 000 001; Хочу записаться\nплохая строка\nАли; +992900000002;', clock.t);
    expect(r.calls).toHaveLength(2);
    expect(r.skipped).toBe(1);
    const { agent } = setup();
    expect(await agent.ingest('owner', r.calls)).toMatchObject({ carded: 2, duplicates: 0 });
    expect(await agent.ingest('owner', r.calls)).toMatchObject({ carded: 0, duplicates: 2 });
  });
  it('decides intent and escalation by code', () => {
    expect(intentOf('Хочу записаться на среду', cfg)).toBe('booking');
    expect(intentOf('Подскажите адрес', cfg)).toBe('question');
    expect(intentOf('', cfg)).toBe('callback');
    expect(intentOf('Какая погода', cfg)).toBe('other');
    expect(mustEscalate('Это срочно, верните деньги', cfg)).toBe(true);
    expect(ownerAnswer('Где вы находитесь?', cfg)).toContain('Светлой');
  });
  it('rejects a bad config', () => {
    expect(() => parseConfig({ businessName: 'x' })).toThrow();
  });
});

describe('follow-ups', () => {
  it('uses the owner answer, a neutral booking line, a callback line and never a time or a price', async () => {
    const { agent, queue } = setup();
    await agent.ingest('owner', [call('1', 'Подскажите адрес'), call('2', 'Хочу записаться'), call('3', ''), call('4', 'Какая погода')]);
    const texts = queue.pending().map((p) => String(p.payload.text));
    expect(texts[0]).toContain('улице Светлой');
    expect(texts[1]).toContain('подтвердит время');
    expect(texts[2]).toContain('Перезвоним');
    expect(texts[3]).toContain('Уточним и ответим');
    for (const t of texts) expect(t).not.toMatch(/\d{2}:\d{2}|\$|сомони|руб/);
  });
  it('sends nothing before the button and the level never goes automatic', async () => {
    const { agent, queue, channel } = setup();
    await agent.ingest('owner', [call('1', 'Хочу записаться')]);
    expect(channel.sent).toHaveLength(0);
    await queue.handle('approve', queue.pending()[0]!.id, OWNER);
    expect(channel.sent).toHaveLength(1);
    expect(agent.store.get('owner', '1')?.status).toBe('followed');
    for (let i = 0; i < 25; i++) {
      await agent.ingest('owner', [call(`n${i}`, 'Хочу записаться')]);
      await queue.handle('approve', queue.pending().at(-1)!.id, OWNER);
    }
    await agent.ingest('owner', [call('last', 'Хочу записаться')]);
    expect(queue.pending()).toHaveLength(1);
    expect(channel.sent).toHaveLength(26);
  });
  it('a failed send keeps the call waiting and tells the owner', async () => {
    const { agent, queue, messenger } = setup(new RecordingChannel('sms', true));
    await agent.ingest('owner', [call('1', 'Хочу записаться')]);
    await queue.handle('approve', queue.pending()[0]!.id, OWNER);
    expect(agent.store.get('owner', '1')?.status).toBe('new');
    expect(JSON.stringify(messenger.sent)).toContain('Не удалось отправить');
  });
});

describe('escalation', () => {
  it('urgent and money words make no card and tell the owner', async () => {
    const { agent, queue, messenger } = setup();
    const r = await agent.ingest('owner', [call('1', 'Срочно, верните деньги')]);
    expect(r.escalated).toBe(1);
    expect(queue.pending()).toHaveLength(0);
    expect(JSON.stringify(messenger.sent)).toContain('Нужен человек');
  });
});

describe('waiting alert and report', () => {
  it('flags a slow call once inside working hours and not outside them', async () => {
    const { agent, messenger } = setup();
    await agent.ingest('owner', [call('1', 'Хочу записаться')]);
    clock.t += 3 * HOUR;
    expect(await agent.slaTick()).toBe(1);
    expect(await agent.slaTick()).toBe(0);
    expect(JSON.stringify(messenger.sent)).toContain('Звонки без ответа');
    const late = setup();
    clock.t = Date.UTC(2027, 0, 1, 7, 0);
    await late.agent.ingest('owner', [call('2', 'Хочу записаться')]);
    clock.t = Date.UTC(2027, 0, 1, 19, 0);
    expect(await late.agent.slaTick()).toBe(0);
    clock.t = Date.UTC(2027, 0, 1, 7, 0);
  });
  it('closing a call stops the alert; the weekly report has counters', async () => {
    const { agent, messenger } = setup();
    await agent.ingest('owner', [call('1', 'Хочу записаться')]);
    expect(agent.closeCall('owner', '1')).toBe(true);
    clock.t += 3 * HOUR;
    expect(await agent.slaTick()).toBe(0);
    await agent.sendWeekly();
    expect(JSON.stringify(messenger.sent)).toContain('неделя звонков');
    clock.t = Date.UTC(2027, 0, 1, 7, 0);
  });
});

describe('stubs and sources', () => {
  it('stubs never throw and name the access they need', async () => {
    const r = await telephonySource().fetch();
    expect(r.ok).toBe(false);
    expect((await smsChannel().send({ callId: '1', phone: '1', text: 'x' })).ok).toBe(false);
    expect((await whatsappChannel().send({ callId: '1', phone: '1', text: 'x' })).ok).toBe(false);
    expect(accessTable().telephony.needs.length).toBeGreaterThan(0);
    const { agent } = setup();
    const s = await agent.sync(['telephony']);
    expect(s.errors).toHaveLength(1);
  });
  it('the owner relay works without access, and the manual source feeds sync', async () => {
    const got: string[] = [];
    const relay = new OwnerRelayChannel(async (w) => { got.push(w.text); });
    expect((await relay.send({ phone: '1', text: 'hi' })).ok).toBe(true);
    expect(got).toEqual(['hi']);
    const src = new ManualSource(() => clock.t);
    src.importList('Мадина; +992900000001; Хочу записаться');
    const db = openDb(':memory:');
    const messenger = new MemoryMessenger();
    const queue = new ApprovalQueue(db, messenger, OWNER, 3);
    const agent = new VoiceReceptionist({ cfg, db, messenger, queue, sources: [src], channels: [relay], now: () => clock.t });
    expect(await agent.sync(['owner'])).toMatchObject({ carded: 1, errors: [] });
  });
});
