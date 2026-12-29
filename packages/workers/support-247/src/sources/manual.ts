import type { Inquiry, InquirySource, ReplySender } from '../types.js';

/**
 * Pasted list, one message per line: `имя; контакт; текст сообщения`. The id is built from the line,
 * so pasting the same line twice is one inquiry.
 */
export function parseInquiries(text: string, now: number): { inquiries: Inquiry[]; skipped: number } {
  const inquiries: Inquiry[] = [];
  let skipped = 0;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const [from = '', contact = '', ...rest] = line.split(';').map((x) => x.trim());
    const body = rest.join('; ');
    if (from.length < 1 || body.length < 2) { skipped++; continue; }
    inquiries.push({ id: line.toLowerCase().replace(/\s+/g, ' '), from, contact, text: body, receivedAt: now });
  }
  return { inquiries, skipped };
}

/** Works today: the owner pastes client messages. */
export class ManualSource implements InquirySource {
  readonly id = 'manual' as const;
  readonly access = { summary: 'Ничего не нужно: сообщения клиентов вставляются вручную.', needs: [] };
  private pending: Inquiry[] = [];
  skipped = 0;
  constructor(private readonly now: () => number = Date.now) {}
  importList(text: string): number {
    const r = parseInquiries(text, this.now());
    this.pending.push(...r.inquiries);
    this.skipped += r.skipped;
    return r.inquiries.length;
  }
  fetch(): Promise<{ ok: true; inquiries: Inquiry[] }> {
    const inquiries = this.pending;
    this.pending = [];
    return Promise.resolve({ ok: true, inquiries });
  }
}

/** Works today: the approved answer goes to the owner, who passes it to the client. */
export class OwnerRelaySender implements ReplySender {
  readonly id = 'owner' as const;
  readonly access = { summary: 'Ничего не нужно: одобренный ответ приходит владельцу, он передаёт сам.', needs: [] };
  constructor(private readonly relay: (to: string, reply: { inquiryId: string; text: string }) => Promise<void>) {}
  async send(to: string, reply: { inquiryId: string; text: string }): Promise<{ ok: true }> {
    await this.relay(to, reply);
    return { ok: true };
  }
}

/** Records what would be sent. For tests and demos. */
export class RecordingSender implements ReplySender {
  readonly sent: { to: string; inquiryId: string; text: string }[] = [];
  readonly access = { summary: 'Запись в память: только для тестов и демо.', needs: [] };
  constructor(readonly id: ReplySender['id'] = 'telegram', private readonly fail = false) {}
  send(to: string, reply: { inquiryId: string; text: string }): Promise<{ ok: true } | { ok: false; error: string }> {
    if (this.fail) return Promise.resolve({ ok: false, error: 'канал недоступен' });
    this.sent.push({ to, ...reply });
    return Promise.resolve({ ok: true });
  }
}
