import { z } from 'zod';

export const SalesConfigSchema = z.object({
  businessName: z.string().min(1),
  /** Printed after amounts, e.g. «сомони», «сум», «₸», «USD». The agent converts nothing. */
  currency: z.string().min(1).max(12).default('USD'),
  /** A drop of revenue against the previous period at or above this percent becomes an alert to the owner. */
  dropAlertPct: z.number().int().min(5).max(90).default(25),
  /** One product or channel with this share of revenue or more is flagged as a dependency. */
  concentrationPct: z.number().int().min(30).max(95).default(60),
  /** Deals open longer than this many days are listed as stuck. */
  stuckDays: z.number().int().min(3).max(180).default(14),
  /** Where the approved team digest goes (a Telegram chat of the sales team). Empty: the digest stays with the owner. */
  teamChatId: z.number().int().optional(),
  language: z.enum(['ru', 'en']).default('ru'),
  ownerChatId: z.number().int(),
  tz: z.string().default('Asia/Almaty'),
  reportHour: z.number().int().min(0).max(23).default(9),
  reportWeekday: z.number().int().min(0).max(6).default(1),
});
export type SalesConfig = z.infer<typeof SalesConfigSchema>;
export const parseConfig = (raw: unknown): SalesConfig => SalesConfigSchema.parse(raw);
