import type { AccessNeeds, ChannelId, DmSource, ReplyChannel, SourceId } from '../types.js';

/** Not connected yet: `fetch` answers `ok: false` with what is missing. Replace the body when the access exists. */
class StubSource implements DmSource {
  constructor(readonly id: SourceId, readonly access: AccessNeeds) {}
  fetch(): Promise<{ ok: false; error: string }> {
    return Promise.resolve({ ok: false, error: `${this.id}: адаптер не подключён. ${this.access.summary}` });
  }
}

class StubChannel implements ReplyChannel {
  constructor(readonly id: ChannelId, readonly access: AccessNeeds) {}
  send(): Promise<{ ok: false; error: string }> {
    return Promise.resolve({ ok: false, error: `${this.id}: канал не подключён. ${this.access.summary}` });
  }
}

const INSTAGRAM: AccessNeeds = {
  summary: 'Нужен бизнес-аккаунт Instagram с доступом к Messaging API (Meta).',
  needs: [
    'Бизнес-аккаунт Instagram, связанный со страницей Facebook',
    'Приложение Meta с разрешением на сообщения, токен в env клиента',
    'Ответ клиенту возможен только в окне после его сообщения, правила Meta соблюдаются',
  ],
};
const WHATSAPP: AccessNeeds = {
  summary: 'Нужен WhatsApp Business API.',
  needs: [
    'Аккаунт WhatsApp Business API через провайдера, токен в env клиента',
    'Одобренные шаблоны для сообщений вне 24-часового окна (напоминание заявке)',
    'Согласие клиентов на сообщения',
  ],
};

export const instagramSource = (): DmSource => new StubSource('instagram', INSTAGRAM);
export const whatsappSource = (): DmSource => new StubSource('whatsapp', WHATSAPP);
export const instagramChannel = (): ReplyChannel => new StubChannel('instagram', INSTAGRAM);
export const whatsappChannel = (): ReplyChannel => new StubChannel('whatsapp', WHATSAPP);

export const accessTable = (): Record<'instagram' | 'whatsapp', AccessNeeds> => ({ instagram: INSTAGRAM, whatsapp: WHATSAPP });
