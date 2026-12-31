import type { AccessNeeds, ChannelId, MarketChannel, QuestionSource } from '../types.js';

const KASPI: AccessNeeds = {
  summary: 'Нужен кабинет продавца Kaspi и ключ API магазина.',
  needs: ['Договор продавца на Kaspi и токен API магазина (выдаёт владелец) в env клиента', 'Права на чтение вопросов, остатков и запись цены', 'Правила Kaspi об ответах покупателям'],
};
const UZUM: AccessNeeds = {
  summary: 'Нужен кабинет продавца Uzum Market и доступ к API.',
  needs: ['Кабинет продавца Uzum и ключ API магазина (выдаёт владелец) в env клиента', 'Права на чтение вопросов, остатков и запись цены', 'Правила Uzum об ответах покупателям'],
};

/** Not connected yet: `fetch` and writes answer `ok: false` with what is missing. Replace the body when the access exists. */
class StubChannel implements MarketChannel, QuestionSource {
  constructor(readonly id: ChannelId, readonly access: AccessNeeds) {}
  fetch(): Promise<{ ok: false; error: string }> {
    return Promise.resolve({ ok: false, error: `${this.id}: адаптер не подключён. ${this.access.summary}` });
  }
  reply(): Promise<{ ok: false; error: string }> {
    return Promise.resolve({ ok: false, error: `${this.id}: отправка не подключена. ${this.access.summary}` });
  }
  setPrice(): Promise<{ ok: false; error: string }> {
    return Promise.resolve({ ok: false, error: `${this.id}: изменение цены не подключено. ${this.access.summary}` });
  }
}

export const kaspiSource = (): QuestionSource => new StubChannel('kaspi', KASPI);
export const uzumSource = (): QuestionSource => new StubChannel('uzum', UZUM);
export const kaspiChannel = (): MarketChannel => new StubChannel('kaspi', KASPI);
export const uzumChannel = (): MarketChannel => new StubChannel('uzum', UZUM);
export const accessTable = (): Record<'kaspi' | 'uzum', AccessNeeds> => ({ kaspi: KASPI, uzum: UZUM });
