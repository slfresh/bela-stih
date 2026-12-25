import { handValue, type Hand } from '@belot/games-blackjack';
import type { HoldemView } from '@belot/games-holdem';

/**
 * The chips a person has bet on a hand that is not decided yet, beside what is
 * in front of them. A leave gives them up; a table the server itself closed
 * gives them back (CasinoScreen's `closedByServer`). Each comes to 0 in the
 * same move that pays the hand, so they are never counted twice. A hand
 * already lost, by a fold or a bust, has nothing left to decide, and nothing
 * to give back.
 */
export function holdemRiding(p: Pick<HoldemView['players'][number], 'status' | 'committed'>): number {
  return p.status === 'folded' ? 0 : p.committed;
}

export function blackjackRiding(hands: readonly Hand[]): number {
  return hands.reduce((a, h) => a + (h.result === null && handValue(h.cards).total <= 21 ? h.bet : 0), 0);
}
