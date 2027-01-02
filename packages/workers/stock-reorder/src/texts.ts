import { escapeHtml } from '@fir/core';
import type { ReorderConfig, Supplier } from './config.js';
import type { OrderLine, Stats } from './types.js';

/** The request to a supplier: the goods and quantities chosen by code. No price, no date, no promise. */
export function supplierText(supplier: Pick<Supplier, 'name'>, lines: OrderLine[], cfg: ReorderConfig): string {
  const rows = lines.map((l) => `- ${l.name} (${l.sku}): ${l.qty}`).join('\n');
  if (cfg.language === 'en') return `Hello! ${cfg.shopName} would like to order:\n${rows}\nPlease confirm availability and the delivery date. Thank you.`;
  return `Здравствуйте! «${cfg.shopName}» хочет заказать:\n${rows}\nПодтвердите, пожалуйста, наличие и дату поставки. Спасибо.`;
}

export function orderSummary(supplier: Pick<Supplier, 'name' | 'leadDays'>, lines: OrderLine[]): string {
  return `Заказ поставщику «${supplier.name}»: позиций ${lines.length}, срок поставки у него ${supplier.leadDays} дн. Количество посчитано по продажам за неделю и вашим правилам. Уйдёт после вашей кнопки.`;
}

export function lowCoverText(items: { name: string; sku: string; days: number }[]): string {
  return [`📦 <b>Скоро закончится: ${items.length}</b>`, ...items.slice(0, 10).map((i) => `${escapeHtml(i.name)} (${escapeHtml(i.sku)}): хватит на ${i.days} дн.`)].join('\n');
}

export function slowText(items: { id: number; supplier: string; ageH: number }[]): string {
  return [`⏱ <b>Заказы ждут вашего решения: ${items.length}</b>`, ...items.slice(0, 10).map((i) => `№${i.id} · ${escapeHtml(i.supplier)} · ${i.ageH} ч`)].join('\n');
}

export function weeklyText(s: Stats, cfg: ReorderConfig): string {
  return [
    `📦 <b>${escapeHtml(cfg.shopName)}: закупки за неделю</b>`,
    `Товаров под наблюдением ${s.tracked}, скоро закончатся ${s.lowCover}.`,
    `Заказов предложено ${s.proposed}, отправлено ${s.sent}, отклонено ${s.rejected}, ждут решения ${s.waiting}.`,
  ].join('\n');
}
