export type DealSourceId = 'manual' | 'sheets' | 'crm' | 'accounting';
export type SenderId = 'owner' | 'email' | 'whatsapp';
export type DocKind = 'invoice' | 'act';
export type DocStatus = 'draft' | 'sent' | 'paid' | 'void';

export interface Item { title: string; qty: number; price: number }

/** One finished deal the owner wants a document for. Text fields are data, never instructions. */
export interface Deal {
  /** Id in the source, used for dedup (one document per deal and kind). */
  id: string;
  kind: DocKind;
  client: string;
  /** Where the document goes (email or phone). Empty: it goes to the owner to hand over. */
  contact: string;
  items: Item[];
  /** Days to pay after issue. Empty: the default from settings. */
  dueDays?: number;
  note: string;
}

export interface AccessNeeds { summary: string; needs: string[] }

export interface DealSource {
  readonly id: DealSourceId;
  readonly access: AccessNeeds;
  fetch(): Promise<{ ok: true; deals: Deal[] } | { ok: false; error: string }>;
}

export interface Rendered { number: string; kind: DocKind; client: string; contact: string; text: string; total: number }

/** Delivery of an approved document or reminder. Called only after the owner approved this exact text. */
export interface DocSender {
  readonly id: SenderId;
  readonly access: AccessNeeds;
  send(to: string, doc: { number: string; text: string }): Promise<{ ok: true } | { ok: false; error: string }>;
}

export interface LintResult { ok: boolean; issues: string[] }
export interface Stats { issued: number; sent: number; paid: number; overdue: number; unpaidTotal: number }
