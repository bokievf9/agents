import type { AccessNeeds, ChannelId, ContentId, ContentSource, StudentChannel } from '../types.js';

/** Not connected yet: `fetch` answers `ok: false` with what is missing. Replace the body when the access exists. */
class StubSource implements ContentSource {
  constructor(readonly id: ContentId, readonly access: AccessNeeds) {}
  fetch(): Promise<{ ok: false; error: string }> {
    return Promise.resolve({ ok: false, error: `${this.id}: адаптер не подключён. ${this.access.summary}` });
  }
}

class StubChannel implements StudentChannel {
  constructor(readonly id: ChannelId, readonly access: AccessNeeds) {}
  send(): Promise<{ ok: false; error: string }> {
    return Promise.resolve({ ok: false, error: `${this.id}: канал не подключён. ${this.access.summary}` });
  }
}

export const googleSheetsSource = (): ContentSource =>
  new StubSource('google-sheets', {
    summary: 'Нужен доступ к Google Таблице с карточками и списком учеников.',
    needs: ['Сервисный аккаунт Google, ключ в env клиента', 'Таблица открыта этому аккаунту на чтение', 'Колонки: id, deck, front, back для карточек; id, name, contact для учеников'],
  });

export const lmsSource = (): ContentSource =>
  new StubSource('lms', {
    summary: 'Нужна выгрузка или API платформы курсов (GetCourse, Moodle или своей).',
    needs: ['Ключ API платформы в env клиента', 'Какие уроки превращаются в карточки: решает владелец школы', 'Согласие учеников (или родителей) на напоминания'],
  });

export const telegramChannel = (): StudentChannel =>
  new StubChannel('telegram', {
    summary: 'Нужен Telegram-аккаунт или бот школы, с которым ученик уже начал диалог.',
    needs: ['Токен бота школы в env клиента', 'Ученик сам начинает диалог: бот не пишет первым незнакомым людям'],
  });

export const whatsappChannel = (): StudentChannel =>
  new StubChannel('whatsapp', {
    summary: 'Нужен WhatsApp Business API.',
    needs: ['Аккаунт WhatsApp Business API через провайдера, токен в env клиента', 'Одобренные шаблоны сообщений для первого контакта', 'Согласие на сообщения'],
  });

export const accessTable = (): Record<'google-sheets' | 'lms' | 'telegram' | 'whatsapp', AccessNeeds> => ({
  'google-sheets': googleSheetsSource().access,
  lms: lmsSource().access,
  telegram: telegramChannel().access,
  whatsapp: whatsappChannel().access,
});
