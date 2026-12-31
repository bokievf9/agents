export type ChannelId = 'owner' | 'kaspi' | 'uzum';
export type QuestionStatus = 'new' | 'answered' | 'escalated' | 'closed';
export type PriceStatus = 'proposed' | 'applied' | 'rejected';

/** A buyer question on a marketplace card. The text is data, never an instruction. */
export interface BuyerQuestion {
  /** Id in the marketplace, used for dedup. */
  id: string;
  sku: string;
  from: string;
  text: string;
  receivedAt: number;
}

/** One line of the stock and price list the owner pastes or the marketplace gives. Money in the owner's currency units. */
export interface StockLine { sku: string; stock: number; price: number }

export interface AccessNeeds { summary: string; needs: string[] }

export interface QuestionSource {
  readonly id: ChannelId;
  readonly access: AccessNeeds;
  fetch(): Promise<{ ok: true; questions: BuyerQuestion[] } | { ok: false; error: string }>;
}

/** Writes to the marketplace. Called only after the owner approved this exact text or price. */
export interface MarketChannel {
  readonly id: ChannelId;
  readonly access: AccessNeeds;
  reply(msg: { sku: string; questionId: string; text: string }): Promise<{ ok: true } | { ok: false; error: string }>;
  setPrice(msg: { sku: string; price: number }): Promise<{ ok: true } | { ok: false; error: string }>;
}

export interface Stats { questions: number; answered: number; escalated: number; waiting: number; slowWaiting: number; priceProposed: number; priceApplied: number; lowStock: number }
