import type { BlogSeoConfig } from './config.js';
import type { Article, LintResult } from './types.js';

export const normKeyword = (k: string): string => k.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
const words = (s: string): number => s.split(/\s+/).filter(Boolean).length;
const norm = (s: string): string => s.toLowerCase().replace(/ё/g, 'е');

/** Digit runs (prices, years, percents) allowed in the text: only those already present in the owner's facts or in the keyword. */
function allowedNumbers(cfg: Pick<BlogSeoConfig, 'facts'>, keyword: string): Set<string> {
  return new Set(`${cfg.facts.join(' ')} ${keyword}`.match(/\d+/g) ?? []);
}

/** Plain rules for a search-friendly article. Code checks it, the model never grades itself. */
export function lintArticle(a: Article, keyword: string, cfg: Pick<BlogSeoConfig, 'facts' | 'stopWords'>): LintResult {
  const issues: string[] = [];
  const key = norm(normKeyword(keyword));
  if (a.title.length < 20 || a.title.length > 65) issues.push('заголовок: от 20 до 65 знаков');
  if (!norm(a.title).includes(key)) issues.push('заголовок: нет ключевой фразы');
  if (a.meta.length < 70 || a.meta.length > 160) issues.push('описание: от 70 до 160 знаков');
  const first = norm(a.body).slice(0, 300);
  if (!first.includes(key)) issues.push('первый абзац: нет ключевой фразы');
  if ((a.body.match(/^## /gm) ?? []).length < 2) issues.push('нужно хотя бы два подзаголовка');
  if (words(a.body) < 200) issues.push('текст короче 200 слов');
  const allowed = allowedNumbers(cfg, keyword);
  const stray = (a.body.match(/\d+/g) ?? []).filter((n) => !allowed.has(n));
  if (stray.length) issues.push('в тексте цифры, которых нет в ваших фактах');
  if (/https?:\/\//i.test(a.body)) issues.push('в тексте ссылки');
  const bad = cfg.stopWords.find((w) => norm(a.body).includes(norm(w)));
  if (bad) issues.push(`стоп-слово «${bad}»`);
  if (/гарантир|№\s?1|лучш\w+ в городе|вырастет|вылечим|guarantee|number one/i.test(a.body)) issues.push('обещание или превосходная степень');
  return { ok: issues.length === 0, issues };
}
