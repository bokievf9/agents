export type ChannelId = 'manual' | 'instagram' | 'whatsapp';
export type SourceId = 'manual' | 'instagram' | 'whatsapp';
export type Intent = 'price' | 'booking' | 'hours' | 'location' | 'order' | 'complaint' | 'stop' | 'other';

/** One incoming direct message. `contact` (handle or phone) is never logged. */
export interface Dm {
  /** Id of the message in the messenger, used for dedup. */
  id: string;
  channel: ChannelId;
  /** Stable id of the conversation (the sender) in that messenger. */
  threadId: string;
  name: string;
  contact: string;
  text: string;
  /** Unix ms. */
  at: number;
}

/** One answer the owner wrote once: the agent only quotes it, it never invents facts, prices or times. */
export interface FaqEntry {
  intent: Intent;
  answer: string;
}

export interface AccessNeeds {
  summary: string;
  needs: string[];
}

/** Where messages come from. Never throws on ordinary failure: `ok: false`. */
export interface DmSource {
  readonly id: SourceId;
  readonly access: AccessNeeds;
  fetch(): Promise<{ ok: true; messages: Dm[] } | { ok: false; error: string }>;
}

/** A way to answer a client. Only called after the owner approves the text. */
export interface ReplyChannel {
  readonly id: ChannelId;
  readonly access: AccessNeeds;
  send(threadId: string, text: string): Promise<{ ok: true } | { ok: false; error: string }>;
}
