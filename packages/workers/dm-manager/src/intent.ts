import type { Intent } from './types.js';

const low = (s: string): string => s.toLowerCase().replace(/ё/g, 'е');

// Order matters: a stop word or a complaint wins over a plain question.
const RULES: [Intent, RegExp][] = [
  ['stop', /(^|\s)(стоп|отписаться|не пишите|не пиши|отстаньте)(\s|$|[.!])|\b(stop|unsubscribe)\b/],
  ['complaint', /жалоб|ужасн|плох(о|ой)|обман|возврат денег|верните деньги|недовол|complain|refund|terrible|scam/],
  ['booking', /запис(а|ь|ат)|окошк|свободн\w* (врем|окн)|на (завтра|сегодня)|приём|book|appointment|reserve/],
  ['order', /заказ|купить|хочу взять|оформ|доставк|order|buy|delivery/],
  ['price', /сколько стоит|цена|цены|прайс|стоимост|почём|price|how much|cost/],
  ['hours', /до скольки|график|режим работы|работаете|открыты|часы работы|opening hours|are you open|what time/],
  ['location', /адрес|где (вы|находит)|как (добраться|доехать)|локаци|address|where are you|location/],
];

/** Plain keyword rules. The model never decides who the sender is or what they want. */
export function classify(text: string): Intent {
  const t = low(text);
  for (const [intent, re] of RULES) if (re.test(t)) return intent;
  return 'other';
}

/** A phone number the client wrote, digits only with a leading plus when present. Null when none. */
export function findPhone(text: string): string | null {
  const m = text.match(/(\+?\d[\d\s().-]{8,16}\d)/);
  if (!m) return null;
  const digits = m[1]!.replace(/[^\d+]/g, '');
  const n = digits.replace(/\D/g, '').length;
  return n >= 9 && n <= 13 ? digits : null;
}
