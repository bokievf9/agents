export type SourceId = 'manual' | 'sheets' | 'bitrix24' | 'amocrm';
export type SaleStatus = 'won' | 'lost' | 'open';

/** One deal from the client's sales table or CRM. Customer names and contacts are not part of it: the agent needs numbers only. */
export interface Sale {
  /** Id of the deal in the source, used for dedup (a deal that changes status is updated, not counted twice). */
  id: string;
  /** Unix ms of the deal date (closing date for won and lost, creation date for open). */
  at: number;
  /** Whole currency units. */
  amount: number;
  product: string;
  manager: string;
  /** Where the customer came from: instagram, referral, walk-in... Free text from the table, may be empty. */
  channel: string;
  status: SaleStatus;
}

export interface AccessNeeds {
  summary: string;
  needs: string[];
}

/** Where deals come from. Never throws on ordinary failure: `ok: false`. */
export interface SalesSource {
  readonly id: SourceId;
  readonly access: AccessNeeds;
  fetch(): Promise<{ ok: true; sales: Sale[] } | { ok: false; error: string }>;
}

/** A way to deliver the approved digest to the sales team. Only called after the owner approves the text. */
export interface TeamChannel {
  readonly id: 'owner' | 'team';
  readonly access: AccessNeeds;
  send(text: string): Promise<{ ok: true } | { ok: false; error: string }>;
}

export interface Totals { revenue: number; deals: number; lost: number; open: number; avgCheck: number; winRate: number | null }
export interface Ranked { name: string; revenue: number; deals: number }
export interface PeriodReport {
  current: Totals;
  previous: Totals;
  /** Change of revenue in percent against the previous period, null when the previous period had none. */
  revenueChangePct: number | null;
  products: Ranked[];
  managers: Ranked[];
  channels: Ranked[];
  /** Share of revenue of the single biggest product, percent, null with no revenue. */
  topProductShare: number | null;
  flags: string[];
}
