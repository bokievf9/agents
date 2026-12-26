import type { AccessNeeds, CandidateSource, ContactChannel, OutreachChannel, SourceId } from '../types.js';

/** Not connected yet: `fetch` answers `ok: false` with what is missing. Replace the body when the access exists. */
class StubSource implements CandidateSource {
  constructor(readonly id: SourceId, readonly access: AccessNeeds) {}
  fetch(): Promise<{ ok: false; error: string }> {
    return Promise.resolve({ ok: false, error: `${this.id}: адаптер не подключён. ${this.access.summary}` });
  }
}

class StubChannel implements OutreachChannel {
  constructor(readonly id: ContactChannel, readonly access: AccessNeeds) {}
  send(): Promise<{ ok: false; error: string }> {
    return Promise.resolve({ ok: false, error: `${this.id}: канал отправки не подключён. ${this.access.summary}` });
  }
}

const GIS: AccessNeeds = {
  summary: 'Нужен разрешённый способ получать данные 2ГИС: партнёрский API или выгрузка по договорённости.',
  needs: ['Ключ API 2ГИС или выгрузка списка организаций по рубрике и городу, в env клиента', 'Только публичные данные: название, рубрика, адрес, контакты из карточки'],
};
const GMAPS: AccessNeeds = {
  summary: 'Нужен ключ Google Places API с включённым биллингом.',
  needs: ['Ключ Google Places API в env клиента', 'Рубрики и города, по которым искать'],
};
const IG: AccessNeeds = {
  summary: 'Нужен деловой аккаунт Instagram, подключённый к Meta Graph API.',
  needs: ['Деловой аккаунт и токен доступа в env клиента', 'Список тегов или мест для поиска, только публичные профили'],
};
const TG: AccessNeeds = {
  summary: 'Нужен аккаунт Telegram владельца или бот с разрешением писать первым.',
  needs: ['Токен бота или сессия аккаунта владельца в env клиента', 'Первое сообщение только после вашего одобрения'],
};
const WA: AccessNeeds = {
  summary: 'Нужен WhatsApp Business API с одобренным шаблоном первого сообщения.',
  needs: ['Номер WhatsApp Business и токен Cloud API в env клиента', 'Шаблон сообщения, одобренный WhatsApp'],
};
const MAIL: AccessNeeds = {
  summary: 'Нужен почтовый ящик клиента для отправки.',
  needs: ['SMTP или API почтового сервиса в env клиента', 'Адрес отправителя и ссылка отписки в письме'],
};

export const gisSource = (): CandidateSource => new StubSource('2gis', GIS);
export const gmapsSource = (): CandidateSource => new StubSource('gmaps', GMAPS);
export const instagramSource = (): CandidateSource => new StubSource('instagram', IG);
export const telegramChannel = (): OutreachChannel => new StubChannel('telegram', TG);
export const whatsappChannel = (): OutreachChannel => new StubChannel('whatsapp', WA);
export const emailChannel = (): OutreachChannel => new StubChannel('email', MAIL);

export const accessTable = (): Record<'2gis' | 'gmaps' | 'instagram' | 'telegram' | 'whatsapp' | 'email', AccessNeeds> => ({
  '2gis': GIS, gmaps: GMAPS, instagram: IG, telegram: TG, whatsapp: WA, email: MAIL,
});
