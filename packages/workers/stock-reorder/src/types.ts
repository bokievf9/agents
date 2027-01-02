export type SourceId = 'owner' | 'moysklad' | 'onec';
export type SupplierChannelId = 'owner' | 'whatsapp' | 'email';
export type OrderStatus = 'proposed' | 'sent' | 'rejected';

/** One line of the stock list: current stock and what was sold in the last week (the owner's numbers). */
export interface StockLine { sku: string; stock: number; soldPerWeek: number }

export interface AccessNeeds { summary: string; needs: string[] }

export interface StockSource {
  readonly id: SourceId;
  readonly access: AccessNeeds;
  fetch(): Promise<{ ok: true; lines: StockLine[] } | { ok: false; error: string }>;
}

/** Sends an approved order text to a supplier. Called only after the owner approved this exact text. */
export interface SupplierChannel {
  readonly id: SupplierChannelId;
  readonly access: AccessNeeds;
  send(msg: { supplierId: string; text: string }): Promise<{ ok: true } | { ok: false; error: string }>;
}

export interface OrderLine { sku: string; name: string; qty: number }

export interface Stats { tracked: number; lowCover: number; proposed: number; sent: number; rejected: number; waiting: number }
