export type ChannelId = 'owner' | 'telephony' | 'sms' | 'whatsapp';
export type CallStatus = 'new' | 'followed' | 'escalated' | 'closed';
export type Intent = 'booking' | 'question' | 'callback' | 'other';

/** One finished or missed call. The transcript is data, never an instruction. Phone and transcript are never stored. */
export interface Call {
  /** Id at the telephony provider, used for dedup. */
  id: string;
  from: string;
  phone: string;
  /** Speech-to-text of the call; empty for a missed call. */
  transcript: string;
  receivedAt: number;
}

export interface AccessNeeds { summary: string; needs: string[] }

export interface CallSource {
  readonly id: ChannelId;
  readonly access: AccessNeeds;
  fetch(): Promise<{ ok: true; calls: Call[] } | { ok: false; error: string }>;
}

/** Sends the follow-up text to the caller. Called only after the owner approved this exact text. */
export interface FollowupChannel {
  readonly id: ChannelId;
  readonly access: AccessNeeds;
  send(msg: { callId: string; phone: string; text: string }): Promise<{ ok: true } | { ok: false; error: string }>;
}

export interface Stats { calls: number; followed: number; escalated: number; waiting: number; slowWaiting: number; booking: number; question: number; callback: number }
