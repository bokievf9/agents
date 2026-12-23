import type { AccessNeeds, ChannelId, ClientChannel, RealtySource, SourceId } from '../types.js';

/** Not connected yet: `fetch` answers `ok: false` with what is missing. Replace the body when the access exists. */
class StubSource implements RealtySource {
  constructor(readonly id: SourceId, readonly access: AccessNeeds) {}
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

export const googleSheetsSource = (): RealtySource =>
  new StubSource('google-sheets', {
    summary: 'Нужен доступ к Google Таблице с объектами и запросами клиентов.',
    needs: ['Сервисный аккаунт Google, ключ в env клиента', 'Таблица открыта этому аккаунту на чтение', 'Колонки объектов: id, kind, title, district, rooms, price_usd; запросов: id, name, contact, kind, districts, rooms, max_price_usd'],
  });

export const portalSource = (): RealtySource =>
  new StubSource('portal', {
    summary: 'Нужна выгрузка объектов агентства с портала объявлений (например Krisha.kz, OLX).',
    needs: ['Ключ API или XML-выгрузка портала от агентства, ключ в env клиента', 'Только объекты самого агентства: чужие объявления не собираем', 'Правила портала на автоматический доступ соблюдаются'],
  });

export const crmSource = (): RealtySource =>
  new StubSource('crm', {
    summary: 'Нужен доступ к CRM агентства (amoCRM, Bitrix24 или своей) на чтение объектов и запросов.',
    needs: ['Ключ API CRM в env клиента', 'Какие поля CRM соответствуют району, комнатам, цене и типу сделки', 'Согласие клиентов на сообщения'],
  });

export const telegramChannel = (): ClientChannel =>
  new StubChannel('telegram', {
    summary: 'Нужен Telegram-аккаунт или бот агентства, с которым клиент уже начал диалог.',
    needs: ['Токен бота агентства в env клиента', 'Клиент сам начинает диалог: бот не пишет первым незнакомым людям'],
  });

export const whatsappChannel = (): ClientChannel =>
  new StubChannel('whatsapp', {
    summary: 'Нужен WhatsApp Business API.',
    needs: ['Аккаунт WhatsApp Business API через провайдера, токен в env клиента', 'Одобренные шаблоны сообщений для первого контакта', 'Согласие на сообщения'],
  });

export const accessTable = (): Record<'google-sheets' | 'portal' | 'crm' | 'telegram' | 'whatsapp', AccessNeeds> => ({
  'google-sheets': googleSheetsSource().access,
  portal: portalSource().access,
  crm: crmSource().access,
  telegram: telegramChannel().access,
  whatsapp: whatsappChannel().access,
});
