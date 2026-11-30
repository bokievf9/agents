# @fir/agent-reputation: «Отзывы и репутация» (агент дня 1, 2026-12-01)

Шаблон клиентского агента. Собирает отзывы (2GIS, Google Maps, комментарии Instagram), пишет черновики ответов на одобрение
владельца, просит довольных клиентов оставить отзыв, шлёт недельный дайджест и мгновенно предупреждает о негативном отзыве.
Зависит только от `@fir/core` (не от `@fir/hq`): разворачивается у клиента отдельным процессом.

## Что делает
| Функция | Как | Одобрение |
|---|---|---|
| Сбор | `ReputationAgent.poll()` раз в `pollMinutes` по адаптерам источников; дедуп по `(source, externalId)` | нет |
| Негативный алерт | сразу при приёме отзыва с оценкой `<= negativeMaxRating` (по умолчанию 3); у Instagram без звёзд по словам | нет (это уведомление владельцу) |
| Ответ на отзыв | модель (Sonnet) или шаблон; без цен, скидок, сроков, ссылок | да, всегда (`keepManual`: счётчик не включает автомат) |
| Просьба об отзыве | `requestReview(contact, name)` после визита, шаблон со ссылкой `reviewLink`, пауза 90 дней на клиента | да, всегда |
| Недельный дайджест | `sendDigest()` по cron (`digestDow`, `digestHour`): число, средняя с трендом, источники, негативные, без ответа | нет |

## Настройка (`ReputationConfigSchema`, `src/config.ts`)
`businessName`, `tone`, `language` (ru/en), `sources`, `ownerChatId`, `tz`, `negativeMaxRating`, `digestDow`, `digestHour`,
`pollMinutes`, `reviewLink`, `contactLine`. Разбор: `parseConfig(raw)`.

## Источники (`ReviewSource`, `src/types.ts`)
- `ManualSource` работает сейчас: `importCsv(csv)` (заголовок `rating,author,text[,date][,source][,url]`) и `importPaste(text)` (строки `5 Анвар: текст`).
- `FixtureSource`: для тестов и демо.
- Заглушки `twoGisSource()`, `googleSource()`, `instagramSource()` отвечают `ok: false` и несут `access` с тем, что нужно:
  - **2GIS**: ID карточки; ключ партнёрского Reviews API (запрашивается у 2GIS) или доступ к 2GIS Business; ответ публикует владелец вручную (публичного API ответа нет).
  - **Google Maps**: доступ менеджера к Google Business Profile нашему аккаунту, OAuth-клиент со scope `business.manage` и включённый My Business API (заявка на доступ), `accountId`/`locationId`, refresh-токен в env клиента; ответ через `reviews.updateReply`.
  - **Instagram**: Business/Creator-аккаунт, привязанный к Facebook Page; приложение Meta с `instagram_manage_comments` и `pages_show_list` (App Review); долгоживущий токен и IG user id в env; ответ через `/{comment-id}/replies`.
- Адаптер без `postReply`: после одобрения агент присылает владельцу текст, он вставляет сам. С `postReply`: публикуется автоматически.

## Подключение
```ts
const queue = new ApprovalQueue(db, messenger, cfg.ownerChatId);
const agent = new ReputationAgent({ cfg, db, messenger, llm, queue, sources: [manual], sendToClient });
agent.start();           // cron: опрос и дайджест
await agent.ingest(reviewsFromCsv(csv, Date.now()));
```
Бот, `installApprovals` и процесс делает приложение клиента (как `apps/polly`); шаблон даёт логику и тесты без сети.

## Безопасность
В логи идут только счётчики. Текст отзыва уходит модели как данные, в системном промпте запрет выполнять его просьбы; ответ с
ссылкой модель не пройдёт (откат на шаблон). Публичный текст и сообщения клиентам уходят только после кнопки владельца.

## Проверки
`pnpm --filter @fir/agent-reputation test typecheck build`
