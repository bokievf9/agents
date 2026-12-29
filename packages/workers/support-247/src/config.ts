import { z } from 'zod';

export const FaqEntrySchema = z.object({
  id: z.string().min(1).max(40),
  question: z.string().min(3).max(200),
  /** The owner's own answer, sent word for word. */
  answer: z.string().min(3).max(1000),
  keywords: z.array(z.string().min(2).max(40)).min(1).max(20),
});

export const SupportConfigSchema = z.object({
  businessName: z.string().min(1),
  language: z.enum(['ru', 'en']).default('ru'),
  tone: z.string().default('вежливо, коротко, на «вы»'),
  /** Answers the owner wrote and approved. The agent quotes them and never invents facts. */
  faq: z.array(FaqEntrySchema).max(100).default([]),
  /** A question that touches one of these words always goes to the owner, with no draft. */
  escalateWords: z.array(z.string().min(2)).default(['возврат', 'верните деньги', 'жалоб', 'суд', 'претензи', 'обман', 'юрист', 'refund', 'complaint', 'lawyer', 'scam']),
  /** FAQ answer is used only from this score (matched keywords). */
  minFaqScore: z.number().int().min(1).max(5).default(2),
  /** Working hours of the owner: outside them an unanswered inquiry waits for the morning digest, not an alert. */
  workStart: z.number().int().min(0).max(23).default(9),
  workEnd: z.number().int().min(1).max(24).default(19),
  /** An open inquiry older than this many minutes inside working hours is flagged to the owner. */
  slaMinutes: z.number().int().min(5).max(1440).default(60),
  /** Phone or handle the owner wants in an answer that hands the client to a person. Empty: none. */
  humanLine: z.string().default(''),
  ownerChatId: z.number().int(),
  tz: z.string().default('Asia/Almaty'),
  reportWeekday: z.number().int().min(0).max(6).default(5),
  reportHour: z.number().int().min(0).max(23).default(10),
});
export type SupportConfig = z.infer<typeof SupportConfigSchema>;
export const parseConfig = (raw: unknown): SupportConfig => SupportConfigSchema.parse(raw);
