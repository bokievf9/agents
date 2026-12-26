export type SourceId = 'manual' | '2gis' | 'instagram' | 'gmaps';
export type ContactChannel = 'telegram' | 'instagram' | 'whatsapp' | 'email' | 'phone' | 'other';
export type CandStatus = 'new' | 'listed' | 'sent' | 'replied' | 'optout' | 'excluded' | 'skipped';

/** One business found in a public directory. Only what the directory shows publicly: no private data. */
export interface Candidate {
  /** Id in the source, used for dedup. */
  id: string;
  name: string;
  /** Category as the directory shows it, e.g. «Салон красоты». */
  category: string;
  city: string;
  channel: ContactChannel;
  /** Public contact: a handle, a link, a phone or an email shown by the business itself. */
  contact: string;
  note: string;
}

export interface AccessNeeds {
  summary: string;
  needs: string[];
}

/** Where candidates come from. Never throws on ordinary failure: `ok: false`. */
export interface CandidateSource {
  readonly id: SourceId;
  readonly access: AccessNeeds;
  fetch(): Promise<{ ok: true; candidates: Candidate[] } | { ok: false; error: string }>;
}

/** Delivery of an approved first message. Called only after the owner approved this exact text. */
export interface OutreachChannel {
  readonly id: ContactChannel | 'owner';
  readonly access: AccessNeeds;
  send(contact: string, text: string): Promise<{ ok: true } | { ok: false; error: string }>;
}

export interface Scored { score: number; excluded: boolean; reasons: string[] }
export interface Stats { found: number; listed: number; sent: number; replied: number; optout: number; excluded: number }
