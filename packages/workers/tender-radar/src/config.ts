import { z } from 'zod';

export const TenderRadarConfigSchema = z.object({
  businessName: z.string().min(1),
  /** What the company sells, in the words lots use. A lot title or text containing one earns points. */
  keywords: z.array(z.string().min(1)).min(1),
  /** A lot containing one of these is dropped from alerts (still stored). */
  stopWords: z.array(z.string()).default([]),
  /** Regions the company serves; empty means everywhere. */
  regions: z.array(z.string()).default([]),
  /** Budget range in the lot currency; 0 means no limit. */
  minBudget: z.number().min(0).default(0),
  maxBudget: z.number().min(0).default(0),
  sources: z.array(z.enum(['manual', 'zakup-kz', 'goszakup-uz', 'tender-kg', 'zakup-tj'])).min(1).default(['manual']),
  language: z.enum(['ru', 'en']).default('ru'),
  ownerChatId: z.number().int(),
  tz: z.string().default('Asia/Almaty'),
  /** A score at or above this is a strong match: alert at once and a draft for approval. */
  strongScore: z.number().int().min(1).default(60),
  /** Below this a lot only goes to the digest count, never to the owner as a line. */
  minScore: z.number().int().min(0).default(20),
  digestHour: z.number().int().min(0).max(23).default(9),
  pollMinutes: z.number().int().min(1).max(120).default(15),
  /** Company lines the draft may quote: licences, experience. Written by the owner, never by the agent. */
  companyFacts: z.array(z.string()).default([]),
});
export type TenderRadarConfig = z.infer<typeof TenderRadarConfigSchema>;
export const parseConfig = (raw: unknown): TenderRadarConfig => TenderRadarConfigSchema.parse(raw);
