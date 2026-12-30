import type { Application, ApplicationSource, MessageSender } from '../types.js';

/**
 * Pasted list, one application per line: `имя; контакт; текст отклика`. The id is built from the line,
 * so pasting the same line twice is one application.
 */
export function parseApplications(text: string, now: number): { applications: Application[]; skipped: number } {
  const applications: Application[] = [];
  let skipped = 0;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const [from = '', contact = '', ...rest] = line.split(';').map((x) => x.trim());
    const body = rest.join('; ');
    if (from.length < 1 || body.length < 2) { skipped++; continue; }
    applications.push({ id: line.toLowerCase().replace(/\s+/g, ' '), from, contact, text: body, receivedAt: now });
  }
  return { applications, skipped };
}

/** Works today: the owner pastes applications. */
export class ManualSource implements ApplicationSource {
  readonly id = 'manual' as const;
  readonly access = { summary: 'Ничего не нужно: отклики вставляются вручную.', needs: [] };
  private pending: Application[] = [];
  skipped = 0;
  constructor(private readonly now: () => number = Date.now) {}
  importList(text: string): number {
    const r = parseApplications(text, this.now());
    this.pending.push(...r.applications);
    this.skipped += r.skipped;
    return r.applications.length;
  }
  fetch(): Promise<{ ok: true; applications: Application[] }> {
    const applications = this.pending;
    this.pending = [];
    return Promise.resolve({ ok: true, applications });
  }
}

/** Works today: the approved message goes to the owner, who passes it to the candidate. */
export class OwnerRelaySender implements MessageSender {
  readonly id = 'owner' as const;
  readonly access = { summary: 'Ничего не нужно: одобренный текст приходит владельцу, он передаёт сам.', needs: [] };
  constructor(private readonly relay: (to: string, msg: { applicationId: string; text: string }) => Promise<void>) {}
  async send(to: string, msg: { applicationId: string; text: string }): Promise<{ ok: true }> {
    await this.relay(to, msg);
    return { ok: true };
  }
}

/** Records what would be sent. For tests and demos. */
export class RecordingSender implements MessageSender {
  readonly sent: { to: string; applicationId: string; text: string }[] = [];
  readonly access = { summary: 'Запись в память: только для тестов и демо.', needs: [] };
  constructor(readonly id: MessageSender['id'] = 'telegram', private readonly fail = false) {}
  send(to: string, msg: { applicationId: string; text: string }): Promise<{ ok: true } | { ok: false; error: string }> {
    if (this.fail) return Promise.resolve({ ok: false, error: 'канал недоступен' });
    this.sent.push({ to, ...msg });
    return Promise.resolve({ ok: true });
  }
}
