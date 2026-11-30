import type { AccessNeeds, ReviewSource, SourceId } from '../types.js';

/** Not connected yet: `fetch` answers `ok: false` with what is missing. Replace the body when the access exists. */
class StubSource implements ReviewSource {
  constructor(readonly id: SourceId, readonly access: AccessNeeds) {}
  fetch(): Promise<{ ok: false; error: string }> {
    return Promise.resolve({ ok: false, error: `${this.id}: адаптер не подключён. ${this.access.summary}` });
  }
}

export const twoGisSource = (): ReviewSource =>
  new StubSource('2gis', {
    summary: 'Нужен доступ к отзывам карточки организации в 2GIS.',
    needs: [
      'ID карточки организации (число из ссылки 2gis.ru/.../firm/<id>)',
      'Читать: 2GIS Reviews API (ключ партнёра, запрашивается у 2GIS; публичного ключа на отзывы нет) или кабинет 2GIS Business владельца',
      'Отвечать: только из кабинета 2GIS Business, публичного API ответа нет: агент присылает текст, владелец вставляет сам',
    ],
  });

export const googleSource = (): ReviewSource =>
  new StubSource('google', {
    summary: 'Нужен доступ владельца к профилю компании в Google Business Profile.',
    needs: [
      'Владелец или менеджер профиля Google Business Profile выдаёт доступ нашему Google-аккаунту',
      'OAuth-клиент (Google Cloud), scope business.manage, включённый My Business API (нужна заявка на доступ к API)',
      'accountId и locationId; refresh-токен хранится в env клиента, не в коде',
      'Ответы публикует reviews.updateReply, после одобрения владельца',
    ],
  });

export const instagramSource = (): ReviewSource =>
  new StubSource('instagram', {
    summary: 'Нужен Instagram Business-аккаунт, связанный со страницей Facebook, и доступ к Graph API.',
    needs: [
      'Аккаунт Instagram Business или Creator, привязанный к Facebook Page',
      'Приложение Meta (Facebook for Developers) с правами instagram_manage_comments и pages_show_list, проходит App Review',
      'Долгоживущий токен страницы и IG user id в env клиента',
      'Комментарии читаются через /{media-id}/comments, ответ через /{comment-id}/replies; звёзд нет, тональность определяет агент по тексту',
    ],
  });

export const accessTable = (): Record<'2gis' | 'google' | 'instagram', AccessNeeds> => ({
  '2gis': twoGisSource().access,
  google: googleSource().access,
  instagram: instagramSource().access,
});
