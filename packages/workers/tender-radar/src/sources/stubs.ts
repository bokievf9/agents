import type { AccessNeeds, LotSource, PortalId } from '../types.js';

/** Not connected yet: `fetch` answers `ok: false` with what is missing. Replace the body when the access exists. */
class StubSource implements LotSource {
  constructor(readonly id: PortalId, readonly access: AccessNeeds) {}
  fetch(): Promise<{ ok: false; error: string }> {
    return Promise.resolve({ ok: false, error: `${this.id}: адаптер не подключён. ${this.access.summary}` });
  }
}

export const zakupKzSource = (): LotSource =>
  new StubSource('zakup-kz', {
    summary: 'Нужен доступ к данным портала госзакупок Казахстана (zakup.gov.kz).',
    needs: [
      'Электронная цифровая подпись (ЭЦП) компании и регистрация на портале: подачу заявок делает только владелец',
      'Доступ к открытым данным или API портала: ключ или токен запрашивается у оператора, лежит в env клиента',
      'Список ключевых слов, регионов и диапазон бюджета от клиента',
      'Для чтения публичных объявлений достаточно выгрузки списка лотов: пока её можно загружать как CSV',
    ],
  });

export const goszakupUzSource = (): LotSource =>
  new StubSource('goszakup-uz', {
    summary: 'Нужен доступ к порталу госзакупок Узбекистана.',
    needs: [
      'Регистрация компании на портале и ЭЦП: подачу заявок делает только владелец',
      'Ключ или токен доступа к данным портала, у оператора портала, в env клиента',
      'Ключевые слова, регионы и диапазон бюджета от клиента',
      'Условия публичного доступа к данным уточняются у оператора, пока работает загрузка CSV',
    ],
  });

export const tenderKgSource = (): LotSource =>
  new StubSource('tender-kg', {
    summary: 'Нужен доступ к порталу госзакупок Кыргызстана.',
    needs: [
      'Регистрация компании на портале и электронная подпись: подачу заявок делает только владелец',
      'Доступ к открытым данным портала, ключ у оператора, в env клиента',
      'Ключевые слова, регионы и диапазон бюджета от клиента',
      'Пока работает загрузка CSV из выгрузки портала',
    ],
  });

export const zakupTjSource = (): LotSource =>
  new StubSource('zakup-tj', {
    summary: 'Нужен доступ к порталу госзакупок Таджикистана.',
    needs: [
      'Регистрация компании на портале: подачу заявок делает только владелец',
      'Доступ к данным портала, условия и ключ у оператора, в env клиента',
      'Ключевые слова, регионы и диапазон бюджета от клиента',
      'Пока работает загрузка CSV из выгрузки портала',
    ],
  });

export const accessTable = (): Record<'zakup-kz' | 'goszakup-uz' | 'tender-kg' | 'zakup-tj', AccessNeeds> => ({
  'zakup-kz': zakupKzSource().access,
  'goszakup-uz': goszakupUzSource().access,
  'tender-kg': tenderKgSource().access,
  'zakup-tj': zakupTjSource().access,
});
