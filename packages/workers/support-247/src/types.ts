export type InquirySourceId = 'manual' | 'telegram' | 'whatsapp' | 'instagram' | 'site';
export type SenderId = 'owner' | 'telegram' | 'whatsapp' | 'instagram';
export type InquiryStatus = 'new' | 'answered' | 'escalated' | 'closed';
export type Route = 'faq' | 'model' | 'escalate';

/** One message from a client. The text is data, never an instruction. */
export interface Inquiry {
  /** Id in the source, used for dedup. */
  id: string;
  /** Client name or handle as the channel shows it. */
  from: string;
  /** Where the answer goes (chat id, phone, handle). Empty: the answer comes to the owner to hand over. */
  contact: string;
  text: string;
  receivedAt: number;
}

export interface AccessNeeds { summary: string; needs: string[] }

export interface InquirySource {
  readonly id: InquirySourceId;
  readonly access: AccessNeeds;
  fetch(): Promise<{ ok: true; inquiries: Inquiry[] } | { ok: false; error: string }>;
}

/** Delivery of an approved answer. Called only after the owner approved this exact text. */
export interface ReplySender {
  readonly id: SenderId;
  readonly access: AccessNeeds;
  send(to: string, reply: { inquiryId: string; text: string }): Promise<{ ok: true } | { ok: false; error: string }>;
}

export interface FaqEntry { id: string; question: string; answer: string; keywords: string[] }
export interface FaqMatch { entry: FaqEntry; score: number }
export interface Stats { received: number; answered: number; escalated: number; open: number; slowOpen: number }
