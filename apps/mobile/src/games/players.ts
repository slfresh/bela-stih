import type { Seat } from '@belot/engine';
import type { Lang } from '@belot/i18n';
import { seatName } from '../net/seatName';
import type { NetPlayer } from './useNetSession';

/**
 * The other people at an online table of a game beyond Bela, for hiding,
 * blocking and reporting them. No React Native here, so the tests load it
 * under node.
 */

/**
 * Who a hidden player is. By installation where the room gives one, so hiding
 * stays with the person: in the lobby one can leave and another take the chair.
 */
export function playerKey(p: NetPlayer): string {
  return p.installId ?? `${p.seat}:${p.name}`;
}

/** The people here besides me, a dropped one included (their seat is still theirs); never a bot or an empty chair. */
export function strangersAt(players: readonly NetPlayer[], mySeat: number | null): NetPlayer[] {
  return players.filter((p) => p.seat !== mySeat && (p.installId !== undefined || (p.connected && !p.bot)));
}

/** A person's name as this device shows it: a hidden one by their seat, never their name. */
export function shownName(lang: Lang, p: NetPlayer, hidden: readonly string[]): string {
  return hidden.includes(playerKey(p)) ? lang.s.ui.playerN(p.seat + 1) : seatName(lang, { seat: p.seat as Seat, name: p.name });
}
