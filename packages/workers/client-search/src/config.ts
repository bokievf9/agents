import { z } from 'zod';

export const ClientSearchConfigSchema = z.object({
  businessName: z.string().min(1),
  /** One or two sentences about what the business offers, written by the owner. Used as is, the model never rewrites it. */
  offer: z.string().min(10).max(300),
  /** A candidate whose category or name contains one of these words fits the target. */
  targetCategories: z.array(z.string().min(2)).min(1),
  targetCities: z.array(z.string().min(2)).default([]),
  /** Words from the candidate's note or name that raise the score (for example «без сайта»). */
  keywords: z.array(z.string().min(2)).default([]),
  /** A candidate with one of these words is dropped (competitors, chains, state bodies). */
  excludeWords: z.array(z.string().min(2)).default([]),
  /** At most this many first messages are prepared for approval per day. */
  dailyLimit: z.number().int().min(1).max(30).default(10),
  minScore: z.number().int().min(10).max(100).default(50),
  language: z.enum(['ru', 'en']).default('ru'),
  ownerChatId: z.number().int(),
  tz: z.string().default('Asia/Almaty'),
  digestHour: z.number().int().min(0).max(23).default(9),
  reportWeekday: z.number().int().min(0).max(6).default(1),
});
export type ClientSearchConfig = z.infer<typeof ClientSearchConfigSchema>;
export const parseConfig = (raw: unknown): ClientSearchConfig => ClientSearchConfigSchema.parse(raw);
