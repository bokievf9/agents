import { z } from 'zod';

export const ProductSchema = z.object({
  sku: z.string().min(1).max(40),
  name: z.string().min(2).max(100),
  /** Current price and the floor under which the agent never proposes. Both are the owner's numbers. */
  price: z.number().positive(),
  floorPrice: z.number().positive(),
  /** Answers the owner wrote: a question that touches a keyword gets exactly this answer, nothing invented. */
  answers: z.array(z.object({ keywords: z.array(z.string().min(2)).min(1), answer: z.string().min(2).max(400) })).default([]),
}).refine((p) => p.floorPrice <= p.price, { message: 'floorPrice must not be above price' });

export const SellerConfigSchema = z.object({
  shopName: z.string().min(1),
  language: z.enum(['ru', 'en']).default('ru'),
  marketplaces: z.array(z.enum(['kaspi', 'uzum'])).min(1).default(['kaspi']),
  products: z.array(ProductSchema).min(1).max(500),
  /** Money, returns, quality complaints and law go to the owner with no draft. */
  escalateWords: z.array(z.string().min(2)).default(['возврат', 'верните', 'деньги', 'брак', 'сломан', 'подделк', 'жалоб', 'суд', 'компенсац', 'refund', 'broken', 'fake', 'complaint', 'court']),
  /** Under this many pieces the owner gets one alert until the stock rises again. */
  lowStock: z.number().int().min(0).max(1000).default(5),
  /** A proposed price goes this much under the nearest competitor, never under the floor. */
  undercut: z.number().min(0).default(0),
  /** An unanswered question older than this, inside working hours, is flagged once. */
  slaHours: z.number().int().min(1).max(168).default(6),
  workStart: z.number().int().min(0).max(23).default(9),
  workEnd: z.number().int().min(1).max(24).default(21),
  ownerChatId: z.number().int(),
  tz: z.string().default('Asia/Almaty'),
  reportWeekday: z.number().int().min(0).max(6).default(1),
  reportHour: z.number().int().min(0).max(23).default(10),
});
export type SellerConfig = z.infer<typeof SellerConfigSchema>;
export type Product = z.infer<typeof ProductSchema>;
export const parseConfig = (raw: unknown): SellerConfig => SellerConfigSchema.parse(raw);
