import { ApprovalQueue, MemoryMessenger, openDb } from '@fir/core';
import { describe, expect, it } from 'vitest';
import {
  Invoicing, KIND_DOC, KIND_REMIND, ManualSource, OwnerRelaySender, RecordingSender, accessTable, crmSource, emailSender, itemsTotal, lintDeal,
  parseConfig, parseDeals, reminderText, renderDoc, sheetsSource, whatsappSender, accountingSource,
} from '../src/index.js';

const OWNER = 42;
let clock = Date.UTC(2026, 11, 28, 9, 0);
const DAY = 24 * 3600 * 1000;
const cfg = parseConfig({ businessName: 'Студия Заря', requisites: ['ИП Иванов, счёт 000111'], ownerChatId: OWNER, largeTotal: 1000 });

function setup(opts: { sender?: RecordingSender } = {}) {
  const db = openDb(':memory:');
  const messenger = new MemoryMessenger();
  const queue = new ApprovalQueue(db, messenger, OWNER, 3);
  const sender = opts.sender ?? new RecordingSender('email');
  const agent = new Invoicing({ cfg, db, messenger, queue, sources: [new ManualSource()], senders: [sender], sender: 'email', now: () => clock });
  return { agent, messenger, queue, sender };
}
const deal = (id: string, extra: object = {}) => ({ id, kind: 'invoice' as const, client: 'ООО Ромашка', contact: 'a@b.test', items: [{ title: 'Сайт', qty: 1, price: 300 }], note: '', ...extra });

describe('parsing', () => {
  it('parses lines with several items and acts, counts bad lines', () => {
    const r = parseDeals('ООО Ромашка; a@b.test; Сайт x 1 x 300 | Хостинг x 12 x 5,5; за ноябрь\nакт: ИП Петров; ; Работы x 2 x 40\nпусто; ; плохая строка');
    expect(r.deals).toHaveLength(2);
    expect(itemsTotal(r.deals[0]!)).toBe(366);
    expect(r.deals[1]!.kind).toBe('act');
    expect(r.skipped).toBe(1);
  });
  it('the same line pasted twice is one deal', async () => {
    const { agent } = setup();
    const a = parseDeals('ООО Ромашка; a@b.test; Сайт x 1 x 300').deals;
    const b = parseDeals('ООО  Ромашка; a@b.test; Сайт x 1 x 300').deals;
    expect(await agent.ingest('manual', a)).toEqual({ issued: 1, duplicates: 0 });
    expect(await agent.ingest('manual', b)).toEqual({ issued: 0, duplicates: 1 });
  });
});

describe('checks are code', () => {
  it('a complete deal passes', () => {
    expect(lintDeal(deal('1'), cfg)).toEqual({ ok: true, issues: [] });
  });
  it('catches missing client, empty items, bad numbers, no contact and a large total', () => {
    const bad = lintDeal({ ...deal('1'), client: '', contact: '', items: [{ title: 'x', qty: 0, price: -1 }], dueDays: 99 }, cfg).issues.join('|');
    for (const part of ['клиент', 'названия', 'количество', 'цена', 'контакта', 'срок оплаты']) expect(bad).toContain(part);
    expect(lintDeal(deal('1', { items: [{ title: 'Сайт', qty: 1, price: 5000 }] }), cfg).issues.join()).toContain('порог');
    expect(lintDeal(deal('1', { items: [] }), cfg).issues.join()).toContain('нет позиций');
  });
});

describe('rendering', () => {
  it('amounts and requisites come from the owner only', () => {
    const r = renderDoc(deal('1', { items: [{ title: 'Сайт', qty: 2, price: 150 }], note: 'за ноябрь' }), 'INV-2026-0001', clock, cfg);
    expect(r.total).toBe(300);
    expect(r.text).toContain('ИП Иванов, счёт 000111');
    expect(r.text).toContain('Итого: 300 USD');
    expect(r.text).toContain('за ноябрь');
  });
  it('numbers count up within the year', async () => {
    const { agent } = setup();
    await agent.ingest('manual', [deal('1'), deal('2', { client: 'ИП Петров' })]);
    expect(agent.store.byNumber('INV-2026-0001')!.client).toBe('ООО Ромашка');
    expect(agent.store.byNumber('INV-2026-0002')!.client).toBe('ИП Петров');
  });
});

describe('approval', () => {
  it('nothing leaves before the button, then the approved text goes out once and the status is sent', async () => {
    const { agent, queue, sender } = setup();
    await agent.ingest('manual', [deal('1')]);
    expect(sender.sent).toEqual([]);
    const p = queue.pending();
    expect(p).toHaveLength(1);
    expect(p[0]!.kind).toBe(KIND_DOC);
    await queue.handle('approve', p[0]!.id, OWNER);
    expect(sender.sent).toHaveLength(1);
    expect(sender.sent[0]!.to).toBe('a@b.test');
    expect(agent.store.byNumber('INV-2026-0001')!.status).toBe('sent');
  });
  it('a deal without contact goes to the owner relay, not to a client channel', async () => {
    const got: string[] = [];
    const db = openDb(':memory:');
    const messenger = new MemoryMessenger();
    const queue = new ApprovalQueue(db, messenger, OWNER, 3);
    const email = new RecordingSender('email');
    const agent = new Invoicing({ cfg, db, messenger, queue, sources: [], senders: [email, new OwnerRelaySender((_to, d) => { got.push(d.number); return Promise.resolve(); })], sender: 'email', now: () => clock });
    await agent.ingest('manual', [deal('1', { contact: '' })]);
    await queue.handle('approve', queue.pending()[0]!.id, OWNER);
    expect(got).toEqual(['INV-2026-0001']);
    expect(email.sent).toEqual([]);
  });
  it('money kinds stay locked: many approvals never switch to automatic', async () => {
    const { agent, queue } = setup();
    for (let i = 0; i < 5; i++) {
      await agent.ingest('manual', [deal(`d${i}`)]);
      await queue.handle('approve', queue.pending()[0]!.id, OWNER);
    }
    expect(queue.level(KIND_DOC)).toBe(0);
    expect(queue.isLocked(KIND_DOC)).toBe(true);
    expect(queue.isLocked(KIND_REMIND)).toBe(true);
  });
  it('rejecting sends nothing', async () => {
    const { agent, queue, sender } = setup();
    await agent.ingest('manual', [deal('1')]);
    await queue.handle('reject', queue.pending()[0]!.id, OWNER);
    expect(sender.sent).toEqual([]);
    expect(agent.store.byNumber('INV-2026-0001')!.status).toBe('draft');
  });
  it('a failing sender is reported, not thrown, and the document stays a draft', async () => {
    const { agent, queue, messenger } = setup({ sender: new RecordingSender('email', true) });
    await agent.ingest('manual', [deal('1')]);
    await queue.handle('approve', queue.pending()[0]!.id, OWNER);
    expect(messenger.sent.at(-1)!.text).toContain('Не удалось отправить');
    expect(agent.store.byNumber('INV-2026-0001')!.status).toBe('draft');
  });
});

describe('reminders', () => {
  async function sentInvoice() {
    const s = setup();
    await s.agent.ingest('manual', [deal('1')]);
    await s.queue.handle('approve', s.queue.pending()[0]!.id, OWNER);
    return s;
  }
  it('no reminder before the due date; then one card, spaced by the gap, up to the limit', async () => {
    clock = Date.UTC(2026, 11, 28, 9, 0);
    const { agent, queue, sender } = await sentInvoice();
    expect(await agent.remindTick()).toBe(0);
    clock += 6 * DAY;
    expect(await agent.remindTick()).toBe(1);
    expect(await agent.remindTick()).toBe(0);
    const card = queue.pending().find((x) => x.kind === KIND_REMIND)!;
    expect(sender.sent).toHaveLength(1);
    await queue.handle('approve', card.id, OWNER);
    expect(sender.sent).toHaveLength(2);
    expect(sender.sent[1]!.text).toContain('Напоминаем');
    clock += 4 * DAY;
    expect(await agent.remindTick()).toBe(1);
    clock += 4 * DAY;
    expect(await agent.remindTick()).toBe(0);
  });
  it('a paid invoice gets no more reminders and a stale card is not sent', async () => {
    clock = Date.UTC(2026, 11, 28, 9, 0);
    const { agent, queue, sender, messenger } = await sentInvoice();
    clock += 6 * DAY;
    await agent.remindTick();
    expect(agent.markPaid('INV-2026-0001')).toBe(true);
    expect(agent.markPaid('INV-2026-0001')).toBe(false);
    await queue.handle('approve', queue.pending().find((x) => x.kind === KIND_REMIND)!.id, OWNER);
    expect(sender.sent).toHaveLength(1);
    expect(messenger.sent.at(-1)!.text).toContain('оплачен');
    expect(await agent.remindTick()).toBe(0);
  });
  it('the reminder text is a fixed calm template', () => {
    const t = reminderText({ number: 'INV-1', client: 'Ромашка', total: 300, dueAt: clock }, cfg);
    expect(t).toContain('300 USD');
    expect(t).not.toMatch(/штраф|суд|взыск/i);
  });
});

describe('sources and stubs', () => {
  it('sync reads manual and reports stubs without throwing; every stub names its access', async () => {
    const db = openDb(':memory:');
    const messenger = new MemoryMessenger();
    const manual = new ManualSource();
    manual.importList('ООО Ромашка; a@b.test; Сайт x 1 x 300');
    const agent = new Invoicing({ cfg, db, messenger, queue: new ApprovalQueue(db, messenger, OWNER, 3), sources: [manual, sheetsSource(), crmSource()], senders: [], now: () => clock });
    const r = await agent.sync(['manual', 'sheets', 'crm', 'accounting']);
    expect(r.issued).toBe(1);
    expect(r.errors).toHaveLength(3);
    for (const s of [sheetsSource(), crmSource(), accountingSource()]) { expect((await s.fetch()).ok).toBe(false); expect(s.access.needs.length).toBeGreaterThan(0); }
    for (const p of [emailSender(), whatsappSender()]) { expect((await p.send('x', { number: '1', text: 't' })).ok).toBe(false); expect(p.access.needs.length).toBeGreaterThan(0); }
    expect(Object.keys(accessTable())).toHaveLength(5);
  });
  it('a throwing source is reported', async () => {
    const db = openDb(':memory:');
    const messenger = new MemoryMessenger();
    const broken = { id: 'crm' as const, access: { summary: '', needs: [] }, fetch: () => Promise.reject(new Error('boom')) };
    const agent = new Invoicing({ cfg, db, messenger, queue: new ApprovalQueue(db, messenger, OWNER, 3), sources: [broken], senders: [], now: () => clock });
    expect((await agent.sync(['crm'])).errors).toEqual(['boom']);
  });
});

describe('weekly report', () => {
  it('sends counts and the unpaid sum only', async () => {
    clock = Date.UTC(2026, 11, 28, 9, 0);
    const { agent, queue, messenger } = setup();
    await agent.ingest('manual', [deal('1')]);
    await queue.handle('approve', queue.pending()[0]!.id, OWNER);
    await agent.sendWeekly();
    const t = messenger.sent.at(-1)!.text;
    expect(t).toContain('Выставлено 1');
    expect(t).toContain('300 USD');
    expect(t).not.toContain('Ромашка');
  });
});
