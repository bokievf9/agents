import type { AccessNeeds, InquirySource, InquirySourceId, ReplySender, SenderId } from '../types.js';

/** Not connected yet: `fetch` answers `ok: false` with what is missing. Replace the body when the access exists. */
class StubSource implements InquirySource {
  constructor(readonly id: InquirySourceId, readonly access: AccessNeeds) {}
  fetch(): Promise<{ ok: false; error: string }> {
    return Promise.resolve({ ok: false, error: `${this.id}: адаптер не подключён. ${this.access.summary}` });
  }
}

class StubSender implements ReplySender {
  constructor(readonly id: SenderId, readonly access: AccessNeeds) {}
  send(): Promise<{ ok: false; error: string }> {
    return Promise.resolve({ ok: false, error: `${this.id}: отправка не подключена. ${this.access.summary}` });
  }
}

const TELEGRAM: AccessNeeds = {
  summary: 'Нужен Telegram-аккаунт бизнеса для приёма и ответа клиентам.',
  needs: ['Токен канала бизнеса в Telegram (выдаёт владелец) в env клиента', 'Согласие клиентов: пишут сами, первыми агент не пишет'],
};
const WHATSAPP: AccessNeeds = {
  summary: 'Нужен WhatsApp Business для сообщений клиентов.',
  needs: ['Доступ к WhatsApp Business API и одобренные шаблоны', 'Подтверждённый номер бизнеса'],
};
const INSTAGRAM: AccessNeeds = {
  summary: 'Нужны сообщения Instagram бизнес-аккаунта.',
  needs: ['Бизнес-аккаунт Instagram, привязанный к странице', 'Токен доступа к сообщениям в env клиента', 'Окно ответа платформы ограничено по времени'],
};
const SITE: AccessNeeds = {
  summary: 'Нужен чат или форма на сайте клиента.',
  needs: ['Адрес приёма сообщений с сайта (webhook) и общий секрет', 'Разрешение сайта на встроенный чат'],
};

export const telegramSource = (): InquirySource => new StubSource('telegram', TELEGRAM);
export const whatsappSource = (): InquirySource => new StubSource('whatsapp', WHATSAPP);
export const instagramSource = (): InquirySource => new StubSource('instagram', INSTAGRAM);
export const siteSource = (): InquirySource => new StubSource('site', SITE);
export const telegramSender = (): ReplySender => new StubSender('telegram', TELEGRAM);
export const whatsappSender = (): ReplySender => new StubSender('whatsapp', WHATSAPP);
export const instagramSender = (): ReplySender => new StubSender('instagram', INSTAGRAM);

export const accessTable = (): Record<'telegram' | 'whatsapp' | 'instagram' | 'site', AccessNeeds> => ({
  telegram: TELEGRAM, whatsapp: WHATSAPP, instagram: INSTAGRAM, site: SITE,
});
