import { z } from 'zod';

export const VoiceConfigSchema = z.object({
  businessName: z.string().min(1),
  language: z.enum(['ru', 'en']).default('ru'),
  /** Answers the owner wrote: a call that touches a keyword gets exactly this answer, nothing invented. */
  answers: z.array(z.object({ keywords: z.array(z.string().min(2)).min(1), answer: z.string().min(2).max(400) })).default([]),
  /** Words of a booking request; the agent never offers a time itself, the owner confirms the window. */
  bookingWords: z.array(z.string().min(2)).default(['запис', 'записаться', 'окно', 'приём', 'прием', 'забронир', 'book', 'appointment', 'reserve']),
  /** Emergency, money, complaint and legal words go to the owner at once with no draft. */
  escalateWords: z.array(z.string().min(2)).default(['срочно', 'авария', 'скорая', 'боль', 'жалоб', 'возврат', 'верните', 'деньги', 'компенсац', 'суд', 'urgent', 'emergency', 'refund', 'complaint', 'court']),
  /** A call without a follow-up older than this, inside working hours, is flagged once. */
  slaHours: z.number().int().min(1).max(72).default(2),
  workStart: z.number().int().min(0).max(23).default(9),
  workEnd: z.number().int().min(1).max(24).default(20),
  ownerChatId: z.number().int(),
  tz: z.string().default('Asia/Almaty'),
  reportWeekday: z.number().int().min(0).max(6).default(1),
  reportHour: z.number().int().min(0).max(23).default(10),
});
export type VoiceConfig = z.infer<typeof VoiceConfigSchema>;
export const parseConfig = (raw: unknown): VoiceConfig => VoiceConfigSchema.parse(raw);
