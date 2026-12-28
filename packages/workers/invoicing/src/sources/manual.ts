import type { Deal, DealSource, DocKind, DocSender, Item } from '../types.js';

export interface ImportResult { deals: Deal[]; skipped: number }

const num = (s: string): number => Number(s.replace(/\s/g, '').replace(',', '.'));

/**
 * Pasted list, one deal per line: `клиент; контакт; позиция x количество x цена [| позиция x ...]; заметка`.
 * A line starting with `акт:` makes an act, otherwise an invoice. Amounts are the owner's own numbers.
 * The id is built from the line, so pasting the same line twice is one deal.
 */
export function parseDeals(text: string): ImportResult {
  const deals: Deal[] = [];
  let skipped = 0;
  for (const raw of text.split(/\r?\n/)) {
    let line = raw.trim();
    if (!line) continue;
    let kind: DocKind = 'invoice';
    if (/^акт\s*:/i.test(line)) { kind = 'act'; line = line.replace(/^акт\s*:/i, '').trim(); }
    const [client = '', contact = '', itemsRaw = '', ...rest] = line.split(';').map((x) => x.trim());
    const items: Item[] = [];
    let bad = false;
    for (const part of itemsRaw.split('|')) {
      const [title = '', q = '', p = ''] = part.split(/\s+x\s+/i).map((x) => x.trim());
      const qty = num(q);
      const price = num(p);
      if (title.length < 2 || !(qty > 0) || !(price > 0)) { bad = true; break; }
      items.push({ title, qty, price });
    }
    if (client.length < 2 || bad || !items.length) { skipped++; continue; }
    deals.push({ id: `${kind}:${line.toLowerCase().replace(/\s+/g, ' ')}`, kind, client, contact, items, note: rest.join('; ') });
  }
  return { deals, skipped };
}

/** Works today: the owner pastes finished deals. */
export class ManualSource implements DealSource {
  readonly id = 'manual' as const;
  readonly access = { summary: 'Ничего не нужно: сделки вставляются вручную.', needs: [] };
  private pending: Deal[] = [];
  skipped = 0;
  importList(text: string): number {
    const r = parseDeals(text);
    this.pending.push(...r.deals);
    this.skipped += r.skipped;
    return r.deals.length;
  }
  fetch(): Promise<{ ok: true; deals: Deal[] }> {
    const deals = this.pending;
    this.pending = [];
    return Promise.resolve({ ok: true, deals });
  }
}

/** Works today: the approved document goes to the owner, who hands it to the client. */
export class OwnerRelaySender implements DocSender {
  readonly id = 'owner' as const;
  readonly access = { summary: 'Ничего не нужно: одобренный документ приходит владельцу, он передаёт сам.', needs: [] };
  constructor(private readonly relay: (to: string, doc: { number: string; text: string }) => Promise<void>) {}
  async send(to: string, doc: { number: string; text: string }): Promise<{ ok: true }> {
    await this.relay(to, doc);
    return { ok: true };
  }
}

/** Records what would be sent. For tests and demos. */
export class RecordingSender implements DocSender {
  readonly sent: { to: string; number: string; text: string }[] = [];
  readonly access = { summary: 'Запись в память: только для тестов и демо.', needs: [] };
  constructor(readonly id: DocSender['id'] = 'email', private readonly fail = false) {}
  send(to: string, doc: { number: string; text: string }): Promise<{ ok: true } | { ok: false; error: string }> {
    if (this.fail) return Promise.resolve({ ok: false, error: 'почта недоступна' });
    this.sent.push({ to, ...doc });
    return Promise.resolve({ ok: true });
  }
}
