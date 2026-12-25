import { isGiftId, type GiftId } from '@belot/progression';
import { EMOTE_IDS } from '../emotes';

/**
 * Emotes, gifts and voice at an online table beyond Bela, the pure part: what
 * the room's messages look like, checked against a table of any size, and
 * which gift each seat wears. Bela's own rules (gifts.ts, table/useGifts.ts)
 * are written for four pucks; these tables seat two to nine. No React Native
 * here, so the tests load it under node.
 */

/** Who can be given something, as the room tells it (useNetSession's NetPlayer). */
export interface Receiver {
  seat: number;
  seesGifts?: boolean;
}

const isSeat = (v: unknown, seats: number): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) < seats;

/** An emote this app can draw, or null: a newer app's is ignored rather than drawn as nothing. */
export function parseEmote(m: unknown, seats: number): { seat: number; id: string } | null {
  const e = m as { seat?: unknown; id?: unknown } | null | undefined;
  if (!e || !isSeat(e.seat, seats) || typeof e.id !== 'string' || !EMOTE_IDS.includes(e.id)) return null;
  return { seat: e.seat, id: e.id };
}

/** A gift this app knows, to somebody else at this table; anything else is ignored, and never charged for. */
export function parseGift(m: unknown, seats: number): { from: number; to: number[]; id: GiftId } | null {
  const g = m as { from?: unknown; to?: unknown; id?: unknown } | null | undefined;
  if (!g || !isSeat(g.from, seats) || !isGiftId(g.id) || !Array.isArray(g.to) || g.to.length === 0) return null;
  const to = g.to as unknown[];
  if (!to.every((s): s is number => isSeat(s, seats)) || to.includes(g.from) || new Set(to).size !== to.length) return null;
  return { from: g.from, to, id: g.id };
}

/** The room's word that it took my clip (no audio in it): whom it went to, and which of them cannot confirm. */
export interface Echo {
  id: number;
  ms: number;
  to: number[] | null;
  noReceipt: number[];
}

/** A clip somebody else sent, its audio not yet looked at. */
export interface Clip {
  from: number;
  id: number;
  ms: number;
  data: Uint8Array;
  loudness: unknown;
}

/** A voice message: my own echo, somebody's clip, or nothing this app can use. */
export function parseVoice(m: unknown, seats: number, me: number | null): { echo: Echo } | { clip: Clip } | null {
  const v = m as { from?: unknown; id?: unknown; ms?: unknown; data?: unknown; to?: unknown; noReceipt?: unknown; loudness?: unknown } | null | undefined;
  if (!v || !isSeat(v.from, seats) || typeof v.ms !== 'number' || !Number.isFinite(v.ms) || v.ms < 0) return null;
  const id = typeof v.id === 'number' ? v.id : null;
  const seatsIn = (x: unknown): number[] => (Array.isArray(x) ? x.filter((s): s is number => isSeat(s, seats)) : []);
  if (v.data === undefined) {
    if (v.from !== me) return null;
    return { echo: { id: id ?? -1, ms: v.ms, to: Array.isArray(v.to) ? seatsIn(v.to) : null, noReceipt: seatsIn(v.noReceipt) } };
  }
  if (v.from === me) return null;
  const data = v.data instanceof Uint8Array ? v.data : v.data instanceof ArrayBuffer ? new Uint8Array(v.data) : null;
  return data ? { clip: { from: v.from, id: id ?? 0, ms: v.ms, data, loudness: v.loudness } } : null;
}

/**
 * The seats a gift would reach: one other, or everyone else, and only those
 * whose apps draw gifts. The same count the room's echo carries, so the price
 * shown is the price paid.
 */
export function giftTargets(players: readonly Receiver[], me: number | null, to: number | 'table'): number[] {
  if (me === null) return [];
  return players.filter((p) => p.seat !== me && p.seesGifts === true && (to === 'table' || p.seat === to)).map((p) => p.seat);
}

/** The gift a seat wears, and who gave it where this app saw it given (players.ts playerKey). */
export interface Worn {
  id: GiftId;
  by: string | null;
  /** What the seat wore when a hidden player's gift came: that stays to be seen. */
  under?: Worn;
}

/**
 * What the seats wear once the room has said its record. The room knows the
 * gift but not the giver, so a gift seen given keeps its giver for as long as
 * the record agrees; a record that has moved on (a newer gift this app missed,
 * or a new person in the chair) has the last word.
 */
export function wornAfter(record: readonly { seat: number; gift?: string }[], worn: Readonly<Record<number, Worn>>): Record<number, Worn> {
  const next: Record<number, Worn> = {};
  for (const { seat, gift } of record) {
    if (gift === undefined || !isGiftId(gift)) continue;
    const had = worn[seat];
    next[seat] = had && had.id === gift ? had : { id: gift, by: null };
  }
  return next;
}

/** What to draw on a seat: nothing from a player hidden on this device, and their gift again once they are shown. */
export function shownGift(worn: Worn | undefined, hidden: readonly string[]): GiftId | null {
  if (!worn) return null;
  return worn.by === null || !hidden.includes(worn.by) ? worn.id : shownGift(worn.under, hidden);
}
