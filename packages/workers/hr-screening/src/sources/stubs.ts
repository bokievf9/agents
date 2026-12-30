import type { AccessNeeds, ApplicationSource, ApplicationSourceId, MessageSender, SenderId } from '../types.js';

/** Not connected yet: `fetch` answers `ok: false` with what is missing. Replace the body when the access exists. */
class StubSource implements ApplicationSource {
  constructor(readonly id: ApplicationSourceId, readonly access: AccessNeeds) {}
  fetch(): Promise<{ ok: false; error: string }> {
    return Promise.resolve({ ok: false, error: `${this.id}: адаптер не подключён. ${this.access.summary}` });
  }
}

class StubSender implements MessageSender {
  constructor(readonly id: SenderId, readonly access: AccessNeeds) {}
  send(): Promise<{ ok: false; error: string }> {
    return Promise.resolve({ ok: false, error: `${this.id}: отправка не подключена. ${this.access.summary}` });
  }
}

const JOBSITE: AccessNeeds = {
  summary: 'Нужен аккаунт работодателя на сайте вакансий (rabota.kz, hh.kz или аналог в вашей стране).',
  needs: ['Доступ к API работодателя или выгрузке откликов, выдаёт владелец аккаунта', 'Правила сайта о хранении и обработке резюме'],
};
const EMAIL: AccessNeeds = {
  summary: 'Нужен почтовый ящик, куда приходят отклики.',
  needs: ['IMAP-доступ или пересылка откликов на отдельный адрес, пароль приложения в env клиента', 'Разрешение откликнувшихся на обработку данных'],
};
const TELEGRAM: AccessNeeds = {
  summary: 'Нужен Telegram-аккаунт бизнеса для приёма откликов и ответа кандидатам.',
  needs: ['Токен канала бизнеса в Telegram (выдаёт владелец) в env клиента', 'Кандидат пишет первым, агент первым не пишет'],
};
const INSTAGRAM: AccessNeeds = {
  summary: 'Нужны сообщения Instagram бизнес-аккаунта.',
  needs: ['Бизнес-аккаунт Instagram, привязанный к странице', 'Токен доступа к сообщениям в env клиента', 'Окно ответа платформы ограничено по времени'],
};

export const jobsiteSource = (): ApplicationSource => new StubSource('jobsite', JOBSITE);
export const emailSource = (): ApplicationSource => new StubSource('email', EMAIL);
export const telegramSource = (): ApplicationSource => new StubSource('telegram', TELEGRAM);
export const instagramSource = (): ApplicationSource => new StubSource('instagram', INSTAGRAM);
export const emailSender = (): MessageSender => new StubSender('email', EMAIL);
export const telegramSender = (): MessageSender => new StubSender('telegram', TELEGRAM);
export const instagramSender = (): MessageSender => new StubSender('instagram', INSTAGRAM);

export const accessTable = (): Record<'jobsite' | 'email' | 'telegram' | 'instagram', AccessNeeds> => ({
  jobsite: JOBSITE, email: EMAIL, telegram: TELEGRAM, instagram: INSTAGRAM,
});
