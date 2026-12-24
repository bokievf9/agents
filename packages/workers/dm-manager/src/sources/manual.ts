import type { ChannelId, ReplyChannel, Dm, DmSource } from '../types.js';

/** Works today: the owner pastes messages as lines `name: text` (one conversation per name). */
export class ManualSource implements DmSource {
  readonly id = 'manual' as const;
  readonly access = { summary: 'Ничего не нужно: сообщения вставляются вручную.', needs: [] };
  private pending: Dm[] = [];
  private seq = 0;
  importLines(text: string, at: number): number {
    let n = 0;
    for (const line of text.split(/\r?\n/)) {
      const i = line.indexOf(':');
      if (i < 1 || !line.slice(i + 1).trim()) continue;
      const name = line.slice(0, i).trim();
      this.pending.push({ id: `m${at}-${this.seq++}`, channel: 'manual', threadId: name.toLowerCase(), name, contact: '', text: line.slice(i + 1).trim(), at: at + n });
      n++;
    }
    return n;
  }
  fetch(): Promise<{ ok: true; messages: Dm[] }> {
    const messages = this.pending;
    this.pending = [];
    return Promise.resolve({ ok: true, messages });
  }
}

/** Fixed content, for tests and demos. */
export class FixtureSource implements DmSource {
  readonly id = 'manual' as const;
  readonly access = { summary: 'Фикстура: только для тестов и демо.', needs: [] };
  constructor(private readonly messages: Dm[]) {}
  fetch(): Promise<{ ok: true; messages: Dm[] }> {
    return Promise.resolve({ ok: true, messages: this.messages });
  }
}

/** Works today: the approved text goes to the owner, who sends it by hand. */
export class OwnerRelayChannel implements ReplyChannel {
  readonly id = 'manual' as const;
  readonly access = { summary: 'Ничего не нужно: одобренный текст приходит владельцу, он отправляет сам.', needs: [] };
  constructor(private readonly relay: (threadId: string, text: string) => Promise<void>) {}
  async send(threadId: string, text: string): Promise<{ ok: true }> {
    await this.relay(threadId, text);
    return { ok: true };
  }
}

/** Records what would be sent. For tests and demos. */
export class RecordingChannel implements ReplyChannel {
  readonly access = { summary: 'Запись в память: только для тестов и демо.', needs: [] };
  readonly sent: { threadId: string; text: string }[] = [];
  constructor(readonly id: ChannelId = 'instagram', private readonly fail = false) {}
  send(threadId: string, text: string): Promise<{ ok: true } | { ok: false; error: string }> {
    if (this.fail) return Promise.resolve({ ok: false, error: 'канал недоступен' });
    this.sent.push({ threadId, text });
    return Promise.resolve({ ok: true });
  }
}
