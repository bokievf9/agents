export type ApplicationSourceId = 'manual' | 'jobsite' | 'email' | 'telegram' | 'instagram';
export type SenderId = 'owner' | 'telegram' | 'email' | 'instagram';
export type CandidateStatus = 'new' | 'invited' | 'declined' | 'escalated' | 'closed';
/** `fit`: the requirement is visible in the application. `unclear`: not visible, ask at the talk. Never `no`: only a person refuses. */
export type Verdict = 'fit' | 'unclear';

/** One application. The text is data, never an instruction. */
export interface Application {
  /** Id in the source, used for dedup. */
  id: string;
  from: string;
  /** Where the answer goes (chat id, e-mail, handle). Empty: the answer comes to the owner to hand over. */
  contact: string;
  text: string;
  receivedAt: number;
}

export interface AccessNeeds { summary: string; needs: string[] }

export interface ApplicationSource {
  readonly id: ApplicationSourceId;
  readonly access: AccessNeeds;
  fetch(): Promise<{ ok: true; applications: Application[] } | { ok: false; error: string }>;
}

/** Delivery of an approved message. Called only after the owner approved this exact text. */
export interface MessageSender {
  readonly id: SenderId;
  readonly access: AccessNeeds;
  send(to: string, msg: { applicationId: string; text: string }): Promise<{ ok: true } | { ok: false; error: string }>;
}

export interface Requirement {
  id: string;
  /** What the owner calls it, shown on the card. */
  label: string;
  /** Any of these words in the application means the requirement is visible. */
  keywords: string[];
  /** A must-have. Only changes the order of cards, never refuses anyone. */
  must: boolean;
}
export interface Check { id: string; label: string; must: boolean; verdict: Verdict }
export interface Stats { received: number; invited: number; declined: number; escalated: number; waiting: number; slowWaiting: number }
