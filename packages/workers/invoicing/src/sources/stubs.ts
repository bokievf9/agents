import type { AccessNeeds, DealSource, DealSourceId, DocSender, SenderId } from '../types.js';

/** Not connected yet: `fetch` answers `ok: false` with what is missing. Replace the body when the access exists. */
class StubSource implements DealSource {
  constructor(readonly id: DealSourceId, readonly access: AccessNeeds) {}
  fetch(): Promise<{ ok: false; error: string }> {
    return Promise.resolve({ ok: false, error: `${this.id}: адаптер не подключён. ${this.access.summary}` });
  }
}

class StubSender implements DocSender {
  constructor(readonly id: SenderId, readonly access: AccessNeeds) {}
  send(): Promise<{ ok: false; error: string }> {
    return Promise.resolve({ ok: false, error: `${this.id}: отправка не подключена. ${this.access.summary}` });
  }
}

const SHEETS: AccessNeeds = {
  summary: 'Нужна таблица Google с закрытыми сделками.',
  needs: ['Доступ на чтение к таблице (сервисный аккаунт или ссылка) в env клиента', 'Названия колонок: клиент, контакт, позиции, сумма'],
};
const CRM: AccessNeeds = {
  summary: 'Нужна CRM с закрытыми сделками (amoCRM или Bitrix24).',
  needs: ['Токен доступа CRM на чтение сделок в env клиента', 'Соответствие полей сделки полям документа'],
};
const ACCOUNTING: AccessNeeds = {
  summary: 'Нужна учётная система, куда записывать выставленные документы (1С или аналог).',
  needs: ['Доступ к API учётной системы в env клиента', 'Согласованная форма документов вашего бухгалтера'],
};
const EMAIL: AccessNeeds = {
  summary: 'Нужна почта для отправки документов клиентам.',
  needs: ['Ключ почтового сервиса (например Resend) и подтверждённый адрес отправителя в env клиента'],
};
const WHATSAPP: AccessNeeds = {
  summary: 'Нужен канал WhatsApp Business для отправки документов.',
  needs: ['Доступ к WhatsApp Business API и одобренный шаблон сообщения', 'Согласие клиента на получение сообщений'],
};

export const sheetsSource = (): DealSource => new StubSource('sheets', SHEETS);
export const crmSource = (): DealSource => new StubSource('crm', CRM);
export const accountingSource = (): DealSource => new StubSource('accounting', ACCOUNTING);
export const emailSender = (): DocSender => new StubSender('email', EMAIL);
export const whatsappSender = (): DocSender => new StubSender('whatsapp', WHATSAPP);

export const accessTable = (): Record<'sheets' | 'crm' | 'accounting' | 'email' | 'whatsapp', AccessNeeds> => ({
  sheets: SHEETS, crm: CRM, accounting: ACCOUNTING, email: EMAIL, whatsapp: WHATSAPP,
});
