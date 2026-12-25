import { useMemo, useRef } from 'react';

/**
 * The second tap of a double tap. The game answers a move at once - offline
 * always, online on a good line - and the next decision's buttons come up
 * under the same finger: a double tap on Deal doubled the bet, one on a raise
 * bet again on a flop nobody had read. Nobody decides anything this fast, so
 * a move this soon after the last one is taken for the same tap.
 */
export const SECOND_TAP_MS = 400;

/** Chips in a betting window go as fast as they are tapped: each adds to the bet it was meant for. */
export function isChipTap(phase: string, action: unknown): boolean {
  const kind = (action as { type?: string } | null)?.type;
  return phase === 'BETTING' && (kind === 'BET' || kind === 'CLEAR');
}

export interface SecondTap {
  /** Too soon after the last move to be a new decision (a clock set back never counts as soon). */
  tooSoon(): boolean;
  /** A move was made just now. */
  moved(): void;
}

export function useSecondTap(): SecondTap {
  const at = useRef<number | null>(null);
  return useMemo(
    () => ({
      tooSoon: () => {
        const since = at.current === null ? null : Date.now() - at.current;
        return since !== null && since >= 0 && since < SECOND_TAP_MS;
      },
      moved: () => {
        at.current = Date.now();
      },
    }),
    [],
  );
}
