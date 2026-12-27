import type { AccessNeeds, BlogPublisher, PublisherId, TopicSource, TopicSourceId } from '../types.js';

/** Not connected yet: `fetch` answers `ok: false` with what is missing. Replace the body when the access exists. */
class StubSource implements TopicSource {
  constructor(readonly id: TopicSourceId, readonly access: AccessNeeds) {}
  fetch(): Promise<{ ok: false; error: string }> {
    return Promise.resolve({ ok: false, error: `${this.id}: адаптер не подключён. ${this.access.summary}` });
  }
}

class StubPublisher implements BlogPublisher {
  constructor(readonly id: PublisherId, readonly access: AccessNeeds) {}
  publish(): Promise<{ ok: false; error: string }> {
    return Promise.resolve({ ok: false, error: `${this.id}: публикация не подключена. ${this.access.summary}` });
  }
}

const GSC: AccessNeeds = {
  summary: 'Нужен доступ к Google Search Console вашего сайта.',
  needs: ['Сервисный аккаунт или токен доступа с правом чтения Search Console в env клиента', 'Адрес сайта, подтверждённый в Search Console'],
};
const WM: AccessNeeds = {
  summary: 'Нужен доступ к Яндекс Вебмастеру вашего сайта.',
  needs: ['OAuth-токен Яндекс Вебмастера в env клиента', 'Сайт, добавленный в Вебмастер'],
};
const WP: AccessNeeds = {
  summary: 'Нужен сайт на WordPress с включённым REST API.',
  needs: ['Адрес сайта и пароль приложения WordPress в env клиента', 'Пользователь с правом создавать записи (лучше черновики)'],
};
const TILDA: AccessNeeds = {
  summary: 'Нужен проект Tilda с доступом к API.',
  needs: ['Публичный и секретный ключи Tilda API в env клиента', 'Номер проекта и страницы блога'],
};
const TELEGRAPH: AccessNeeds = {
  summary: 'Нужен аккаунт Telegraph или канал Telegram для публикации.',
  needs: ['Токен Telegraph в env клиента', 'Либо канал и разрешение боту писать в него'],
};

export const gscSource = (): TopicSource => new StubSource('gsc', GSC);
export const webmasterSource = (): TopicSource => new StubSource('webmaster', WM);
export const wordpressPublisher = (): BlogPublisher => new StubPublisher('wordpress', WP);
export const tildaPublisher = (): BlogPublisher => new StubPublisher('tilda', TILDA);
export const telegraphPublisher = (): BlogPublisher => new StubPublisher('telegraph', TELEGRAPH);

export const accessTable = (): Record<'gsc' | 'webmaster' | 'wordpress' | 'tilda' | 'telegraph', AccessNeeds> => ({
  gsc: GSC, webmaster: WM, wordpress: WP, tilda: TILDA, telegraph: TELEGRAPH,
});
