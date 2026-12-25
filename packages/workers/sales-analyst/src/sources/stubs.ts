import type { AccessNeeds, SalesSource, SourceId } from '../types.js';

/** Not connected yet: `fetch` answers `ok: false` with what is missing. Replace the body when the access exists. */
class StubSource implements SalesSource {
  constructor(readonly id: SourceId, readonly access: AccessNeeds) {}
  fetch(): Promise<{ ok: false; error: string }> {
    return Promise.resolve({ ok: false, error: `${this.id}: адаптер не подключён. ${this.access.summary}` });
  }
}

const SHEETS: AccessNeeds = {
  summary: 'Нужна таблица Google Sheets с продажами и доступ только на чтение.',
  needs: [
    'Таблица со столбцами: номер сделки, дата, сумма, товар или услуга, менеджер, канал, статус',
    'Сервисный аккаунт Google с правом чтения этой таблицы, ключ в env клиента',
  ],
};
const BITRIX: AccessNeeds = {
  summary: 'Нужен входящий вебхук Bitrix24 с правом чтения сделок.',
  needs: ['Адрес портала Bitrix24 и вебхук только на чтение сделок, в env клиента', 'Соответствие стадий сделки статусам «выиграна», «проиграна», «в работе»'],
};
const AMO: AccessNeeds = {
  summary: 'Нужна интеграция amoCRM с правом чтения сделок.',
  needs: ['Долгосрочный токен amoCRM только на чтение, в env клиента', 'Соответствие этапов воронки статусам «выиграна», «проиграна», «в работе»'],
};

export const sheetsSource = (): SalesSource => new StubSource('sheets', SHEETS);
export const bitrix24Source = (): SalesSource => new StubSource('bitrix24', BITRIX);
export const amocrmSource = (): SalesSource => new StubSource('amocrm', AMO);

export const accessTable = (): Record<'sheets' | 'bitrix24' | 'amocrm', AccessNeeds> => ({ sheets: SHEETS, bitrix24: BITRIX, amocrm: AMO });
