export type PortalId = 'manual' | 'zakup-kz' | 'goszakup-uz' | 'tender-kg' | 'zakup-tj';

/** One procurement lot from any portal, already normalised. `externalId` is stable per portal, for dedupe. */
export interface Lot {
  source: PortalId;
  externalId: string;
  title: string;
  /** Customer organisation. */
  buyer: string;
  region: string;
  /** Planned budget in `currency`, null when the portal does not show it. */
  budget: number | null;
  currency: string;
  /** Epoch ms of the application deadline, null when unknown. */
  deadline: number | null;
  description: string;
  /** Epoch ms the lot was published. */
  at: number;
  url?: string;
}

/** What a real adapter needs from the client before it can run (shown in the README and in `/sources`). */
export interface AccessNeeds {
  summary: string;
  needs: string[];
}

/** A portal lots come from. Adapters never throw on ordinary failure: they return `ok: false`. */
export interface LotSource {
  readonly id: PortalId;
  readonly access: AccessNeeds;
  /** Lots published after `sinceMs` (may return older ones, the store dedupes). */
  fetch(sinceMs: number): Promise<{ ok: true; lots: Lot[] } | { ok: false; error: string }>;
}
