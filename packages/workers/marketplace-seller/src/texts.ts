import { escapeHtml } from '@fir/core';
import type { Product, SellerConfig } from './config.js';
import type { Stats } from './types.js';

const first = (from: string): string => from.trim().split(/\s+/)[0] ?? '';

/** Reply from the owner's own answer. No price, no delivery date, no promise beyond that text. */
export function answerText(from: string, answer: string, cfg: SellerConfig): string {
  const name = first(from);
  if (cfg.language === 'en') return `${name ? `${name}, hello` : 'Hello'}! ${answer} Thank you for choosing ${cfg.shopName}.`;
  return `${name ? `${name}, здравствуйте` : 'Здравствуйте'}! ${answer} Спасибо, что выбрали «${cfg.shopName}».`;
}

/** When the owner has no written answer: a holding reply that promises nothing. */
export function holdingText(from: string, cfg: SellerConfig): string {
  const name = first(from);
  if (cfg.language === 'en') return `${name ? `${name}, hello` : 'Hello'}! Thank you for the question. We will check and answer in working hours.`;
  return `${name ? `${name}, здравствуйте` : 'Здравствуйте'}! Спасибо за вопрос. Уточним и ответим в рабочее время.`;
}

export function escalationText(sku: string, id: string): string {
  return [`🙋 <b>Нужен человек</b> (вопрос ${escapeHtml(id)}, товар ${escapeHtml(sku)})`, 'Покупатель пишет о деньгах, возврате, браке или жалобе. Агент ничего не отвечал.'].join('\n');
}

export function stockAlert(p: Pick<Product, 'sku' | 'name'>, stock: number): string {
  return stock === 0
    ? `📦 <b>Товар закончился</b>: ${escapeHtml(p.name)} (${escapeHtml(p.sku)}). Проверьте, не пора ли скрыть карточку или пополнить склад.`
    : `📦 <b>Остаток мал</b>: ${escapeHtml(p.name)} (${escapeHtml(p.sku)}), осталось ${stock}.`;
}

export function priceSummary(p: Pick<Product, 'sku' | 'name' | 'price'>, to: number, competitor: number): string {
  return `Цена на ${p.name} (${p.sku}): сейчас ${p.price}, конкурент ${competitor}, предлагаю ${to}. Ниже вашей нижней границы агент не предлагает. Решение за вами.`;
}

export function slowText(items: { id: string; sku: string; ageH: number }[]): string {
  return [`⏱ <b>Вопросы покупателей ждут ответа: ${items.length}</b>`, ...items.slice(0, 10).map((i) => `${escapeHtml(i.id)} · ${escapeHtml(i.sku)} · ${i.ageH} ч`)].join('\n');
}

export function weeklyText(s: Stats, cfg: SellerConfig): string {
  return [
    `🛒 <b>${escapeHtml(cfg.shopName)}: неделя на маркетплейсе</b>`,
    `Вопросов ${s.questions}, отвечено ${s.answered}, передано вам ${s.escalated}, ждут ${s.waiting}.`,
    `Цены: предложено ${s.priceProposed}, применено ${s.priceApplied}. Товаров с малым остатком: ${s.lowStock}.`,
  ].join('\n');
}
