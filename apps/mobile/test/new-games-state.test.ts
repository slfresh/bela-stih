import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Session } from '@belot/game-core';
import { BLACKJACK } from '@belot/games-blackjack';
import { HOLDEM } from '@belot/games-holdem';
import { OSMICE } from '@belot/games-osmice';
import { chipBalance, chipsAtTable, emptyProfile, holdAtTable, isoDay, refillChips, type PlayerProfile } from '@belot/progression';

/**
 * The games beyond Bela, run rather than read: one tap plays one decision
 * online, the leave question lies over a table standing still, and the chips
 * of a casino seat come back once, whoever closed the table.
 *
 * The real hook and the real screens, on the small stand-in for React's hooks
 * that phase-b.test.ts uses, with a room that is a list of what was sent.
 */

const rt = vi.hoisted(() => {
  type Fn = () => (() => void) | void;
  type Effect = { deps: unknown[] | undefined; cleanup?: (() => void) | void };
  const state = { slots: [] as unknown[], i: 0, queued: [] as Array<{ k: number; fn: Fn; deps: unknown[] | undefined }> };
  const same = (a: unknown[] | undefined, b: unknown[] | undefined) => !!a && !!b && a.length === b.length && a.every((x, j) => Object.is(x, b[j]));
  const useMemo = (fn: () => unknown, deps: unknown[]) => {
    const k = state.i++;
    const prev = state.slots[k] as { value: unknown; deps: unknown[] } | undefined;
    if (prev && same(prev.deps, deps)) return prev.value;
    const value = fn();
    state.slots[k] = { value, deps };
    return value;
  };
  const useEffect = (fn: Fn, deps?: unknown[]) => {
    const k = state.i++;
    const prev = state.slots[k] as Effect | undefined;
    if (prev && same(prev.deps, deps)) return;
    state.queued.push({ k, fn, deps });
  };
  const react = {
    useRef: (v: unknown) => {
      const k = state.i++;
      if (!(k in state.slots)) state.slots[k] = { current: v };
      return state.slots[k];
    },
    useState: (v: unknown) => {
      const k = state.i++;
      if (!(k in state.slots)) state.slots[k] = { v: typeof v === 'function' ? (v as () => unknown)() : v };
      const box = state.slots[k] as { v: unknown };
      return [box.v, (f: unknown) => (box.v = typeof f === 'function' ? (f as (x: unknown) => unknown)(box.v) : f)];
    },
    useMemo,
    useCallback: (fn: unknown, deps: unknown[]) => useMemo(() => fn, deps),
    useEffect,
    useLayoutEffect: useEffect,
  };
  /** One render: the hooks, then the effects whose deps changed (cleanups first). */
  function render<T>(hook: () => T): T {
    state.i = 0;
    state.queued = [];
    const out = hook();
    for (const q of state.queued) (state.slots[q.k] as Effect | undefined)?.cleanup?.();
    for (const q of state.queued) state.slots[q.k] = { deps: q.deps, cleanup: q.fn() };
    return out;
  }
  /** The screen goes: every effect's cleanup, in order. */
  function unmount() {
    const slots = state.slots;
    state.slots = [];
    state.i = 0;
    for (const s of slots) (s as Effect | null)?.cleanup?.();
  }
  return { react, render, unmount };
});

/** The one profile every tab of a browser shares, and the room the last join opened. */
const world = vi.hoisted(() => ({ profile: null as unknown, rooms: [] as unknown[], reconnect: null as null | (() => Promise<unknown>), warn: [] as boolean[], said: [] as string[], heard: [] as unknown[] }));

vi.mock('react', () => rt.react);
vi.mock('react-native', () => ({
  Platform: { OS: 'web' },
  StyleSheet: { create: (x: unknown) => x, absoluteFill: 'absoluteFill' },
  View: 'View',
  Text: 'Text',
  ScrollView: 'ScrollView',
  Pressable: 'Pressable',
  AppState: { addEventListener: () => ({ remove: () => {} }) },
  AccessibilityInfo: { announceForAccessibility: (s: string) => void world.said.push(s) },
  useWindowDimensions: () => ({ width: 390, height: 844 }),
}));
vi.mock('react-native-reanimated', () => ({ default: { View: 'Animated.View' }, FadeIn: { duration: () => 0 }, FadeInDown: { duration: () => 0 } }));
vi.mock('react-native-safe-area-context', () => ({ SafeAreaView: 'SafeAreaView' }));
vi.mock('expo-keep-awake', () => ({ useKeepAwake: () => {} }));
vi.mock('colyseus.js', () => ({
  Client: class {
    joinOrCreate = async () => world.rooms[world.rooms.length - 1];
    reconnect = () => world.reconnect!();
  },
}));
vi.mock('../src/net/polyfills', () => ({}));
vi.mock('../src/net/useNetGame', () => ({ SERVER_URL: 'ws://nowhere.test' }));
vi.mock('../src/screens/common', () => ({ APP_VERSION: '1.7.0' }));
vi.mock('../src/storage', () => ({ loadProfile: () => world.profile, saveProfile: (p: unknown) => (world.profile = p), installId: () => 'a'.repeat(32), loadBlocked: () => [], conductAccepted: () => false, acceptConduct: () => {} }));
vi.mock('../src/cosmetics', () => ({ room: () => ({ page: '#000' }) }));
vi.mock('../src/ui/Button', () => ({ Button: 'Button' }));
vi.mock('../src/ui/Panel', () => ({ Panel: 'Panel' }));
vi.mock('../src/ui/PressScale', () => ({ PressScale: 'PressScale' }));
vi.mock('../src/ui/ConfirmDialog', () => ({ ConfirmDialog: 'ConfirmDialog' }));
vi.mock('../src/ui/icons', () => ({ Coin: 'Coin', Star: 'Star' }));
vi.mock('../src/ui/webBack', () => ({ useLeaveWarning: (active: boolean) => void world.warn.push(active) }));
vi.mock('../src/games/TableBanner', () => ({ TableBanner: 'TableBanner' }));
vi.mock('../src/games/SeatTalk', () => ({ SeatFace: 'SeatFace', SeatBubble: 'SeatBubble', useGiftSaid: () => () => null, useTalkingSeat: () => null }));
vi.mock('../src/games/osmice/OsmiceCard', () => ({ OsmiceCard: 'OsmiceCard', OSMICE_INK: {} }));
vi.mock('../src/avatars', () => ({ Avatar: 'Avatar' }));
vi.mock('../src/audio', () => ({ playSfx: () => {}, setMicDuck: () => {} }));
vi.mock('../src/remoteConfig', () => ({ useRemoteConfig: () => ({ emotes: true, gifts: true, voice: true, strangerClips: true }) }));
// The voice hooks are Bela's own, tested with it: here, only what is handed to them.
vi.mock('../src/voice/useVoicePlayback', () => ({ useVoicePlayback: () => ({ hear: (c: unknown) => void world.heard.push(c), speaking: null, hold: () => {} }) }));
vi.mock('../src/voice/useVoiceRecorder', () => ({ useVoiceRecorder: () => ({ phase: 'idle', startedAt: 0, note: null, start: async () => void world.heard.push('mic'), finish: async () => {} }) }));
vi.mock('../src/voice/useVoiceSendStatus', () => ({ useVoiceSendStatus: () => ({ status: null, started: () => {}, echoed: () => {}, heard: () => {}, noted: () => {} }) }));
vi.mock('../src/haptics', () => ({ buzz: () => {}, pattern: () => {} }));
vi.mock('../src/anim/useMotionPolicy', () => ({ useMotionPolicy: () => 'reduced' }));

import { useNetSession, type NetSession } from '../src/games/useNetSession';
import { useLocalSession } from '../src/games/useLocalSession';
import { useTableTalk, type TalkSink } from '../src/games/useTableTalk';
import { Lang } from '@belot/i18n';
import { SECOND_TAP_MS } from '../src/games/secondTap';
import { CasinoScreen, type TableProps } from '../src/games/casino/CasinoScreen';
import { OsmiceTable } from '../src/games/osmice/OsmiceGame';
import { blackjackRiding, holdemRiding } from '../src/games/casino/riding';
import { runBackGuard } from '../src/ui/backGuard';
import type { Settings } from '../src/storage';

const src = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8').replace(/\r\n/g, '\n');
const settings = { locale: 'en', nickname: '', motion: 'reduced' } as unknown as Settings;
const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

beforeEach(() => {
  world.profile = refillChips(emptyProfile(), isoDay(new Date())).profile;
  world.rooms = [];
  world.reconnect = null;
  world.warn = [];
  world.said = [];
  world.heard = [];
});
afterEach(() => {
  rt.unmount();
  vi.useRealTimers();
});

/** A room as the client library shows it: what was sent, and the way to say something back. */
function fakeRoom() {
  const on: Record<string, (m: unknown) => void> = {};
  let left: (code: number) => void = () => {};
  return {
    roomId: 'K7M2Q',
    reconnectionToken: 'token',
    sent: [] as unknown[],
    onMessage: (type: string, fn: (m: unknown) => void) => void (on[type] = fn),
    onLeave: (fn: (code: number) => void) => void (left = fn),
    send(type: string, m: { action?: unknown }) {
      if (type === 'move') this.sent.push(m.action);
    },
    leave: async () => {},
    say: (type: string, m: unknown) => on[type]!(m),
    close: (code: number) => left(code),
  };
}

const hook = () => rt.render(() => useNetSession<typeof HOLDEM>('holdem', { kind: 'quick' }, { name: '', avatar: 'fox' }, ['holdem']));
const roomSays = { game: 'holdem', players: [], seatCount: 2, status: 'playing', events: [] };

/** Seated at a table that has been dealt, on turn. */
async function seated(phase = 'preflop') {
  const room = fakeRoom();
  world.rooms.push(room);
  hook();
  await flush();
  const view = () => room.say('view', { seat: 0, view: { phase, legalActions: [{}] } });
  view();
  room.say('room', roomSays);
  hook();
  /** A tap: on what the last render drew. */
  const tap = (action: object) => hook().submit(action as never);
  return { room, view, tap };
}

describe('a move online', () => {
  const RAISE = { type: 'RAISE', seat: 0, to: 40 };

  it('is sent once for a double tap, whether the answer comes after the second tap or before it', async () => {
    vi.useFakeTimers();
    const { room, view, tap } = await seated();
    expect(tap(RAISE)).toBe(true);
    // A slow line: still unanswered long after any double tap.
    vi.advanceTimersByTime(SECOND_TAP_MS + 100);
    expect(tap(RAISE)).toBe(false);
    view();
    expect(tap(RAISE)).toBe(true);
    // A fast one: the bots have answered and it is my turn again before the finger is back.
    vi.advanceTimersByTime(40);
    view();
    vi.advanceTimersByTime(110);
    expect(tap(RAISE)).toBe(false);
    expect(room.sent.length).toBe(2);
    vi.advanceTimersByTime(SECOND_TAP_MS);
    expect(tap(RAISE)).toBe(true);
    expect(room.sent.length).toBe(3);
  });

  it('never leaves the player stuck: a refusal, two seconds of nothing or a new line free it', async () => {
    vi.useFakeTimers();
    const { room, tap } = await seated();
    tap(RAISE);
    room.say('error', { reason: 'too fast' });
    vi.advanceTimersByTime(SECOND_TAP_MS);
    expect(tap(RAISE)).toBe(true);
    // The answer lost on the way.
    vi.advanceTimersByTime(1500);
    expect(tap(RAISE)).toBe(false);
    vi.advanceTimersByTime(600);
    expect(tap(RAISE)).toBe(true);
    // The device's clock set back an hour is no reason to wait an hour.
    vi.setSystemTime(Date.now() - 3_600_000);
    expect(tap(RAISE)).toBe(true);
    // The line dropped with a move on its way, and this device is back in its seat.
    const again = fakeRoom();
    world.reconnect = async () => again;
    room.close(1006);
    await flush();
    vi.advanceTimersByTime(SECOND_TAP_MS);
    expect(tap(RAISE)).toBe(true);
    expect(again.sent).toEqual([RAISE]);
  });

  it('lets chips through as fast as they are tapped, but only one "no more bets", and no chip after it', async () => {
    const { room, tap } = await seated('BETTING');
    const BET = { type: 'BET', seat: 0, amount: 25 };
    for (const a of [BET, BET, { type: 'CLEAR', seat: 0 }, BET]) expect(tap(a)).toBe(true);
    expect(tap({ type: 'READY', seat: 0 })).toBe(true);
    expect(tap({ type: 'READY', seat: 0 })).toBe(false);
    expect(tap(BET)).toBe(false);
    expect(room.sent.length).toBe(5);
  });
});

describe('a move against the bots', () => {
  const offline = () => rt.render(() => useLocalSession(BLACKJACK, { seats: 1, botLevel: 'easy', stacks: [1000], seed: 7 }));
  const play = (a: object) => offline().submit({ seat: 0, ...a } as never);

  it('takes a double tap on Deal for one: the bet is not doubled on a hand nobody has read', () => {
    vi.useFakeTimers();
    offline();
    for (let i = 0; i < 4; i++) expect(play({ type: 'BET', amount: 25 })).toBe(true);
    expect(play({ type: 'READY' })).toBe(true);
    const dealt = offline().view;
    expect(dealt.phase).toBe('PLAYING');
    vi.advanceTimersByTime(150);
    expect(play({ type: 'DOUBLE' })).toBe(false);
    expect(offline().view).toEqual(dealt);
    vi.advanceTimersByTime(SECOND_TAP_MS);
    expect(play({ type: 'DOUBLE' })).toBe(true);
    // Nor does the second tap run past the result to the next round.
    expect(offline().roundOver).toBe(true);
    offline().nextRound();
    expect(offline().roundOver).toBe(true);
    vi.advanceTimersByTime(SECOND_TAP_MS);
    offline().nextRound();
    expect(offline().roundOver).toBe(false);
  });
});

describe('the menus', () => {
  it('never write casino chips back over what a table in another tab has done', () => {
    expect(src('App.tsx')).toMatch(/const updateProfile = [^]*?const next = \{ \.\.\.p, chips: loadProfile\(\)\.chips \};\s*saveProfile\(next\);/);
  });
});

describe('a table closed by the server', () => {
  it('is told apart from a seat that was lost some other way', async () => {
    const { room } = await seated();
    expect(hook().closedByServer.current).toBe(false);
    room.close(4000);
    const net: NetSession<typeof HOLDEM> = hook();
    expect([net.status, net.trouble, net.closedByServer.current]).toEqual(['failed', 'gone', true]);
    rt.unmount();

    // The line dropped first, and the room was gone when it came back: a
    // player can bring that about, so it is not the server's doing.
    const other = await seated();
    world.reconnect = () => Promise.reject(Object.assign(new Error('gone'), { code: 4212 }));
    other.room.close(1006);
    await flush();
    const lost: NetSession<typeof HOLDEM> = hook();
    expect([lost.status, lost.trouble, lost.closedByServer.current]).toEqual(['failed', 'gone', false]);
  });

  it('is what the casino tables are told of', () => {
    expect(src('src/games/OnlineTable.tsx')).toMatch(/<CasinoScreen [^>]*closedByServer=\{net\.closedByServer\}/);
  });
});

type El = { type: unknown; props: Record<string, unknown> & { children?: unknown } };
/** The elements a screen drew, outermost first, in drawing order. */
function drawn(n: unknown, out: El[] = []): El[] {
  if (Array.isArray(n)) for (const x of n) drawn(x, out);
  else if (n !== null && typeof n === 'object' && 'props' in n) {
    out.push(n as El);
    drawn((n as El).props.children, out);
  }
  return out;
}
/** What of it a screen reader may not reach: every element under an aria-hidden one. */
function hiddenIn(n: unknown): Set<unknown> {
  return new Set(drawn(n).filter((e) => e.props['aria-hidden'] === true).flatMap((e) => drawn(e).map((x) => x.type)));
}

type Overlay = (askLeave: () => void) => ReactNode;
/** One casino screen, drawn as often as asked. */
function casino() {
  const closed = { current: false };
  const props = { table: null as TableProps | null };
  const onExit = vi.fn();
  const draw = (overlay: Overlay | null = null) =>
    rt.render(() =>
      CasinoScreen({
        settings,
        tableStack: 1500,
        minimum: 1500,
        title: 'T',
        onExit,
        online: true,
        overlay,
        closedByServer: closed,
        children: (p) => {
          props.table = p;
          return null;
        },
      }),
    );
  draw();
  return { closed, props, draw, onExit };
}
const mine = () => world.profile as PlayerProfile;

describe('the chips of a seat', () => {
  it('come back with the bets of an undecided hand when the server closed the table, once', () => {
    const t = casino();
    expect([chipBalance(mine()), chipsAtTable(mine())]).toEqual([500, 1500]);
    t.props.table!.report(900, 1500);
    // What a killed app gives back is still only what is in front of the player.
    expect(chipsAtTable(mine())).toBe(900);
    t.closed.current = true;
    rt.unmount();
    expect([chipBalance(mine()), chipsAtTable(mine())]).toEqual([2000, 0]);
    // A late report, or the next top-up, finds nothing left to pay.
    t.props.table!.report(1500);
    world.profile = refillChips(mine(), isoDay(new Date())).profile;
    expect(chipBalance(mine())).toBe(2000);
  });

  it('are given up with the hand when the player leaves, whatever the server does after', () => {
    const t = casino();
    t.props.table!.report(900, 1500);
    t.props.table!.leave();
    const ask = drawn(t.draw()).find((e) => e.type === 'ConfirmDialog')!;
    (ask.props.onConfirm as () => void)();
    expect(t.onExit).toHaveBeenCalledTimes(1);
    expect(chipBalance(mine())).toBe(1400);
    t.closed.current = true;
    rt.unmount();
    expect(chipBalance(mine())).toBe(1400);
  });

  it('are never paid twice between two tabs of a browser', () => {
    const t = casino();
    // The other tab opens at home: it settles what it takes for a crash.
    const otherTab = () => (world.profile = refillChips(mine(), isoDay(new Date())).profile);
    otherTab();
    expect(chipBalance(mine())).toBe(2000);
    // This one plays on and wins; its reports hold nothing any more.
    t.props.table!.report(1475);
    t.props.table!.report(1600);
    expect(chipsAtTable(mine())).toBe(0);
    otherTab();
    rt.unmount();
    expect(chipBalance(mine())).toBe(2000);
  });

  it("a new seat's chips are not another tab's to write over or cash out", () => {
    const t = casino();
    const old = t.props.table!;
    // Another tab sits down after settling this one.
    rt.unmount();
    casino();
    const before = mine();
    old.report(9999);
    expect(mine()).toBe(before);
    expect(holdAtTable(before, 9999, 'someone else')).toBe(before);
  });
});

describe('the chips still riding on a hand', () => {
  it("Hold'em: the player's own bets until the hand is decided, or folded", () => {
    const s = new Session(HOLDEM, { seats: 2, humanSeats: [0, 1], botLevel: 'easy', seed: 7 });
    const at = (seat: number) => s.view(seat).players[seat]!;
    const start = HOLDEM.defaultConfig.startingStack;
    for (const seat of [0, 1]) expect(at(seat).stack + holdemRiding(at(seat))).toBe(start);
    const first = s.actors()[0]!;
    s.submit(s.view(first).legalActions.find((a) => a.type === 'CALL')!);
    expect(holdemRiding(at(first))).toBeGreaterThan(0);
    expect(at(first).stack + holdemRiding(at(first))).toBe(start);
    // A folded hand is decided for whoever folded it, though the others may play on.
    expect(holdemRiding({ status: 'folded', committed: 600 })).toBe(0);
    // Paid out: nothing rides, so nothing can be paid again.
    for (let i = 0; i < 50 && !s.roundOver() && !s.matchOver(); i++) {
      const seat = s.actors()[0]!;
      const legal = s.view(seat).legalActions;
      s.submit(legal.find((a) => a.type === 'CHECK') ?? legal.find((a) => a.type === 'CALL')!);
    }
    expect(s.roundOver() || s.matchOver()).toBe(true);
    for (const seat of [0, 1]) expect(holdemRiding(at(seat))).toBe(0);
  });

  it('Blackjack: the bets of every hand not yet paid, but not of a bust', () => {
    const paid = { bet: 100, result: 'win' as const, cards: [] };
    const bust = { bet: 100, result: null, cards: [{ rank: 'K' }, { rank: 'Q' }, { rank: '5' }] };
    const live = { bet: 50, result: null, cards: [{ rank: 'K' }, { rank: '5' }] };
    expect(blackjackRiding([paid, bust, live, live] as never)).toBe(100);
    for (let seed = 1; seed <= 20; seed++) {
      const s = new Session(BLACKJACK, { seats: 1, humanSeats: [0], botLevel: 'easy', seed });
      const start = s.view(0).stacks[0]!;
      s.submit({ type: 'BET', seat: 0, amount: 100 });
      s.submit({ type: 'READY', seat: 0 });
      const v = s.view(0);
      expect(blackjackRiding(v.hands[0]!), String(seed)).toBe(v.phase === 'PLAYING' ? 100 : 0);
      if (v.phase === 'PLAYING') expect(v.stacks[0]! + blackjackRiding(v.hands[0]!)).toBe(start);
    }
  });

  it('is what both tables report beside what a leave returns', () => {
    expect(src('src/games/casino/HoldemGame.tsx')).toMatch(/report\(mine\.stack, mine\.stack \+ riding\), \[mine\.stack, riding, report\]/);
    expect(src('src/games/casino/BlackjackGame.tsx')).toMatch(/report\(chipsNow, chipsNow \+ riding\), \[chipsNow, riding, report\]/);
  });
});

describe('leaving a table that waits for a friend', () => {
  const panel: Overlay = (askLeave) => ({ type: 'HoldPanel', props: { askLeave } }) as unknown as ReactNode;
  /** An Osmice table past its untouched first deal. */
  function osmice() {
    const s = new Session(OSMICE, { seats: 2, humanSeats: [0, 1], botLevel: 'easy', seed: 3 });
    const view = { ...s.view(0), roundNumber: 2 };
    const game = { over: false };
    const onExit = vi.fn();
    const people = [0, 1].map((i) => ({ name: `P${i}`, avatar: 'fox' }));
    const source = () => ({ view, myTurn: false, actor: 1, roundOver: false, matchOver: game.over, winners: null, submit: () => false, nextRound: () => {}, newMatch: () => {} });
    const draw = (overlay: Overlay | null = null) => rt.render(() => OsmiceTable({ settings, players: 2, me: 0, people, source, onExit, overlay }));
    draw();
    return { draw, onExit, game };
  }

  for (const [name, open] of [
    ['a casino table', casino],
    ['Osmice', osmice],
  ] as const) {
    it(`${name}: Back and the panel's own button ask over the panel, and only the question can be reached`, () => {
      const t = open();
      const order = () => drawn(t.draw(panel)).map((e) => e.type);
      // Waiting: the panel over the table, and only the panel in a screen reader's way.
      expect(order()).toContain('HoldPanel');
      expect(order()).not.toContain('ConfirmDialog');
      expect(hiddenIn(t.draw(panel)).has('HoldPanel')).toBe(false);
      if (name === 'Osmice') expect(hiddenIn(t.draw(panel)).has('Button')).toBe(true);

      // Android's button and the browser's both ask this guard.
      expect(runBackGuard()).toBe(true);
      const asked = order();
      expect(asked.indexOf('ConfirmDialog')).toBeGreaterThan(asked.indexOf('HoldPanel'));
      const hidden = hiddenIn(t.draw(panel));
      expect(hidden.has('HoldPanel')).toBe(true);
      expect(hidden.has('ConfirmDialog')).toBe(false);
      // Back again takes the question away.
      runBackGuard();
      expect(order()).not.toContain('ConfirmDialog');

      const ask = drawn(t.draw(panel)).find((e) => e.type === 'HoldPanel')!;
      (ask.props.askLeave as () => void)();
      const yes = drawn(t.draw(panel)).find((e) => e.type === 'ConfirmDialog')!;
      expect(t.onExit).not.toHaveBeenCalled();
      (yes.props.onConfirm as () => void)();
      expect(t.onExit).toHaveBeenCalledTimes(1);
    });
  }

  it('is handed to the tables by the online screen, and draws nothing over them itself', () => {
    const table = src('src/games/OnlineTable.tsx');
    expect((table.match(/overlay=\{overlay\}/g) ?? []).length).toBe(2);
    expect(table).not.toMatch(/^\s*\{overlay\}$/m);
    expect(table).toMatch(/onAskLeave=\{askLeave\}/);
    // Bela's own panel keeps the buttons it had.
    expect(src('src/TableScreen.tsx')).not.toMatch(/onAskLeave/);
  });

  it('closing the tab asks while a match runs, and not after it', () => {
    const c = casino();
    expect(world.warn.pop()).toBe(true);
    c.props.table!.finish(1200);
    c.draw();
    expect(world.warn.pop()).toBe(false);
    rt.unmount();
    const o = osmice();
    expect(world.warn.pop()).toBe(true);
    o.game.over = true;
    o.draw();
    expect(world.warn.pop()).toBe(false);
  });
});

describe('emotes, gifts and voice at an online table', () => {
  const person = (seat: number, more: object = {}) => ({ seat, name: `P${seat}`, avatar: '', connected: true, bot: false, seesGifts: true, installId: `id${seat}`, ...more });
  const said: [string, unknown][] = [];
  const sink = { current: null as TalkSink | null };
  /** One render of the hook at a table of nine, me at seat 0. */
  const talk = (over: { hidden?: string[]; muted?: string[]; net?: object } = {}) =>
    rt.render(() =>
      useTableTalk({
        net: { players: Array.from({ length: 9 }, (_, i) => person(i)), mySeat: 0, seatCount: 9, voiceOn: true, voiceOptIn: false, say: (t: string, p: unknown) => said.push([t, p]) > 0, ...over.net } as never,
        sink,
        lang: new Lang('en'),
        settings: { locale: 'en', voice: true, voiceMode: 'hold' } as never,
        reduced: true,
        atTable: true,
        hidden: over.hidden ?? [],
        muted: over.muted ?? [],
        nameOf: (s) => `P${s}`,
      }),
    );
  const coins = () => (world.profile as { coins: number }).coins;
  beforeEach(() => {
    said.length = 0;
    world.profile = { ...(world.profile as object), coins: 1000 };
    vi.useFakeTimers();
  });

  it('a gift costs nothing when sent and its price once when the room gives it, and the next one waits', () => {
    const chips = JSON.stringify((world.profile as { chips: unknown }).chips);
    expect(talk().sendGift!('kava', 'table')).toBe(true);
    expect(said).toEqual([['gift', { id: 'kava', to: 'table' }]]);
    expect(coins()).toBe(1000);
    expect(talk().sendGift!('kava', 3)).toBe(false);
    const echo = { from: 0, to: [1, 2, 3, 4, 5, 6, 7, 8], id: 'kava' };
    sink.current!.gift(echo);
    expect(coins()).toBe(1000 - 8 * 20);
    // The same word twice is one gift.
    talk();
    sink.current!.gift(echo);
    expect(coins()).toBe(1000 - 8 * 20);
    expect(JSON.stringify((world.profile as { chips: unknown }).chips)).toBe(chips);
    expect(talk().sendGift!('kava', 3)).toBe(false);
    vi.advanceTimersByTime(8001);
    expect(talk().sendGift!('kava', 3)).toBe(true);
  });

  it('is never paid for more seats than the price shown, nor for what another player gives', () => {
    talk().sendGift!('kava', 3);
    sink.current!.gift({ from: 4, to: [0], id: 'kava' });
    expect(coins()).toBe(1000);
    sink.current!.gift({ from: 0, to: [3, 4], id: 'kava' });
    expect(coins()).toBe(980);
    expect(world.said).toContain('New gift: Coffee (P4)');
  });

  it('is not paid for when its line dropped, and is when I left with it on its way', () => {
    talk().sendGift!('kava', 3);
    sink.current!.dropped();
    rt.unmount();
    expect(coins()).toBe(1000);
    talk().sendGift!('kava', 3);
    rt.unmount();
    expect(coins()).toBe(980);
  });

  it('is neither sent nor owed when the room has gone from under a finished table', () => {
    const gone = { net: { say: () => false } };
    expect(talk(gone).sendGift!('kava', 3)).toBe(false);
    expect(talk(gone).sendEmote!('bravo')).toBe(false);
    rt.unmount();
    expect(coins()).toBe(1000);
    // And nobody is made to wait for it.
    expect(talk().sendGift!('kava', 3)).toBe(true);
  });

  it('shows what is said over its seat for a moment, and nothing of a hidden player', () => {
    talk();
    sink.current!.emote({ seat: 8, id: 'bravo' });
    expect(talk().says.seats[8]!.bubble).toMatchObject({ kind: 'emote', id: 'bravo' });
    expect(talk({ hidden: ['id8'] }).says.seats[8]!.bubble).toBeNull();
    vi.advanceTimersByTime(3000);
    expect(talk().says.seats[8]!.bubble).toBeNull();
    talk({ hidden: ['id8'] });
    const before = world.said.length;
    sink.current!.emote({ seat: 8, id: 'bravo' });
    sink.current!.gift({ from: 8, to: [2], id: 'kava' });
    expect(talk({ hidden: ['id8'] }).says.seats).toEqual(Array(9).fill({ gift: null, speaking: false, bubble: null }));
    expect(world.said.length).toBe(before);
    // Shown again, their gift is back.
    expect(talk().says.seats[2]!.gift).toBe('kava');
  });

  it('keeps a hidden player hidden after they leave, and a friend\'s gift under theirs', () => {
    talk({ hidden: ['id8'] });
    sink.current!.gift({ from: 3, to: [0], id: 'kava' });
    talk({ hidden: ['id8'] });
    sink.current!.gift({ from: 8, to: [0], id: 'burek' });
    expect(talk({ hidden: ['id8'] }).says.seats[0]!.gift).toBe('kava');
    talk();
    sink.current!.emote({ seat: 8, id: 'bravo' });
    // Hidden, then gone: the chair has another name on it, the wave is still theirs.
    const gone = { players: Array.from({ length: 9 }, (_, i) => person(i, i === 8 ? { installId: undefined, name: 'Igrač 9', connected: false } : {})) };
    expect(talk({ hidden: ['id8'], net: gone }).says.seats[8]!.bubble).toBeNull();
  });

  it('says what became of a clip for a moment, not for as long as it waits', () => {
    talk();
    expect(talk().micWords).toBeNull();
    const src = readFileSync(join(__dirname, '../src/games/useTableTalk.ts'), 'utf8');
    expect(src).toMatch(/setTimeout\(\(\) => setWordsUp\(null\), WORDS_MS\)/);
  });

  it('plays a clip from anybody but the hidden and the muted', () => {
    // An MP4's first bytes, which is all the sniffing looks at.
    const data = new Uint8Array(300);
    data.set([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70]);
    const clip = (from: number) => ({ from, id: from, ms: 900, data });
    talk({ hidden: ['id5'], muted: ['id6'] });
    for (const s of [5, 6, 7]) sink.current!.voice(clip(s));
    expect(world.heard).toMatchObject([{ from: 7, mime: 'audio/mp4' }]);
  });

  it('records nothing before the rules of conduct are accepted, and asks strangers in only on a yes', async () => {
    await talk().mic!.start();
    expect(world.heard).toEqual([]);
    expect(talk().conductAsk).toBe(true);
    const open = { net: { voiceOptIn: true } };
    expect(talk(open).askOptIn).toBe(true);
    talk(open).answerOptIn(false);
    expect(talk(open).askOptIn).toBe(false);
    sink.current!.attached();
    expect(said).toEqual([]);
    talk(open).answerOptIn(true);
    talk(open);
    sink.current!.attached();
    expect(said).toEqual([['voiceIn', { on: true }], ['voiceIn', { on: true }]]);
  });

  it('hears nothing more from a table it has left', async () => {
    vi.useRealTimers();
    const got: unknown[] = [];
    const mine = { current: { emote: (m: unknown) => void got.push(m), players: () => {}, attached: () => {}, dropped: () => {} } as unknown as TalkSink };
    const net = () => rt.render(() => useNetSession<typeof HOLDEM>('holdem', { kind: 'quick' }, { name: '', avatar: 'fox' }, ['holdem'], undefined, { voice: true, sink: mine }));
    const room = fakeRoom();
    world.rooms.push(room);
    net();
    await flush();
    room.say('emote', { seat: 1, id: 'bravo' });
    net().leave();
    room.say('emote', { seat: 1, id: 'bravo' });
    expect(got).toHaveLength(1);
  });
});
