import type { AccessNeeds, SourceId, StockSource, SupplierChannel, SupplierChannelId } from '../types.js';

const MOYSKLAD: AccessNeeds = {
  summary: 'Нужен аккаунт МойСклад и токен API.',
  needs: ['Аккаунт МойСклад и токен API (выдаёт владелец) в env клиента', 'Права на чтение остатков и отчёта о продажах', 'Согласие на передачу агенту названий и остатков товаров'],
};
const ONEC: AccessNeeds = {
  summary: 'Нужна выгрузка или HTTP-сервис из 1С.',
  needs: ['Доступ к выгрузке остатков и продаж из 1С (файл по расписанию или HTTP-сервис) от вашего программиста 1С', 'Права только на чтение', 'Согласие на передачу агенту названий и остатков товаров'],
};
const WHATSAPP: AccessNeeds = {
  summary: 'Нужен WhatsApp Business API для отправки поставщикам.',
  needs: ['WhatsApp Business API (номер и ключ оператора), оплачивается отдельно', 'Согласие поставщиков получать сообщения', 'Шаблоны сообщений, одобренные в WhatsApp'],
};
const EMAIL: AccessNeeds = {
  summary: 'Нужен почтовый ящик или ключ почтового сервиса.',
  needs: ['Ящик магазина и ключ отправки (SMTP или почтовый сервис) в env клиента', 'Адреса поставщиков'],
};

/** Not connected yet: answers `ok: false` with what is missing. Replace the body when the access exists. */
class StubSource implements StockSource {
  constructor(readonly id: SourceId, readonly access: AccessNeeds) {}
  fetch(): Promise<{ ok: false; error: string }> {
    return Promise.resolve({ ok: false, error: `${this.id}: адаптер не подключён. ${this.access.summary}` });
  }
}
class StubChannel implements SupplierChannel {
  constructor(readonly id: SupplierChannelId, readonly access: AccessNeeds) {}
  send(): Promise<{ ok: false; error: string }> {
    return Promise.resolve({ ok: false, error: `${this.id}: отправка не подключена. ${this.access.summary}` });
  }
}

export const moyskladSource = (): StockSource => new StubSource('moysklad', MOYSKLAD);
export const onecSource = (): StockSource => new StubSource('onec', ONEC);
export const whatsappChannel = (): SupplierChannel => new StubChannel('whatsapp', WHATSAPP);
export const emailChannel = (): SupplierChannel => new StubChannel('email', EMAIL);
export const accessTable = (): Record<'moysklad' | 'onec' | 'whatsapp' | 'email', AccessNeeds> => ({ moysklad: MOYSKLAD, onec: ONEC, whatsapp: WHATSAPP, email: EMAIL });
