import { createHash } from 'node:crypto';
import type { Review, ReviewSource, SourceId } from '../types.js';

/** CSV with a header row: `rating,author,text[,date][,source][,url]`; quotes and commas inside quotes are supported. */
export function parseCsv(csv: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const text = csv.startsWith('\uFEFF') ? csv.slice(1) : csv;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',' || c === ';') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some((x) => x.trim())) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x.trim())) rows.push(row);
  return rows;
}

const idOf = (source: string, author: string, text: string, at: number): string =>
  createHash('sha256').update(`${source}|${author}|${text}|${at}`).digest('hex').slice(0, 16);

const SOURCES: SourceId[] = ['manual', '2gis', 'google', 'instagram'];
const clampRating = (n: number): number => (Number.isFinite(n) ? Math.min(5, Math.max(0, Math.round(n))) : 0);

export function reviewsFromCsv(csv: string, now: number): Review[] {
  const [head, ...rows] = parseCsv(csv);
  if (!head) return [];
  const col = head.map((h) => h.trim().toLowerCase());
  const at = (r: string[], name: string): string => (r[col.indexOf(name)] ?? '').trim();
  const out: Review[] = [];
  for (const r of rows) {
    const text = at(r, 'text');
    if (!text) continue;
    const author = at(r, 'author') || 'Гость';
    const date = Date.parse(at(r, 'date'));
    const when = Number.isNaN(date) ? now : date;
    const src = at(r, 'source') as SourceId;
    const source = SOURCES.includes(src) ? src : 'manual';
    const url = at(r, 'url');
    out.push({ source, externalId: idOf(source, author, text, when), author, rating: clampRating(Number(at(r, 'rating'))), text, at: when, ...(url ? { url } : {}) });
  }
  return out;
}

/** Pasted lines: `5 Анвар: Отличный сервис` (stars first, then author, colon, text). Lines that do not match are skipped. */
export function reviewsFromPaste(paste: string, now: number): Review[] {
  const out: Review[] = [];
  for (const line of paste.split(/\r?\n/)) {
    const m = /^\s*[★⭐]?\s*([1-5])\s*[★⭐]?\s+([^:]{1,60}):\s*(.+)$/.exec(line);
    if (!m) continue;
    const [, stars, author, text] = m;
    out.push({ source: 'manual', externalId: idOf('manual', author!.trim(), text!.trim(), now), author: author!.trim(), rating: Number(stars), text: text!.trim(), at: now });
  }
  return out;
}

/** Works today: the owner (or we) feed reviews as CSV or pasted lines; `fetch` hands over what is queued. */
export class ManualSource implements ReviewSource {
  readonly id = 'manual' as const;
  readonly access = { summary: 'Ничего не нужно: отзывы вставляются вручную (CSV или текст).', needs: [] };
  private queue: Review[] = [];
  constructor(private readonly now: () => number = Date.now) {}
  importCsv(csv: string): number {
    const r = reviewsFromCsv(csv, this.now());
    this.queue.push(...r);
    return r.length;
  }
  importPaste(paste: string): number {
    const r = reviewsFromPaste(paste, this.now());
    this.queue.push(...r);
    return r.length;
  }
  fetch(): Promise<{ ok: true; reviews: Review[] }> {
    const reviews = this.queue;
    this.queue = [];
    return Promise.resolve({ ok: true, reviews });
  }
}

/** Fixed list, for tests and demos. */
export class FixtureSource implements ReviewSource {
  readonly access = { summary: 'Фикстура: только для тестов и демо.', needs: [] };
  constructor(readonly id: SourceId, private reviews: Review[]) {}
  fetch(sinceMs: number): Promise<{ ok: true; reviews: Review[] }> {
    return Promise.resolve({ ok: true, reviews: this.reviews.filter((r) => r.at > sinceMs) });
  }
  add(r: Review): void { this.reviews.push(r); }
}
