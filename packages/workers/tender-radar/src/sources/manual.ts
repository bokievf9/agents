import { createHash } from 'node:crypto';
import type { Lot, LotSource, PortalId } from '../types.js';

/** CSV with a header row: `number,title,buyer,region,budget,currency,deadline,description,source,url`; quotes and `,` or `;` separators work. */
export function parseCsv(csv: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const text = csv.startsWith('﻿') ? csv.slice(1) : csv;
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

const PORTALS: PortalId[] = ['manual', 'zakup-kz', 'goszakup-uz', 'tender-kg', 'zakup-tj'];
const idOf = (source: string, title: string, buyer: string): string =>
  createHash('sha256').update(`${source}|${title}|${buyer}`).digest('hex').slice(0, 12);

export function lotsFromCsv(csv: string, now: number): Lot[] {
  const [head, ...rows] = parseCsv(csv);
  if (!head) return [];
  const col = head.map((h) => h.trim().toLowerCase());
  const at = (r: string[], name: string): string => (r[col.indexOf(name)] ?? '').trim();
  const out: Lot[] = [];
  for (const r of rows) {
    const title = at(r, 'title');
    if (!title) continue;
    const buyer = at(r, 'buyer') || 'Заказчик не указан';
    const src = at(r, 'source') as PortalId;
    const source = PORTALS.includes(src) ? src : 'manual';
    const budget = Number(at(r, 'budget').replace(/\s/g, ''));
    const deadline = Date.parse(at(r, 'deadline'));
    const url = at(r, 'url');
    out.push({
      source, externalId: at(r, 'number') || idOf(source, title, buyer), title, buyer, region: at(r, 'region'),
      budget: at(r, 'budget') && Number.isFinite(budget) ? budget : null, currency: at(r, 'currency') || 'KZT',
      deadline: Number.isNaN(deadline) ? null : deadline, description: at(r, 'description'), at: now, ...(url ? { url } : {}),
    });
  }
  return out;
}

/** Works today: the owner (or we) feed lots as a CSV export; `fetch` hands over what is queued. */
export class ManualSource implements LotSource {
  readonly id = 'manual' as const;
  readonly access = { summary: 'Ничего не нужно: лоты вставляются вручную (CSV).', needs: [] };
  private queue: Lot[] = [];
  constructor(private readonly now: () => number = Date.now) {}
  importCsv(csv: string): number {
    const l = lotsFromCsv(csv, this.now());
    this.queue.push(...l);
    return l.length;
  }
  fetch(): Promise<{ ok: true; lots: Lot[] }> {
    const lots = this.queue;
    this.queue = [];
    return Promise.resolve({ ok: true, lots });
  }
}

/** Fixed list, for tests and demos. */
export class FixtureSource implements LotSource {
  readonly access = { summary: 'Фикстура: только для тестов и демо.', needs: [] };
  constructor(readonly id: PortalId, private lots: Lot[]) {}
  fetch(sinceMs: number): Promise<{ ok: true; lots: Lot[] }> {
    return Promise.resolve({ ok: true, lots: this.lots.filter((l) => l.at > sinceMs) });
  }
  add(l: Lot): void { this.lots.push(l); }
}
