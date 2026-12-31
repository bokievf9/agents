import type { BuyerQuestion, MarketChannel, QuestionSource, StockLine } from '../types.js';

/** Pasted list, one question per line: `sku; имя; текст вопроса`. The same line twice is one question. */
export function parseQuestions(text: string, now: number): { questions: BuyerQuestion[]; skipped: number } {
  const questions: BuyerQuestion[] = [];
  let skipped = 0;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const [sku = '', from = '', ...rest] = line.split(';').map((x) => x.trim());
    const body = rest.join('; ');
    if (!sku || body.length < 2) { skipped++; continue; }
    questions.push({ id: line.toLowerCase().replace(/\s+/g, ' '), sku, from, text: body, receivedAt: now });
  }
  return { questions, skipped };
}

/** Pasted stock list, one line per product: `sku; остаток; цена`. */
export function parseStock(text: string): { lines: StockLine[]; skipped: number } {
  const lines: StockLine[] = [];
  let skipped = 0;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const [sku = '', stock = '', price = ''] = line.split(';').map((x) => x.trim());
    const s = Number(stock);
    const p = Number(price.replace(',', '.'));
    if (!sku || !Number.isInteger(s) || s < 0 || !(p > 0)) { skipped++; continue; }
    lines.push({ sku, stock: s, price: p });
  }
  return { lines, skipped };
}

/** Works today: the owner pastes questions. */
export class ManualSource implements QuestionSource {
  readonly id = 'owner' as const;
  readonly access = { summary: 'Ничего не нужно: вопросы вставляются вручную.', needs: [] };
  private pending: BuyerQuestion[] = [];
  skipped = 0;
  constructor(private readonly now: () => number = Date.now) {}
  importList(text: string): number {
    const r = parseQuestions(text, this.now());
    this.pending.push(...r.questions);
    this.skipped += r.skipped;
    return r.questions.length;
  }
  fetch(): Promise<{ ok: true; questions: BuyerQuestion[] }> {
    const questions = this.pending;
    this.pending = [];
    return Promise.resolve({ ok: true, questions });
  }
}

/** Works today: the approved text or price goes to the owner, who enters it in the seller cabinet. */
export class OwnerRelayChannel implements MarketChannel {
  readonly id = 'owner' as const;
  readonly access = { summary: 'Ничего не нужно: одобренный текст или цена приходят владельцу, он вносит сам.', needs: [] };
  constructor(private readonly relay: (what: { kind: 'reply'; sku: string; text: string } | { kind: 'price'; sku: string; price: number }) => Promise<void>) {}
  async reply(m: { sku: string; text: string }): Promise<{ ok: true }> {
    await this.relay({ kind: 'reply', sku: m.sku, text: m.text });
    return { ok: true };
  }
  async setPrice(m: { sku: string; price: number }): Promise<{ ok: true }> {
    await this.relay({ kind: 'price', sku: m.sku, price: m.price });
    return { ok: true };
  }
}

/** Records what would be sent. For tests and demos. */
export class RecordingChannel implements MarketChannel {
  readonly replies: { sku: string; questionId: string; text: string }[] = [];
  readonly prices: { sku: string; price: number }[] = [];
  readonly access = { summary: 'Запись в память: только для тестов и демо.', needs: [] };
  constructor(readonly id: MarketChannel['id'] = 'kaspi', private readonly fail = false) {}
  reply(m: { sku: string; questionId: string; text: string }): Promise<{ ok: true } | { ok: false; error: string }> {
    if (this.fail) return Promise.resolve({ ok: false, error: 'канал недоступен' });
    this.replies.push(m);
    return Promise.resolve({ ok: true });
  }
  setPrice(m: { sku: string; price: number }): Promise<{ ok: true } | { ok: false; error: string }> {
    if (this.fail) return Promise.resolve({ ok: false, error: 'канал недоступен' });
    this.prices.push(m);
    return Promise.resolve({ ok: true });
  }
}
