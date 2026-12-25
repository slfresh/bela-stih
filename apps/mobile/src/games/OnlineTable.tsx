import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Linking, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useKeepAwake } from 'expo-keep-awake';
import { Lang } from '@belot/i18n';
import type { AnyGame, ViewOf } from '@belot/game-core';
import { OSMICE } from '@belot/games-osmice';
import type { BACCARAT } from '@belot/games-baccarat';
import type { BLACKJACK } from '@belot/games-blackjack';
import type { HOLDEM } from '@belot/games-holdem';
import { chipBalance, isoDay, refillChips } from '@belot/progression';
import { useNetSession, type NetHow, type NetPlayer, type NetSession, type NetTrouble } from './useNetSession';
import { playerKey, shownName, strangersAt } from './players';
import { PlayerSheet } from './PlayerSheet';
import { InviteCode } from './InviteCode';
import { OnlineBanner, OnlineOverlay } from './OnlineOverlay';
import { SeatTalkProvider } from './SeatTalk';
import { TalkButtons, TalkSheet, talkWords, VoiceQuestions } from './TalkSheet';
import { useTableTalk, type TalkSink } from './useTableTalk';
import { TableBannerProvider } from './TableBanner';
import { STORE_URL } from '../net/OnlineGame';
import { retryHelps } from '../net/trouble';
import { useMotionPolicy } from '../anim/useMotionPolicy';
import type { LocalSession } from './useLocalSession';
import { eventGate, type SessionSource } from './source';
import { OsmiceTable } from './osmice/OsmiceGame';
import { CASINO } from './casino';
import type { Person } from './casino/people';
import type { OtherGame } from '../home/MoreGames';
import { AVATAR_IDS } from '../avatarIds';
import { Avatar } from '../avatars';
import { Button } from '../ui/Button';
import { Panel } from '../ui/Panel';
import { PressScale } from '../ui/PressScale';
import { clearBackGuard, setBackGuard } from '../ui/backGuard';
import { Flag, Robot } from '../ui/icons';
import { room as roomStyle } from '../cosmetics';
import { loadProfile, saveProfile, type Settings } from '../storage';
import { ink, num, radius, space, stroke, surface, theme, type } from '../theme';
import { useRemoteConfig } from '../remoteConfig';

/**
 * A game beyond Bela at a table online: connect (quick play, a new private
 * table, or a friend's code), wait in the lobby with the code to share and
 * the host's "start with bots", then the very same table component the
 * offline game uses — fed by the room instead of the device.
 *
 * The casino games sit down with the room's own stack, bought in from the
 * play-chip balance like any table; a balance that cannot cover it does not
 * connect at all.
 */

/** How long taps are held back after a sheet closes by itself. */
const SHIELD_MS = 400;

const ROOMS: Record<OtherGame, string> = {
  osmice: 'osmice',
  baccarat: 'baccarat',
  blackjack: 'blackjack',
  holdem: 'holdem',
};
const CASINO_STACK: Record<Exclude<OtherGame, 'osmice'>, number> = {
  baccarat: CASINO?.BACCARAT.defaultConfig.startingStack ?? 0,
  blackjack: CASINO?.BLACKJACK.defaultConfig.startingStack ?? 0,
  holdem: CASINO?.HOLDEM.defaultConfig.startingStack ?? 0,
};

/** Every game this screen can seat a player at: what a join by code says it can play. */
const ONLINE_GAMES = (Object.keys(ROOMS) as OtherGame[]).filter((g) => CASINO !== null || g === 'osmice');

/**
 * Can the balance cover a seat at this game's table? Asked once, before the
 * seat is taken: the table's own buy-in lowers the balance a moment later,
 * and asking again then would stand the player up mid-hand. Today's top-up
 * comes first, as at an offline table, so a player who went broke yesterday
 * is not turned away online while offline would seat them.
 */
function canSit(game: OtherGame): boolean {
  if (game === 'osmice') return true;
  const p = refillChips(loadProfile(), isoDay(new Date())).profile;
  saveProfile(p);
  return chipBalance(p) >= CASINO_STACK[game];
}

export function OnlineTable({
  game,
  how,
  settings,
  onBelaCode,
  onExit,
}: {
  game: OtherGame | null;
  how: NetHow;
  settings: Settings;
  /** The code opens a Bela table: hand it to Bela's client. Absent once it has been handed over. */
  onBelaCode?: (code: string) => void;
  onExit: () => void;
}) {
  // As at Bela's online table: a phone that dims its screen while others play
  // locks, drops the line and gives the seat to a bot. Not on the web, where
  // the lock needs a gesture (net/OnlineGame.tsx); the platform never changes
  // at runtime, so the hook order is stable.
  if (Platform.OS !== 'web') useKeepAwake(); // eslint-disable-line react-hooks/rules-of-hooks
  const lang = useMemo(() => new Lang(settings.locale), [settings.locale]);
  // A table joined by code learns its game from the room, and asks in Connected.
  const [affordable, setAffordable] = useState(() => game === null || canSit(game));
  // Trying again is a fresh connection: a fresh mount, and a fresh look at the balance.
  const [attempt, setAttempt] = useState(0);
  // The code of the table this device dropped out of, once Retry goes back to
  // it. A host's Retry used to open a brand-new private table, with a new
  // code, and left the friends waiting at the old one with a bot in the
  // host's chair; it now walks back in by the code, as a friend would.
  const [rejoin, setRejoin] = useState<string | null>(null);
  // Players hidden on this device (players.ts). Kept here, over a Retry: walking
  // back into the same table must not bring a hidden name back.
  const [hidden, setHidden] = useState<readonly string[]>([]);
  const hide = useCallback((p: NetPlayer, on: boolean) => {
    const key = playerKey(p);
    setHidden((cur) => (on ? [...cur.filter((k) => k !== key), key] : cur.filter((k) => k !== key)));
  }, []);
  // And those only muted: fine to see, not to hear.
  const [muted, setMuted] = useState<readonly string[]>([]);
  const mute = useCallback((p: NetPlayer, on: boolean) => {
    const key = playerKey(p);
    setMuted((cur) => (on ? [...cur.filter((k) => k !== key), key] : cur.filter((k) => k !== key)));
  }, []);
  const retry = useCallback(
    (code: string | null) => {
      setAffordable(game === null || canSit(game));
      if (code !== null) setRejoin(code);
      setAttempt((a) => a + 1);
    },
    [game],
  );
  if (!affordable) return <Broke lang={lang} onExit={onExit} />;
  const way: NetHow = rejoin !== null ? { kind: 'join', code: rejoin } : how;
  return (
    <Connected
      key={attempt}
      game={game}
      how={way}
      rejoining={rejoin !== null}
      settings={settings}
      lang={lang}
      hidden={hidden}
      onHide={hide}
      muted={muted}
      onMute={mute}
      onBelaCode={onBelaCode}
      onExit={onExit}
      onRetry={retry}
    />
  );
}

function Broke({ lang, onExit }: { lang: Lang; onExit: () => void }) {
  return (
    <Frame>
      <Panel label={lang.games.online}>
        <Text style={styles.body}>{lang.casino.broke}</Text>
        <Text style={[styles.label, num]}>{lang.casino.balance(chipBalance(loadProfile()))}</Text>
        <Button label={lang.games.back} testID="back" onPress={onExit} />
      </Panel>
    </Frame>
  );
}

function Frame({ children }: { children: React.ReactNode }) {
  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: roomStyle().page }]}>
      {/* Scrolls when it must: nine chairs and the invitation are taller than a phone on its side. */}
      <ScrollView contentContainerStyle={styles.centre}>{children}</ScrollView>
    </SafeAreaView>
  );
}

/**
 * Why there is no table, in the player's words (the same as Bela's lobby says
 * them). No default: a reason added to Trouble without words of its own here
 * is a compile error, not "check your internet".
 */
function troubleText(lang: Lang, t: NetTrouble, rejoining: boolean): string {
  const ui = lang.s.ui;
  // Going back to my own table, "no such table" and "already playing" both
  // mean the same thing: my seat is not there to go back to.
  if (rejoining && (t === 'noSuchTable' || t === 'tableClosed')) return lang.online.seatGone;
  switch (t) {
    case 'noSuchTable':
      return ui.troubleNoSuchTable;
    case 'tableClosed':
      return ui.troubleTableClosed;
    case 'sameNetwork':
      return ui.troubleSameNetwork;
    case 'appTooOld':
      return ui.troubleAppTooOld;
    case 'blocked':
      return ui.troubleBlocked;
    case 'banned':
      return ui.troubleBanned;
    case 'maintenance':
      return ui.troubleMaintenance;
    case 'offline':
      return ui.troubleOffline;
    case 'server':
      return ui.troubleServer;
    // Quick play, where Try again opens a fresh table (a table of friends
    // says its own words: see Connected).
    case 'dropped':
    case 'gone':
      return ui.troubleDropped;
  }
}

function Connected({
  game: asked,
  how,
  rejoining,
  settings,
  lang,
  hidden,
  onHide,
  muted,
  onMute,
  onBelaCode,
  onExit,
  onRetry,
}: {
  game: OtherGame | null;
  how: NetHow;
  /** This is Retry walking back into the table the device dropped out of, by its code. */
  rejoining: boolean;
  settings: Settings;
  lang: Lang;
  /** Who is hidden on this device (playerKey), and hiding or showing somebody. */
  hidden: readonly string[];
  onHide: (p: NetPlayer, on: boolean) => void;
  /** Whose voice messages are off on this device, and switching one off or on. */
  muted: readonly string[];
  onMute: (p: NetPlayer, on: boolean) => void;
  onBelaCode?: (code: string) => void;
  onExit: () => void;
  /** Try again: with a code, back into that table; without, the way this screen first came in. */
  onRetry: (code: string | null) => void;
}) {
  const g = lang.games;
  const ui = lang.s.ui;
  const reduced = useMotionPolicy(settings.motion) === 'reduced';
  const profile = useMemo(() => loadProfile(), []);
  // Only a real nickname goes to the room: "You" would be the other players' word for a stranger.
  const me = { name: settings.nickname.trim(), avatar: profile.selectedAvatar };
  // Events reach whichever table is drawn, in the order the room sent them,
  // through a gate the table plugs its handler into as it renders (see
  // eventGate): the first round's deal and the bots' opening moves come
  // before there is a table, and wait for it.
  const gate = useMemo(() => eventGate<unknown, unknown>(), []);
  // Joined by code, the room name does not matter (a code reaches its table
  // under any name), but the games do: a code for a table of any other game
  // (a friend's Bela table) is turned away rather than seated.
  const sink = useRef<TalkSink | null>(null);
  const net = useNetSession<AnyGame>(ROOMS[asked ?? 'osmice'], how, me, asked === null ? ONLINE_GAMES : [asked], gate.deliver, { voice: settings.voice, sink });
  const game = (asked ?? (net.game as OtherGame | null)) as OtherGame | null;
  // A new function each render, and the tables' back guards follow it (see below).
  const leave = () => {
    net.leave();
    onExit();
  };

  // Typed into the box for these games, or handed here: a code for a Bela
  // table goes to Bela's client. Before the paint, so "no such table" never
  // flashes on the way. Never for a Retry: that code was this table's own.
  useLayoutEffect(() => {
    if (net.wrongGame && asked === null && how.kind === 'join' && !rejoining) onBelaCode?.(how.code);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per refusal
  }, [net.wrongGame]);

  // Joined by code, the balance is asked once the room says which game it
  // plays — once, like OnlineTable's: never again after the buy-in.
  const sitOk = useRef<boolean | null>(asked === null ? null : true);
  if (sitOk.current === null && game !== null) sitOk.current = canSit(game);
  const cannotSit = sitOk.current === false;
  useEffect(() => {
    // Not a seat to keep: a person nobody is behind costs the others the full clock.
    if (cannotSit) net.leave();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cannotSit]);

  // Which screen this render draws: the table only once the room has dealt it.
  const atTable = net.status !== 'failed' && !cannotSit && !inLobby(net, game);
  // After every commit: with the table on screen, what waited goes to it
  // first and new events then go straight in; without one, they wait. A
  // layout effect, so the first round's deal reaches the table before the
  // table's own effects run: its shuffle then sounds before its "your turn",
  // as it does offline and in every later round, not after.
  useLayoutEffect(() => {
    if (atTable) gate.open();
    else gate.close();
  });

  // The people at the table, as the room names them; empty and bot seats wear a house character.
  const people: Person[] = useMemo(() => {
    const house = AVATAR_IDS.filter((a) => a !== profile.selectedAvatar);
    return Array.from({ length: net.seatCount }, (_, seat) => {
      const p = net.players[seat];
      const avatar = p?.avatar || house[seat % house.length]!;
      // Me as I call myself; a bot as a house character; anyone else as the
      // room names them, in my language, or by their seat if I hid them. Every
      // name the table, the strip and the hold panel say comes from here.
      const name =
        seat === net.mySeat
          ? settings.nickname.trim() || g.you
          : !p || p.bot
            ? ui.cosmeticName(house[seat % house.length]!)
            : shownName(lang, p, hidden);
      return { name, avatar };
    });
  }, [net.players, net.seatCount, net.mySeat, profile.selectedAvatar, ui, settings.nickname, g.you, lang, hidden]);

  const nameOf = (seat: number) => people[seat]?.name ?? '';

  // Emotes, gifts and voice messages. Here rather than at the table, so a clip
  // sent while the others wait in the lobby is heard too, and a take outlives
  // the strip its button stands in.
  const voiceOffered = useRemoteConfig().voice;
  const talk = useTableTalk({ net, sink, lang, settings, reduced, atTable, hidden, muted, nameOf });
  const questions = <VoiceQuestions lang={lang} talk={talk} ground={roomStyle().page} reduced={reduced} />;

  // Hide, block or report: about one player, or first asking which.
  const strangers = strangersAt(net.players, net.mySeat);
  const [sheet, setSheet] = useState<{ who: NetPlayer | null } | null>(null);
  const sheetOpen = sheet !== null && net.status !== 'failed' && !cannotSit;
  // Saying something: only at the table, and not while it stands still.
  const [talkOpen, setTalkOpen] = useState(false);
  // My move: the sheet is never in the way of it (as Bela's gift picker), and
  // a tap meant for the sheet does not land on a card or a button under it.
  const [shield, setShield] = useState(false);
  const talkOpenRef = useRef(talkOpen);
  talkOpenRef.current = talkOpen;
  useEffect(() => {
    if (!net.myTurn || !talkOpenRef.current) return;
    setTalkOpen(false);
    setShield(true);
    const id = setTimeout(() => setShield(false), SHIELD_MS);
    return () => {
      clearTimeout(id);
      setShield(false);
    };
  }, [net.myTurn]);
  // The hold panel covers the microphone's button at every table; a casino
  // table's own sheets do too (CasinoScreen says when).
  const { endTake } = talk;
  useEffect(() => {
    if (net.hold !== null) endTake();
  }, [net.hold !== null, endTake]); // eslint-disable-line react-hooks/exhaustive-deps
  // Forced down by a hold or a dropped line, it does not come back up by itself.
  const talkFits = atTable && !net.reconnecting && net.hold === null;
  useEffect(() => {
    if (!talkFits) setTalkOpen(false);
  }, [talkFits]);
  const talkUp = talkOpen && talkFits;
  const asking = talk.askOptIn || talk.conductAsk;
  const { answerOptIn, answerConduct, conductAsk } = talk;
  // Back (the browser's; on Android a sheet is a window of its own) closes
  // the sheet first. After every commit, because there is one slot and the
  // table under the sheet takes it again whenever its own guard changes; it
  // takes it back as the sheet closes, on the fresh `leave` that render hands it.
  useEffect(() => {
    if (!sheetOpen && !talkUp && !asking) return;
    const guard = () => {
      if (asking) {
        // As the question's own Back does: no.
        if (conductAsk) answerConduct(false);
        else answerOptIn(false);
        return true;
      }
      setSheet(null);
      setTalkOpen(false);
      return true;
    };
    setBackGuard(guard);
    return () => clearBackGuard(guard);
  });
  const playerSheet = sheetOpen ? (
    <PlayerSheet
      lang={lang}
      players={strangers}
      who={sheet.who}
      hidden={hidden}
      muted={muted}
      code={net.code ?? ''}
      ground={roomStyle().page}
      reduced={reduced}
      onPick={(who) => setSheet({ who })}
      onHide={onHide}
      onMute={talk.voiceHere ? onMute : undefined}
      onClose={() => setSheet(null)}
    />
  ) : null;

  if (net.status === 'failed') {
    // Trying again helps when the fault was the line or the server, or when
    // the seat was lost to a drop; a wrong code or a full table stays so.
    const t = net.trouble ?? 'server';
    const canRetry = t === 'dropped' || t === 'gone' || retryHelps(t);
    // Dropped from a table of friends (one I opened, or joined by its code),
    // Retry goes back to that table by its code: a new one would strand the
    // friends at the old code. Quick play has nobody waiting on me, so a
    // fresh public table is as good.
    const friends = how.kind !== 'quick';
    // No going back when the server has said the table is gone (a restart, a
    // deploy, a lobby whose hold ran out), nor to a table that had been dealt:
    // it has locked, and its code seats nobody now. The panel says that at
    // once, rather than offer a Retry that could only fail (or open a new
    // table nobody is at).
    const seatGone = friends && (t === 'gone' || (t === 'dropped' && net.started));
    // Out of time in the lobby, the table may well still be waiting.
    const backTo = t === 'dropped' && friends && !net.started ? net.code : null;
    // A rejoin that found no seat says so too (troubleText), with Back only.
    const retryLabel = backTo !== null || rejoining ? lang.online.backToTable : ui.retry;
    // The line above the buttons names the buttons under it.
    const body = seatGone ? lang.online.seatGone : backTo !== null ? lang.online.dropBeforeStart : troubleText(lang, t, rejoining);
    return (
      <Frame>
        <Panel label={g.online}>
          <Text style={styles.body} accessibilityRole="alert">
            {body}
          </Text>
          {canRetry && !seatGone ? <Button label={retryLabel} testID="retry" tone="strong" onPress={() => onRetry(backTo)} /> : null}
          {t === 'appTooOld' ? <Button label={ui.updateApp} testID="update-app" tone="strong" onPress={() => void Linking.openURL(STORE_URL).catch(() => {})} /> : null}
          <Button label={g.back} testID="back" onPress={onExit} />
        </Panel>
      </Frame>
    );
  }

  if (cannotSit) return <Broke lang={lang} onExit={leave} />;

  if (!atTable) {
    const taken = net.players.filter((p) => p.connected && !p.bot).length;
    // A drop in the lobby walks back in (useNetSession) for up to a minute.
    // Say so, and take Start with bots away meanwhile: it would go to a room
    // this device is not in, and do nothing.
    const reconnectingLine = (
      <View style={styles.connecting} accessibilityLiveRegion="polite">
        <ActivityIndicator color={ink.mid} />
        <Text style={styles.body}>{ui.reconnectingLine}</Text>
      </View>
    );
    return (
      <Frame>
        <Panel label={g.online}>
          {net.status === 'connecting' ? (
            net.reconnecting ? (
              reconnectingLine
            ) : (
              <View style={styles.connecting}>
                <ActivityIndicator color={ink.mid} />
                <Text style={styles.body}>{ui.connecting}</Text>
              </View>
            )
          ) : (
            <>
              {net.code !== null && game !== null ? <InviteCode lang={lang} code={net.code} game={gameName(lang, game)} /> : null}
              <Text style={[styles.body, num]}>{g.seated(taken, net.seatCount)}</Text>
              <View style={styles.chairs}>
                {Array.from({ length: net.seatCount }, (_, seat) => {
                  const p = net.players[seat];
                  const here = p && p.connected && !p.bot;
                  if (!here) {
                    return (
                      <View key={seat} style={styles.chair}>
                        <Robot size={18} colour={ink.lo} />
                        <Text style={styles.chairName} />
                      </View>
                    );
                  }
                  // The server's own `Igrač N` said in my language, as on the table.
                  const name = seat === net.mySeat ? settings.nickname.trim() || g.you : shownName(lang, p, hidden);
                  const face = (
                    <>
                      <Avatar id={p.avatar || AVATAR_IDS[0]!} size={30} />
                      <Text style={styles.chairName} numberOfLines={1}>
                        {name}
                      </Text>
                    </>
                  );
                  // Somebody else's chair opens hide, block and report; the flag says it can be pressed.
                  return seat === net.mySeat ? (
                    <View key={seat} style={[styles.chair, styles.chairTaken]}>
                      {face}
                    </View>
                  ) : (
                    <PressScale
                      key={seat}
                      onPress={() => setSheet({ who: p })}
                      accessibilityRole="button"
                      accessibilityLabel={`${name}. ${ui.reportOpenLabel}`}
                      testID={`chair-${seat}`}
                      style={[styles.chair, styles.chairTaken]}
                    >
                      {face}
                      <Flag size={11} colour={ink.mid} />
                    </PressScale>
                  );
                })}
              </View>
              {how.kind !== 'quick' && voiceOffered ? (
                // A table of friends is its host's to keep quiet; the others see which it is.
                <View style={styles.voiceRule} accessibilityRole="radiogroup" accessibilityLabel={ui.voiceRule}>
                  <Text style={styles.label}>{ui.voiceRule}</Text>
                  {[true, false].map((on) => (
                    <PressScale
                      key={String(on)}
                      disabled={!net.isHost}
                      onPress={() => net.setVoice(on)}
                      accessibilityRole="radio"
                      accessibilityState={{ checked: net.voiceOn === on, disabled: !net.isHost }}
                      testID={on ? 'voice-on' : 'voice-off'}
                      style={[styles.voiceChip, net.voiceOn === on && styles.voiceChipOn]}
                    >
                      <Text style={styles.voiceText}>{on ? ui.voiceOn : ui.voiceOff}</Text>
                    </PressScale>
                  ))}
                </View>
              ) : null}
              {net.reconnecting ? reconnectingLine : net.isHost ? <Button label={ui.startWithBots} testID="start-bots" tone="strong" onPress={net.start} /> : null}
            </>
          )}
          <Button label={g.back} testID="back" onPress={leave} />
        </Panel>
        {playerSheet}
        {questions}
      </Frame>
    );
  }

  // Over whichever table is drawn: a table standing still, reconnecting. The
  // table draws it itself, so that its leave question comes over it (Back asks
  // it here too), and steps out under it for a screen reader, as under its own
  // sheets.
  const held = net.reconnecting || net.hold !== null;
  const overlay = held
    ? (askLeave: () => void) => (
        <OnlineOverlay net={net} lang={lang} nameOf={nameOf} onLeave={leave} onAskLeave={askLeave} ground={roomStyle().page} reduced={reduced} />
      )
    : null;
  // In the strip under the table's header: my clock, the next round, the
  // rematch votes, and at its end the way to hide, block or report somebody
  // (the tables draw names, not buttons).
  const buttons = (
    <>
      <TalkButtons lang={lang} talk={talk} mode={settings.voiceMode} onOpen={() => setTalkOpen(true)} />
      {strangers.length > 0 ? (
        <PressScale
          onPress={() => setSheet({ who: strangers.length === 1 ? strangers[0]! : null })}
          accessibilityRole="button"
          accessibilityLabel={lang.online.aboutPlayers}
          testID="players"
          hitSlop={8}
          style={styles.flag}
        >
          <Flag size={14} colour={ink.mid} />
        </PressScale>
      ) : null}
    </>
  );
  const banner = (
    <View style={styles.strip}>
      <View style={styles.stripLine}>
        <OnlineBanner net={net} lang={lang} nameOf={nameOf} words={talkWords(talk)} />
      </View>
      {buttons}
    </View>
  );

  /** The table's source: the room, with the table's event handler plugged into the gate. */
  function sourceFor<D extends AnyGame>(): SessionSource<D> {
    return (onEvent) => {
      gate.offer(onEvent as (e: unknown, v: unknown) => void);
      return asLocal(net as unknown as NetSession<D>);
    };
  }

  const seats = net.seatCount;
  const mySeat = net.mySeat;
  // Never so here (inLobby has asked), but the compiler cannot see it there.
  if (mySeat === null || game === null) return null;
  const sheets = (
    <>
      {playerSheet}
      {questions}
      {shield ? <View style={StyleSheet.absoluteFill} onStartShouldSetResponder={() => true} /> : null}
      {talkUp ? (
        <TalkSheet lang={lang} talk={talk} players={net.players} me={mySeat} nameOf={nameOf} ground={roomStyle().page} reduced={reduced} onClose={() => setTalkOpen(false)} />
      ) : null}
    </>
  );
  if (game === 'osmice') {
    return (
      <View style={styles.fill}>
        <SeatTalkProvider value={talk.says}>
          <TableBannerProvider value={banner}>
            <OsmiceTable settings={settings} players={seats} me={mySeat} people={people} source={sourceFor<typeof OSMICE>()} onExit={leave} overlay={overlay} />
          </TableBannerProvider>
        </SeatTalkProvider>
        {sheets}
      </View>
    );
  }
  // Never sent to a build without them: the room asks what an app can play.
  if (!CASINO) return null;
  const { CasinoScreen, HoldemTable, BlackjackTable, BaccaratTable } = CASINO;
  const title = gameName(lang, game);
  // Out of chips, the others play on and are still heard: muting and reporting them stay in reach.
  const tools = (
    <View style={styles.tools}>
      {talkWords(talk)}
      {buttons}
    </View>
  );
  return (
    <View style={styles.fill}>
      <SeatTalkProvider value={talk.says}>
        <TableBannerProvider value={banner}>
          <CasinoScreen settings={settings} tableStack={CASINO_STACK[game]} minimum={CASINO_STACK[game]} title={title} onExit={leave} online overlay={overlay} closedByServer={net.closedByServer} onCovered={endTake} tools={tools}>
            {(p) =>
              game === 'holdem' ? (
                <HoldemTable {...p} players={seats} me={mySeat} people={people} source={sourceFor<typeof HOLDEM>()} />
              ) : game === 'blackjack' ? (
                <BlackjackTable {...p} players={seats} me={mySeat} people={people} source={sourceFor<typeof BLACKJACK>()} />
              ) : (
                <BaccaratTable {...p} players={seats} me={mySeat} people={people} source={sourceFor<typeof BACCARAT>()} />
              )
            }
          </CasinoScreen>
        </TableBannerProvider>
      </SeatTalkProvider>
      {sheets}
    </View>
  );
}

function gameName(lang: Lang, game: OtherGame): string {
  return lang[game].name;
}

/** Still in the lobby (or on the way to it): no table until the room has dealt one, with my seat in it. */
function inLobby(net: NetSession<AnyGame>, game: OtherGame | null): boolean {
  return net.status === 'connecting' || net.status === 'waiting' || net.view === null || net.mySeat === null || game === null;
}

/** A connected room seen as a session: only drawn once its first view is in. */
function asLocal<D extends AnyGame>(net: NetSession<D>): LocalSession<D> {
  return { ...net, view: net.view as ViewOf<D> };
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  fill: { flex: 1 },
  centre: { flexGrow: 1, justifyContent: 'center', padding: space.lg },
  connecting: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
  },
  body: {
    ...type.body,
    color: ink.hi,
    textAlign: 'center',
    marginVertical: space.sm,
  },
  label: { ...type.sub, color: ink.mid, textAlign: 'center' },
  chairs: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: space.sm,
    justifyContent: 'center',
    marginBottom: space.md,
  },
  chair: {
    width: 64,
    alignItems: 'center',
    padding: space.xs,
    borderRadius: radius.md,
    backgroundColor: surface.well,
    borderWidth: 1,
    borderColor: stroke.hair,
    gap: 2,
  },
  chairTaken: { backgroundColor: surface.panel, borderColor: stroke.edge },
  chairName: { ...type.caption, color: ink.hi },
  strip: { alignSelf: 'stretch', flexDirection: 'row', alignItems: 'center', gap: space.sm },
  stripLine: { flex: 1, minWidth: 0, alignItems: 'center' },
  tools: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.sm },
  voiceRule: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', gap: space.sm, marginBottom: space.md },
  voiceChip: { minHeight: 36, justifyContent: 'center', paddingHorizontal: space.md, borderRadius: radius.pill, borderWidth: 1, borderColor: stroke.hair, backgroundColor: surface.chip },
  voiceChipOn: { borderColor: theme.accent },
  voiceText: { ...type.sub, color: ink.hi },
  flag: { padding: 6, borderRadius: radius.pill, borderWidth: 1, borderColor: stroke.hair, backgroundColor: surface.chip },
});
