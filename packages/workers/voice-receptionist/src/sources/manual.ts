import type { Call, CallSource, FollowupChannel } from '../types.js';

/** Pasted list, one call per line: `имя; телефон; что сказал звонивший`. An empty text is a missed call. The same line twice is one call. */
export function parseCalls(text: string, now: number): { calls: Call[]; skipped: number } {
  const calls: Call[] = [];
  let skipped = 0;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const [from = '', phone = '', ...rest] = line.split(';').map((x) => x.trim());
    if (!/^\+?[\d\s()-]{6,}$/.test(phone)) { skipped++; continue; }
    calls.push({ id: line.toLowerCase().replace(/\s+/g, ' '), from, phone, transcript: rest.join('; '), receivedAt: now });
  }
  return { calls, skipped };
}

/** Works today: the owner pastes the call notes. */
export class ManualSource implements CallSource {
  readonly id = 'owner' as const;
  readonly access = { summary: 'Ничего не нужно: звонки вставляются вручную.', needs: [] };
  private pending: Call[] = [];
  skipped = 0;
  constructor(private readonly now: () => number = Date.now) {}
  importList(text: string): number {
    const r = parseCalls(text, this.now());
    this.pending.push(...r.calls);
    this.skipped += r.skipped;
    return r.calls.length;
  }
  fetch(): Promise<{ ok: true; calls: Call[] }> {
    const calls = this.pending;
    this.pending = [];
    return Promise.resolve({ ok: true, calls });
  }
}

/** Works today: the approved text goes to the owner, who sends it to the caller himself. */
export class OwnerRelayChannel implements FollowupChannel {
  readonly id = 'owner' as const;
  readonly access = { summary: 'Ничего не нужно: одобренный текст приходит владельцу, он отправляет сам.', needs: [] };
  constructor(private readonly relay: (what: { phone: string; text: string }) => Promise<void>) {}
  async send(m: { phone: string; text: string }): Promise<{ ok: true }> {
    await this.relay({ phone: m.phone, text: m.text });
    return { ok: true };
  }
}

/** Records what would be sent. For tests and demos. */
export class RecordingChannel implements FollowupChannel {
  readonly sent: { callId: string; phone: string; text: string }[] = [];
  readonly access = { summary: 'Запись в память: только для тестов и демо.', needs: [] };
  constructor(readonly id: FollowupChannel['id'] = 'sms', private readonly fail = false) {}
  send(m: { callId: string; phone: string; text: string }): Promise<{ ok: true } | { ok: false; error: string }> {
    if (this.fail) return Promise.resolve({ ok: false, error: 'канал недоступен' });
    this.sent.push(m);
    return Promise.resolve({ ok: true });
  }
}
