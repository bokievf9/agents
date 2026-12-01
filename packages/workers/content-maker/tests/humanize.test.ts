import { MockLlm } from '@fir/core';
import { describe, expect, it } from 'vitest';
import { FIRA_SIGNATURE, generateItem, loadPrompts } from '../src/index.js';
import { aiScore, humanize } from '../src/humanize.js';
import { makeCleaner } from '../src/generate.js';
import { ALL_TOPICS } from '../src/topics.js';
import { postJson, promptsDir } from './helpers.js';

const h = (s: string) => humanize(s).text;

describe('humanize: invisible characters', () => {
  it('strips zero-width, BOM, soft hyphen, bidi marks and turns NBSP into a space', () => {
    expect(h('a\u200Bb\u200Cc\uFEFFd\u00ADe\u2060f\u200Eg\u202Ah')).toBe('abcdefgh');
    expect(h('цена\u00A0500\u202FUSD')).toBe('цена 500 USD');
  });
  it('keeps a joiner inside an emoji sequence, drops a stray one', () => {
    expect(h('\u{1F469}\u200D\u{1F4BB}')).toBe('\u{1F469}\u200D\u{1F4BB}');
    expect(h('сло\u200Dво')).toBe('слово');
  });
});

describe('humanize: dashes', () => {
  it('turns a dash used as punctuation into a comma, a colon or a hyphen', () => {
    expect(h('Бот отвечает — быстро.')).toBe('Бот отвечает, быстро.');
    expect(h('Цена — 500 USD')).toBe('Цена: 500 USD');
    expect(h('Сайт — это витрина')).toBe('Сайт - это витрина');
    expect(h('слово—слово')).toBe('слово, слово');
  });
  it('keeps hyphens in words and number ranges, normalizes ranges to a hyphen', () => {
    expect(h('кто-то из бот-администраторов')).toBe('кто-то из бот-администраторов');
    expect(h('10-20 дней')).toBe('10-20 дней');
    expect(h('10–20 дней, 5 — 7 заявок')).toBe('10-20 дней, 5-7 заявок');
  });
  it('a dash at a line start becomes a list hyphen, a dangling one disappears', () => {
    expect(h('— Привет\n— Пока —')).toBe('- Привет\n- Пока');
  });
});

describe('humanize: typography', () => {
  it('curly quotes: guillemets in Russian, straight in English', () => {
    expect(h('Сервис “Фира” и „Бот“ работает')).toBe('Сервис «Фира» и «Бот» работает');
    expect(h('The “bot” works')).toBe('The "bot" works');
  });
  it('ellipsis, repeated spaces and blank lines', () => {
    expect(h('Ну…  и вот   так\n\n\n\nконец \n')).toBe('Ну... и вот так\n\nконец\n');
  });
});

describe('humanize: Russian phrases', () => {
  it('drops openers and capitalizes the next word', () => {
    expect(h('В современном мире важно отметить, что сайт нужен каждому.')).toBe('Сайт нужен каждому.');
    expect(h('Ни для кого не секрет, что бот работает ночью.')).toBe('Бот работает ночью.');
    expect(h('Давайте разберёмся. Бот отвечает за секунду.')).toBe('Бот отвечает за секунду.');
    expect(h('Сайт работает. Стоит отметить, что заявки идут в Telegram.')).toBe('Сайт работает. Заявки идут в Telegram.');
  });
  it('replaces with grammatical plain words', () => {
    expect(h('Это является неотъемлемой частью бизнеса.')).toBe('Это является частью бизнеса.');
    expect(h('Это уникальная возможность для магазина.')).toBe('Это возможность для магазина.');
    expect(h('Откройте для себя автоматизацию.')).toBe('Посмотрите автоматизацию.');
    expect(h('На сегодняшний день у нас огромное количество заказов.')).toBe('Сейчас у нас много заказов.');
  });
  it('only flags what it cannot rewrite safely', () => {
    const t = 'Бот играет ключевую роль, это не просто чат, а помощник. Выведем бизнес на новый уровень.';
    expect(h(t)).toBe(t);
    const hits = aiScore(t).hits.join('|');
    expect(hits).toContain('играет ключевую роль');
    expect(hits).toContain('на новый уровень');
    expect(hits).toContain('«не X, а Y»');
  });
});

describe('humanize: English phrases', () => {
  it('drops, replaces and flags', () => {
    expect(h('In conclusion, we leverage bots.')).toBe('We use bots.');
    expect(h("It's important to note that the bot is fast. Let's dive in.")).toBe('The bot is fast.');
    expect(h('We delve into data. Furthermore, it works.')).toBe('We look at data. Also, it works.');
    expect(h('A seamless game-changer.')).toBe('A seamless game-changer.');
    expect(aiScore('A seamless game-changer.').hits.length).toBe(2);
  });
});

describe('humanize: protected spans', () => {
  it('hashtags, handles, URLs, the domain, the signature and numbers stay as they are', () => {
    const t = `Ссылка: https://firtech.pro/a—b?x=1–2, firtech.pro, @firtech_bot, #бот_дня #AI\u200B\n${FIRA_SIGNATURE}\nЦена 10–20 USD`;
    const r = h(t);
    expect(r).toContain('https://firtech.pro/a—b?x=1–2,');
    expect(r).toContain(' firtech.pro, @firtech_bot, #бот_дня #AI\n');
    expect(r).toContain(`\n${FIRA_SIGNATURE}\n`);
    expect(r).toContain('10-20 USD');
  });
});

describe('humanize: idempotent and never longer', () => {
  const samples = [
    'В современном мире — важно отметить, что “боты” играют ключевую роль… Давайте разберёмся: цена 10–20 тыс.',
    'Стоит отметить, что сайт — это уникальная возможность. Таким образом, откройте для себя новый уровень.\n\n\n\nФира · Fir Tech',
    "In today's fast-paced world, let's dive in — we leverage robust tools… Moreover, it's a game-changer.",
    '— Привет\u200B\n— Как дела —\nНа сегодняшний день ни для кого не секрет, что бот нужен.',
  ];
  it('humanize(humanize(x)) == humanize(x)', () => {
    for (const s of samples) {
      const once = h(s);
      expect(h(once), s).toBe(once);
    }
  });
  it('the result is never longer than the input', () => {
    for (const s of samples) expect(h(s).length).toBeLessThanOrEqual(s.length);
  });
  it('a field cleaner keeps the original when the cleanup would go under the minimum', () => {
    const flags: string[] = [];
    const hz = makeCleaner(flags);
    const s = 'В современном мире бот работает ночью и днём без выходных.';
    expect(hz(s, 'x', s.length)).toBe(s);
    expect(hz(s, 'x')).toBe('Бот работает ночью и днём без выходных.');
  });
});

describe('humanize: a realistic Russian caption', () => {
  it('end to end', () => {
    const before = 'В современном мире бизнес не может без автоматизации — и это не просто тренд, а необходимость. Важно отметить, что наш бот принимает заявки 24/7: от 10–20 в день. Откройте для себя уникальную возможность!\u200B\n\nНапишите нам: @firtech_bot\nФира · Fir Tech\n#боты #автоматизация';
    const r = humanize(before);
    expect(r.text).toBe('Бизнес не может без автоматизации, и это не просто тренд, а необходимость. Наш бот принимает заявки 24/7: от 10-20 в день. Посмотрите возможность!\n\nНапишите нам: @firtech_bot\nФира · Fir Tech\n#боты #автоматизация');
    expect(r.changes.length).toBeGreaterThan(3);
  });
});

describe('aiScore', () => {
  it('is low for plain text and high for a stack of tells', () => {
    expect(aiScore('Привет. Бот ответит за минуту, цена от 50 USD.').score).toBeLessThan(20);
    const bad = 'В современном мире важно отметить — это не просто чат, а ключевой фактор. Откройте для себя уникальную возможность — на новый уровень\u200B. Бот играет ключевую роль.';
    expect(aiScore(bad).score).toBeGreaterThanOrEqual(60);
    expect(aiScore(h(bad)).score).toBeLessThan(aiScore(bad).score);
  });
});

describe('generateItem wiring', () => {
  const prompts = loadPrompts(promptsDir);
  it('cleans the produced post and signs after the cleanup', async () => {
    const dirty = JSON.parse(postJson());
    dirty.title = 'Бот — ночью';
    dirty.caption = `${'Ни для кого не секрет, что бот отвечает ночью — быстро и вежливо. '.repeat(12)}`.trim();
    const g = (await generateItem(new MockLlm(() => JSON.stringify(dirty)), prompts, { type: 'post', topic: ALL_TOPICS[0]!, week: 'с 23.11' }))!;
    expect(g.text).toContain('Бот, ночью');
    expect(g.text).not.toMatch(/[—–]/);
    expect(g.text).not.toContain('ни для кого не секрет');
    expect(g.text).toContain(FIRA_SIGNATURE);
  });
});
