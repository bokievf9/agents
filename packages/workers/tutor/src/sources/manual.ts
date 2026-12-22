import { createHash } from 'node:crypto';
import type { Card, ChannelId, ContentSource, Student, StudentChannel } from '../types.js';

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

function table(csv: string): { rows: string[][]; at: (r: string[], name: string) => string } | null {
  const [head, ...rows] = parseCsv(csv);
  if (!head) return null;
  const col = head.map((h) => h.trim().toLowerCase());
  return { rows, at: (r, name) => (r[col.indexOf(name)] ?? '').trim() };
}

/** Header: `id,deck,front,back`. `front` and `back` are required. */
export function cardsFromCsv(csv: string): Card[] {
  const t = table(csv);
  if (!t) return [];
  const out: Card[] = [];
  for (const r of t.rows) {
    const front = t.at(r, 'front');
    const back = t.at(r, 'back');
    if (!front || !back) continue;
    out.push({ id: t.at(r, 'id') || hash(`${front}|${back}`), deck: t.at(r, 'deck') || 'general', front, back });
  }
  return out;
}

/** Header: `id,name,contact,channel,opt_out`. Only `name` is required. */
export function studentsFromCsv(csv: string): Student[] {
  const t = table(csv);
  if (!t) return [];
  const out: Student[] = [];
  for (const r of t.rows) {
    const name = t.at(r, 'name');
    if (!name) continue;
    const contact = t.at(r, 'contact');
    const ch = t.at(r, 'channel') as ChannelId;
    out.push({ externalId: t.at(r, 'id') || hash(`${name}|${contact}`), name, contact, channel: CHANNELS.includes(ch) ? ch : 'manual', optedOut: YES.test(t.at(r, 'opt_out')) });
  }
  return out;
}

/** Works today: the owner pastes a CSV of cards and a CSV of students. */
export class ManualSource implements ContentSource {
  readonly id = 'manual' as const;
  readonly access = { summary: 'Ничего не нужно: карточки и список учеников вставляются вручную (CSV).', needs: [] };
  private cards: Card[] = [];
  private students: Student[] = [];
  importCards(csv: string): number {
    const c = cardsFromCsv(csv);
    this.cards.push(...c);
    return c.length;
  }
  importStudents(csv: string): number {
    const s = studentsFromCsv(csv);
    this.students.push(...s);
    return s.length;
  }
  fetch(): Promise<{ ok: true; cards: Card[]; students: Student[] }> {
    const res = { ok: true as const, cards: this.cards, students: this.students };
    this.cards = [];
    this.students = [];
    return Promise.resolve(res);
  }
}

/** Fixed content, for tests and demos. */
export class FixtureSource implements ContentSource {
  readonly id = 'manual' as const;
  readonly access = { summary: 'Фикстура: только для тестов и демо.', needs: [] };
  constructor(private readonly cards: Card[], private readonly students: Student[]) {}
  fetch(): Promise<{ ok: true; cards: Card[]; students: Student[] }> {
    return Promise.resolve({ ok: true, cards: this.cards, students: this.students });
  }
}

/** Works today: the approved text goes to the owner, who forwards it by hand. */
export class OwnerRelayChannel implements StudentChannel {
  readonly id = 'manual' as const;
  readonly access = { summary: 'Ничего не нужно: одобренный текст приходит владельцу, он отправляет сам.', needs: [] };
  constructor(private readonly relay: (contact: string, text: string) => Promise<void>) {}
  async send(contact: string, text: string): Promise<{ ok: true }> {
    await this.relay(contact, text);
    return { ok: true };
  }
}

/** Records what would be sent. For tests and demos. */
export class RecordingChannel implements StudentChannel {
  readonly access = { summary: 'Запись в память: только для тестов и демо.', needs: [] };
  readonly sent: { contact: string; text: string }[] = [];
  constructor(readonly id: ChannelId = 'telegram', private readonly fail = false) {}
  send(contact: string, text: string): Promise<{ ok: true } | { ok: false; error: string }> {
    if (this.fail) return Promise.resolve({ ok: false, error: 'канал недоступен' });
    this.sent.push({ contact, text });
    return Promise.resolve({ ok: true });
  }
}
