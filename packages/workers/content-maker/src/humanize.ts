/**
 * Humanize pass for everything the Content Maker writes (owner, 2026-12-01): a deterministic cleanup that takes the machine
 * fingerprint out of a text before it is saved (invisible characters, em and en dashes used as punctuation, stock AI phrases,
 * typographic leftovers), and a small detector `aiScore` that only raises a flag. Our own lists, Russian first; the idea comes from the
 * approach of the local `ig-human` skill, none of its files or lists are reused.
 *
 * Rules: idempotent (the pass repeats until the text stops changing), never longer than the input (the caller keeps the original
 * if a replacement ever grew the text), and hashtags, @handles, URLs, domains and the signature «Фира · Fir Tech» are masked and never touched.
 * When a replacement could break the grammar the phrase is only flagged (reported by `aiScore`), not rewritten.
 */

const SIGNATURE = 'Фира · Fir Tech';

// ---- masking of protected spans ----
const PROTECTED = new RegExp(
  [
    SIGNATURE.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
    'https?://\\S+',
    'www\\.\\S+',
    '[\\w.+-]+@[\\w-]+\\.[\\w.-]+', // e-mail
    '(?<![\\p{L}\\p{N}_])[a-z0-9-]+(?:\\.[a-z0-9-]+)*\\.(?:pro|com|ru|io|kz|tj|uz|me|org|net|app|dev|ai|bot)(?![\\p{L}\\p{N}])(?:/\\S*)?',
    '(?<![\\p{L}\\p{N}_])#[\\p{L}\\p{N}_]+',
    '(?<![\\p{L}\\p{N}_])@[A-Za-z0-9_.]+',
  ].join('|'),
  'giu',
);
const OPEN = '';
const CLOSE = '';

function mask(text: string): { text: string; spans: string[] } {
  const spans: string[] = [];
  const out = text.replace(PROTECTED, (m) => {
    spans.push(m);
    return `${OPEN}${spans.length - 1}${CLOSE}`;
  });
  return { text: out, spans };
}
const unmask = (text: string, spans: string[]): string => text.replace(new RegExp(`${OPEN}(\\d+)${CLOSE}`, 'g'), (_, i: string) => spans[Number(i)] ?? '');

// ---- phrase lists ----
type Kind = 'drop' | 'replace' | 'flag';
interface Phrase {
  label: string;
  /** Source of the regex, without lookarounds; matched case-insensitively with word edges. */
  re: string;
  kind: Kind;
  to?: string;
}
// «drop»: an opener or filler, removed together with a trailing comma, «что» and the colon; the next letter is capitalized at a sentence start.
const ru: Phrase[] = [
  { label: 'в современном мире', re: 'в современном мире', kind: 'drop' },
  { label: 'в наше время', re: 'в наше время', kind: 'drop' },
  { label: 'в эпоху цифровых технологий', re: 'в эпоху (?:цифровых технологий|цифровизации)', kind: 'drop' },
  { label: 'в мире цифровых технологий', re: 'в мире цифровых технологий', kind: 'drop' },
  { label: 'в быстро меняющемся мире', re: 'в (?:быстро|динамично|стремительно) меняющемся мире', kind: 'drop' },
  { label: 'давайте разберёмся', re: 'давайте разбер[её]мся(?: в этом| вместе)?', kind: 'drop' },
  { label: 'давайте погрузимся', re: 'давайте погрузимся(?: в (?:тему|детали|мир))?', kind: 'drop' },
  { label: 'погрузимся', re: 'погрузимся в (?:тему|детали|мир)', kind: 'drop' },
  { label: 'важно отметить', re: 'важно отметить(?:, что)?', kind: 'drop' },
  { label: 'стоит отметить', re: 'стоит отметить(?:, что)?', kind: 'drop' },
  { label: 'следует отметить', re: '(?:следует|необходимо|хочется|нельзя не) отметить(?:, что)?', kind: 'drop' },
  { label: 'стоит подчеркнуть', re: '(?:стоит|важно|следует) подчеркнуть(?:, что)?', kind: 'drop' },
  { label: 'важно понимать', re: 'важно понимать(?:, что)?', kind: 'drop' },
  { label: 'ни для кого не секрет', re: '(?:ни для кого )?не секрет(?:, что)?', kind: 'drop' },
  { label: 'таким образом', re: 'таким образом', kind: 'drop' },
  { label: 'в заключение', re: 'в заключение', kind: 'drop' },
  { label: 'подводя итог', re: 'подводя итог(?:и)?', kind: 'drop' },
  { label: 'как известно', re: 'как известно', kind: 'drop' },
  { label: 'неотъемлемая часть', re: 'неотъемлем(?:ой|ая|ую|ым|ые|ых) (часть|частью|части|частей|элемент\\p{L}*)', kind: 'replace', to: '$1' },
  { label: 'уникальная возможность', re: 'уникальн(?:ая|ую|ой|ые|ых|ыми) (возможност\\p{L}*)', kind: 'replace', to: '$1' },
  { label: 'комплексный подход', re: 'комплексн(?:ый|ого|ому|ым|ом) (подход\\p{L}*)', kind: 'replace', to: '$1' },
  { label: 'откройте для себя', re: 'откройте для себя', kind: 'replace', to: 'посмотрите' },
  { label: 'на сегодняшний день', re: 'на сегодняшний день', kind: 'replace', to: 'сейчас' },
  { label: 'в настоящее время', re: 'в настоящее время', kind: 'replace', to: 'сейчас' },
  { label: 'в данный момент', re: 'в данный момент', kind: 'replace', to: 'сейчас' },
  { label: 'большое количество', re: '(?:большое|огромное) количество', kind: 'replace', to: 'много' },
  { label: 'с целью того, чтобы', re: 'с целью того, чтобы', kind: 'replace', to: 'чтобы' },
  { label: 'играет ключевую роль', re: 'играе(?:т|ют) (?:ключевую|важную|решающую|важнейшую|значительную) роль', kind: 'flag' },
  { label: 'является неотъемлемой', re: 'является неотъемлемой', kind: 'flag' },
  { label: 'на новый уровень', re: 'на (?:новый|следующий|совершенно новый) уровень', kind: 'flag' },
  { label: 'раскройте потенциал', re: '(?:раскр\\p{L}+|раскрытие) (?:весь )?потенциал\\p{L}*', kind: 'flag' },
  { label: 'не упустите шанс', re: 'не упустите (?:шанс|возможность)', kind: 'flag' },
  { label: 'широкий спектр', re: '(?:широкий|широкого|широкому|широким) спектр\\p{L}*', kind: 'flag' },
  { label: 'ключевой фактор', re: 'ключев(?:ой|ого|ым) фактор\\p{L}*', kind: 'flag' },
  { label: 'как никогда актуально', re: 'как никогда (?:актуальн\\p{L}+|важн\\p{L}+)', kind: 'flag' },
  { label: 'в мире, где', re: 'в мире, где', kind: 'flag' },
  { label: 'инновационные решения', re: 'инновационн\\p{L}+ (?:решени\\p{L}+|подход\\p{L}*|технологи\\p{L}+)', kind: 'flag' },
  { label: 'бесшовный', re: 'бесшовн\\p{L}+', kind: 'flag' },
  { label: 'революционный', re: 'революционн\\p{L}+', kind: 'flag' },
  { label: 'передовые технологии', re: 'передов\\p{L}+ технологи\\p{L}+', kind: 'flag' },
  { label: 'максимально эффективно', re: 'максимально эффективн\\p{L}*', kind: 'flag' },
  { label: 'станет вашим надёжным', re: 'ваш(?:им|его) надёжн\\p{L}+ (?:партн[её]р\\p{L}*|помощник\\p{L}*)', kind: 'flag' },
];

const en: Phrase[] = [
  { label: "in today's fast-paced world", re: "in today[’']s (?:fast-paced |digital |modern )?(?:world|age|era|landscape)", kind: 'drop' },
  { label: 'in this day and age', re: 'in this day and age', kind: 'drop' },
  { label: "it's important to note", re: "it(?:[’']s| is) (?:important|worth) (?:to note|noting)(?: that)?", kind: 'drop' },
  { label: 'it should be noted', re: 'it should be noted(?: that)?', kind: 'drop' },
  { label: "let's dive in", re: "let[’']s (?:dive|delve|jump) (?:in|into|right in)(?: (?:the|this|it|details))?", kind: 'drop' },
  { label: 'without further ado', re: 'without further ado', kind: 'drop' },
  { label: 'in conclusion', re: 'in (?:conclusion|summary)', kind: 'drop' },
  { label: 'at the end of the day', re: 'at the end of the day', kind: 'drop' },
  { label: 'furthermore', re: '(?:furthermore|moreover|additionally)', kind: 'replace', to: 'also' },
  { label: 'delve into', re: '(?:delve|dive deep) into', kind: 'replace', to: 'look at' },
  { label: 'unlock the power of', re: 'unlock the (?:power|potential) of', kind: 'replace', to: 'use' },
  { label: 'leverage', re: 'leverag(?:e|es)', kind: 'replace', to: 'use' },
  { label: 'utilize', re: 'utili[sz]e', kind: 'replace', to: 'use' },
  { label: 'in the realm of', re: 'in the realm of', kind: 'replace', to: 'in' },
  { label: 'a wide range of', re: 'a (?:wide|broad) (?:range|array) of', kind: 'replace', to: 'many' },
  { label: 'a plethora of', re: 'a (?:plethora|myriad) of', kind: 'replace', to: 'many' },
  { label: 'game-changer', re: 'game[- ]chang(?:er|ing)', kind: 'flag' },
  { label: 'take it to the next level', re: 'to the next level', kind: 'flag' },
  { label: 'a testament to', re: 'a testament to', kind: 'flag' },
  { label: 'seamless', re: 'seamless(?:ly)?', kind: 'flag' },
  { label: 'revolutionize', re: 'revolutioni[sz]e', kind: 'flag' },
  { label: 'cutting-edge', re: 'cutting[- ]edge', kind: 'flag' },
  { label: 'elevate your', re: 'elevate your', kind: 'flag' },
  { label: 'tapestry', re: 'tapestry', kind: 'flag' },
  { label: 'navigate the complexities', re: 'navigate the (?:complexities|landscape)', kind: 'flag' },
  { label: 'plays a crucial role', re: 'plays? an? (?:crucial|key|vital|pivotal) role', kind: 'flag' },
  { label: 'robust', re: 'robust', kind: 'flag' },
  { label: 'streamline', re: 'streamlin(?:e|es|ed|ing)', kind: 'flag' },
  { label: 'ever-evolving', re: 'ever[- ]evolving', kind: 'flag' },
  { label: 'when it comes to', re: 'when it comes to', kind: 'flag' },
  { label: "here's the thing", re: "here[’']s the thing", kind: 'flag' },
];

const L = '(?<![\\p{L}\\p{N}_])';
const R = '(?![\\p{L}\\p{N}_])';
const phraseRe = (p: Phrase): RegExp => new RegExp(`${L}(?:${p.re})${R}`, 'giu');
const PHRASES: (Phrase & { rx: RegExp })[] = [...ru, ...en].map((p) => ({ ...p, rx: phraseRe(p) }));

// ---- helpers ----
const CYR = /\p{Script=Cyrillic}/gu;
const LAT = /[A-Za-z]/g;
function isRussian(text: string): boolean {
  const c = text.match(CYR)?.length ?? 0;
  const l = text.match(LAT)?.length ?? 0;
  return c >= l && c > 0;
}
const upFirst = (s: string): string => (s ? s[0]!.toLocaleUpperCase() + s.slice(1) : s);
/** Match starts a sentence: start of text, a line start, or after . ! ? … plus space (an opening quote or bullet may stand between). */
const SENT_START = String.raw`(^|[.!?…]["»”)]?[ \t]+|\n[ \t]*(?:[-*•][ \t]+|\d+[.)][ \t]+)?|[«"“(][ \t]*)`;

function applyPhrases(text: string, changes: Set<string>): string {
  let t = text;
  for (const p of PHRASES) {
    if (p.kind === 'flag') continue;
    if (p.kind === 'replace') {
      t = t.replace(p.rx, (...a: unknown[]) => {
        changes.add(`фраза: ${p.label}`);
        const m = a[0] as string;
        const groups = a.slice(1, -2).filter((g): g is string => typeof g === 'string');
        const out = (p.to ?? '').replace(/\$(\d)/g, (_, n: string) => groups[Number(n) - 1] ?? '');
        return /^\p{Lu}/u.test(m) ? upFirst(out) : out;
      });
      continue;
    }
    // drop at a sentence start: remove the phrase with its comma/colon and capitalize what follows
    const start = new RegExp(`${SENT_START}${L}(?:${p.re})${R}[ \\t]*[,:]?[ \\t]*([.!?]?)[ \\t]*(\\p{L}?)`, 'giu');
    t = t.replace(start, (_m: string, pre: string, _end: string, next: string) => {
      changes.add(`фраза: ${p.label}`);
      return pre + upFirst(next);
    });
    // drop in the middle of a sentence
    t = t.replace(new RegExp(`[ \\t]*${L}(?:${p.re})${R}[ \\t]*,?`, 'giu'), () => {
      changes.add(`фраза: ${p.label}`);
      return '';
    });
  }
  return t;
}

const INVISIBLE = /[\u200B\u200C\u2060\uFEFF\u00AD\u200E\u200F\u202A-\u202E\u2066-\u2069\u180E\u061C]/g;
// a joiner is kept only inside an emoji sequence
const STRAY_ZWJ = /(?<!\p{Extended_Pictographic}|\uFE0F|[\u{1F3FB}-\u{1F3FF}])\u200D|\u200D(?![\p{Extended_Pictographic}])/gu;
const SPACES = /[\u00A0\u202F\u2007\u2009\u200A\u2002-\u2006\u3000]/g;

function cleanDashes(t: string, changes: Set<string>): string {
  const before = t;
  t = t.replace(/(\d)[ \t]*[–—][ \t]*(\d)/g, '$1-$2'); // ranges
  t = t.replace(/^([ \t]*)[–—][ \t]*/gm, '$1- '); // list or dialogue dash at a line start
  t = t.replace(/([,:;.!?])[ \t]*[–—][ \t]*/g, '$1 '); // «, —» double punctuation
  t = t.replace(/[ \t]*[–—][ \t]*(?=\n|$)/g, ''); // dangling
  t = t.replace(/[ \t]+[–—][ \t]+(?=(?:это|вот|то|так|значит)(?![\p{L}]))/giu, ' - '); // «X это Y»: keep a dash-like hyphen
  t = t.replace(/[ \t]+[–—][ \t]+(?=[\d(])/g, ': '); // «Цена — 500»
  t = t.replace(/[ \t]*[–—][ \t]+|[ \t]+[–—][ \t]*/g, ', '); // spaced dash
  t = t.replace(/(\p{L})[–—](\p{L})/gu, (m, a: string, b: string) => (m.includes('—') ? `${a}, ${b}` : `${a}-${b}`)); // unspaced
  if (t !== before) changes.add('тире заменено запятой, двоеточием или дефисом');
  return t;
}

function cleanQuotes(t: string, ruText: boolean, changes: Set<string>): string {
  const before = t;
  if (ruText) {
    t = t.replace(/„/g, '«').replace(/[“”]/g, (m, off: number, str: string) => (m === '“' && (off === 0 || /[\s(]/.test(str[off - 1]!)) ? '«' : '»'));
  } else {
    t = t.replace(/[“”„]/g, '"');
  }
  t = t.replace(/[’‘]/g, "'");
  if (t !== before) changes.add(ruText ? 'кавычки: «ёлочки»' : 'кавычки: прямые');
  return t;
}

function pass(input: string, changes: Set<string>): string {
  const { text: masked, spans } = mask(input);
  let t = masked;
  const b0 = t;
  t = t.replace(STRAY_ZWJ, '').replace(INVISIBLE, '');
  if (t !== b0) changes.add('невидимые символы удалены');
  const b1 = t;
  t = t.replace(SPACES, ' ');
  if (t !== b1) changes.add('неразрывные и узкие пробелы заменены обычными');
  const ruText = isRussian(t);
  t = cleanQuotes(t, ruText, changes);
  const b2 = t;
  t = t.replace(/…/g, '...');
  if (t !== b2) changes.add('многоточие: три точки');
  t = cleanDashes(t, changes);
  t = applyPhrases(t, changes);
  // spaces and blank lines
  const b3 = t;
  t = t
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+([,.;:!?])/g, '$1')
    .replace(/,\s*,/g, ',')
    .replace(/([.!?]),/g, '$1')
    .replace(/(?<=\S)[ \t]{2,}/g, ' ')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n');
  if (t !== b3) changes.add('пробелы и пустые строки');
  return unmask(t, spans);
}

/** Cleans a text; deterministic and idempotent. `changes` lists what was touched, once per kind. */
export function humanize(text: string): { text: string; changes: string[] } {
  const changes = new Set<string>();
  let cur = text;
  for (let i = 0; i < 4; i++) {
    const next = pass(cur, changes);
    if (next === cur) break;
    cur = next;
  }
  // leading/trailing blanks are the caller's business except for a stray space
  return { text: cur, changes: [...changes] };
}

// ---- detector ----
const INVISIBLE_ANY = /[\u200B-\u200D\u2060\uFEFF\u00AD\u200E\u200F\u202A-\u202E\u2066-\u2069]/g;
const NOT_X_BUT_Y = /(?<![\p{L}])не (?:просто |только )?[^.!?\n,]{2,40}, (?:а|но и)(?![\p{L}])|(?<![\p{L}])(?:it(?:[’']s| is)|this is) not (?:just )?[^.!?\n,]{2,40}, (?:it(?:[’']s| is)|but)(?![\p{L}])/giu;
const TRIAD = /[\p{L}-]+, [\p{L}-]+ (?:и|and|или|or) [\p{L}-]+/giu;

/** Simple AI-ness detector, 0-100. Only a flag: it never changes the text. */
export function aiScore(text: string): { score: number; hits: string[] } {
  const { text: t } = mask(text);
  const hits: string[] = [];
  let score = 0;
  const seen = new Set<string>();
  for (const p of PHRASES) {
    p.rx.lastIndex = 0;
    if (p.rx.test(t) && !seen.has(p.label)) {
      seen.add(p.label);
      hits.push(`фраза: ${p.label}`);
      score += 14;
    }
  }
  const dashes = t.match(/[–—]/g)?.length ?? 0;
  if (dashes) {
    hits.push(`тире: ${dashes}`);
    score += Math.min(30, dashes * 8);
  }
  const inv = t.match(INVISIBLE_ANY)?.length ?? 0;
  if (inv) {
    hits.push(`невидимые символы: ${inv}`);
    score += Math.min(40, 20 + inv * 5);
  }
  const nxb = t.match(NOT_X_BUT_Y)?.length ?? 0;
  if (nxb) {
    hits.push(`«не X, а Y»: ${nxb}`);
    score += Math.min(30, nxb * 15);
  }
  const lens = t
    .split(/[.!?\n]+/)
    .map((s) => s.trim().split(/\s+/).filter(Boolean).length)
    .filter((n) => n > 0);
  if (lens.length >= 5) {
    const mean = lens.reduce((a, b) => a + b, 0) / lens.length;
    const sd = Math.sqrt(lens.reduce((a, b) => a + (b - mean) ** 2, 0) / lens.length);
    if (mean >= 6 && sd / mean < 0.2) {
      hits.push('одинаковая длина предложений');
      score += 10;
    }
  }
  const triads = t.match(TRIAD)?.length ?? 0;
  if (triads >= 2) {
    hits.push(`цепочки «X, Y и Z»: ${triads}`);
    score += Math.min(15, triads * 6);
  }
  return { score: Math.min(100, score), hits };
}
