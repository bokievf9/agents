import type { AccessNeeds, Call, CallSource, ChannelId, FollowupChannel } from '../types.js';

const TELEPHONY: AccessNeeds = {
  summary: 'Нужен номер у оператора связи с выходом на запись разговоров и распознавание речи.',
  needs: [
    'Виртуальный номер или SIP-линия оператора (выдаёт владелец), ключ API оператора в env клиента',
    'Согласие звонящих на запись и обработку разговора по правилам страны и текст предупреждения в начале звонка',
    'Сервис распознавания речи и голос для ответа (ключ в env клиента); оплачивается отдельно',
  ],
};
const SMS: AccessNeeds = { summary: 'Нужен SMS-шлюз с именем отправителя.', needs: ['Договор с SMS-шлюзом и ключ API (выдаёт владелец) в env клиента', 'Зарегистрированное имя отправителя'] };
const WHATSAPP: AccessNeeds = { summary: 'Нужен аккаунт WhatsApp Business API.', needs: ['Аккаунт WhatsApp Business и шаблоны сообщений, одобренные Meta', 'Ключ API в env клиента'] };

/** Not connected yet: answers `ok: false` with what is missing. Replace the body when the access exists. */
class Stub implements CallSource, FollowupChannel {
  constructor(readonly id: ChannelId, readonly access: AccessNeeds) {}
  fetch(): Promise<{ ok: false; error: string }> {
    return Promise.resolve({ ok: false, error: `${this.id}: адаптер не подключён. ${this.access.summary}` });
  }
  send(): Promise<{ ok: false; error: string }> {
    return Promise.resolve({ ok: false, error: `${this.id}: отправка не подключена. ${this.access.summary}` });
  }
}

export const telephonySource = (): CallSource => new Stub('telephony', TELEPHONY);
export const smsChannel = (): FollowupChannel => new Stub('sms', SMS);
export const whatsappChannel = (): FollowupChannel => new Stub('whatsapp', WHATSAPP);
export const accessTable = (): Record<'telephony' | 'sms' | 'whatsapp', AccessNeeds> => ({ telephony: TELEPHONY, sms: SMS, whatsapp: WHATSAPP });
export type { Call };
