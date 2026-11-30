import { z } from 'zod';

export const ReputationConfigSchema = z.object({
  businessName: z.string().min(1),
  /** Voice of replies, free text for the prompt: «тёплый, на вы, коротко». */
  tone: z.string().default('вежливый, тёплый, на «вы», коротко'),
  language: z.enum(['ru', 'en']).default('ru'),
  sources: z.array(z.enum(['manual', '2gis', 'google', 'instagram'])).min(1).default(['manual']),
  ownerChatId: z.number().int(),
  tz: z.string().default('Asia/Dushanbe'),
  /** A review with this rating or lower is negative and raises the alert at once. */
  negativeMaxRating: z.number().int().min(1).max(4).default(3),
  /** Weekly digest: weekday (0 = Sunday) and hour in `tz`. */
  digestDow: z.number().int().min(0).max(6).default(1),
  digestHour: z.number().int().min(0).max(23).default(9),
  /** How often sources are polled, minutes (negative alert latency is about this). */
  pollMinutes: z.number().int().min(1).max(60).default(10),
  /** Where happy clients are sent to leave a review (the 2GIS or Google card link). */
  reviewLink: z.string().default(''),
  /** Contact line the owner may add to replies to unhappy clients: «позвоните нам: ...». */
  contactLine: z.string().default(''),
});
export type ReputationConfig = z.infer<typeof ReputationConfigSchema>;
export const parseConfig = (raw: unknown): ReputationConfig => ReputationConfigSchema.parse(raw);
