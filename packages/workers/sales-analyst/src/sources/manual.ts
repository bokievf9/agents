import type { Sale, SaleStatus, SalesSource, TeamChannel } from '../types.js';

const STATUS: Record<string, SaleStatus> = {
  won: 'won', win: 'won', paid: 'won', 'оплачено': 'won', 'оплачен': 'won', 'выиграно': 'won', 'продано': 'won',
  lost: 'lost', 'отказ': 'lost', 'проиграно': 'lost', 'потеряно': 'lost',
  open: 'open', 'в работе': 'open', 'открыт': 'open', 'открыта': 'open',
};

/** Parses a date `YYYY-MM-DD` or `DD.MM.YYYY` as UTC noon; NaN when it is neither. */
export function parseDate(raw: string): number {
  const s = raw.trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (m) return Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, 12);
  m = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(s);
  if (m) return Date.UTC(+m[3]!, +m[2]! - 1, +m[1]!, 12);
  return Number.NaN;
}

export interface ImportResult { sales: Sale[]; skipped: number }

/**
 * Pasted table, one deal per line: `id; date; amount; product; manager; channel; status` (`;` or a tab).
 * A line that does not parse is skipped and counted, never guessed.
 */
export function parseTable(text: string): ImportResult {
  const sales: Sale[] = [];
  let skipped = 0;
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const c = line.split(/[;\t]/).map((x) => x.trim());
    if (c.length < 7) { skipped++; continue; }
    const at = parseDate(c[1]!);
    const amount = Number(c[2]!.replace(/\s/g, '').replace(',', '.'));
    const status = STATUS[c[6]!.toLowerCase()];
    if (!c[0] || Number.isNaN(at) || !Number.isFinite(amount) || amount < 0 || !status) { skipped++; continue; }
    sales.push({ id: c[0], at, amount: Math.round(amount), product: c[3]!, manager: c[4]!, channel: c[5]!, status });
  }
  return { sales, skipped };
}

/** Works today: the owner pastes the table (or an export from the CRM) and the agent reads it. */
export class ManualSource implements SalesSource {
  readonly id = 'manual' as const;
  readonly access = { summary: 'Ничего не нужно: таблица вставляется вручную.', needs: [] };
  private pending: Sale[] = [];
  skipped = 0;
  importTable(text: string): number {
    const r = parseTable(text);
    this.pending.push(...r.sales);
    this.skipped += r.skipped;
    return r.sales.length;
  }
  fetch(): Promise<{ ok: true; sales: Sale[] }> {
    const sales = this.pending;
    this.pending = [];
    return Promise.resolve({ ok: true, sales });
  }
}

/** Fixed content, for tests and demos. */
export class FixtureSource implements SalesSource {
  readonly id = 'manual' as const;
  readonly access = { summary: 'Фикстура: только для тестов и демо.', needs: [] };
  constructor(private readonly sales: Sale[]) {}
  fetch(): Promise<{ ok: true; sales: Sale[] }> {
    return Promise.resolve({ ok: true, sales: this.sales });
  }
}

/** Works today: the approved digest goes to the owner, who forwards it by hand. */
export class OwnerRelayChannel implements TeamChannel {
  readonly id = 'owner' as const;
  readonly access = { summary: 'Ничего не нужно: одобренный текст приходит владельцу, он пересылает сам.', needs: [] };
  constructor(private readonly relay: (text: string) => Promise<void>) {}
  async send(text: string): Promise<{ ok: true }> {
    await this.relay(text);
    return { ok: true };
  }
}

/** Records what would be sent. For tests and demos. */
export class RecordingChannel implements TeamChannel {
  readonly id = 'team' as const;
  readonly access = { summary: 'Запись в память: только для тестов и демо.', needs: [] };
  readonly sent: string[] = [];
  constructor(private readonly fail = false) {}
  send(text: string): Promise<{ ok: true } | { ok: false; error: string }> {
    if (this.fail) return Promise.resolve({ ok: false, error: 'канал недоступен' });
    this.sent.push(text);
    return Promise.resolve({ ok: true });
  }
}
