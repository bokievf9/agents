import { z } from 'zod';

export const SupplierSchema = z.object({
  id: z.string().min(1).max(40),
  name: z.string().min(2).max(100),
  /** Days from the order to the goods on the shelf, the owner's number. */
  leadDays: z.number().int().min(0).max(120),
});

export const ItemSchema = z.object({
  sku: z.string().min(1).max(40),
  name: z.string().min(2).max(100),
  supplierId: z.string().min(1),
  /** Goods come in packs: the order is rounded up to this step. */
  packSize: z.number().int().min(1).max(10000).default(1),
  /** Smallest order the supplier accepts. */
  minOrder: z.number().int().min(1).max(100000).default(1),
  /** Ceiling of one order. Code never proposes more, whatever the sales say. */
  maxOrder: z.number().int().min(1).max(100000).default(1000),
});

export const ReorderConfigSchema = z.object({
  shopName: z.string().min(1),
  language: z.enum(['ru', 'en']).default('ru'),
  suppliers: z.array(SupplierSchema).min(1).max(50),
  items: z.array(ItemSchema).min(1).max(500),
  /** Spare days on top of the delivery time: order when the stock covers no more than lead time plus this. */
  bufferDays: z.number().int().min(0).max(60).default(3),
  /** How many days of sales one order should cover after the goods arrive. */
  targetDays: z.number().int().min(1).max(180).default(21),
  /** A refused or ignored request can be proposed again after this many days. */
  reproposeDays: z.number().int().min(1).max(30).default(3),
  /** An open request waiting longer than this, inside working hours, is flagged once. */
  slaHours: z.number().int().min(1).max(168).default(24),
  workStart: z.number().int().min(0).max(23).default(9),
  workEnd: z.number().int().min(1).max(24).default(19),
  ownerChatId: z.number().int(),
  tz: z.string().default('Asia/Almaty'),
  reportWeekday: z.number().int().min(0).max(6).default(1),
  reportHour: z.number().int().min(0).max(23).default(10),
}).refine((c) => c.items.every((i) => c.suppliers.some((s) => s.id === i.supplierId)), { message: 'item has an unknown supplierId' })
  .refine((c) => c.items.every((i) => i.minOrder <= i.maxOrder), { message: 'minOrder must not be above maxOrder' });
export type ReorderConfig = z.infer<typeof ReorderConfigSchema>;
export type Item = z.infer<typeof ItemSchema>;
export type Supplier = z.infer<typeof SupplierSchema>;
export const parseConfig = (raw: unknown): ReorderConfig => ReorderConfigSchema.parse(raw);
