import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import { AccessibilityInfo } from 'react-native';
import type { Seat } from '@belot/engine';
import type { Lang } from '@belot/i18n';
import { canAffordGift, spendOnGift, type GiftId } from '@belot/progression';
import type { AnyGame } from '@belot/game-core';
import { playSfx, setMicDuck } from '../audio';
import { GIFT_COOLDOWN_MS, GIFT_ECHO_WAIT_MS } from '../gifts';
import { pattern } from '../haptics';
import { useRemoteConfig } from '../remoteConfig';
import { acceptConduct, conductAccepted, loadProfile, saveProfile, type Settings } from '../storage';
import { useVoicePlayback } from '../voice/useVoicePlayback';
import { useVoiceRecorder, type Take, type VoiceMic } from '../voice/useVoiceRecorder';
import { useVoiceSendStatus } from '../voice/useVoiceSendStatus';
import { loudnessOf, sendStatusText, sniffMime } from '../voice/voice';
import { playerKey } from './players';
import type { SeatSays, TableSays } from './SeatTalk';
import { giftTargets, parseEmote, parseGift, parseVoice, shownGift, wornAfter, type Worn } from './talk';
import type { NetPlayer, NetSession } from './useNetSession';

/**
 * Emotes, gifts and voice messages at an online table beyond Bela: Bela's own
 * rules (net/useNetGame.ts, net/OnlineGame.tsx) for a table of any size. The
 * room relays all three to every game alike; nothing here touches the game.
 *
 * The same promises as at Bela's table. Nothing of a hidden player is shown,
 * heard or said aloud. A gift is paid in coins, by its sender alone, when the
 * room says it was given, and gives its receiver nothing but a picture. The
 * rules of conduct come before the first clip leaves this device, and at a
 * public table strangers are heard only by a player who has said yes.
 */

/** What the room's connection hands over (useNetSession): the messages as they came, and the socket's comings and goings. */
export interface TalkSink {
  emote(m: unknown): void;
  gift(m: unknown): void;
  voice(m: unknown): void;
  voiceHeard(m: unknown): void;
  /** Every seat as the room has it now. */
  players(p: readonly NetPlayer[]): void;
  /** A connection is up, the first or one after a drop. */
  attached(): void;
  /** It went: what was on its way and unanswered never got there. */
  dropped(): void;
}

/** How long a bubble stays over its player. */
const BUBBLE_MS = 2600;
/** How long the strip says what became of a clip. */
const WORDS_MS = 3000;
/** The room's own gap between one player's emotes (protocol.ts EMOTE_GAP_MS). */
const EMOTE_GAP_MS = 2500;

export function useTableTalk({
  net,
  sink,
  lang,
  settings,
  reduced,
  atTable,
  hidden,
  muted,
  nameOf,
}: {
  net: NetSession<AnyGame>;
  sink: MutableRefObject<TalkSink | null>;
  lang: Lang;
  settings: Settings;
  reduced: boolean;
  /** The table is on screen: in the lobby there is nowhere to draw a wave. */
  atTable: boolean;
  /** Players hidden, and players only muted, on this device (playerKey). */
  hidden: readonly string[];
  muted: readonly string[];
  nameOf: (seat: number) => string;
}) {
  const cfg = useRemoteConfig();
  const ui = lang.s.ui;
  const { players, mySeat: me, seatCount, say } = net;
  const keyAt = (seat: number): string | null => {
    const p = players.find((x) => x.seat === seat);
    return p ? playerKey(p) : null;
  };
  const isHidden = (seat: number) => {
    const key = keyAt(seat);
    return key !== null && seat !== me && hidden.includes(key);
  };
  const isSilent = (seat: number) => {
    const key = keyAt(seat);
    return key !== null && seat !== me && (hidden.includes(key) || muted.includes(key));
  };

  // --- bubbles ---------------------------------------------------------------
  const [bubbles, setBubbles] = useState<Record<number, { kind: 'emote' | 'gift'; id: string; n: number; from: number; by: string | null }>>({});
  const bubbleN = useRef(0);
  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>());
  useEffect(() => {
    const all = timers.current;
    return () => all.forEach(clearTimeout);
  }, []);
  /** `from`: whose doing it is, a gift's giver. */
  const pop = (seat: number, kind: 'emote' | 'gift', id: string, from: number) => {
    const n = ++bubbleN.current;
    // By name too: who leaves takes their name off the seat, and is hidden still.
    const by = keyAt(from);
    setBubbles((cur) => ({ ...cur, [seat]: { kind, id, n, from, by } }));
    const was = timers.current.get(seat);
    if (was) clearTimeout(was);
    timers.current.set(
      seat,
      setTimeout(() => {
        timers.current.delete(seat);
        setBubbles((cur) => {
          const { [seat]: _gone, ...rest } = cur;
          return rest;
        });
      }, BUBBLE_MS),
    );
  };

  // --- emotes ----------------------------------------------------------------
  const emoteReadyAt = useRef(0);
  /** False when it is too soon after the last one (the room would drop it without a word), or the room is gone. */
  const sendEmote = useCallback(
    (id: string): boolean => {
      const now = Date.now();
      if (now < emoteReadyAt.current || !say('emote', { id })) return false;
      emoteReadyAt.current = now + EMOTE_GAP_MS;
      return true;
    },
    [say],
  );

  // --- gifts -----------------------------------------------------------------
  const [worn, setWorn] = useState<Record<number, Worn>>({});
  const [giftReadyAt, setGiftReadyAt] = useState(0);
  // The gift sent and not yet answered: paid for when the room says it was given.
  const unpaid = useRef<{ id: GiftId; n: number; at: number } | null>(null);
  const pay = (id: GiftId, n: number) => saveProfile(spendOnGift(loadProfile(), id, n));
  const sendGift = useCallback(
    (id: GiftId, to: number | 'table'): boolean => {
      const now = Date.now();
      const n = giftTargets(players, me, to).length;
      const waiting = unpaid.current !== null && now - unpaid.current.at < GIFT_ECHO_WAIT_MS;
      if (waiting || now < giftReadyAt || n === 0 || !canAffordGift(loadProfile(), id, n)) return false;
      // A finished table the server has closed still stands on the screen: nothing leaves it, and nothing is owed.
      if (!say('gift', { id, to })) return false;
      unpaid.current = { id, n, at: now };
      setGiftReadyAt(now + GIFT_ECHO_WAIT_MS);
      return true;
    },
    [players, me, giftReadyAt, say],
  );
  // Leaving with a gift on its way: it went out on a live line, so the table
  // has it, and it is paid for. One lost with its connection (dropped) is not.
  useEffect(
    () => () => {
      const u = unpaid.current;
      unpaid.current = null;
      if (u && Date.now() - u.at < GIFT_ECHO_WAIT_MS) pay(u.id, u.n);
    },
    [],
  );

  // --- voice -----------------------------------------------------------------
  const voiceHere = settings.voice && net.voiceOn && cfg.voice;
  const playback = useVoicePlayback(voiceHere, (s) => isSilent(s), `${hidden.join(',')}|${muted.join(',')}`, (id) => say('heard', { id }));
  const sent = useVoiceSendStatus();
  const { started: sentStarted, noted: sentNoted } = sent;
  const [echoing, setEchoing] = useState(false);
  const echoTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (echoTimer.current) clearTimeout(echoTimer.current);
    },
    [],
  );
  const voiceHereRef = useRef(voiceHere);
  voiceHereRef.current = voiceHere;
  const mic = useVoiceRecorder(
    useCallback(
      (take: Take) => {
        // Switched off mid-take, or the line gone: it goes nowhere.
        if (!voiceHereRef.current) return;
        if (say('voice', { mime: take.mime, ms: take.ms, data: take.data, loudness: take.loudness })) sentStarted();
      },
      [say, sentStarted],
    ),
  );
  const { finish: finishTake, note: micNote } = mic;
  // While I speak nobody else's clip starts, and the game's sounds dip. The
  // dip is audio.ts's own state and outlives this screen, so it is let go here.
  useEffect(() => {
    playback.hold(mic.phase === 'recording');
    setMicDuck(mic.phase === 'recording');
    // eslint-disable-next-line react-hooks/exhaustive-deps -- hold is stable
  }, [mic.phase]);
  useEffect(() => () => setMicDuck(false), []);
  // Off, or the table gone from the screen with its button: nothing is left to end the take.
  const canSpeak = voiceHere && atTable;
  useEffect(() => {
    if (!canSpeak) void finishTake(false);
  }, [canSpeak, finishTake]);
  useEffect(() => {
    if (micNote) sentNoted(micNote.why);
  }, [micNote, sentNoted]);
  // Play's rule: the rules of conduct, once, before the first clip ever leaves
  // this device. The press that meets them records nothing.
  const [conductAsk, setConductAsk] = useState(false);
  const endTake = useCallback(() => void finishTake(true), [finishTake]);
  const gatedMic = useMemo<VoiceMic>(
    () => ({
      ...mic,
      start: async () => {
        if (!conductAccepted()) {
          setConductAsk(true);
          return;
        }
        await mic.start();
      },
    }),
    [mic],
  );
  const micWords = sent.status === null ? null : sendStatusText(ui, sent.status, settings.voiceMode, (s) => nameOf(s));
  // Shown for a moment each time they change: they stand where the clock and
  // the countdown do, and a clip may wait most of a minute for its receipt.
  const [wordsUp, setWordsUp] = useState<string | null>(null);
  useEffect(() => {
    setWordsUp(micWords);
    if (micWords === null) return;
    const id = setTimeout(() => setWordsUp(null), WORDS_MS);
    return () => clearTimeout(id);
  }, [micWords]);
  const saidWords = useRef<string | null>(null);
  useEffect(() => {
    if (micWords !== null && micWords !== saidWords.current && sent.status?.kind !== 'sending') AccessibilityInfo.announceForAccessibility(micWords);
    saidWords.current = micWords;
  }, [micWords, sent.status?.kind]);

  // Strangers' clips: asked once per table, and nothing is relayed until a yes.
  const [optIn, setOptIn] = useState<'ask' | 'yes' | 'no'>('ask');
  const optInRef = useRef(optIn);
  optInRef.current = optIn;
  const answerOptIn = useCallback(
    (yes: boolean) => {
      setOptIn(yes ? 'yes' : 'no');
      if (yes) say('voiceIn', { on: true });
    },
    [say],
  );

  // --- what the room says ----------------------------------------------------
  // Written afresh each render, so a message is always judged by the table as
  // it is now: who sits where, who is hidden.
  sink.current = {
    emote(m) {
      const e = parseEmote(m, seatCount);
      if (!e || !atTable || isHidden(e.seat)) return;
      pop(e.seat, 'emote', e.id, e.seat);
      playSfx('pop');
      if (e.seat !== me) AccessibilityInfo.announceForAccessibility(`${nameOf(e.seat)}: ${ui.emoteName(e.id)}`);
    },
    gift(m) {
      const g = parseGift(m, seatCount);
      if (!g) return;
      if (g.from === me && unpaid.current?.id === g.id) {
        // Never for more seats than the price shown was for.
        const n = Math.min(g.to.length, unpaid.current.n);
        unpaid.current = null;
        pay(g.id, n);
        setGiftReadyAt(Date.now() + GIFT_COOLDOWN_MS);
      }
      const by = keyAt(g.from);
      setWorn((cur) => {
        const next = { ...cur };
        // A hidden player's gift takes nobody else's off the seat.
        for (const t of g.to) next[t] = { id: g.id, by, ...(isHidden(g.from) && cur[t] ? { under: cur[t] } : {}) };
        return next;
      });
      if (!atTable || isHidden(g.from)) return;
      for (const t of g.to) pop(t, 'gift', g.id, g.from);
      playSfx('gift');
      if (me !== null && g.to.includes(me)) {
        pattern('giftLand');
        AccessibilityInfo.announceForAccessibility(ui.giftReceived(ui.giftName(g.id), nameOf(g.from)));
      }
    },
    voice(m) {
      const v = parseVoice(m, seatCount, me);
      if (!v) return;
      if ('echo' in v) {
        const { echo } = v;
        if (echoTimer.current) clearTimeout(echoTimer.current);
        setEchoing(true);
        echoTimer.current = setTimeout(() => setEchoing(false), echo.ms);
        sent.echoed({ id: echo.id, ms: echo.ms, to: echo.to as Seat[] | null, noReceipt: echo.noReceipt as Seat[] });
        return;
      }
      const { clip } = v;
      const mime = sniffMime(clip.data);
      if (!mime || isSilent(clip.from)) return;
      playback.hear({ from: clip.from as Seat, id: clip.id, ms: clip.ms, mime, data: clip.data, loudness: loudnessOf(clip.loudness) });
    },
    voiceHeard(m) {
      const h = m as { id?: unknown; by?: unknown } | null | undefined;
      if (typeof h?.id === 'number' && typeof h.by === 'number') sent.heard(h.id, h.by as Seat);
    },
    players(p) {
      setWorn((cur) => wornAfter(p, cur));
    },
    attached() {
      // The seat may be a fresh one to the room: say again that strangers are welcome here.
      if (optInRef.current === 'yes') say('voiceIn', { on: true });
    },
    dropped() {
      if (unpaid.current === null) return;
      // It may have got there after all: the room's own wait counts from it.
      setGiftReadyAt(unpaid.current.at + GIFT_COOLDOWN_MS);
      unpaid.current = null;
    },
  };

  const speaking = playback.speaking as number | null;
  const says: TableSays = {
    lang,
    reduced,
    seats: Array.from({ length: seatCount }, (_, seat): SeatSays => {
      const bubble = bubbles[seat];
      return {
        gift: shownGift(worn[seat], hidden),
        speaking: speaking === seat || (echoing && seat === me),
        // Whoever it is from hidden mid-wave: down at once.
        bubble: bubble && !isHidden(bubble.from) && (bubble.by === null || bubble.from === me || !hidden.includes(bubble.by)) ? bubble : null,
      };
    }),
  };

  return {
    says,
    /** Absent where the server has switched them off. */
    sendEmote: cfg.emotes ? sendEmote : undefined,
    sendGift: cfg.gifts ? sendGift : undefined,
    giftReadyAt,
    mic: canSpeak ? gatedMic : null,
    micWords: canSpeak ? wordsUp : null,
    /** Ends a take because its button is about to be covered: what was said goes out. */
    endTake,
    voiceHere,
    /** A public table's question: hear strangers here? */
    askOptIn: net.voiceOptIn && settings.voice && cfg.voice && optIn === 'ask',
    answerOptIn,
    conductAsk,
    answerConduct: (yes: boolean) => {
      if (yes) acceptConduct();
      setConductAsk(false);
    },
  };
}

export type TableTalk = ReturnType<typeof useTableTalk>;
