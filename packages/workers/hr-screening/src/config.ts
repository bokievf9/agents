import { z } from 'zod';

export const RequirementSchema = z.object({
  id: z.string().min(1).max(40),
  label: z.string().min(2).max(80),
  keywords: z.array(z.string().min(2).max(40)).min(1).max(20),
  must: z.boolean().default(false),
});

export const HrConfigSchema = z.object({
  businessName: z.string().min(1),
  vacancy: z.string().min(2).max(80),
  language: z.enum(['ru', 'en']).default('ru'),
  /** Only work requirements written by the owner. Nothing else is checked. */
  requirements: z.array(RequirementSchema).min(1).max(15),
  /** A message that touches one of these words (pay, contract, law) goes to the owner with no draft. */
  escalateWords: z.array(z.string().min(2)).default(['зарплат', 'оплат', 'сколько платите', 'договор', 'контракт', 'трудов', 'суд', 'юрист', 'жалоб', 'salary', 'pay', 'contract', 'lawyer', 'complaint']),
  /** Personal traits the agent never uses. Their presence is counted and ignored, never shown on the card. */
  ignoredTraitWords: z.array(z.string().min(2)).default(['возраст', 'лет', 'замужем', 'женат', 'дети', 'национальность', 'религи', 'беремен', 'age', 'married', 'children', 'religion', 'pregnan']),
  /** One line the owner wants in the invitation: how to come, whom to ask. Empty: none. */
  inviteLine: z.string().default(''),
  /** An application waiting for the owner longer than this many hours inside working hours is flagged once. */
  slaHours: z.number().int().min(1).max(168).default(24),
  workStart: z.number().int().min(0).max(23).default(9),
  workEnd: z.number().int().min(1).max(24).default(19),
  ownerChatId: z.number().int(),
  tz: z.string().default('Asia/Almaty'),
  reportWeekday: z.number().int().min(0).max(6).default(5),
  reportHour: z.number().int().min(0).max(23).default(10),
});
export type HrConfig = z.infer<typeof HrConfigSchema>;
export const parseConfig = (raw: unknown): HrConfig => HrConfigSchema.parse(raw);
