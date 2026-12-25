import { Room, ServerError, type AuthContext, type Client } from '@colyseus/core';
import { Session, type AnyGame, type BotLevel, type ConfigOf, type EventOf, type ViewOf } from '@belot/game-core';
import {
  BANNED_CODE,
  BLOCKED_CODE,
  EMOTE_GAP_MS,
  EMOTE_IDS,
  GIFT_GAP_MS,
  GIFT_IDS,
  MAINTENANCE_CODE,
  MIN_PROTO,
  MSG,
  NO_SUCH_ROOM_CODE,
  PAUSE_MAX_MS,
  TURN_CHOICES,
  UPDATE_APP_CODE,
  WAIT_FOR_DROPPED_MS,
  WRONG_GAME_CODE,
  type EmoteMessage,
  type GameId,
  type GameRoomMessage,
  type GiftMessage,
  type JoinGame,
  type JoinGifts,
  type JoinIdentity,
  type JoinProto,
  type JoinVoice,
  type VoiceHeardMessage,
  type VoiceMessage,
} from '../protocol';
import { config } from '../config';
import { blocksEither, cleanBlockList, cleanInstallId, publishedId, type Identity } from '../identity';
import { checkClip, loudnessOf, VoiceLedger, VoiceLimiter } from '../voice';
import { cleanName } from '../names';
import { tableCode } from '../codes';
import { cryptoRng } from './cryptoRng';

/** The codes of the private tables open in this process, so a new one is never a duplicate. */
const liveCodes = new Set<string>();

/**
 * An authoritative card table for any game in the app.
 *
 * The room owns the only real `Session`; clients own nothing. Every inbound
 * action is rebuilt by the game's own normaliser, checked against the seat the
 * sender actually holds and handed to the game, which rejects anything
 * illegal — the server trusts nothing.
 *
 * Two deliberate choices:
 *  - **State is never synced.** Each client is sent only its own view, so
 *    another player's cards have no route onto the wire at all.
 *  - **A dropped player becomes a bot.** `Session` treats a seat as
 *    human-or-bot, so play carries on and the seat is handed back on reconnect.
 *
 * Everything a table does whatever is played on it lives here: seating, the
 * one-seat-per-origin rule, reconnects, pausing and waiting for a friend, the
 * turn clock (a window clock for games where several seats decide at once),
 * the next-round countdown, rematch votes, emotes, gifts and voice. A game's
 * room adds only its rules and the shape of the room message its apps read.
 */

/** Bela's turn clock at quick play, and at a private table until its host picks another. */
export const TURN_MS = TURN_CHOICES[0]! * 1000;
/** Shortest gap between two accepted seat changes from one connection. */
const SIT_GAP_MS = 250;
/**
 * Moves one connection may make: a burst of MOVE_BURST, refilled at
 * MOVE_PER_SECOND. Every accepted move republishes to every seat, and at the
 * casino tables BET then CLEAR is a legal loop that can run for the whole
 * betting window, so without a limit one client could make the room send
 * thousands of views a second. Nobody playing - a person tapping chips as fast
 * as they can, or a bot - comes anywhere near it.
 */
const MOVE_BURST = 30;
const MOVE_PER_SECOND = 10;

/** A per-connection token bucket: a burst, refilled at a steady rate. */
class Bucket {
  private tokens = MOVE_BURST;
  private at = 0;
  take(now: number): boolean {
    if (this.at > 0) this.tokens = Math.min(MOVE_BURST, this.tokens + ((now - this.at) / 1000) * MOVE_PER_SECOND);
    this.at = now;
    if (this.tokens < 1) return false;
    this.tokens -= 1;
    return true;
  }
}
/**
 * How long a dropped player's seat is kept for them. In the lobby, briefly: a
 * held chair nobody is behind blocks the table from filling. Once the match
 * is under way nothing waits on a held seat (a bot or the private table's wait
 * covers it), so it is kept for as long as a phone call could plausibly last -
 * coming back to your own seat instead of the lobby.
 */
const LOBBY_RECONNECT_SECONDS = 60;
const TABLE_RECONNECT_SECONDS = 30 * 60;

export interface Occupant {
  sessionId: string | null;
  name: string;
  avatar: string;
  connected: boolean;
  /**
   * Where this connection came from, for the one-seat-per-origin rule below.
   * Server-side only — it is never published, stored or logged.
   */
  origin: string;
  /** This player's app draws table gifts (it joined with `gifts: true`). */
  gifts: boolean;
  /**
   * This player's app plays and records voice clips now: it joined with
   * `voice: true`, or said so since ('hears'). Off while its player has
   * switched voice off in Settings.
   */
  voice: boolean;
  /** The app can do voice at all (it sent `voice`, true or false); an older one cannot. */
  speaksVoice: boolean;
  /** The app confirms the clips it plays, and reads confirmations of its own (`receipts: true`, 1.5.1). */
  receipts: boolean;
  /** The wire generation the app joined with (protocol.ts PROTO); 0 for an app from before the handshake. */
  proto: number;
  /** The digest of the app's install ID, and its block list (identity.ts): in memory, with the seat, and nowhere else. */
  installId: string;
  blocked: ReadonlySet<string>;
  /** At a public table: this player asked for strangers' clips here ('voiceIn'). */
  voiceIn: boolean;
}

/** A chair nobody sits in. */
const vacant = (): Occupant => ({ sessionId: null, name: '', avatar: '', connected: false, origin: '', gifts: false, voice: false, speaksVoice: false, receipts: false, proto: 0, installId: '', blocked: new Set(), voiceIn: false });

/** Refused because a seat at THIS table is already held from the same place. */
export const SAME_ORIGIN_CODE = 4300;

/** The address a connection appears to come from, behind the proxy or not. */
function originOf(context: AuthContext): string {
  const ip = context.ip;
  const first = Array.isArray(ip) ? ip[0] : ip;
  // x-forwarded-for is a list when there is more than one proxy; the client is
  // the first entry.
  return String(first ?? '').split(',')[0]!.trim();
}

/** The games an app said it can seat its player at (JoinGame `games`): undefined when it said nothing. */
export function gamesOf(options: unknown): unknown {
  return (options as JoinGame | null)?.games;
}

/** The wire generation an app joined with: what it said, or 0 for an app from before the handshake. */
function protoOf(options: unknown): number {
  const p = (options as JoinProto | null)?.proto;
  return typeof p === 'number' && Number.isInteger(p) && p >= 0 ? p : 0;
}

/** What every seat looks like to the table, before a game shapes it for its own message. */
export interface SeatPublic {
  installId?: string;
  seat: number;
  name: string;
  avatar: string;
  connected: boolean;
  bot: boolean;
  gift?: string;
  seesGifts?: true;
  hearsVoice?: true;
}

/** A private table standing still: who paused it, and who is waited for. */
export interface HoldPublic {
  paused?: { by: number; msLeft: number };
  waiting: { seat: number; msLeft: number }[];
}

export type CreateOptions = { private?: boolean } & Record<string, unknown>;

export abstract class GameRoom<D extends AnyGame> extends Room {
  override maxClients = 4;

  /** The game this room plays. */
  protected abstract readonly def: D;

  protected session!: Session<D>;
  /** How many chairs the table has. */
  protected seatCount = 4;
  /** How well the bots that fill a seat play: quick play's medium, or what a private table's host chose. */
  protected botLevel: BotLevel = 'medium';
  /** Public tables are the ones strangers are matched into. */
  protected isPublic = true;
  /** The table's creator (first joiner); start-with-bots rights follow them. */
  private hostId: string | null = null;
  /** Matches won per winner (team or seat) since these people sat down. */
  protected series: number[] = [];
  protected matchNumber = 0;
  /** Idempotence guard: afterMove() runs on every publish, the score once. */
  private lastRecordedMatch = -1;
  /** Seats that have asked for another match; cleared on each restart. */
  protected readonly rematchVotes = new Set<number>();
  protected occupants: Occupant[] = [];
  /** The open reconnection of each dropped player whose seat is held, by session: rejecting it kills their token. */
  private readonly reconnections = new Map<string, ReturnType<Room['allowReconnection']>>();
  /** This table's turn clock: the game's own (startTurnMs), or what a private table's host chose. */
  protected turnMs = TURN_MS;
  /**
   * A private table standing still. Two reasons, which can overlap: a player
   * paused it, or a player's connection dropped and the table waits for them.
   * Nothing moves while either holds - no turn clock, no bots, no next round -
   * because the Session only ever moves inside submit(), setSeatHuman(false),
   * startNextRound() and the timers, and a hold refuses or stops all four.
   */
  private paused: { by: number; until: number } | null = null;
  /** Dropped players still waited for, each until its own give-up time. */
  private readonly waiting = new Map<number, number>();
  /**
   * Seats whose wait ended without them (it ran out, or someone chose to play
   * on) while the table still could not move. A bot takes them the moment it
   * can: handing a seat to a bot runs the bots at once, which must never
   * happen while anybody is still waited for or the table is paused.
   */
  private readonly gaveUp = new Set<number>();
  private holdTimer: ReturnType<typeof setTimeout> | null = null;
  /** The finished round's countdown, and who has said they are ready. */
  protected readonly nextVotes = new Set<number>();
  private nextTimer: ReturnType<typeof setTimeout> | null = null;
  protected nextEndsAt = 0;
  /** Which finished round the countdown belongs to (afterMove runs on every publish). */
  private nextFor = -1;
  private turnTimer: ReturnType<typeof setTimeout> | null = null;
  protected turnEndsAt = 0;
  /**
   * Which DECISION the running clock belongs to (see Session.moveCount), and
   * for a window the seats it was opened for and the move count it opened at.
   */
  private turnDecision: string | null = null;
  private turnActors: number[] = [];
  protected started = false;
  /** The first deal's events, held until the table starts (buildSession). */
  private opening: EventOf<D>[] = [];
  /**
   * Rate limits, keyed by CONNECTION rather than by seat: pre-start a client can
   * change seats freely, so a per-seat gap is one a seat-hopper multiplies.
   */
  private lastEmoteAt = new Map<string, number>();
  private lastSitAt = new Map<string, number>();
  private lastVoteAt = new Map<string, number>();
  /** The last 'voiceIn' from each connection: republishes, so it gets the vote's gap. */
  private lastVoiceInAt = new Map<string, number>();
  private lastGiftAt = new Map<string, number>();
  /**
   * When each connection's last 'pause', 'away' and 'clock' was let through,
   * keyed `${sessionId}:${kind}`: one each, so a pause never costs an 'away'
   * its turn. And the latest of each that came inside its gap, waiting it out.
   */
  private lastGapAt = new Map<string, number>();
  private deferred = new Map<string, { timer: ReturnType<typeof setTimeout>; message: unknown }>();
  /** Each connection's moves, and a host's changes to the rules, keyed like the gaps: one bucket of each kind. */
  private buckets = new Map<string, Bucket>();
  private voiceLimits = new Map<string, VoiceLimiter>();
  /** Numbers each relayed clip, so a client can tell its echo from another clip. */
  private voiceSeq = 0;
  /** Who was sent which clip lately, for the receipts ('heard'). */
  private voiceLedger = new VoiceLedger();
  /** Voice messages at this table: always in quick play; a private table's host may switch them off. */
  protected voiceOn = true;
  /**
   * Each seat's latest gift, by seat rather than by occupant: a seat played by
   * a bot from the start can be given one too. Cleared when the person in the
   * seat changes (a join, a release); kept while a dropped player is held, and
   * across a rematch, because it is still the same person at the table.
   */
  private gifts: (string | null)[] = [];

  // --- what a game's room supplies --------------------------------------------

  /** Read the create options into this table's rules. Called once, before the session is built. */
  protected abstract readOptions(options: CreateOptions): void;
  /** The game config for a fresh session under this room's current rules. */
  protected abstract sessionConfig(): Partial<ConfigOf<D>>;
  /** That game's table rules as its host set them, for the room message. */
  protected rulesPublic(): Record<string, unknown> {
    return {};
  }

  /**
   * The message every client reads about the table: seats, clocks, rules and
   * the event stream. Every game but Bela sends GameRoomMessage; Bela keeps
   * the RoomMessage its shipped apps read.
   */
  protected roomMessage(events: EventOf<D>[]): unknown {
    const votes = this.liveRematchVotes();
    const host = this.actingHostSeat();
    const window = this.windowPublic();
    const msg: GameRoomMessage = {
      game: this.def.meta.id as GameId,
      players: this.seatPublic(),
      seatCount: this.seatCount,
      status: this.status(),
      events,
      ...(window ? { window } : {}),
      turnSeconds: this.turnMs / 1000,
      ...(host !== null ? { hostSeat: host } : {}),
      series: this.series.slice(),
      matchNumber: this.matchNumber,
      ...(votes.length > 0 ? { rematchVotes: votes } : {}),
      ...(this.nextEndsAt > 0 ? { nextMsLeft: Math.max(0, this.nextEndsAt - Date.now()) } : {}),
      ...(this.betweenRounds() && this.nextVotes.size > 0 ? { nextVotes: [...this.nextVotes] } : {}),
      ...(this.isHeld() ? { hold: this.holdInfo()! } : {}),
      ...(this.isPublic ? {} : { private: true as const }),
      ...(this.voiceLive() ? { voice: true as const } : {}),
      ...(this.voiceLive() && this.isPublic ? { voiceOptIn: true as const } : {}),
      botLevel: this.botLevel,
      rules: this.rulesPublic(),
    };
    return msg;
  }
  /** A game-specific message ('rules' at a Bela table). Return true when it was this game's. */
  protected handleGameMessage(client: Client, seat: number, type: string, message: unknown): boolean {
    if (type !== 'rules') return false;
    if (!this.withinBurst(client, 'rules')) return true;
    // The one rule every game has: a private table's host may keep voice off
    // it, before the start, as at Bela's (whose own rules are BelaRoom's).
    if (this.started || this.isPublic || seat !== this.actingHostSeat()) return true;
    const voice = (message as { voice?: unknown } | undefined)?.voice;
    if (typeof voice !== 'boolean' || voice === this.voiceOn) return true;
    this.voiceOn = voice;
    this.publish();
    return true;
  }
  /**
   * What a seat may see before the table locks. The deck is dealt when the room
   * is created while seats are still changing hands, so a client could walk
   * the free seats and read each hand dealt to them: by default the lobby is
   * sent no view at all. A game whose lobby draws something (Bela's, with the
   * hand blanked) says what is safe to send.
   */
  protected preStartView(_view: ViewOf<D>): ViewOf<D> | null {
    return null;
  }
  /** How many matches a finished match counts for (Bela's double win counts two). */
  protected matchCredit(): number {
    return 1;
  }
  /** How many chairs this table gets; the game's maximum unless a room says otherwise. */
  protected seatsFor(_options: CreateOptions): number {
    return this.def.meta.maxPlayers;
  }
  /**
   * The decision clock a table starts with: the game's own (meta.windowMs) -
   * a blackjack bet wants less time than a hand of Osmice. A private table's
   * host may still pick one of TURN_CHOICES before the start.
   */
  protected startTurnMs(): number {
    return this.def.meta.windowMs;
  }
  /** The countdown between rounds when nobody presses: the game's own (meta.nextRoundMs). */
  protected nextRoundMs(): number {
    return this.def.meta.nextRoundMs;
  }
  /**
   * Can this app play the game at this table? A code reaches a table of any
   * game, so an app that typed a code meant for another game must be turned
   * away before it takes a seat it cannot play. Every game but Bela needs the
   * app to name it in `games`; Bela's room allows its own apps, which name
   * nothing (BelaRoom).
   */
  protected playsThisGame(games: unknown): boolean {
    return Array.isArray(games) && games.includes(this.def.meta.id);
  }

  // --- creation ------------------------------------------------------------------

  override onCreate(options: CreateOptions = {}): void {
    this.seatCount = this.seatsFor(options);
    this.maxClients = this.seatCount;
    this.occupants = this.seats().map(vacant);
    this.gifts = this.seats().map(() => null);
    const teams = this.def.meta.teams;
    this.series = Array<number>(teams ? teams.count : this.seatCount).fill(0);
    this.turnMs = this.startTurnMs();
    this.readOptions(options);
    this.buildSession();

    // A code friends can read out and type (codes.ts), at every table: a
    // quick-play table shows its code and an invite too, and showed
    // "IUxDQ8dvS" there. Colyseus registers the room under its id only after
    // onCreate, so this is the id.
    this.roomId = tableCode((c) => liveCodes.has(c));
    liveCodes.add(this.roomId);
    if (options.private) {
      this.isPublic = false;
      this.setPrivate(true);
    }

    // Colyseus looks the message type up on a plain object literal, so a client
    // sending `__proto__` / `constructor` / `toString` resolves up the prototype
    // chain to something truthy whose `.callback` is not a function, and the
    // throw escapes the room and takes the process with it.
    // The handler map is private to Room; reaching it is the only way to close
    // the lookup, since registering a named `__proto__` handler would set the
    // prototype instead of an own key.
    const handlers = (this as unknown as { onMessageHandlers: Record<string, unknown> }).onMessageHandlers;
    Object.setPrototypeOf(handlers, null);
    // Colyseus keeps its own answer to an unknown type in the same map, under
    // a name a client can send too, and writes whatever came with it into a
    // string: a payload that cannot become one throws. The '*' below answers
    // unknown types here, so nothing needs it.
    delete handlers['__no_message_handler'];

    // The same lookup finds this handler when a client sends the type '*', and
    // then calls it with the message where the type should be: anything at all,
    // `{ toString: 1 }` included, which String() throws on. No game has a
    // message of that name.
    this.onMessage('*', (client: Client, type: unknown, message: unknown) => {
      if (typeof type !== 'string' && typeof type !== 'number') return;
      this.dispatch(client, String(type), message);
    });
  }

  private dispatch(client: Client, type: string, message: unknown, replay = false): void {
    try {
      this.handle(client, type, message, replay);
    } catch (err) {
      // One malformed frame must cost the sender an error and nothing else.
      // Every room on this host shares a process; an escape here ends them all.
      console.error(`[${this.def.meta.id}] message ${type} failed:`, err);
      client.send(MSG.error, { reason: 'bad message' });
    }
  }

  /** Every chair, in seat order. */
  protected seats(): number[] {
    return Array.from({ length: this.seatCount }, (_, i) => i);
  }

  /**
   * A fresh session under this room's rules. Every seat human: nothing moves
   * until a real player acts, or a timer fires. Only ever before the start,
   * when the lobby has shown nobody a card (publish withholds them until then),
   * so the host changing the rules just deals a new, unseen deck.
   */
  protected buildSession(): void {
    this.session = new Session(this.def, {
      seats: this.seatCount,
      humanSeats: this.seats(),
      botLevel: this.botLevel,
      config: this.sessionConfig(),
      // No seed at all. A seeded session is fine for the CLI and offline play
      // (dealer and player are the same device) and catastrophic here — and so
      // is any 32-bit seed, crypto or not, because the generator behind it only
      // has 32 bits of state to hide in.
      rng: cryptoRng(),
    });
    // The first deal's events (a shuffle, the hole cards going round) are kept
    // for the publish that takes the lobby down, so the first round gets the
    // same cue as every later one. Nobody is sent them before then: the lobby
    // is shown no cards, and the host may yet change the rules and deal again.
    const opening = this.session.drainEvents();
    this.opening = this.sendsOpeningEvents() ? opening : [];
  }
  /**
   * Does the room message that starts the table carry the first deal's events?
   * Every game but Bela: its shipped apps read that message field for field
   * and have always drawn the first deal from the view (BelaRoom).
   */
  protected sendsOpeningEvents(): boolean {
    return true;
  }

  // --- seating -------------------------------------------------------------

  protected seatOf(sessionId: string): number | null {
    const i = this.occupants.findIndex((o) => o.sessionId === sessionId);
    return i < 0 ? null : i;
  }

  private freeSeat(): number | null {
    // The game's order: at Bela the second joiner sits ACROSS from the host
    // (0 and 2 are a team), so two friends and two bots is partners by default.
    const order = this.def.meta.seatFillOrder?.(this.seatCount) ?? this.seats();
    for (const s of order) {
      if (this.occupants[s]!.sessionId === null) return s;
    }
    return null;
  }

  /**
   * One seat per origin at a public table.
   *
   * There are no accounts, so the server cannot tell four players from one
   * person in four tabs — and three tabs at one table is enough to read the
   * fourth player's whole hand by elimination, since a bela deck is 32 cards
   * and three hands are 24 of them. No rule is broken doing it; the seats are
   * simply all theirs.
   *
   * Refusing rather than blocking: the client answers this by CREATING a fresh
   * public table instead, so the second connection still gets a game — it just
   * cannot sit down next to the first one. Nobody is ever turned away, which
   * matters because whole mobile networks share one address, and two strangers
   * behind the same carrier must not be mistaken for a cheat.
   *
   * A seat held for somebody whose connection dropped counts as taken, and it
   * makes no difference whether the table has started: a seat reserved before
   * the start can be opened after it, and a dropped seat can be walked back
   * into with its token, which does not pass this door.
   *
   * An app that was killed has lost its token, and comes back through here. The
   * same installation from the same address does not clash with its own held
   * seat: it takes that seat over (heldSeatOf, onJoin). Otherwise its own ghost
   * would send it to a second table and leave the first one, with nobody at it,
   * to the next stranger. An app that sends no ID is given another table until
   * the held seat is let go.
   *
   * Private tables are exempt: you get in by knowing the code, and sharing it
   * with somebody is the entire point.
   */
  override onAuth(_client: Client, options: unknown, context: AuthContext): { origin: string } & Identity {
    const cfg = config();
    // The door, in order, and the same one for every game. Closed for a moment
    // (config.json), the whole server or this game: nobody new sits down.
    if (cfg.maintenance || cfg.gamesOff.has(this.def.meta.id as GameId)) throw new ServerError(MAINTENANCE_CODE, 'closed for a moment');
    // An app too old for this wire is refused before it takes a seat
    // (protocol.ts: the generation; the config can raise the floor without a deploy).
    if (protoOf(options) < Math.max(MIN_PROTO, cfg.minProto)) throw new ServerError(UPDATE_APP_CODE, 'update the app');
    const id = options as JoinIdentity | undefined;
    // The ID the app sent goes no further: the ban check, blocks, the seat and
    // so every report know the installation by its digest (identity.ts), which
    // a table sees but nobody can present as their own ID.
    const installId = publishedId(cleanInstallId(id?.installId));
    if (installId !== '' && cfg.banned.has(installId)) throw new ServerError(BANNED_CODE, 'banned');
    const blocked = cleanBlockList(id?.blocked);
    // A code for another game's table: refused, so the app can say so instead
    // of seating a player who will never be shown a card they can play. An app
    // from before the other games names none and cannot read the code: to it,
    // there is no such table.
    if (!this.playsThisGame(gamesOf(options))) {
      if (gamesOf(options) === undefined) throw new ServerError(NO_SUCH_ROOM_CODE, `room "${this.roomId}" not found`);
      throw new ServerError(WRONG_GAME_CODE, 'wrong game');
    }
    const origin = originOf(context);
    // Their own held seat is no clash. It is only looked up here: whoever is
    // refused below must still find it held, so it changes hands in onJoin.
    const own = this.heldSeatOf(origin, installId);
    const clash =
      this.isPublic &&
      origin !== '' &&
      this.occupants.some((o, i) => i !== own && o.sessionId !== null && o.origin === origin);
    if (clash) throw new ServerError(SAME_ORIGIN_CODE, 'seat already held from here');
    // A public table never seats two people who have blocked each other, either
    // way: quick play must not re-match them. A held seat is still that person.
    if (this.isPublic) {
      const me: Identity = { installId, blocked };
      if (this.occupants.some((o, i) => i !== own && o.sessionId !== null && blocksEither(me, o))) throw new ServerError(BLOCKED_CODE, 'blocked');
    }
    return { origin, installId, blocked };
  }

  /**
   * At a public table, the seat held for this very installation while its
   * connection is down - the one seat a join may take over - or null.
   *
   * Both have to match, the digest of the ID the app sent and the address, and
   * an app that sent no ID never matches. The digest alone is no key: the table
   * shows it to everyone, but the door hashes what it is sent (identity.ts), so
   * whoever presents a copied digest comes out as somebody else. And a seat
   * whose player is on the line is nobody's to take, not even their own.
   */
  private heldSeatOf(origin: string, installId: string): number | null {
    if (!this.isPublic || origin === '' || installId === '') return null;
    const i = this.occupants.findIndex((o) => o.sessionId !== null && !o.connected && o.origin === origin && o.installId === installId);
    return i < 0 ? null : i;
  }

  override onJoin(client: Client, options: { name?: string; avatar?: string } & JoinGifts & JoinVoice = {}): void {
    const auth = client.auth as ({ origin?: string } & Partial<Identity>) | undefined;
    // Their own held seat first, and the same chair: at a table that has
    // started, another one would show them a second hand. It changes hands in
    // one go: it is released and taken before anybody is told, so nothing is
    // played, dealt or voted through in between, and the old token is dead
    // before it could be used. Should this new connection die before it has
    // even said hello, there is nothing to hold and the chair is free at once:
    // the app then starts over with quick play or the code.
    const own = this.heldSeatOf(auth?.origin ?? '', auth?.installId ?? '');
    if (own !== null) {
      const before = this.occupants[own]!.sessionId!;
      this.release(own);
      // Colyseus keeps a rejected hold's timer to its end, half an hour at a
      // started table, and the whole room in memory with it.
      clearTimeout(this.reservedSeatTimeouts[before]);
      this.reconnections.get(before)?.reject(new Error('taken over'));
    }
    const seat = own ?? this.freeSeat();
    if (seat === null) {
      client.leave(4000, 'table full');
      return;
    }
    this.occupants[seat] = {
      origin: auth?.origin ?? '',
      installId: auth?.installId ?? '',
      blocked: auth?.blocked ?? new Set(),
      voiceIn: false,
      sessionId: client.sessionId,
      // Just what they gave: seatPublic names an empty one by the chair it is in
      // at the time, so a move in the lobby cannot carry the old chair's number.
      name: cleanName(options.name),
      // Echoed verbatim to other clients, so keep it to a short safe token.
      avatar: typeof options.avatar === 'string' ? options.avatar.replace(/[^a-z]/g, '').slice(0, 20) : '',
      connected: true,
      gifts: options.gifts === true,
      voice: options.voice === true,
      speaksVoice: typeof options.voice === 'boolean',
      receipts: options.receipts === true,
      proto: protoOf(options),
    };
    this.session.setSeatHuman(seat, true);
    this.gifts[seat] = null;
    if (this.hostId === null) this.hostId = client.sessionId;

    // The series belongs to the people who sat down together, so a NEW face
    // resets it. A reconnect never lands here (it goes through
    // allowReconnection), so a dropped player keeps the tally - and so does one
    // who took their own held seat over.
    if (this.started && own === null) {
      this.series = this.series.map(() => 0);
      this.matchNumber = 0;
      this.lastRecordedMatch = -1;
    }

    if (!this.started && this.occupants.every((o) => o.sessionId !== null)) {
      this.lockTable();
      // The first player is on the clock from the very first move — without
      // this, an AFK first player would hang the table forever.
      this.armTimer();
    }
    // Back at their own seat mid-match, the clocks re-arm as they do for a
    // reconnect: nobody may have been on the line to arm them for.
    if (this.started && own !== null) this.afterMove();
    else this.publish();
  }

  override async onLeave(client: Client, consented?: boolean): Promise<void> {
    const seat = this.seatOf(client.sessionId);
    if (seat === null) return;

    // The host's last 'clock' may be waiting out its gap. Once they are off the
    // line it would be refused as anyone's, so it counts now.
    if (!this.started && seat === this.actingHostSeat()) this.takeWaitingClock();
    this.occupants[seat]!.connected = false;
    if (this.started && consented !== true && this.waitsFor(seat)) {
      // A private table stands still for a friend whose phone rang: nobody
      // plays their cards for them, and the others see who they are waiting
      // for and can choose to play on.
      this.waiting.set(seat, Date.now() + WAIT_FOR_DROPPED_MS);
      this.holdChanged();
    } else if (this.started) {
      // The seat keeps playing as a bot while we wait for them back. The bot
      // may move immediately, so re-arm the clock for whoever is on turn now.
      this.handToBot(seat);
      this.afterMove();
    } else {
      // Pre-start, nothing may move: handing a lobby seat to its bot used to
      // start the deal playing itself while `status` still read 'waiting'.
      this.publish();
    }

    // A deliberate leave frees the seat at once (leaveEmpty() re-checks the vote);
    // a dropped connection is worth holding open for.
    if (consented === true) {
      this.leaveEmpty(seat);
      return;
    }

    // Their dropping out may have been the last vote anybody was waiting on —
    // everyHumanVoted() counts only CONNECTED humans, and this one no longer is.
    // Deliberately NOT an early return: leaving here would skip the hold below,
    // so the seat would stay occupied by a session that has gone, with no
    // reconnect window and, if they were the host, no way to pass the crown.
    this.maybeRematch();

    try {
      const reconnection = this.allowReconnection(client, this.started ? TABLE_RECONNECT_SECONDS : LOBBY_RECONNECT_SECONDS);
      this.reconnections.set(client.sessionId, reconnection);
      await reconnection;
      this.reconnections.delete(client.sessionId);
      // The same for whoever stood in as host: with this player back, a 'clock'
      // of theirs still waiting would be refused.
      if (!this.started) this.takeWaitingClock();
      this.occupants[seat]!.connected = true;
      this.occupants[seat]!.sessionId = client.sessionId;
      this.session.setSeatHuman(seat, true);
      // Back before anyone gave up on them: nothing was played for them, and
      // the table carries on if they were the last thing it waited for.
      const wasWaited = this.waiting.delete(seat);
      const hadGivenUp = this.gaveUp.delete(seat);
      if (wasWaited || hadGivenUp) {
        this.holdChanged();
        return;
      }
      // Coming back changes the connected-human set exactly as leaving did, so
      // a vote that was waiting on somebody else can now be complete. And the
      // clocks re-arm: a table that sat at a finished round with nobody on the
      // line armed no countdown, and would otherwise wait for a press for ever.
      if (!this.maybeRematch()) this.afterMove();
    } catch {
      this.reconnections.delete(client.sessionId);
      // Not when their own app has taken the seat over (onJoin): somebody sits there.
      if (this.occupants[seat]!.sessionId === client.sessionId) this.leaveEmpty(seat);
    }
  }

  /** Whoever sat here has gone for good: the chair is empty and nothing at the table is theirs any more. */
  private release(seat: number): void {
    const wasHost = this.occupants[seat]!.sessionId === this.hostId;
    this.forget(this.occupants[seat]!.sessionId);
    this.occupants[seat] = vacant();
    // The person has gone for good; their gift goes with them.
    this.gifts[seat] = null;
    // A seat nobody is sitting in cannot be waited on for a rematch vote.
    this.rematchVotes.delete(seat);
    this.nextVotes.delete(seat);
    // Whoever left is no longer waited for - but while the table stands still
    // their bot must not move yet either: it takes the seat when the hold ends.
    this.waiting.delete(seat);
    this.gaveUp.delete(seat);
    // The crown passes to whoever is still seated.
    if (wasHost) this.hostId = this.occupants.find((o) => o.sessionId !== null)?.sessionId ?? null;
  }

  /** Release a seat nobody takes over: the table goes on without them. */
  private leaveEmpty(seat: number): void {
    this.release(seat);
    if (this.started) this.handToBot(seat);
    if (this.maybeRematch()) return;
    // holdChanged, not afterMove: it is the one place that reschedules the
    // hold and hands over any seat that was waiting for the table to move.
    if (this.started) this.holdChanged();
    else this.publish();
  }

  /**
   * Start the next match if the departure just now completed the vote.
   *
   * everyHumanVoted() is otherwise only ever evaluated inside the `rematch`
   * handler, so three players who accepted and then lost the fourth waited for a
   * message that could never arrive — and the client hides "start anyway" once
   * the outstanding count reaches zero.
   */
  private maybeRematch(): boolean {
    if (!this.session.matchOver() || !this.everyHumanVoted()) return false;
    this.beginRematch();
    return true;
  }

  /**
   * Close the table and fix who is a human from here.
   *
   * A seat only plays as a human if somebody is actually SITTING in it and
   * connected. Checking `sessionId === null` alone let a player who dropped in
   * the lobby — whose seat is still occupied while we hold it for them — lock in
   * as a human nobody was behind, so every one of that seat's turns burned the
   * full clock for everyone else until the hold lapsed.
   */
  private lockTable(): void {
    for (const s of this.seats()) {
      const o = this.occupants[s]!;
      this.session.setSeatHuman(s, o.sessionId !== null && o.connected);
    }
    this.takeWaitingClock();
    this.started = true;
    this.lock();
  }

  /**
   * The host's last 'clock' may still be waiting out its gap (gap) when the
   * table locks, and its timer would find the match started and drop it: the
   * match would run on the choice before it. So it counts now, and likewise
   * when the host drops, leaves or comes back (onLeave). The 'clock' branch checked it
   * before it let it wait; only the host's is taken.
   */
  private takeWaitingClock(): void {
    const host = this.actingHostSeat();
    const key = `${host === null ? null : this.occupants[host]!.sessionId}:clock`;
    const waiting = this.deferred.get(key);
    if (waiting === undefined) return;
    clearTimeout(waiting.timer);
    this.deferred.delete(key);
    this.turnMs = (waiting.message as { seconds: number }).seconds * 1000;
  }

  /** A seat with a person in it who is on the line. */
  protected onLine(seat: number): boolean {
    const o = this.occupants[seat]!;
    return o.sessionId !== null && o.connected;
  }

  /** Every connected human still at the table has asked for another match. */
  private everyHumanVoted(): boolean {
    const humans = this.seats().filter((s) => this.onLine(s));
    return humans.length > 0 && humans.every((s) => this.rematchVotes.has(s));
  }

  private beginRematch(): void {
    // A seat that is still occupied and connected stays HUMAN whatever it
    // voted — the vote gates the START, it never takes somebody's cards away.
    // Empty and dropped seats become bots, exactly as at table creation.
    for (const s of this.seats()) this.session.setSeatHuman(s, this.onLine(s));
    this.rematchVotes.clear();
    this.matchNumber += 1;
    // The Session keeps the injected generator, so the new deck is drawn the
    // same way the first one was.
    this.session.newMatch();
    this.afterMove();
  }

  /** Between rounds: one is scored and the next is not yet dealt. */
  protected betweenRounds(): boolean {
    return this.session.roundOver() && !this.session.matchOver();
  }

  // --- messages ------------------------------------------------------------

  /** `replay`: a message that waited out its gap (gap), sent before whatever came since. */
  private handle(client: Client, type: string, message: unknown, replay = false): void {
    const seat = this.seatOf(client.sessionId);
    if (seat === null) return;

    // A player the table waits for who says anything at all is back: their
    // "back" may have been the message a flaky connection lost, and a table
    // left waiting on someone who is playing would refuse their every move.
    // (Not a Settings switch flipped on the way, nor a clip's receipt: that is
    // the app, not the player at the table.)
    // An 'away' still waiting out its gap is cancelled by the same messages.
    // A replayed message (one that waited out its gap) says neither: the
    // player sent it before whatever came since.
    if (!replay && type !== 'away' && type !== 'hears' && type !== 'voiceIn' && type !== 'heard') this.cancelDeferred(client, 'away');
    if (replay) {
      // Nothing to undo: see above.
    } else if (type !== 'away' && type !== 'hears' && type !== 'voiceIn' && type !== 'heard' && this.waiting.has(seat) && this.occupants[seat]!.connected) {
      this.waiting.delete(seat);
      this.holdChanged();
      if (type === 'back') return;
    }

    if (type === 'action' || type === 'move') {
      // Every other branch is gated on `started` or on a phase. Without this a
      // third joiner can act before the fourth player exists, and the fourth
      // arrives bound to a contract they never saw.
      if (!this.started) return;
      if (!this.withinBurst(client, 'move')) {
        // Only the sender hears about it, so a flood costs the others nothing.
        client.send(MSG.error, { reason: 'too fast' });
        return;
      }
      // A table standing still takes no moves: the player who paused it is on
      // the phone, or a friend is being waited for.
      if (this.isHeld()) {
        client.send(MSG.error, { reason: 'paused' });
        return;
      }
      const raw = (message as { action?: unknown } | undefined)?.action;
      // Rebuilt field by field from primitives by the game's normaliser, so no
      // object a client sent can reach the game or the authoritative state by
      // reference. A well-typed action carrying a hostile VALUE was enough to
      // poison a room and, at the next publish, take the whole process down.
      const action = this.def.normalize(this.session.state, seat, raw);
      if (!action) {
        client.send(MSG.error, { reason: 'malformed action' });
        return;
      }
      try {
        this.session.submit(action);
      } catch (err) {
        // The game rejects anything illegal; tell the client and carry on.
        client.send(MSG.error, { reason: (err as Error).message });
        return;
      }
      this.afterMove();
      return;
    }

    if (type === 'sit') {
      // Before the game starts, anyone may move to a free seat — that is how
      // friends pick teams. No state has advanced yet, so it is a pure swap.
      const target = (message as { seat?: number } | undefined)?.seat;
      if (this.started) return;
      // Number.isInteger also rejects NaN and any non-number, so a fractional
      // seat can no longer index past the end of `occupants` and throw.
      if (!Number.isInteger(target) || target! < 0 || target! >= this.seatCount || target === seat) return;
      // Each accepted change republishes to every client, so it needs the same
      // kind of gap the emotes have.
      const now = Date.now();
      if (now - (this.lastSitAt.get(client.sessionId) ?? 0) < SIT_GAP_MS) return;
      if (this.occupants[target!]!.sessionId !== null) return;
      this.lastSitAt.set(client.sessionId, now);
      this.occupants[target!] = this.occupants[seat]!;
      this.occupants[seat] = vacant();
      // Gifts only exist once the table has started, but should that ever
      // change, a gift follows the person, not the chair.
      this.gifts[target!] = this.gifts[seat]!;
      this.gifts[seat] = null;
      this.publish();
      return;
    }

    if (type === 'clock') {
      // Only before the start, only at a private table, only the host, and
      // only one of the offered lengths: quick play stays the same for everyone.
      // The latest choice wins, so one still waiting out its gap goes first.
      this.cancelDeferred(client, 'clock');
      const seconds = (message as { seconds?: unknown } | undefined)?.seconds;
      if (this.started || this.isPublic || seat !== this.actingHostSeat()) return;
      if (typeof seconds !== 'number' || !TURN_CHOICES.includes(seconds)) return;
      // Each accepted one republishes to every client: nothing to send for the
      // length already set, and at most one per gap otherwise.
      if (seconds * 1000 === this.turnMs) return;
      if (!this.gap(client, 'clock', message)) return;
      this.turnMs = seconds * 1000;
      this.publish();
      return;
    }

    if (this.handleGameMessage(client, seat, type, message)) return;

    if (type === 'pause') {
      this.cancelDeferred(client, 'pause');
      if (!this.canHold() || this.paused !== null) return;
      // Pause and resume republish to every client each time, so a loop of
      // them needs the gap a seat change has. Resume works only while paused,
      // so gating the pause bounds the loop; 'away' and 'back' likewise.
      if (!this.gap(client, 'pause', message)) return;
      this.paused = { by: seat, until: Date.now() + PAUSE_MAX_MS };
      this.holdChanged();
      return;
    }

    if (type === 'resume') {
      this.cancelDeferred(client, 'pause');
      if (this.paused === null) return;
      this.paused = null;
      this.holdChanged();
      return;
    }

    if (type === 'away') {
      // A call that did not drop the connection: wait for them as if it had.
      this.cancelDeferred(client, 'away');
      if (!this.waitsFor(seat) || this.waiting.has(seat)) return;
      if (!this.gap(client, 'away', message)) return;
      this.waiting.set(seat, Date.now() + WAIT_FOR_DROPPED_MS);
      this.holdChanged();
      return;
    }

    if (type === 'back') {
      if (!this.waiting.delete(seat)) return;
      this.holdChanged();
      return;
    }

    if (type === 'playOn') {
      // Stop waiting for everyone who dropped: their bots take the cards
      // (the moment the table may move) until they are back.
      if (this.waiting.size === 0) return;
      for (const s of this.waiting.keys()) this.gaveUp.add(s);
      this.waiting.clear();
      this.holdChanged();
      return;
    }

    if (type === 'start') {
      // The host (the table's creator) may start early; every empty seat
      // plays as a bot from here on. The table locks exactly as it does when
      // the last human sits down. While the host's phone is off the line,
      // whoever sits next in order may do it: a held lobby seat must not lock
      // everyone else out of starting.
      if (seat !== this.actingHostSeat() || this.started) return;
      this.lockTable();
      this.afterMove();
      return;
    }

    if (type === 'rematch' || type === 'rematchCancel') {
      if (!this.session.matchOver()) return;
      // Each one republishes to every client, so it needs the same gap `sit` has.
      const votedAt = Date.now();
      if (votedAt - (this.lastVoteAt.get(client.sessionId) ?? 0) < SIT_GAP_MS) return;
      this.lastVoteAt.set(client.sessionId, votedAt);
      if (type === 'rematch') this.rematchVotes.add(seat);
      else this.rematchVotes.delete(seat);
      if (type === 'rematch' && this.everyHumanVoted()) this.beginRematch();
      else this.publish();
      return;
    }

    if (type === 'rematchStart') {
      // The host can start without a full house; anyone who left is botted.
      if (seat !== this.actingHostSeat() || !this.session.matchOver()) return;
      this.beginRematch();
      return;
    }

    if (type === 'next') {
      // A vote, not a start: the first player to press used to deal again for
      // everyone, yanking the result sheet away from people still reading it.
      if (!this.betweenRounds()) return;
      // Pressed again: nothing changed, so nothing is republished.
      if (this.nextVotes.has(seat)) return;
      this.nextVotes.add(seat);
      if (!this.isHeld() && this.everyoneReady()) this.startNextRound();
      else this.publish();
      return;
    }

    if (type === 'emote') {
      // Fixed vocabulary + a per-seat gap; anything else is silently dropped.
      const id = (message as { id?: string } | undefined)?.id;
      if (typeof id !== 'string' || !EMOTE_IDS.includes(id)) return;
      const now = Date.now();
      if (now - (this.lastEmoteAt.get(client.sessionId) ?? 0) < EMOTE_GAP_MS) return;
      this.lastEmoteAt.set(client.sessionId, now);
      if (!config().emotes) return;
      const msg = { seat, id } as EmoteMessage;
      // To everyone the sender can reach (identity.ts), and to the sender.
      for (const other of this.clients) {
        const s = this.seatOf(other.sessionId);
        if (s !== null && s !== seat && !this.reaches(seat, s)) continue;
        other.send(MSG.emote, msg);
      }
      return;
    }

    if (type === 'voice') {
      // Push-to-talk. Relayed to the others at the table whose apps play
      // clips, and dropped: never stored, never logged. Only where voice is
      // on, from an app that records it, and only what checkClip accepts -
      // anything else is dropped without a word, and costs nothing.
      if (!this.voiceOn || !config().voice || !this.occupants[seat]!.voice) return;
      const m = message as { mime?: unknown; data?: unknown; ms?: unknown; loudness?: unknown } | undefined;
      const clip = checkClip(m?.mime, m?.data, m?.ms);
      if (clip === null) return;
      const loudness = loudnessOf(m?.loudness);
      let limiter = this.voiceLimits.get(client.sessionId);
      if (!limiter) this.voiceLimits.set(client.sessionId, (limiter = new VoiceLimiter()));
      if (!limiter.take(Date.now(), clip.ms)) return;
      const id = ++this.voiceSeq;
      const out = { from: seat, id, ms: clip.ms, mime: clip.mime, data: clip.data, ...(loudness === undefined ? {} : { loudness }) } as VoiceMessage;
      const to: number[] = [];
      const noReceipt: number[] = [];
      const sessions: string[] = [];
      for (const other of this.clients) {
        const s = this.seatOf(other.sessionId);
        if (s === null || s === seat || !this.hearsVoice(s) || !this.reaches(seat, s)) continue;
        other.send(MSG.voice, out);
        to.push(s);
        sessions.push(other.sessionId);
        if (!this.occupants[s]!.receipts) noReceipt.push(s);
      }
      this.voiceLedger.sent(id, client.sessionId, sessions, Date.now());
      // The speaker hears nothing back, only that the room took it (for the
      // rings on their own puck) and whom it went to: nobody at all is said
      // at once, and which of them cannot confirm, so no app waits on them.
      const echo = { from: seat, id, ms: clip.ms, mime: clip.mime, to, ...(noReceipt.length > 0 ? { noReceipt } : {}) } as VoiceMessage;
      client.send(MSG.voice, echo);
      return;
    }

    if (type === 'heard') {
      // A clip has started playing at this seat. Believed only from a seat it
      // was sent to, once, and passed only to a speaker whose app reads it.
      const speakerId = this.voiceLedger.heard((message as { id?: unknown } | undefined)?.id, client.sessionId, Date.now());
      if (speakerId === null) return;
      const speakerSeat = this.seatOf(speakerId);
      const speaker = this.clients.find((c) => c.sessionId === speakerId);
      if (speakerSeat === null || !speaker || !this.occupants[speakerSeat]!.receipts) return;
      const heard = { id: (message as { id: number }).id, by: seat } as VoiceHeardMessage;
      speaker.send(MSG.voiceHeard, heard);
      return;
    }

    if (type === 'voiceIn') {
      // At a public table strangers' clips reach only the seats that asked for
      // them here. Republished (the speaker's app shows who hears), so it gets
      // the same gap a vote has.
      const o = this.occupants[seat]!;
      const on = (message as { on?: unknown } | undefined)?.on;
      if (typeof on !== 'boolean') return;
      if (on && !o.speaksVoice) return;
      const at = Date.now();
      if (at - (this.lastVoiceInAt.get(client.sessionId) ?? 0) < SIT_GAP_MS) return;
      this.lastVoiceInAt.set(client.sessionId, at);
      if (o.voiceIn === on) return;
      o.voiceIn = on;
      this.publish();
      return;
    }

    if (type === 'hears') {
      // Only an app that joined speaking voice may say it hears again: an old
      // one could not play what it would be sent. Nothing is published - no
      // one else's view depends on it, and a toggling client costs nothing.
      const o = this.occupants[seat]!;
      const on = (message as { on?: unknown } | undefined)?.on;
      if (typeof on !== 'boolean') return;
      if (on && !o.speaksVoice) return;
      o.voice = on;
      return;
    }

    if (type === 'gift') {
      // Only at a table that is playing: the lobby draws no pucks to land on,
      // and its seats still change hands.
      if (!this.started || !config().gifts) return;
      const m = message as { id?: unknown; to?: unknown } | undefined;
      const id = m?.id;
      if (typeof id !== 'string' || !GIFT_IDS.includes(id)) return;
      // One other seat, or everyone else. Anything else — the sender's own
      // seat, 7, '1', 'everyone' — is dropped and does not count as a send.
      let to: number[];
      if (m?.to === 'table') {
        to = this.seats().filter((s) => s !== seat);
      } else if (Number.isInteger(m?.to) && (m!.to as number) >= 0 && (m!.to as number) < this.seatCount && m!.to !== seat) {
        to = [m!.to as number];
      } else {
        return;
      }
      // Nobody is sent a gift their app cannot draw (an older app): the
      // sender's device pays for exactly the seats in the echo. With nobody
      // left it is dropped, and does not count as a send.
      to = to.filter((t) => this.seesGifts(t) && this.reaches(seat, t));
      if (to.length === 0) return;
      const now = Date.now();
      if (now - (this.lastGiftAt.get(client.sessionId) ?? 0) < GIFT_GAP_MS) return;
      this.lastGiftAt.set(client.sessionId, now);
      // No coins are checked here, and none can be: there are no accounts, and
      // the sender's device pays on seeing this echo. A forged free gift gains
      // its forger nothing and costs nobody anything — the receiver is given
      // nothing but a picture beside their name.
      for (const t of to) this.gifts[t] = id;
      const msg = { from: seat, to, id } as GiftMessage;
      // Sent, not published: no publish(), so a gift never re-sends views or
      // wakes a director. The badge rides along in the seats on the next publish,
      // which is what a reconnecting player reads. Like an emote, to everyone the
      // sender can reach (identity.ts) and to the sender, who pays on this echo:
      // a gift between two others must not fly past someone who blocked either.
      for (const other of this.clients) {
        const s = this.seatOf(other.sessionId);
        if (s !== null && s !== seat && !this.reaches(seat, s)) continue;
        other.send(MSG.gift, msg);
      }
    }
  }

  /**
   * At most one 'pause', 'away' or 'clock' of each kind per SIT_GAP_MS from one
   * connection, without ever losing the latest: one that comes inside the gap
   * is not dropped but waits it out, then goes through `handle` again, so every
   * condition is checked afresh (a 'back' or 'resume' meanwhile cancels it, and
   * so does a later message of the same kind). Dropping it lost state: away,
   * back, away in a quarter of a second left the table not waiting for a
   * player whose app was in the background.
   */
  private gap(client: Client, kind: string, message: unknown): boolean {
    const key = `${client.sessionId}:${kind}`;
    const now = Date.now();
    const at = this.lastGapAt.get(key) ?? 0;
    if (now - at >= SIT_GAP_MS) {
      this.lastGapAt.set(key, now);
      return true;
    }
    this.cancelDeferred(client, kind);
    const timer = setTimeout(
      () => {
        this.deferred.delete(key);
        this.dispatch(client, kind, message, true);
      },
      // A millisecond over, so the retry is never a hair inside the gap.
      at + SIT_GAP_MS - now + 1,
    );
    this.deferred.set(key, { timer, message });
    return false;
  }

  /** May this connection send one more of this kind (Bucket)? For messages where each one counts and a gap would lose some. */
  protected withinBurst(client: Client, kind: string): boolean {
    const key = `${client.sessionId}:${kind}`;
    let bucket = this.buckets.get(key);
    if (!bucket) this.buckets.set(key, (bucket = new Bucket()));
    return bucket.take(Date.now());
  }

  /** Drop a message of this kind still waiting out its gap (gap). */
  private cancelDeferred(client: Client, kind: string): void {
    const key = `${client.sessionId}:${kind}`;
    const waiting = this.deferred.get(key);
    if (waiting === undefined) return;
    clearTimeout(waiting.timer);
    this.deferred.delete(key);
  }

  protected afterMove(): void {
    // Score the series exactly once per match, however many publishes follow.
    if (this.session.matchOver() && this.lastRecordedMatch !== this.matchNumber) {
      this.lastRecordedMatch = this.matchNumber;
      const credit = this.matchCredit();
      for (const w of this.session.winners() ?? []) this.series[w] = (this.series[w] ?? 0) + credit;
    }
    if (this.isHeld() || this.session.matchOver()) this.stopTimer();
    else this.armTimer();
    if (this.betweenRounds() && !this.isHeld()) {
      // Everyone said they were ready while the table stood still: go now.
      if (this.everyoneReady()) {
        this.startNextRound();
        return;
      }
      this.armNext();
    } else {
      this.stopNext();
    }
    this.publish();
  }

  // --- the next round --------------------------------------------------------

  /**
   * Is this seat out of the match (a busted stack at Hold'em, too little left
   * for the minimum at Blackjack or Baccarat)? It plays no more rounds, so
   * nothing - the next-round vote, a private table's wait - waits on it.
   * Never at Bela or Osmice, where every seat plays to the end.
   */
  protected isOut(seat: number): boolean {
    return this.def.seatStatus(this.session.state, seat) === 'out';
  }

  /**
   * Every player at the table who is on the line, and still in the match, has
   * said they are ready. A busted player watching the bots play on does not
   * hold up the others; when they are the only people left on the line, their
   * own press still deals the next round (otherwise the countdown does).
   */
  private everyoneReady(): boolean {
    const humans = this.seats().filter((s) => this.onLine(s) && this.session.humanSeats.has(s));
    const playing = humans.filter((s) => !this.isOut(s));
    const voters = playing.length > 0 ? playing : humans;
    return voters.length > 0 && voters.every((s) => this.nextVotes.has(s));
  }

  /** The finished round's countdown: armed once per round, however many publishes follow. */
  private armNext(): void {
    // Nothing moves between rounds, so the move count names the round.
    const round = this.session.moveCount;
    if (this.nextTimer !== null && this.nextFor === round) return;
    // Nobody on the line: nothing to count down for, and no reason for bots
    // to play whole rounds to an empty room.
    const anyone = this.seats().some((s) => this.onLine(s));
    if (!anyone) {
      this.stopNext();
      return;
    }
    if (this.nextTimer !== null) clearTimeout(this.nextTimer);
    this.nextFor = round;
    const ms = this.nextRoundMs();
    this.nextEndsAt = Date.now() + ms;
    this.nextTimer = setTimeout(() => {
      this.nextTimer = null;
      try {
        if (this.betweenRounds() && !this.isHeld()) this.startNextRound();
      } catch (err) {
        console.error(`[${this.def.meta.id}] next-round timer failed:`, err);
      }
    }, ms);
  }

  private stopNext(): void {
    if (this.nextTimer !== null) clearTimeout(this.nextTimer);
    this.nextTimer = null;
    this.nextEndsAt = 0;
    this.nextFor = -1;
    if (!this.betweenRounds()) this.nextVotes.clear();
  }

  private startNextRound(): void {
    this.stopNext();
    this.nextVotes.clear();
    this.session.startNextRound();
    this.afterMove();
  }

  // --- pausing and waiting -----------------------------------------------------

  /** Pausing and waiting are for friends: a private table, mid-match. */
  private canHold(): boolean {
    return !this.isPublic && this.started && !this.session.matchOver();
  }

  /** Does the table stand still for this seat's dropped connection? Not for a seat out of the match: it has nothing to play. */
  private waitsFor(seat: number): boolean {
    return this.canHold() && this.session.humanSeats.has(seat) && !this.isOut(seat);
  }

  protected isHeld(): boolean {
    return this.paused !== null || this.waiting.size > 0;
  }

  /**
   * Hand a seat to its bot - now, or the moment the table may move again.
   * setSeatHuman(false) runs the bots at once, so doing it during a hold would
   * play cards while everyone was told the table was standing still.
   */
  private handToBot(seat: number): void {
    if (this.isHeld()) this.gaveUp.add(seat);
    else this.session.setSeatHuman(seat, false);
  }

  /** Something about the hold changed: reschedule it, and let the table move if it may. */
  private holdChanged(): void {
    this.scheduleHold();
    if (!this.isHeld() && this.gaveUp.size > 0) {
      const seats = [...this.gaveUp];
      this.gaveUp.clear();
      for (const s of seats) this.session.setSeatHuman(s, false);
    }
    this.afterMove();
  }

  /**
   * One timer for whatever ends first: the pause running out, or a wait. Waits
   * do not run out during a pause - they are checked again when it ends.
   */
  private scheduleHold(): void {
    if (this.holdTimer !== null) clearTimeout(this.holdTimer);
    this.holdTimer = null;
    const ends = this.paused !== null ? [this.paused.until] : [...this.waiting.values()];
    if (ends.length === 0) return;
    const at = Math.min(...ends);
    this.holdTimer = setTimeout(() => {
      this.holdTimer = null;
      try {
        const now = Date.now();
        if (this.paused !== null && this.paused.until <= now) this.paused = null;
        if (this.paused === null) {
          for (const [s, until] of [...this.waiting]) {
            if (until <= now) {
              this.waiting.delete(s);
              this.gaveUp.add(s);
            }
          }
        }
        this.holdChanged();
      } catch (err) {
        console.error(`[${this.def.meta.id}] hold timer failed:`, err);
      }
    }, Math.max(0, at - Date.now()));
  }

  protected holdInfo(): HoldPublic | undefined {
    if (!this.isHeld()) return undefined;
    const now = Date.now();
    return {
      ...(this.paused !== null ? { paused: { by: this.paused.by, msLeft: Math.max(0, this.paused.until - now) } } : {}),
      waiting: [...this.waiting].map(([seat, until]) => ({ seat, msLeft: Math.max(0, until - now) })),
    };
  }

  /**
   * Who may do the host's things right now: the host, or - while the host's
   * connection is down - whoever is connected, in seat order. Their seat is
   * held for them now for a long time, and nobody else must be locked out of
   * starting, rematching or picking the clock meanwhile.
   */
  protected actingHostSeat(): number | null {
    const host = this.hostId === null ? null : this.seatOf(this.hostId);
    if (host !== null && this.occupants[host]!.connected) return host;
    const next = this.seats().find((s) => this.onLine(s));
    return next ?? host;
  }

  // --- the clock ----------------------------------------------------------------

  /** The people the table is waiting on right now. */
  private humanActors(): number[] {
    return this.session.actors().filter((s) => this.session.humanSeats.has(s));
  }

  /**
   * Is the decision in front of the table still the one the running clock was
   * armed for? Session.decisionId names it: for one seat on turn, the seat and
   * the move count; for a betting window, the window's own name, which stays
   * the same while seats bet and answer in it — so answering early or late
   * never restarts the clock for the others.
   */
  private sameDecision(): boolean {
    return this.turnTimer !== null && this.turnDecision === this.session.decisionId();
  }

  /** Nobody waits forever: a seat that stalls is played by its bot (or takes the game's default). */
  private armTimer(): void {
    // Nothing is on the clock until the table is actually playing.
    if (!this.started) {
      this.stopTimer();
      return;
    }
    if (this.humanActors().length === 0) {
      this.stopTimer();
      return;
    }
    // The SAME DECISION is still pending: leave that clock alone. afterMove()
    // runs on every publish, including an unrelated seat's disconnect, and
    // restarting here handed the actor a fresh clock each time.
    //
    // Keyed on the decision and not the seat, because a player often gets two
    // in a row — announce and then lead, or win a trick and lead the next. On a
    // seat key those two share one clock, and after a timeout (which leaves the
    // same seat on turn) nothing arms at all and the table stops dead.
    if (this.sameDecision()) return;
    this.stopTimer();

    this.turnEndsAt = Date.now() + this.turnMs;
    this.turnDecision = this.session.decisionId();
    this.turnActors = this.humanActors();
    this.turnTimer = setTimeout(() => {
      // Spend the handle FIRST: everything below re-enters armTimer, and a
      // stale non-null handle there reads as "a clock is already running".
      this.turnTimer = null;
      try {
        // Close the window only if it is still the one this clock was armed
        // for — a disconnect may have let a bot move on, and that seat gets its
        // own clock rather than having its move played early. Every person
        // still owed a decision takes the game's default (at Bela: the bot's
        // move for them, exactly as a timeout always played).
        if (this.humanActors().some((s) => this.turnActors.includes(s))) this.session.closeWindow();
      } catch (err) {
        // A throw here would otherwise escape to the process and leave the room
        // with no clock and a human on turn — the same freeze, by another road.
        console.error(`[${this.def.meta.id}] turn timer failed:`, err);
      }
      // Unconditionally: a room must never be left with a human on turn and
      // nothing armed.
      this.afterMove();
    }, this.turnMs);
  }

  private stopTimer(): void {
    if (this.turnTimer) clearTimeout(this.turnTimer);
    this.turnTimer = null;
    this.turnEndsAt = 0;
    this.turnDecision = null;
    this.turnActors = [];
  }

  // --- publishing ----------------------------------------------------------

  /**
   * A seat a clip goes to: a person on the line whose app plays voice clips -
   * and, at a public table, who asked for strangers' clips here ('voiceIn'),
   * while the config allows them at all.
   */
  private hearsVoice(seat: number): boolean {
    const o = this.occupants[seat]!;
    return o.sessionId !== null && o.connected && o.voice && (!this.isPublic || (o.voiceIn && config().strangerClips));
  }

  /** Nothing a player sends reaches a seat across a block, in either direction (identity.ts). */
  private reaches(from: number, to: number): boolean {
    return !blocksEither(this.occupants[from]!, this.occupants[to]!);
  }

  /** Voice at this table right now: the host's switch, the config's, and (public) the stranger switch. */
  protected voiceLive(): boolean {
    return this.voiceOn && config().voice && (!this.isPublic || config().strangerClips);
  }

  /** A connection gone for good: its rate limits go with it (they were never pruned). */
  private forget(sessionId: string | null): void {
    if (sessionId === null) return;
    this.lastEmoteAt.delete(sessionId);
    this.lastSitAt.delete(sessionId);
    this.lastVoteAt.delete(sessionId);
    this.lastGiftAt.delete(sessionId);
    this.voiceLimits.delete(sessionId);
    this.lastVoiceInAt.delete(sessionId);
    for (const key of [...this.buckets.keys()]) if (key.startsWith(`${sessionId}:`)) this.buckets.delete(key);
    // The pause, away and clock gaps, and any of those still waiting one out.
    for (const key of [...this.lastGapAt.keys()]) if (key.startsWith(`${sessionId}:`)) this.lastGapAt.delete(key);
    for (const [key, { timer }] of [...this.deferred]) {
      if (!key.startsWith(`${sessionId}:`)) continue;
      clearTimeout(timer);
      this.deferred.delete(key);
    }
  }

  /** A seat a gift can reach: a person whose app draws gifts, or no person at all. */
  private seesGifts(seat: number): boolean {
    const o = this.occupants[seat]!;
    return o.sessionId === null || o.gifts;
  }

  /** Every seat as the table sees it. */
  protected seatPublic(): SeatPublic[] {
    return this.occupants.map((o, i) => ({
      seat: i,
      name: o.name || `Igrač ${i + 1}`,
      avatar: o.avatar,
      connected: o.connected,
      bot: !this.session.humanSeats.has(i),
      ...(this.gifts[i] ? { gift: this.gifts[i]! } : {}),
      ...(this.seesGifts(i) ? { seesGifts: true as const } : {}),
      // The one thing about a seat an app can block or report by: the digest, never the ID its app sent (identity.ts).
      ...(o.sessionId !== null && o.installId !== '' ? { installId: o.installId } : {}),
      // Whom a clip reaches: at a public table only a seat that opted in, while strangers' clips are allowed at all.
      ...(o.sessionId !== null && o.voice && (!this.isPublic || (o.voiceIn && config().strangerClips)) ? { hearsVoice: true as const } : {}),
    }));
  }

  /** Where the table is: still filling, playing, or a match finished. */
  protected status(): 'waiting' | 'playing' | 'finished' {
    return this.session.matchOver() ? 'finished' : this.started ? 'playing' : 'waiting';
  }

  /** Who the running clock waits on and how long it has, or nothing when no clock runs. */
  protected windowPublic(): { seats: number[]; msLeft: number; totalMs: number } | undefined {
    if (this.turnEndsAt === 0) return undefined;
    const seats = this.humanActors().filter((s) => this.turnActors.includes(s));
    return { seats, msLeft: Math.max(0, this.turnEndsAt - Date.now()), totalMs: this.turnMs };
  }

  /** Rematch votes from people still on the line only. */
  protected liveRematchVotes(): number[] {
    return [...this.rematchVotes].filter((s) => this.onLine(s));
  }

  /**
   * Send each client its own view, and broadcast the (public) event stream.
   * Events are drained ONCE and shared; views are per seat.
   */
  protected publish(): void {
    // A game may keep some events off the wire: at Bela `declarationSkipped`
    // is only ever emitted for a seat that HAD something to declare, so
    // broadcasting it would tell the table exactly what staying quiet hides.
    let drained = this.session.drainEvents();
    if (this.started && this.opening.length > 0) {
      // The deal comes before anything the bots did once the table locked.
      drained = [...this.opening, ...drained];
      this.opening = [];
    }
    const events = drained.filter((e) => this.def.isEventPublic(e));
    const room = this.roomMessage(events);
    // Views first: a client must know its own seat before the event stream
    // arrives, or the first batch cannot be attributed to anyone.
    for (const client of this.clients) {
      const seat = this.seatOf(client.sessionId);
      if (seat === null) continue;
      const view = this.session.view(seat);
      // The deck is dealt when the room is created, but seats are still being
      // chosen — so a client could walk the free seats and read the deck
      // before anybody else arrived. The waiting room draws no cards, so
      // withholding them until the table locks costs nothing.
      client.send(MSG.view, { seat, view: this.started ? view : this.preStartView(view) });
    }
    this.broadcast(MSG.room, room);
  }

  override onDispose(): void {
    liveCodes.delete(this.roomId);
    this.stopTimer();
    this.stopNext();
    if (this.holdTimer !== null) clearTimeout(this.holdTimer);
    this.holdTimer = null;
    for (const { timer } of this.deferred.values()) clearTimeout(timer);
    this.deferred.clear();
  }
}
