import { z } from 'zod';

export const TutorConfigSchema = z.object({
  schoolName: z.string().min(1),
  /** New cards a student meets per day, on top of the ones due for repetition. */
  newPerDay: z.number().int().min(0).max(50).default(5),
  /** Cards in one practice session. */
  sessionSize: z.number().int().min(3).max(60).default(15),
  /** A reminder is proposed only when at least this many cards wait. */
  minDueToRemind: z.number().int().min(1).default(5),
  /** Never remind the same student twice within this many days. */
  cooldownDays: z.number().int().min(1).default(2),
  /** A student with no practice for this many days is listed in the teacher's report. */
  silentAfterDays: z.number().int().min(2).default(7),
  maxPerDay: z.number().int().min(1).max(200).default(30),
  /** Where the student practices, written by the owner: a bot, a link, a lesson time. The agent never invents it. */
  practiceHint: z.string().default(''),
  language: z.enum(['ru', 'en']).default('ru'),
  ownerChatId: z.number().int(),
  tz: z.string().default('Asia/Dushanbe'),
  planHour: z.number().int().min(0).max(23).default(17),
  reportWeekday: z.number().int().min(0).max(6).default(1),
});
export type TutorConfig = z.infer<typeof TutorConfigSchema>;
export const parseConfig = (raw: unknown): TutorConfig => TutorConfigSchema.parse(raw);
