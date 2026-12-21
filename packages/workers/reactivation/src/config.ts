import { z } from 'zod';

export const ReactivationConfigSchema = z.object({
  businessName: z.string().min(1),
  /** How often a service is usually repeated. A client whose last service contains `match` is due after `days`. */
  rules: z.array(z.object({ match: z.string().min(1), days: z.number().int().min(1) })).default([]),
  /** Used when no rule matches the last service. */
  defaultIntervalDays: z.number().int().min(7).default(90),
  /** A client silent for more than this many intervals gets the softer "we miss you" text. */
  lapsedAfterIntervals: z.number().min(1.5).default(3),
  /** Never write to the same client twice within this many days. */
  cooldownDays: z.number().int().min(1).default(30),
  /** At most this many reminders are proposed per day. */
  maxPerDay: z.number().int().min(1).max(200).default(15),
  /** How to book, written by the owner: a phone, a link, a Telegram name. The agent never invents it. */
  bookingHint: z.string().default(''),
  /** An offer the owner wants quoted, written by the owner. The agent never invents discounts. */
  offerLine: z.string().default(''),
  language: z.enum(['ru', 'en']).default('ru'),
  ownerChatId: z.number().int(),
  tz: z.string().default('Asia/Almaty'),
  planHour: z.number().int().min(0).max(23).default(10),
  reportWeekday: z.number().int().min(0).max(6).default(1),
});
export type ReactivationConfig = z.infer<typeof ReactivationConfigSchema>;
export const parseConfig = (raw: unknown): ReactivationConfig => ReactivationConfigSchema.parse(raw);
