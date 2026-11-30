import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Hq } from '@fir/hq';
import { roleTitle } from '@fir/core';
import type { Config } from './config.js';

const read = (dir: string, file: string): string => readFileSync(join(dir, file), 'utf8').trim();

/**
 * Job titles are English (owner 2026-11-23). Databases seeded before that hold the old Russian titles: this renames exactly those
 * (an owner's own edit survives) and returns how many agents changed. Call after every seed.
 */
export function syncRoleTitles(hq: Hq): number {
  return hq.syncAgentTitles();
}

/**
 * First start: puts the org into the database. Instructions come from `instructions/*.md` once; after that the
 * database copy is the truth (the owner edits it through the Director's rule-change flow, or `hq import`).
 * Routines are created only when missing, so an owner's edit of a cron or title survives restarts.
 */
export function seedOrg(hq: Hq, cfg: Pick<Config, 'instructionsDir' | 'marketingBudgetUsd'>): void {
  hq.ensureAgent({
    id: 'director', dept: 'hq', role: 'director', title: roleTitle('director'), instructions: read(cfg.instructionsDir, 'director.md'),
  });
  hq.ensureAgent({
    id: 'marketing-head', dept: 'marketing', role: 'head', title: roleTitle('marketing-head'), instructions: read(cfg.instructionsDir, 'marketing-head.md'),
    bossId: 'director', bot: 'MARKETING_BOT_TOKEN', budgetUsdMonth: cfg.marketingBudgetUsd,
  });
  hq.ensureAgent({ id: 'content-maker', dept: 'marketing', role: 'worker', title: roleTitle('content-maker'), bossId: 'marketing-head' });
  hq.ensureAgent({ id: 'trend-scout', dept: 'marketing', role: 'worker', title: roleTitle('trend-scout'), bossId: 'marketing-head' });
  hq.ensureAgent({ id: 'publisher', dept: 'marketing', role: 'worker', title: roleTitle('publisher'), bossId: 'marketing-head' });
  hq.ensureAgent({ id: 'seo', dept: 'marketing', role: 'worker', title: roleTitle('seo'), bossId: 'marketing-head' });
  hq.ensureAgent({ id: 'analyst', dept: 'marketing', role: 'worker', title: roleTitle('analyst'), bossId: 'marketing-head' });
  // Clocks (owner decision 2026-11-19): what lands in the owner's morning (pack, trends, reports, SEO) is made on HIS clock, early enough
  // for the 09:00 batch; the morning «что публикуем» follows the market's publishing time (the company's clock).
  const routines = [
    { name: 'marketing-weekly-pack', cron: '0 6 * * 1', tz: 'owner' as const, dept: 'marketing', title: 'Пакет недели: рилсы, посты, карусели и истории', meta: { action: 'pack' }, priority: 1 },
    { name: 'marketing-daily-today', cron: '0 9 * * *', dept: 'marketing', title: 'Что публикуем сегодня', meta: { action: 'daily' } },
    { name: 'marketing-trends-daily', cron: '30 7 * * *', tz: 'owner' as const, dept: 'marketing', title: 'Хуки и форматы дня', meta: { action: 'trends' } },
    { name: 'marketing-trends-weekly', cron: '0 20 * * 0', tz: 'owner' as const, dept: 'marketing', title: 'Тренды ниши за неделю', meta: { action: 'trends_weekly' } },
    // the reel of the day's best trend (after the 07:30 trends) and the launch pack of every new agent on the site (reads <SITE_URL>/agents.json): both land in the 09:00 pack
    { name: 'marketing-trend-reel-daily', cron: '50 7 * * *', tz: 'owner' as const, dept: 'marketing', title: 'Рилс тренда дня', meta: { action: 'trend_reel' } },
    { name: 'marketing-agent-launch-daily', cron: '45 7 * * *', tz: 'owner' as const, dept: 'marketing', title: 'Запуск новых агентов: рилс, пост, карусель, история', meta: { action: 'agent_launch' } },
    { name: 'marketing-analyst-weekly', cron: '0 7 * * 1', tz: 'owner' as const, dept: 'marketing', title: 'Недельный отчёт маркетинга', meta: { action: 'report' } },
    // one article a day, 07:30 on the owner's clock: the «Статья дня» card is ready for the 08:00 digest window; Mon/Wed/Fri/Sun «ИИ для бизнеса», Tue/Thu/Sat a niche
    { name: 'marketing-article-daily', cron: '30 7 * * *', tz: 'owner' as const, dept: 'marketing', title: 'Статья дня в блог сайта', meta: { action: 'article' } },
    { name: 'marketing-seo-weekly', cron: '30 7 * * 1', tz: 'owner' as const, dept: 'marketing', title: 'SEO и AI-SEO проверка сайта', meta: { action: 'seo' } },
  ];
  hq.syncRoutines('marketing', routines);
}
