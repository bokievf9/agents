export type ChannelId = 'manual' | 'telegram' | 'whatsapp' | 'sms';
export type CrmId = 'manual' | 'yclients' | 'amocrm' | 'clinic-mis';

/** One client of the business, normalised from any CRM or a file. `externalId` is stable per source, for dedupe. */
export interface Client {
  externalId: string;
  name: string;
  /** Phone, Telegram username or whatever the channel needs. Never logged. */
  contact: string;
  /** Where the reminder goes. */
  channel: ChannelId;
  /** Epoch ms of the last visit, null when never visited. */
  lastVisit: number | null;
  /** Last service or visit reason, in the business's words. */
  service: string;
  visits: number;
  /** The client asked not to be written to. Such a client is never reminded. */
  optedOut: boolean;
}

/** What a real adapter needs from the client before it can run (shown in the README). */
export interface AccessNeeds {
  summary: string;
  needs: string[];
}

/** A CRM or file the client list comes from. Adapters never throw on ordinary failure: they return `ok: false`. */
export interface ClientSource {
  readonly id: CrmId;
  readonly access: AccessNeeds;
  fetch(): Promise<{ ok: true; clients: Client[] } | { ok: false; error: string }>;
}

/** A way to reach a client. Only called after the owner approves the text. */
export interface ClientChannel {
  readonly id: ChannelId;
  readonly access: AccessNeeds;
  send(contact: string, text: string): Promise<{ ok: true } | { ok: false; error: string }>;
}
