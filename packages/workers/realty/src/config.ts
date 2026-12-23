import { z } from 'zod';

export const RealtyConfigSchema = z.object({
  agencyName: z.string().min(1),
  /** Show a listing when its price is at most this share above the client's limit (0 = strictly within the limit). */
  priceSlackPercent: z.number().int().min(0).max(30).default(0),
  /** Listings in one message. */
  maxPerMessage: z.number().int().min(1).max(10).default(3),
  /** Never write to the same client twice within this many days. */
  cooldownDays: z.number().int().min(1).default(2),
  maxPerDay: z.number().int().min(1).max(200).default(30),
  /** Written by the owner: how to book a viewing. The agent never invents times or addresses. */
  viewingHint: z.string().default(''),
  language: z.enum(['ru', 'en']).default('ru'),
  ownerChatId: z.number().int(),
  tz: z.string().default('Asia/Almaty'),
  planHour: z.number().int().min(0).max(23).default(10),
  reportWeekday: z.number().int().min(0).max(6).default(1),
});
export type RealtyConfig = z.infer<typeof RealtyConfigSchema>;
export const parseConfig = (raw: unknown): RealtyConfig => RealtyConfigSchema.parse(raw);
