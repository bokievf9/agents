import type { OrderLine, StockLine, StockSource, SupplierChannel } from '../types.js';

/** Pasted stock list, one line per product: `sku; остаток; продано за неделю`. Broken lines are counted, not guessed. */
export function parseStock(text: string): { lines: StockLine[]; skipped: number } {
  const lines: StockLine[] = [];
  let skipped = 0;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const [sku = '', stock = '', sold = ''] = line.split(';').map((x) => x.trim());
    const s = Number(stock);
    const w = Number(sold.replace(',', '.'));
    if (!sku || !Number.isInteger(s) || s < 0 || !(w >= 0) || sold === '') { skipped++; continue; }
    lines.push({ sku, stock: s, soldPerWeek: w });
  }
  return { lines, skipped };
}

/** Works today: the owner pastes the stock list. */
export class ManualSource implements StockSource {
  readonly id = 'owner' as const;
  readonly access = { summary: 'Ничего не нужно: список остатков вставляется вручную.', needs: [] };
  private pending: StockLine[] = [];
  skipped = 0;
  importList(text: string): number {
    const r = parseStock(text);
    this.pending.push(...r.lines);
    this.skipped += r.skipped;
    return r.lines.length;
  }
  fetch(): Promise<{ ok: true; lines: StockLine[] }> {
    const lines = this.pending;
    this.pending = [];
    return Promise.resolve({ ok: true, lines });
  }
}

/** Works today: the approved text comes to the owner, who forwards it to the supplier himself. */
export class OwnerRelayChannel implements SupplierChannel {
  readonly id = 'owner' as const;
  readonly access = { summary: 'Ничего не нужно: одобренный текст приходит владельцу, он пересылает поставщику сам.', needs: [] };
  constructor(private readonly relay: (what: { supplierId: string; text: string }) => Promise<void>) {}
  async send(m: { supplierId: string; text: string }): Promise<{ ok: true }> {
    await this.relay(m);
    return { ok: true };
  }
}

/** Records what would be sent. For tests and demos. */
export class RecordingChannel implements SupplierChannel {
  readonly sent: { supplierId: string; text: string }[] = [];
  readonly access = { summary: 'Запись в память: только для тестов и демо.', needs: [] };
  constructor(readonly id: SupplierChannel['id'] = 'whatsapp', private readonly fail = false) {}
  send(m: { supplierId: string; text: string }): Promise<{ ok: true } | { ok: false; error: string }> {
    if (this.fail) return Promise.resolve({ ok: false, error: 'канал недоступен' });
    this.sent.push(m);
    return Promise.resolve({ ok: true });
  }
}

export type { OrderLine };
