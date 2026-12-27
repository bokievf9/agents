import { z } from 'zod';

export const BlogSeoConfigSchema = z.object({
  businessName: z.string().min(1),
  /** What the business does, one line, used in prompts and in the skeleton. */
  niche: z.string().min(3).max(200),
  city: z.string().default(''),
  /** Facts the owner allows in articles (services, how it works, what is included). Numbers and claims come only from here. */
  facts: z.array(z.string().min(5).max(300)).min(1),
  /** Words that must not appear in an article (competitors, claims the owner does not make). */
  stopWords: z.array(z.string().min(2)).default([]),
  postsPerWeek: z.number().int().min(1).max(7).default(2),
  language: z.enum(['ru', 'en']).default('ru'),
  ownerChatId: z.number().int(),
  tz: z.string().default('Asia/Almaty'),
  /** Day (0 = Sunday) and hour when the week's drafts are prepared. */
  planWeekday: z.number().int().min(0).max(6).default(1),
  planHour: z.number().int().min(0).max(23).default(9),
  reportWeekday: z.number().int().min(0).max(6).default(5),
});
export type BlogSeoConfig = z.infer<typeof BlogSeoConfigSchema>;
export const parseConfig = (raw: unknown): BlogSeoConfig => BlogSeoConfigSchema.parse(raw);
