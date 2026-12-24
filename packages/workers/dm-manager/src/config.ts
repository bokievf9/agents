import { z } from 'zod';
import type { Intent } from './types.js';

const INTENTS = ['price', 'booking', 'hours', 'location', 'order', 'complaint', 'stop', 'other'] as const;

export const DmConfigSchema = z.object({
  businessName: z.string().min(1),
  /** The owner's own answers per intent. An intent without an answer is passed to the owner, never improvised. */
  faq: z.array(z.object({ intent: z.enum(INTENTS), answer: z.string().min(1).max(600) })).default([]),
  /** Asked once when a request needs a way to reach the client. */
  contactAsk: z.string().default(''),
  /** Hours after which a lead who went silent gets one follow-up draft. */
  followupHours: z.number().int().min(1).max(168).default(24),
  maxPerDay: z.number().int().min(1).max(500).default(60),
  language: z.enum(['ru', 'en']).default('ru'),
  ownerChatId: z.number().int(),
  tz: z.string().default('Asia/Almaty'),
  followupHour: z.number().int().min(0).max(23).default(10),
  reportWeekday: z.number().int().min(0).max(6).default(1),
});
export type DmConfig = z.infer<typeof DmConfigSchema>;
export const parseConfig = (raw: unknown): DmConfig => DmConfigSchema.parse(raw);
export const faqFor = (cfg: Pick<DmConfig, 'faq'>, intent: Intent): string | null => cfg.faq.find((f) => f.intent === intent)?.answer ?? null;
