import { createHash } from 'node:crypto';
import type { Client, ClientChannel, ChannelId, ClientSource } from '../types.js';

/** Split one CSV text into rows; quotes and `,` or `;` separators work. */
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

const CHANNELS: ChannelId[] = ['manual', 'telegram', 'whatsapp', 'sms'];
const YES = /^(1|yes|y|да|true|отказ)/i;

/** Header: `id,name,contact,channel,last_visit,service,visits,opt_out`. Only `name` is required. */
export function clientsFromCsv(csv: string): Client[] {
  const [head, ...rows] = parseCsv(csv);
  if (!head) return [];
  const col = head.map((h) => h.trim().toLowerCase());
  const at = (r: string[], name: string): string => (r[col.indexOf(name)] ?? '').trim();
  const out: Client[] = [];
  for (const r of rows) {
    const name = at(r, 'name');
    if (!name) continue;
    const contact = at(r, 'contact');
    const ch = at(r, 'channel') as ChannelId;
    const last = Date.parse(at(r, 'last_visit'));
    const visits = Number(at(r, 'visits'));
    out.push({
      externalId: at(r, 'id') || createHash('sha256').update(`${name}|${contact}`).digest('hex').slice(0, 12),
      name, contact, channel: CHANNELS.includes(ch) ? ch : 'manual', lastVisit: Number.isNaN(last) ? null : last,
      service: at(r, 'service'), visits: Number.isFinite(visits) ? visits : 0, optedOut: YES.test(at(r, 'opt_out')),
    });
  }
  return out;
}

/** Works today: the owner feeds a CSV export of the client base. */
export class ManualSource implements ClientSource {
  readonly id = 'manual' as const;
  readonly access = { summary: 'Ничего не нужно: список клиентов вставляется вручную (CSV).', needs: [] };
  private queue: Client[] = [];
  importCsv(csv: string): number {
    const c = clientsFromCsv(csv);
    this.queue.push(...c);
    return c.length;
  }
  fetch(): Promise<{ ok: true; clients: Client[] }> {
    const clients = this.queue;
    this.queue = [];
    return Promise.resolve({ ok: true, clients });
  }
}

/** Fixed list, for tests and demos. */
export class FixtureSource implements ClientSource {
  readonly id = 'manual' as const;
  readonly access = { summary: 'Фикстура: только для тестов и демо.', needs: [] };
  constructor(private clients: Client[]) {}
  fetch(): Promise<{ ok: true; clients: Client[] }> {
    return Promise.resolve({ ok: true, clients: this.clients });
  }
}

/** Works today: the approved text goes to the owner, who forwards it by hand. Nothing reaches the client by itself. */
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
