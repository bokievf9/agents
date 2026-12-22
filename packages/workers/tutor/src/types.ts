export type ChannelId = 'manual' | 'telegram' | 'whatsapp';
export type ContentId = 'manual' | 'google-sheets' | 'lms';

/** One study card: a question and its answer, in the course owner's words. */
export interface Card {
  id: string;
  /** Topic or lesson the card belongs to (a free label). */
  deck: string;
  front: string;
  back: string;
}

/** One student of the school. `contact` is never logged. */
export interface Student {
  externalId: string;
  name: string;
  contact: string;
  channel: ChannelId;
  /** The student (or a parent) asked to stop. Such a student is never written to. */
  optedOut: boolean;
}

export interface AccessNeeds {
  summary: string;
  needs: string[];
}

/** Where the cards and students come from. Never throws on ordinary failure: `ok: false`. */
export interface ContentSource {
  readonly id: ContentId;
  readonly access: AccessNeeds;
  fetch(): Promise<{ ok: true; cards: Card[]; students: Student[] } | { ok: false; error: string }>;
}

/** A way to reach a student. Only called after the owner approves the text. */
export interface StudentChannel {
  readonly id: ChannelId;
  readonly access: AccessNeeds;
  send(contact: string, text: string): Promise<{ ok: true } | { ok: false; error: string }>;
}
