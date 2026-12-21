import type { AccessNeeds, ChannelId, ClientChannel, ClientSource, CrmId } from '../types.js';

/** Not connected yet: `fetch` answers `ok: false` with what is missing. Replace the body when the access exists. */
class StubSource implements ClientSource {
  constructor(readonly id: CrmId, readonly access: AccessNeeds) {}
  fetch(): Promise<{ ok: false; error: string }> {
    return Promise.resolve({ ok: false, error: `${this.id}: адаптер не подключён. ${this.access.summary}` });
  }
}

class StubChannel implements ClientChannel {
  constructor(readonly id: ChannelId, readonly access: AccessNeeds) {}
  send(): Promise<{ ok: false; error: string }> {
    return Promise.resolve({ ok: false, error: `${this.id}: канал не подключён. ${this.access.summary}` });
  }
}

export const yclientsSource = (): ClientSource =>
  new StubSource('yclients', {
    summary: 'Нужен доступ к YCLIENTS: список клиентов и дата последнего визита.',
    needs: ['Партнёрский токен и токен пользователя YCLIENTS, в env клиента', 'Номер филиала', 'Согласие клиентов на сообщения от бизнеса'],
  });

export const amocrmSource = (): ClientSource =>
  new StubSource('amocrm', {
    summary: 'Нужен доступ к amoCRM: контакты и последняя сделка.',
    needs: ['Интеграция в аккаунте amoCRM, ключ и адрес аккаунта в env клиента', 'Какое поле хранит дату последнего визита и услугу', 'Согласие клиентов на сообщения'],
  });

export const clinicMisSource = (): ClientSource =>
  new StubSource('clinic-mis', {
    summary: 'Нужна выгрузка из медицинской информационной системы клиники.',
    needs: ['Выгрузка или доступ к API системы: пациенты, дата последнего приёма, тип приёма', 'Только имя, контакт и дата: диагнозы агенту не передаются', 'Согласие пациентов на напоминания'],
  });

export const telegramChannel = (): ClientChannel =>
  new StubChannel('telegram', {
    summary: 'Нужен Telegram-аккаунт или бот бизнеса, который уже общается с клиентом.',
    needs: ['Токен бота бизнеса в env клиента', 'Клиент должен сам начать диалог с ботом: бот не пишет первым незнакомым людям'],
  });

export const whatsappChannel = (): ClientChannel =>
  new StubChannel('whatsapp', {
    summary: 'Нужен WhatsApp Business API.',
    needs: ['Аккаунт WhatsApp Business API через провайдера, токен в env клиента', 'Одобренные шаблоны сообщений для первого контакта', 'Согласие клиентов на сообщения'],
  });

export const smsChannel = (): ClientChannel =>
  new StubChannel('sms', {
    summary: 'Нужен договор с SMS-провайдером.',
    needs: ['Логин и ключ SMS-провайдера в env клиента', 'Имя отправителя, согласованное у провайдера'],
  });

export const accessTable = (): Record<'yclients' | 'amocrm' | 'clinic-mis' | 'telegram' | 'whatsapp' | 'sms', AccessNeeds> => ({
  yclients: yclientsSource().access,
  amocrm: amocrmSource().access,
  'clinic-mis': clinicMisSource().access,
  telegram: telegramChannel().access,
  whatsapp: whatsappChannel().access,
  sms: smsChannel().access,
});
