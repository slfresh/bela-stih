import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import { useKeepAwake } from 'expo-keep-awake';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Lang } from '@belot/i18n';
import type { AnyGame } from '@belot/game-core';
import type { SessionSource } from '../source';
import type { Person } from './people';
import { buyIn, cashOut, chipBalance, holdAtTable, isoDay, refillChips } from '@belot/progression';
import { Button } from '../../ui/Button';
import { ConfirmDialog } from '../../ui/ConfirmDialog';
import { Panel } from '../../ui/Panel';
import { clearBackGuard, setBackGuard } from '../../ui/backGuard';
import { useLeaveWarning } from '../../ui/webBack';
import { room } from '../../cosmetics';
import { loadProfile, saveProfile, type Settings } from '../../storage';
import { ink, num, space, surface, theme, type } from '../../theme';
import { TableBanner } from '../TableBanner';

/**
 * The frame every casino table sits in: the buy-in, the cash-out, the
 * play-money note, and leaving.
 *
 * Sitting down takes the table's stack (or what the balance holds, if less)
 * from the player's play chips; standing up — the match over, or leaving it —
 * puts back whatever is in front of them. While they sit, what is in front of
 * them is saved on the profile as the table reports it (`holdAtTable`): a
 * closed or crashed app runs no cash-out, and the next table's top-up
 * (`refillChips`) puts those chips back. Chips bet on a hand in play are given
 * up by leaving, a closed app included; only a table the server itself closed
 * (`closedByServer`) gives them back. A balance that cannot cover the table's
 * minimum gets an honest panel: they top up tomorrow.
 *
 * A fresh table after a match is a fresh seat AND a fresh table: the child is
 * keyed on the seat, so its session, its stack and its "finished" flag all
 * start over instead of showing the last match's end with a new buy-in under it.
 */

/** Who sits where at a casino table, and where its game comes from (on the device, or online). */
export interface TableSeats<D extends AnyGame> {
  players: number;
  /** Where the person sits: 0 on the device, wherever the room put them online. */
  me: number;
  people: Person[];
  source: SessionSource<D>;
}

export interface TableProps {
  /** What the person sat down with. */
  stack: number;
  /**
   * Report the chips in front of the person now, as the table changes: what a
   * cash-out would return. `ifClosed` is what they get should the server close
   * the table now: those and their bets on a hand not yet decided. Left out,
   * it is the same.
   */
  report: (chips: number, ifClosed?: number) => void;
  /** The match is over for the person (the last round, or out of chips): stand up with what they have. */
  finish: (chips: number) => void;
  lang: Lang;
  settings: Settings;
  /** The table's header calls this to leave (asking first while a hand is live). */
  leave: () => void;
  /** Ground colour for sheets and dialogs. */
  ground: string;
}

/** An id for one seat, unlike any other tab's: whose the chips held at a table are (progression's `chips.seat`). */
const newSeatId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

export function CasinoScreen({
  settings,
  tableStack,
  minimum,
  title,
  onExit,
  online = false,
  overlay = null,
  closedByServer,
  onCovered,
  tools = null,
  children,
}: {
  settings: Settings;
  /** What a seat at this table starts with. */
  tableStack: number;
  /** The least a seat needs to play a single round. */
  minimum: number;
  title: string;
  onExit: () => void;
  /** At an online table a fresh match is a fresh room: no "play again" here. */
  online?: boolean;
  /**
   * What lies over the whole table while it stands still online (the hold
   * panel), null otherwise. Drawn here, under the leave question, which it is
   * given the way to ask.
   */
  overlay?: ((askLeave: () => void) => ReactNode) | null;
  /** Whether the server itself has closed this table mid-match (see NetSession). */
  closedByServer?: { readonly current: boolean };
  /** The strip, with the microphone in it, has gone under a sheet, the hold panel or the leave question. */
  onCovered?: () => void;
  /** The strip's own buttons again, for the cash-out sheet that covers them: the table may play on without me. */
  tools?: ReactNode;
  children: (p: TableProps) => ReactNode;
}) {
  // The screen stays on at a table, as at Bela's; not on the web (see OfflineGame).
  // The platform never changes at runtime, so the hook order is stable.
  if (Platform.OS !== 'web') useKeepAwake(); // eslint-disable-line react-hooks/rules-of-hooks
  const lang = useMemo(() => new Lang(settings.locale), [settings.locale]);
  const c = lang.casino;
  const ground = room();
  const [table, setTable] = useState(0);

  // What this table seats the person with: the daily top-up first (idempotent
  // within a day), then the table's stack or what the balance holds.
  const seat = useMemo(() => {
    const p = refillChips(loadProfile(), isoDay(new Date())).profile;
    saveProfile(p);
    const amount = Math.min(tableStack, chipBalance(p));
    return amount < minimum ? null : { stack: amount };
    // A new `table` is a new seat.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [table, tableStack, minimum]);

  // Where this seat stands, one record per seat: what is in front of the
  // person now, whether the buy-in went through, and whether they have stood
  // up. Per seat so a fresh table never inherits the last one's "stood up",
  // and so a report can arrive before the buy-in without being lost: a
  // child's effects run before its parent's, so a table that starts with a
  // blind already posted reports 1490 before this frame's buy-in runs, and
  // only reports again when its chips change. The id is what the profile holds
  // the chips under: once another tab has settled them, this seat is paid nothing.
  const hold = useMemo(() => (seat ? { id: newSeatId(), chips: seat.stack, ifClosed: seat.stack, seated: false, settled: false } : null), [seat]);
  const [finished, setFinished] = useState<number | null>(null);
  const standUp = useCallback(() => {
    if (!hold || hold.settled) return;
    hold.settled = true;
    hold.seated = false;
    // Closed by the server, nobody chose to give up the hand in play.
    saveProfile(cashOut(loadProfile(), closedByServer?.current ? hold.ifClosed : hold.chips, hold.id));
  }, [hold, closedByServer]);
  // The buy-in is an effect and the cash-out is its cleanup, so they always
  // pair up — a remount or a fast refresh never takes chips twice.
  useEffect(() => {
    if (!seat || !hold) return;
    const bought = buyIn(loadProfile(), seat.stack, hold.id);
    // A report that came first is what is in front of the person, not the
    // stack they sat down with: it is what a closed app must give back.
    if (bought) saveProfile(hold.chips === seat.stack ? bought : holdAtTable(bought, hold.chips, hold.id));
    // A buy-in that did not go through has nothing to stand up with: settled
    // from the start, so leaving can never pay out chips that were not taken.
    hold.settled = bought === null;
    hold.seated = bought !== null;
    setFinished(null);
    return standUp;
  }, [seat, hold, standUp]);

  // Stable per seat, so a table's effect on them runs when its chips change,
  // not on every render. Before the buy-in a report is only kept; after the
  // stand-up (a finished table may still report) it is ignored.
  const report = useCallback(
    (chips: number, ifClosed: number = chips) => {
      if (!hold || hold.settled) return;
      hold.ifClosed = ifClosed;
      if (hold.chips === chips) return;
      hold.chips = chips;
      if (hold.seated) saveProfile(holdAtTable(loadProfile(), chips, hold.id));
    },
    [hold],
  );
  const finish = useCallback(
    (chips: number) => {
      if (!hold || hold.settled) return;
      hold.chips = chips;
      hold.ifClosed = chips;
      standUp();
      setFinished(chips);
    },
    [hold, standUp],
  );

  // On the web, closing the tab or reloading mid-match asks first, as at Bela.
  useLeaveWarning(seat !== null && finished === null);

  const [confirmLeave, setConfirmLeave] = useState(false);
  const exit = useCallback(() => {
    standUp();
    onExit();
  }, [standUp, onExit]);
  const leave = useCallback(() => {
    if (finished !== null || !seat) exit();
    else setConfirmLeave(true);
  }, [finished, seat, exit]);
  useEffect(() => {
    const guard = () => {
      if (confirmLeave) setConfirmLeave(false);
      else leave();
      return true;
    };
    setBackGuard(guard);
    return () => clearBackGuard(guard);
  }, [leave, confirmLeave]);

  const covered = finished !== null || overlay !== null || confirmLeave;
  useEffect(() => {
    if (covered) onCovered?.();
  }, [covered, onCovered]);

  if (!seat) {
    return (
      <SafeAreaView style={[styles.safe, { backgroundColor: ground.page }]}>
        <View style={styles.centre}>
          <Panel label={title}>
            <Text style={styles.body} maxFontSizeMultiplier={1.3}>{c.broke}</Text>
            <Text style={[styles.note, num]} maxFontSizeMultiplier={1.3}>{c.balance(chipBalance(loadProfile()))}</Text>
            <Button maxFontSizeMultiplier={1.3} label={lang.games.back} testID="back" onPress={onExit} />
          </Panel>
        </View>
      </SafeAreaView>
    );
  }

  const net = finished === null ? 0 : finished - seat.stack;
  const held = overlay !== null;
  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: ground.page }]}>
      {/* Under a sheet, the hold panel or the leave question the table steps out
          for a screen reader: accessibilityViewIsModal does nothing on Android or the web.
          Never flattened, so flipping aria-hidden cannot re-parent the table. */}
      <View key={table} collapsable={false} style={styles.table} aria-hidden={finished !== null || held || confirmLeave}>
        {children({
          stack: seat.stack,
          report,
          finish,
          lang,
          settings,
          leave,
          ground: ground.page,
        })}
      </View>
      {finished !== null ? (
        // Dimmed like every other sheet, and held to the bottom so the table's
        // last round (the final board, the last coup) still shows above it.
        // The match can end while the leave question is up: then it steps out too.
        <View style={styles.scrim} accessibilityViewIsModal collapsable={false} aria-hidden={held || confirmLeave}>
          <Panel label={title} style={[styles.sheet, { backgroundColor: ground.page }]}>
            <Text style={[styles.title, num]} accessibilityRole="header" maxFontSizeMultiplier={1.3}>{c.cashOut(finished)}</Text>
            <View style={styles.resultRow}>
              <Text style={styles.resultLabel} maxFontSizeMultiplier={1.3}>{c.result}</Text>
              <Text style={[styles.result, num, net > 0 ? styles.win : net < 0 ? styles.lose : null]} maxFontSizeMultiplier={1.3}>{net > 0 ? c.won(net) : net < 0 ? c.lost(-net) : c.even}</Text>
            </View>
            <Text style={[styles.note, num]} maxFontSizeMultiplier={1.3}>{c.balance(chipBalance(loadProfile()))}</Text>
            {tools}
            <View style={styles.buttons}>
              <Button maxFontSizeMultiplier={1.3} label={lang.games.back} testID="back" onPress={onExit} />
              {online ? null : <Button maxFontSizeMultiplier={1.3} label={c.playAgain} testID="play-again" tone="strong" onPress={() => setTable((t) => t + 1)} />}
            </View>
          </Panel>
        </View>
      ) : null}
      {/* The table standing still, over everything but the leave question. */}
      {overlay ? (
        <View collapsable={false} style={StyleSheet.absoluteFill} aria-hidden={confirmLeave}>
          {overlay(leave)}
        </View>
      ) : null}
      {confirmLeave ? (
        <ConfirmDialog
          title={lang.s.ui.leaveConfirm}
          body={c.cashOut(hold?.chips ?? 0)}
          confirmLabel={lang.s.ui.leaveConfirmYes}
          cancelLabel={lang.s.ui.leaveConfirmNo}
          onConfirm={exit}
          onCancel={() => setConfirmLeave(false)}
          ground={ground.page}
        />
      ) : null}
    </SafeAreaView>
  );
}

/** The strip along the top of every casino table: leave, the game, the round, and the play-money note. */
export function CasinoHeader({ lang, title, round, onLeave }: { lang: Lang; title: string; round: string; onLeave: () => void }) {
  return (
    <View>
      <View style={styles.header}>
        <Button maxFontSizeMultiplier={1.3} label={lang.s.ui.leaveTable} testID="leave" compact onPress={onLeave} />
        <Text style={[styles.title, styles.headerTitle]} numberOfLines={1} maxFontSizeMultiplier={1.3}>
          {title}
        </Text>
        <TableBanner inRow />
        <Text style={[styles.round, num]} maxFontSizeMultiplier={1.3}>{round}</Text>
      </View>
      <Text style={styles.playMoney} numberOfLines={2} maxFontSizeMultiplier={1.3}>
        {lang.casino.playMoney}
      </Text>
      <TableBanner />
    </View>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  table: { flex: 1 },
  centre: { flex: 1, justifyContent: 'center', padding: space.lg },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: space.lg, paddingTop: space.sm, gap: space.sm },
  title: { ...type.h3, color: ink.hi, textAlign: 'center' },
  // Between the two it gives way first: the way out and the round stay whole.
  headerTitle: { flexShrink: 1 },
  round: { ...type.sub, color: ink.mid },
  playMoney: { ...type.caption, color: ink.lo, textAlign: 'center', paddingHorizontal: space.lg, marginTop: 2 },
  body: { ...type.body, color: ink.hi, textAlign: 'center', marginVertical: space.sm },
  note: { ...type.sub, color: ink.mid, textAlign: 'center', marginBottom: space.md },
  scrim: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, justifyContent: 'flex-end', padding: space.lg, backgroundColor: surface.scrim },
  sheet: { gap: space.sm, width: '100%', maxWidth: 480, alignSelf: 'center' },
  resultRow: { flexDirection: 'row', justifyContent: 'center', alignItems: 'baseline', gap: space.sm, marginVertical: space.xs },
  resultLabel: { ...type.body, color: ink.mid },
  result: { ...type.h2, color: ink.hi },
  win: { color: theme.okInk },
  lose: { color: theme.dangerInk },
  buttons: { flexDirection: 'row', justifyContent: 'center', gap: space.md },
});
