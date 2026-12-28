import type { Deal, LintResult } from './types.js';
import type { InvoicingConfig } from './config.js';

export const itemsTotal = (d: Pick<Deal, 'items'>): number =>
  Math.round(d.items.reduce((a, i) => a + i.qty * i.price, 0) * 100) / 100;

/** Checks that are code, not a model: a document with a hole in it never goes to the owner as ready. */
export function lintDeal(d: Deal, cfg: InvoicingConfig): LintResult {
  const issues: string[] = [];
  if (d.client.trim().length < 2) issues.push('не указан клиент');
  if (!d.items.length) issues.push('нет позиций');
  d.items.forEach((i, n) => {
    if (i.title.trim().length < 2) issues.push(`позиция ${n + 1}: нет названия`);
    if (!(i.qty > 0)) issues.push(`позиция ${n + 1}: количество должно быть больше нуля`);
    if (!(i.price > 0)) issues.push(`позиция ${n + 1}: цена должна быть больше нуля`);
  });
  if (!d.contact.trim()) issues.push('нет контакта клиента: документ придёт вам, передадите сами');
  if (d.dueDays !== undefined && (d.dueDays < 1 || d.dueDays > 60)) issues.push('срок оплаты вне диапазона 1-60 дней');
  if (itemsTotal(d) > cfg.largeTotal) issues.push('сумма выше вашего порога, проверьте её ещё раз');
  return { ok: issues.length === 0, issues };
}
