import type { Candidate, CandidateSource, ContactChannel, OutreachChannel } from '../types.js';

const CHANNELS: Record<string, ContactChannel> = {
  telegram: 'telegram', tg: 'telegram', 'телеграм': 'telegram', instagram: 'instagram', insta: 'instagram', 'инстаграм': 'instagram',
  whatsapp: 'whatsapp', wa: 'whatsapp', 'ватсап': 'whatsapp', email: 'email', 'почта': 'email', phone: 'phone', 'телефон': 'phone',
};

export interface ImportResult { candidates: Candidate[]; skipped: number }

/**
 * Pasted list, one business per line: `id; name; category; city; channel; contact; note` (`;` or a tab, note optional).
 * A line without id, name or contact is skipped and counted, never guessed.
 */
export function parseList(text: string): ImportResult {
  const candidates: Candidate[] = [];
  let skipped = 0;
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const c = line.split(/[;\t]/).map((x) => x.trim());
    if (c.length < 6 || !c[0] || !c[1] || !c[5]) { skipped++; continue; }
    candidates.push({ id: c[0], name: c[1], category: c[2]!, city: c[3]!, channel: CHANNELS[c[4]!.toLowerCase()] ?? 'other', contact: c[5], note: c[6] ?? '' });
  }
  return { candidates, skipped };
}

/** Works today: the owner (or a manager) pastes a list taken from a directory by hand. */
export class ManualSource implements CandidateSource {
  readonly id = 'manual' as const;
  readonly access = { summary: 'Ничего не нужно: список вставляется вручную.', needs: [] };
  private pending: Candidate[] = [];
  skipped = 0;
  importList(text: string): number {
    const r = parseList(text);
    this.pending.push(...r.candidates);
    this.skipped += r.skipped;
    return r.candidates.length;
  }
  fetch(): Promise<{ ok: true; candidates: Candidate[] }> {
    const candidates = this.pending;
    this.pending = [];
    return Promise.resolve({ ok: true, candidates });
  }
}

/** Fixed content, for tests and demos. */
export class FixtureSource implements CandidateSource {
  readonly id = 'manual' as const;
  readonly access = { summary: 'Фикстура: только для тестов и демо.', needs: [] };
  constructor(private readonly candidates: Candidate[]) {}
  fetch(): Promise<{ ok: true; candidates: Candidate[] }> {
    return Promise.resolve({ ok: true, candidates: this.candidates });
  }
}

/** Works today: the approved text comes to the owner with the contact, and the owner sends it by hand from their own account. */
export class OwnerRelayChannel implements OutreachChannel {
  readonly id = 'owner' as const;
  readonly access = { summary: 'Ничего не нужно: одобренный текст приходит владельцу, он отправляет сам.', needs: [] };
  constructor(private readonly relay: (contact: string, text: string) => Promise<void>) {}
  async send(contact: string, text: string): Promise<{ ok: true }> {
    await this.relay(contact, text);
    return { ok: true };
  }
}

/** Records what would be sent. For tests and demos. */
export class RecordingChannel implements OutreachChannel {
  readonly sent: { contact: string; text: string }[] = [];
  readonly access = { summary: 'Запись в память: только для тестов и демо.', needs: [] };
  constructor(readonly id: ContactChannel | 'owner' = 'telegram', private readonly fail = false) {}
  send(contact: string, text: string): Promise<{ ok: true } | { ok: false; error: string }> {
    if (this.fail) return Promise.resolve({ ok: false, error: 'канал недоступен' });
    this.sent.push({ contact, text });
    return Promise.resolve({ ok: true });
  }
}
