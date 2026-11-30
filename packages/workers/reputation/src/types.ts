export type SourceId = 'manual' | '2gis' | 'google' | 'instagram';

/** One review (or comment) from any source, already normalised. `externalId` is stable per source, for dedupe. */
export interface Review {
  source: SourceId;
  externalId: string;
  author: string;
  /** 1..5 stars. Instagram comments have no stars: the adapter sets 0 (unknown) and the agent judges the text. */
  rating: number;
  text: string;
  /** Epoch ms of the review. */
  at: number;
  url?: string;
}

/** What a real adapter needs from the client before it can run (shown in the README and in `/sources`). */
export interface AccessNeeds {
  summary: string;
  /** Concrete items the client or we must provide. */
  needs: string[];
}

/** A place reviews come from. Adapters never throw on ordinary failure: they return `ok: false`. */
export interface ReviewSource {
  readonly id: SourceId;
  readonly access: AccessNeeds;
  /** Reviews newer than `sinceMs` (may return older ones, the store dedupes). */
  fetch(sinceMs: number): Promise<{ ok: true; reviews: Review[] } | { ok: false; error: string }>;
  /** Posts an approved reply under the review. Absent: the owner posts it by hand (the agent sends him the text). */
  postReply?(review: Review, text: string): Promise<{ ok: true } | { ok: false; error: string }>;
}
