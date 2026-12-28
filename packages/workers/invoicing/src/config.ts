import { z } from 'zod';

export const InvoicingConfigSchema = z.object({
  businessName: z.string().min(1),
  /** Requisites printed on every document, exactly as the owner wrote them. The agent never invents them. */
  requisites: z.array(z.string().min(2).max(200)).min(1),
  currency: z.string().min(2).max(5).default('USD'),
  /** Prefix of the document number, e.g. INV gives INV-2026-0001. */
  prefix: z.string().regex(/^[A-Z]{2,6}$/).default('INV'),
  defaultDueDays: z.number().int().min(1).max(60).default(5),
  /** Reminders to a client about an unpaid invoice: at most this many, at least this many days apart. */
  maxReminders: z.number().int().min(0).max(3).default(2),
  reminderGapDays: z.number().int().min(1).max(14).default(3),
  /** An invoice above this total is flagged for a second look by the owner. */
  largeTotal: z.number().positive().default(5000),
  language: z.enum(['ru', 'en']).default('ru'),
  ownerChatId: z.number().int(),
  tz: z.string().default('Asia/Almaty'),
  reminderHour: z.number().int().min(0).max(23).default(10),
  reportWeekday: z.number().int().min(0).max(6).default(5),
});
export type InvoicingConfig = z.infer<typeof InvoicingConfigSchema>;
export const parseConfig = (raw: unknown): InvoicingConfig => InvoicingConfigSchema.parse(raw);
