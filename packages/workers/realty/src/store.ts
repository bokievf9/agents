import { migrate, type Db } from '@fir/core';
import type { ChannelId, DealKind, Listing, Wish } from './types.js';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS re_listings (
  id TEXT PRIMARY KEY, kind TEXT NOT NULL, title TEXT NOT NULL, district TEXT NOT NULL, rooms INTEGER NOT NULL,
  price_usd INTEGER NOT NULL, area_m2 REAL, url TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1, added_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS re_wishes (
  external_id TEXT PRIMARY KEY, name TEXT NOT NULL, contact TEXT NOT NULL, channel TEXT NOT NULL, kind TEXT NOT NULL,
  districts TEXT NOT NULL, min_rooms INTEGER NOT NULL, max_rooms INTEGER NOT NULL, max_price_usd INTEGER NOT NULL,
  opted_out INTEGER NOT NULL DEFAULT 0, last_proposed INTEGER, last_sent INTEGER, added_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS re_offers (
  wish_id TEXT NOT NULL, listing_id TEXT NOT NULL, proposed_at INTEGER NOT NULL, sent_at INTEGER,
  PRIMARY KEY (wish_id, listing_id)
);
`;

export interface StoredWish extends Wish {
  lastProposed: number | null;
  lastSent: number | null;
  addedAt: number;
}
interface LRow { id: string; kind: DealKind; title: string; district: string; rooms: number; price_usd: number; area_m2: number | null; url: string; active: number; added_at: number }
interface WRow { external_id: string; name: string; contact: string; channel: ChannelId; kind: DealKind; districts: string; min_rooms: number; max_rooms: number; max_price_usd: number; opted_out: number; last_proposed: number | null; last_sent: number | null; added_at: number }
const toListing = (r: LRow): Listing => ({ id: r.id, kind: r.kind, title: r.title, district: r.district, rooms: r.rooms, priceUsd: r.price_usd, areaM2: r.area_m2, url: r.url, active: !!r.active });
const toWish = (r: WRow): StoredWish => ({
  externalId: r.external_id, name: r.name, contact: r.contact, channel: r.channel, kind: r.kind, districts: JSON.parse(r.districts) as string[],
  minRooms: r.min_rooms, maxRooms: r.max_rooms, maxPriceUsd: r.max_price_usd, optedOut: !!r.opted_out, lastProposed: r.last_proposed, lastSent: r.last_sent, addedAt: r.added_at,
});

export class RealtyStore {
  constructor(private readonly db: Db) {
    migrate(db, SCHEMA);
  }

  listing(id: string): Listing | null {
    const r = this.db.prepare('SELECT * FROM re_listings WHERE id = ?').get(id) as LRow | undefined;
    return r ? toListing(r) : null;
  }
  listings(): Listing[] {
    return (this.db.prepare('SELECT * FROM re_listings ORDER BY added_at, id').all() as LRow[]).map(toListing);
  }
  /** A refresh may deactivate a listing (sold, rented) but a source keeps the first `added_at`. */
  upsertListing(l: Listing, at: number): 'added' | 'updated' {
    const had = this.listing(l.id);
    this.db.prepare(`INSERT INTO re_listings (id, kind, title, district, rooms, price_usd, area_m2, url, active, added_at) VALUES (?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET kind = excluded.kind, title = excluded.title, district = excluded.district, rooms = excluded.rooms,
      price_usd = excluded.price_usd, area_m2 = excluded.area_m2, url = excluded.url, active = excluded.active`)
      .run(l.id, l.kind, l.title, l.district, l.rooms, l.priceUsd, l.areaM2, l.url, l.active ? 1 : 0, at);
    return had ? 'updated' : 'added';
  }
  listingsAddedSince(since: number): number {
    return (this.db.prepare('SELECT COUNT(*) AS n FROM re_listings WHERE added_at >= ?').get(since) as { n: number }).n;
  }

  wish(id: string): StoredWish | null {
    const r = this.db.prepare('SELECT * FROM re_wishes WHERE external_id = ?').get(id) as WRow | undefined;
    return r ? toWish(r) : null;
  }
  wishes(): StoredWish[] {
    return (this.db.prepare('SELECT * FROM re_wishes ORDER BY added_at, name').all() as WRow[]).map(toWish);
  }
  /** A source never lifts an opt-out. */
  upsertWish(w: Wish, at: number): 'added' | 'updated' {
    const had = this.wish(w.externalId);
    this.db.prepare(`INSERT INTO re_wishes (external_id, name, contact, channel, kind, districts, min_rooms, max_rooms, max_price_usd, opted_out, added_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(external_id) DO UPDATE SET name = excluded.name, contact = excluded.contact, channel = excluded.channel, kind = excluded.kind,
      districts = excluded.districts, min_rooms = excluded.min_rooms, max_rooms = excluded.max_rooms, max_price_usd = excluded.max_price_usd,
      opted_out = MAX(opted_out, excluded.opted_out)`)
      .run(w.externalId, w.name, w.contact, w.channel, w.kind, JSON.stringify(w.districts), w.minRooms, w.maxRooms, w.maxPriceUsd, w.optedOut ? 1 : 0, at);
    return had ? 'updated' : 'added';
  }
  optOut(id: string): void {
    this.db.prepare('UPDATE re_wishes SET opted_out = 1 WHERE external_id = ?').run(id);
  }
  markProposed(id: string, at: number): void {
    this.db.prepare('UPDATE re_wishes SET last_proposed = ? WHERE external_id = ?').run(at, id);
  }
  markSent(id: string, at: number): void {
    this.db.prepare('UPDATE re_wishes SET last_sent = ? WHERE external_id = ?').run(at, id);
  }

  offered(wishId: string): Set<string> {
    const rows = this.db.prepare('SELECT listing_id AS l FROM re_offers WHERE wish_id = ?').all(wishId) as { l: string }[];
    return new Set(rows.map((r) => r.l));
  }
  recordOffer(wishId: string, listingId: string, at: number): void {
    this.db.prepare('INSERT OR IGNORE INTO re_offers (wish_id, listing_id, proposed_at) VALUES (?,?,?)').run(wishId, listingId, at);
  }
  markOfferSent(wishId: string, listingIds: string[], at: number): void {
    for (const l of listingIds) this.db.prepare('UPDATE re_offers SET sent_at = ? WHERE wish_id = ? AND listing_id = ?').run(at, wishId, l);
  }
  offersSince(since: number): { proposed: number; sent: number } {
    const r = this.db.prepare('SELECT COUNT(*) AS p, COUNT(sent_at) AS s FROM re_offers WHERE proposed_at >= ?').get(since) as { p: number; s: number };
    return { proposed: r.p, sent: r.s };
  }
}
