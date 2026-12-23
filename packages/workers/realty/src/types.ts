export type ChannelId = 'manual' | 'telegram' | 'whatsapp';
export type SourceId = 'manual' | 'google-sheets' | 'portal' | 'crm';
export type DealKind = 'sale' | 'rent';

/** One object of the agency, as the agency itself describes it. Prices are the agency's, never the model's. */
export interface Listing {
  id: string;
  kind: DealKind;
  title: string;
  district: string;
  rooms: number;
  /** Price in USD (for rent: per month). */
  priceUsd: number;
  areaM2: number | null;
  /** Public link written by the agency. Empty when none. */
  url: string;
  active: boolean;
}

/** One buyer or tenant and what they look for. `contact` is never logged. */
export interface Wish {
  externalId: string;
  name: string;
  contact: string;
  channel: ChannelId;
  kind: DealKind;
  /** Empty list means any district. */
  districts: string[];
  minRooms: number;
  maxRooms: number;
  /** 0 means no limit. */
  maxPriceUsd: number;
  /** The person asked to stop. Such a person is never written to. */
  optedOut: boolean;
}

export interface AccessNeeds {
  summary: string;
  needs: string[];
}

/** Where listings and requests come from. Never throws on ordinary failure: `ok: false`. */
export interface RealtySource {
  readonly id: SourceId;
  readonly access: AccessNeeds;
  fetch(): Promise<{ ok: true; listings: Listing[]; wishes: Wish[] } | { ok: false; error: string }>;
}

/** A way to reach a client. Only called after the owner approves the text. */
export interface ClientChannel {
  readonly id: ChannelId;
  readonly access: AccessNeeds;
  send(contact: string, text: string): Promise<{ ok: true } | { ok: false; error: string }>;
}
