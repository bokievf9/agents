import { ApprovalQueue, MemoryMessenger, MockLlm, OffLlm, openDb, type LlmClient } from '@fir/core';
import { describe, expect, it } from 'vitest';
import {
  BlogSeo, KIND_POST, ManualSource, OwnerRelayPublisher, RecordingPublisher, accessTable, draftArticle, gscSource, lintArticle, normKeyword, parseConfig,
  parseTopics, skeletonArticle, telegraphPublisher, tildaPublisher, webmasterSource, wordpressPublisher,
} from '../src/index.js';

const OWNER = 42;
const NOW = Date.UTC(2026, 11, 27, 9, 0);
const cfg = parseConfig({
  businessName: 'Салон Роза', niche: 'салон красоты: стрижки, окрашивание, маникюр', city: 'Душанбе',
  facts: ['Запись через Telegram круглосуточно', 'Мастера работают с 10:00 до 20:00', 'Окрашивание делаем после консультации'],
  stopWords: ['конкурент'], postsPerWeek: 2, ownerChatId: OWNER,
});

function setup(opts: { llm?: LlmClient; pub?: RecordingPublisher } = {}) {
  const db = openDb(':memory:');
  const messenger = new MemoryMessenger();
  const queue = new ApprovalQueue(db, messenger, OWNER, 3);
  const pub = opts.pub ?? new RecordingPublisher('owner');
  const agent = new BlogSeo({ cfg, db, messenger, queue, llm: opts.llm ?? new OffLlm(), sources: [new ManualSource()], publishers: [pub], now: () => NOW });
  return { agent, messenger, queue, pub };
}

const good = (kw: string): string => [
  `${kw}: вопрос, который клиенты задают чаще всего, поэтому мы собрали ответ в одном месте и написали его простыми словами, без сложных терминов и без лишних обещаний.`,
  '## С чего начать',
  'Сначала опишите, что вы хотите получить, и покажите пример. Мастер уточнит детали и предложит подходящий вариант. Если вы сомневаетесь, лучше прийти на консультацию заранее и не спешить с решением.',
  '## Что учесть',
  'Окрашивание делаем после консультации, потому что важно понять состояние волос и ваши пожелания. Запись через Telegram круглосуточно, так что выбрать время можно в любой момент, даже поздно вечером или рано утром.',
  '## Как подготовиться',
  'Возьмите с собой фото примеров, расскажите о прошлых окрашиваниях и об аллергиях. Эта информация помогает мастеру подобрать состав и порядок работы. Не стесняйтесь задавать вопросы, мастера всегда готовы объяснить каждый шаг.',
  'Мастера работают с 10:00 до 20:00, поэтому запишитесь заранее, особенно на выходные, когда свободных окон меньше всего. Если планы изменились, просто напишите нам, и мы перенесём запись на удобное время без лишних вопросов.',
  'Перед визитом стоит определиться с желаемым результатом и заранее обсудить его в переписке. Так вы сэкономите время и придёте уже с понятным планом. После окрашивания мастер расскажет, как ухаживать за волосами дома, какие средства выбрать и когда прийти на следующую запись.',
].join('\n\n');

describe('topics', () => {
  it('parses phrases with optional notes and counts bad lines', () => {
    const r = parseTopics('как выбрать окрашивание; для брюнеток\n\nкак ухаживать за ногтями\nab');
    expect(r.topics).toHaveLength(2);
    expect(r.topics[0]).toMatchObject({ keyword: 'как выбрать окрашивание', note: 'для брюнеток' });
    expect(r.skipped).toBe(1);
  });
  it('the same phrase with other case or punctuation is stored once', () => {
    const { agent } = setup();
    expect(normKeyword('Как выбрать окрашивание?')).toBe('как выбрать окрашивание');
    expect(agent.ingest('manual', [{ id: 'a', keyword: 'Как выбрать окрашивание?', note: '' }])).toEqual({ added: 1, duplicates: 0 });
    expect(agent.ingest('manual', [{ id: 'b', keyword: 'как выбрать окрашивание', note: '' }, { id: 'a', keyword: 'x', note: '' }]).duplicates).toBe(2);
    expect(agent.store.stats().topics).toBe(1);
  });
});

describe('checks are code', () => {
  it('a good article passes', () => {
    const kw = 'как выбрать окрашивание';
    const a = { title: 'Как выбрать окрашивание: с чего начать', meta: 'Как выбрать окрашивание: коротко о том, с чего начать, что учесть и как подготовиться к визиту в салон.', body: good('Как выбрать окрашивание') };
    expect(lintArticle(a, kw, cfg)).toEqual({ ok: true, issues: [] });
  });
  it('catches missing keyword, numbers outside the facts, links, stop words and promises', () => {
    const kw = 'как выбрать окрашивание';
    const bad = { title: 'Статья', meta: 'коротко', body: 'Скидка 30% у конкурента, гарантируем результат https://x.test\n\n## Раз\n\nтекст' };
    const issues = lintArticle(bad, kw, cfg).issues.join('|');
    for (const part of ['заголовок', 'описание', 'первый абзац', 'подзаголовка', 'короче 200', 'цифры', 'ссылки', 'стоп-слово', 'обещание']) expect(issues).toContain(part);
  });
});

describe('drafting', () => {
  it('the skeleton passes the structure checks except the words the owner must add', () => {
    const s = skeletonArticle({ id: 'a', keyword: 'как выбрать окрашивание', note: '' }, cfg);
    expect(s.title.length).toBeLessThanOrEqual(65);
    expect(s.body).toContain('[Владелец');
    expect(s.body).not.toMatch(/https?:/);
  });
  it('without a model the skeleton is used and flagged', async () => {
    const r = await draftArticle(new OffLlm(), { id: 'a', keyword: 'как выбрать окрашивание', note: '' }, cfg);
    expect(r.fromModel).toBe(false);
    expect(r.issues.length).toBeGreaterThan(0);
  });
  it('a model text that passes is used; one that fails falls back', async () => {
    const t = { id: 'a', keyword: 'как выбрать окрашивание', note: '' };
    const ok = await draftArticle(new MockLlm(() => good('Как выбрать окрашивание')), t, cfg);
    expect(ok.fromModel).toBe(true);
    const bad = await draftArticle(new MockLlm(() => 'Скидка 50%, гарантируем.'), t, cfg);
    expect(bad.fromModel).toBe(false);
  });
});

describe('weekly plan and approval', () => {
  it('prepares up to postsPerWeek drafts, nothing is published before the button, and the limit holds for the week', async () => {
    const { agent, messenger, pub } = setup();
    agent.ingest('manual', ['а один', 'б два', 'в три'].map((k, i) => ({ id: String(i), keyword: `${k} фраза`, note: '' })));
    expect(await agent.weeklyPlan()).toBe(2);
    expect(pub.published).toEqual([]);
    expect(messenger.sent.map((m) => m.text).join('\n')).toContain('а один фраза');
    expect(await agent.weeklyPlan()).toBe(0);
  });
  it('approval publishes once and marks the topic published', async () => {
    const { agent, queue, pub } = setup();
    agent.ingest('manual', [{ id: '1', keyword: 'как выбрать окрашивание', note: '' }]);
    await agent.weeklyPlan();
    const pending = queue.pending();
    expect(pending).toHaveLength(1);
    expect(pending[0]!.kind).toBe(KIND_POST);
    await queue.handle('approve', pending[0]!.id, OWNER);
    expect(pub.published).toHaveLength(1);
    expect(pub.published[0]!.title).toContain('окрашивание');
    expect(agent.store.get('manual', '1')!.status).toBe('published');
  });
  it('rejecting publishes nothing and approvals never switch to automatic', async () => {
    const { agent, queue, pub } = setup();
    agent.ingest('manual', [{ id: '1', keyword: 'первая тема', note: '' }, { id: '2', keyword: 'вторая тема', note: '' }]);
    await agent.weeklyPlan();
    for (const p of queue.pending()) await queue.handle('reject', p.id, OWNER);
    expect(pub.published).toEqual([]);
    expect(queue.level(KIND_POST)).toBe(0);
  });
  it('a failing publisher is reported to the owner, not thrown, and the topic stays unpublished', async () => {
    const { agent, queue, messenger } = setup({ pub: new RecordingPublisher('owner', true) });
    agent.ingest('manual', [{ id: '1', keyword: 'первая тема', note: '' }]);
    await agent.weeklyPlan();
    await queue.handle('approve', queue.pending()[0]!.id, OWNER);
    expect(messenger.sent.at(-1)!.text).toContain('Не удалось опубликовать');
    expect(agent.store.get('manual', '1')!.status).toBe('drafted');
  });
  it('the owner relay hands the approved text over', async () => {
    const got: string[] = [];
    const db = openDb(':memory:');
    const messenger = new MemoryMessenger();
    const queue = new ApprovalQueue(db, messenger, OWNER, 3);
    const agent = new BlogSeo({ cfg, db, messenger, queue, llm: new OffLlm(), sources: [], publishers: [new OwnerRelayPublisher((a) => { got.push(a.title); return Promise.resolve(); })], now: () => NOW });
    agent.ingest('manual', [{ id: '1', keyword: 'первая тема', note: '' }]);
    await agent.weeklyPlan();
    await queue.handle('approve', queue.pending()[0]!.id, OWNER);
    expect(got).toHaveLength(1);
  });
});

describe('sources and stubs', () => {
  it('sync reads a source; stubs answer with the access they need and do not throw', async () => {
    const { agent } = setup();
    const manual = new ManualSource();
    manual.importList('первая тема\nвторая тема');
    const db = openDb(':memory:');
    const messenger = new MemoryMessenger();
    const a2 = new BlogSeo({ cfg, db, messenger, queue: new ApprovalQueue(db, messenger, OWNER, 3), llm: new OffLlm(), sources: [manual, gscSource()], publishers: [], now: () => NOW });
    const r = await a2.sync(['manual', 'gsc', 'webmaster']);
    expect(r.added).toBe(2);
    expect(r.errors).toHaveLength(2);
    expect(agent.store.stats().topics).toBe(0);
    for (const s of [gscSource(), webmasterSource()]) { expect((await s.fetch()).ok).toBe(false); expect(s.access.needs.length).toBeGreaterThan(0); }
    for (const p of [wordpressPublisher(), tildaPublisher(), telegraphPublisher()]) {
      expect((await p.publish({ title: 't', meta: 'm', body: 'b' })).ok).toBe(false);
      expect(p.access.needs.length).toBeGreaterThan(0);
    }
    expect(Object.keys(accessTable())).toHaveLength(5);
  });
  it('a throwing source is reported', async () => {
    const db = openDb(':memory:');
    const messenger = new MemoryMessenger();
    const broken = { id: 'gsc' as const, access: { summary: '', needs: [] }, fetch: () => Promise.reject(new Error('boom')) };
    const agent = new BlogSeo({ cfg, db, messenger, queue: new ApprovalQueue(db, messenger, OWNER, 3), llm: new OffLlm(), sources: [broken], publishers: [], now: () => NOW });
    expect((await agent.sync(['gsc'])).errors).toEqual(['boom']);
  });
});

describe('weekly report', () => {
  it('sends counts only', async () => {
    const { agent, messenger } = setup();
    agent.ingest('manual', [{ id: '1', keyword: 'первая тема', note: '' }]);
    await agent.sendWeekly();
    expect(messenger.sent.at(-1)!.text).toContain('Опубликовано за неделю: 0');
  });
});
