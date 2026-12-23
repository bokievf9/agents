import { createHash } from 'node:crypto';
import type { ChannelId, ClientChannel, DealKind, Listing, RealtySource, Wish } from '../types.js';

/** Split CSV text into rows; quotes and `,` or `;` separators work. */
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

const hash = (s: string): string => createHash('sha256').update(s).digest('hex').slice(0, 12);
const CHANNELS: ChannelId[] = ['manual', 'telegram', 'whatsapp'];
const YES = /^(1|yes|y|да|true|отказ)/i;
const RENT = /^(rent|аренда|снять|сдача|сдам)/i;

function table(csv: string): { rows: string[][]; at: (r: string[], name: string) => string } | null {
  const [head, ...rows] = parseCsv(csv);
  if (!head) return null;
  const col = head.map((h) => h.trim().toLowerCase());
  return { rows, at: (r, name) => (r[col.indexOf(name)] ?? '').trim() };
}
const kindOf = (v: string): DealKind => (RENT.test(v) ? 'rent' : 'sale');
const int = (v: string, fallback: number): number => {
  const n = Number(v.replace(/\s/g, ''));
  return Number.isFinite(n) && v !== '' ? Math.round(n) : fallback;
};

/** Header: `id,kind,title,district,rooms,price_usd,area_m2,url,active`. `title`, `district` and `price_usd` are required. */
export function listingsFromCsv(csv: string): Listing[] {
  const t = table(csv);
  if (!t) return [];
  const out: Listing[] = [];
  for (const r of t.rows) {
    const title = t.at(r, 'title');
    const district = t.at(r, 'district');
    const priceUsd = int(t.at(r, 'price_usd'), 0);
    if (!title || !district || priceUsd <= 0) continue;
    const kind = kindOf(t.at(r, 'kind'));
    const area = Number(t.at(r, 'area_m2'));
    const active = t.at(r, 'active');
    out.push({
      id: t.at(r, 'id') || hash(`${kind}|${title}|${district}`), kind, title, district, rooms: int(t.at(r, 'rooms'), 1), priceUsd,
      areaM2: Number.isFinite(area) && area > 0 ? area : null, url: /^https?:\/\//i.test(t.at(r, 'url')) ? t.at(r, 'url') : '',
      active: active === '' || !/^(0|no|нет|false|продан|сдан)/i.test(active),
    });
  }
  return out;
}

/** Header: `id,name,contact,channel,kind,districts,min_rooms,max_rooms,max_price_usd,opt_out`. Districts split by `/` or `|`. Only `name` is required. */
export function wishesFromCsv(csv: string): Wish[] {
  const t = table(csv);
  if (!t) return [];
  const out: Wish[] = [];
  for (const r of t.rows) {
    const name = t.at(r, 'name');
    if (!name) continue;
    const contact = t.at(r, 'contact');
    const ch = t.at(r, 'channel') as ChannelId;
    const kind = kindOf(t.at(r, 'kind'));
    const minRooms = int(t.at(r, 'min_rooms'), 1);
    out.push({
      externalId: t.at(r, 'id') || hash(`${name}|${contact}|${kind}`), name, contact, channel: CHANNELS.includes(ch) ? ch : 'manual', kind,
      districts: t.at(r, 'districts').split(/[/|]/).map((d) => d.trim()).filter(Boolean),
      minRooms, maxRooms: Math.max(minRooms, int(t.at(r, 'max_rooms'), 99)), maxPriceUsd: Math.max(0, int(t.at(r, 'max_price_usd'), 0)),
      optedOut: YES.test(t.at(r, 'opt_out')),
    });
  }
  return out;
}

/** Works today: the owner pastes a CSV of listings and a CSV of client requests. */
export class ManualSource implements RealtySource {
  readonly id = 'manual' as const;
  readonly access = { summary: 'Ничего не нужно: объекты и запросы клиентов вставляются вручную (CSV).', needs: [] };
  private listings: Listing[] = [];
  private wishes: Wish[] = [];
  importListings(csv: string): number {
    const l = listingsFromCsv(csv);
    this.listings.push(...l);
    return l.length;
  }
  importWishes(csv: string): number {
    const w = wishesFromCsv(csv);
    this.wishes.push(...w);
    return w.length;
  }
  fetch(): Promise<{ ok: true; listings: Listing[]; wishes: Wish[] }> {
    const res = { ok: true as const, listings: this.listings, wishes: this.wishes };
    this.listings = [];
    this.wishes = [];
    return Promise.resolve(res);
  }
}

/** Fixed content, for tests and demos. */
export class FixtureSource implements RealtySource {
  readonly id = 'manual' as const;
  readonly access = { summary: 'Фикстура: только для тестов и демо.', needs: [] };
  constructor(private readonly listings: Listing[], private readonly wishes: Wish[]) {}
  fetch(): Promise<{ ok: true; listings: Listing[]; wishes: Wish[] }> {
    return Promise.resolve({ ok: true, listings: this.listings, wishes: this.wishes });
  }
}

/** Works today: the approved text goes to the owner, who forwards it by hand. */
export class OwnerRelayChannel implements ClientChannel {
  readonly id = 'manual' as const;
  readonly access = { summary: 'Ничего не нужно: одобренный текст приходит владельцу, он отправляет сам.', needs: [] };
  constructor(private readonly relay: (contact: string, text: string) => Promise<void>) {}
  async send(contact: string, text: string): Promise<{ ok: true }> {
    await this.relay(contact, text);
    return { ok: true };
  }
}

/** Records what would be sent. For tests and demos. */
export class RecordingChannel implements ClientChannel {
  readonly access = { summary: 'Запись в память: только для тестов и демо.', needs: [] };
  readonly sent: { contact: string; text: string }[] = [];
  constructor(readonly id: ChannelId = 'telegram', private readonly fail = false) {}
  send(contact: string, text: string): Promise<{ ok: true } | { ok: false; error: string }> {
    if (this.fail) return Promise.resolve({ ok: false, error: 'канал недоступен' });
    this.sent.push({ contact, text });
    return Promise.resolve({ ok: true });
  }
}
