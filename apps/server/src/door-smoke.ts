import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import type { Room } from 'colyseus.js';
import {
  BANNED_CODE,
  BLOCKED_CODE,
  MAINTENANCE_CODE,
  MSG,
  NO_SUCH_ROOM_CODE,
  ROOM_NAME_MODES,
  ROOM_NAMES,
  UPDATE_APP_CODE,
  WRONG_GAME_CODE,
  type EmoteMessage,
  type GameId,
  type GameRoomMessage,
} from './protocol';
import { publishedId } from './identity';
import { SAME_ORIGIN_CODE } from './room/GameRoom';
import { claimIp, Client } from './smoke-address';

/**
 * The door of every game, tried for real. The rules live in one shared room
 * (room/GameRoom.ts); this shows that each game's table is behind them, by
 * being refused at it:
 *
 *   npx tsx src/door-smoke.ts        # spawns its own servers, about half a minute
 *
 * - closed for maintenance, and an app too old: nobody sits down at any game;
 * - a banned installation is refused at each game;
 * - a block refuses the seat at each game's public table, both ways round, and
 *   the table shows the digest a block or a report names, never the ID;
 * - an emote does not cross a block at a private table of any game;
 * - a code of another game is refused as such, and an app from before the
 *   other games is told there is no such table;
 * - one game closed on its own (gamesOff) leaves the others open, and /health
 *   stops listing it;
 * - one seat per network at each game's public table, also against a held seat
 *   and a seat reserved before the start - while a dropped player still walks
 *   back into their own seat, and quick play still finds them a table;
 * - an app that was killed takes its own held seat over, in quick play and by
 *   code, and the next stranger joins it there - but only the same installation
 *   from the same address does, only while the seat's connection is down, and a
 *   refused join costs the seat nothing;
 * - no frame a client can send stops the server, an exception that escapes a
 *   room does not either, and a stop signal closes every table properly.
 */

const newId = () => randomBytes(16).toString('hex');
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Bela under the name its shipped apps join by; the others under their own. */
const ROOMS: [GameId, string][] = [['bela', ROOM_NAME_MODES], ...(Object.entries(ROOM_NAMES) as [GameId, string][]).filter(([g]) => g !== 'bela')];

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`[door-smoke] ${ok ? 'ok  ' : 'FAIL'} ${what}`);
  if (!ok) failures++;
}

let n = 0;
/** A client nobody has seen: its own address, so the one-seat-per-network rule stays out of the way. */
function fresh(): void {
  n++;
  claimIp(`10.2.${Math.floor(n / 250)}.${(n % 250) + 1}`);
}

async function refusedWith(p: Promise<Room>): Promise<number | null> {
  try {
    const room = await p;
    await room.leave(true);
    return null;
  } catch (e) {
    return (e as { code?: number }).code ?? -1;
  }
}

/**
 * What the own server does at a word from this smoke, over the IPC channel: an
 * exception nobody catches, as a timer in a room could throw one, or a signal
 * where the system has none to send (Windows only ever kills).
 */
const FAULTS = `process.on('message', (m) => {
  if (m === 'throw') setTimeout(() => { throw new Error('planted by the smoke'); });
  else process.emit(m);
});
process.on('disconnect', () => process.exit(1));`;

const children: ChildProcess[] = [];
/** The own server the last part breaks on purpose: its process, and everything it wrote to stderr. */
async function breakable(port: number): Promise<{ host: string; child: ChildProcess; stderr: () => string }> {
  const root = process.cwd().replace(/[\\/]apps[\\/]server$/, '');
  const child = spawn(process.execPath, ['--import', 'tsx', '--import', `data:text/javascript,${encodeURIComponent(FAULTS)}`, `${root}/apps/server/src/index.ts`], {
    cwd: root,
    env: { ...process.env, PORT: String(port), CONFIG_JSON: '{}' },
    stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
  });
  children.push(child);
  let err = '';
  child.stderr?.on('data', (d) => (err += d));
  await answers(port);
  return { host: `127.0.0.1:${port}`, child, stderr: () => err };
}

async function answers(port: number): Promise<void> {
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(`http://127.0.0.1:${port}/health`)).ok) return;
    } catch {
      // not yet
    }
    await wait(200);
  }
  throw new Error(`the server on ${port} never answered /health`);
}

async function server(port: number, config: Record<string, unknown>): Promise<string> {
  const root = process.cwd().replace(/[\\/]apps[\\/]server$/, '');
  const child = spawn(process.execPath, [`${root}/node_modules/tsx/dist/cli.mjs`, `${root}/apps/server/src/index.ts`], {
    cwd: root,
    env: { ...process.env, PORT: String(port), CONFIG_JSON: JSON.stringify(config) },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  children.push(child);
  child.stderr?.on('data', (d) => process.stderr.write(`[own server ${port}] ${d}`));
  await answers(port);
  return `127.0.0.1:${port}`;
}

interface Side {
  room: Room;
  last: GameRoomMessage | null;
  emotes: EmoteMessage[];
}
function side(room: Room): Side {
  const s: Side = { room, last: null, emotes: [] };
  room.onMessage(MSG.room, (m: GameRoomMessage) => (s.last = m));
  room.onMessage(MSG.emote, (m: EmoteMessage) => s.emotes.push(m));
  room.onMessage('*', () => {});
  room.onError(() => {});
  return s;
}

/** The seats of a room message, whichever of the two shapes it has. */
type Shown = { seat: number; name: string; connected: boolean; installId?: string };
function seatsIn(s: Side): Shown[] {
  return (s.last?.players ?? (s.last as unknown as { seats?: Shown[] } | null)?.seats ?? []) as Shown[];
}

type Reservation = Parameters<InstanceType<typeof Client>['consumeSeatReservation']>[0];
/** A seat reserved over HTTP, as the matchmaker hands it out; the socket is opened later, or never. */
async function reserve(host: string, code: string, join: Record<string, unknown>): Promise<Reservation> {
  const res = await fetch(`http://${host}/matchmake/joinById/${code}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(join),
  });
  return (await res.json()) as Reservation;
}

/** Quick play as the shipped apps ask for it: any open table, and on 4300 a fresh one. */
function quickPlay(client: InstanceType<typeof Client>, name: string, join: Record<string, unknown>): Promise<Room> {
  return client.joinOrCreate(name, join).catch((e: { code?: number }) => {
    if (e.code !== SAME_ORIGIN_CODE) throw e;
    return client.create(name, join);
  });
}

/** One seat per network at a public table, tried the ways a second seat once got in. */
async function oneSeat(host: string, game: GameId, name: string, join: Record<string, unknown>): Promise<void> {
  const client = new Client(`ws://${host}`);
  fresh();
  const ours = `10.3.0.${++n}`;
  const theirs = `10.3.1.${n}`;
  const third = `10.3.2.${n}`;

  claimIp(ours);
  let A = side(await client.create(name, { ...join, name: 'A' }));
  const code = A.room.roomId;
  claimIp(theirs);
  const B = side(await client.joinById(code, { ...join, name: 'B' }));
  claimIp(ours);
  check((await refusedWith(client.joinById(code, { ...join, name: 'A2' }))) === SAME_ORIGIN_CODE, `${game}: a second seat from one network is refused (${SAME_ORIGIN_CODE})`);

  // --- a dropped seat, held: nobody else from there, and its own player back in it ---
  const back = async (when: string) => {
    const seat = seatsIn(B).find((p) => p.name === 'A')?.seat;
    const token = A.room.reconnectionToken;
    await A.room.leave(false);
    await wait(200);
    check(seatsIn(B).find((p) => p.name === 'A')?.connected === false, `${game}: ${when}, A's connection drops and the seat is held`);
    return async () => {
      A = side(await client.reconnect(token));
      await wait(200);
      const now = seatsIn(B).filter((p) => p.name === 'A' && p.connected);
      check(now.length === 1 && now[0]!.seat === seat, `${game}: ${when}, A walks back into their own seat with its token`);
    };
  };
  let again = await back('in the lobby');
  check((await refusedWith(client.joinById(code, { ...join, name: 'A2' }))) === SAME_ORIGIN_CODE, `${game}: a second seat next to the held one is refused too (${SAME_ORIGIN_CODE})`);
  // An app that was killed has no token, and one that sends no ID cannot say whose seat it
  // is (takeOver, for one that does). B's table is not theirs again yet, but they are playing.
  const quick = await quickPlay(client, name, { ...join, name: 'A3' });
  check(quick.roomId !== code, `${game}: and quick play finds a killed app without an ID another table meanwhile`);
  await quick.leave(true);
  await again();

  // --- seats reserved before the start and opened after it ---
  const second = await reserve(host, code, { ...join, name: 'A4' });
  claimIp(third);
  const late = await reserve(host, code, { ...join, name: 'C' });
  A.room.send('start', {});
  await wait(300);
  check(A.last?.status === 'playing', `${game}: A starts the table`);
  claimIp(ours);
  check((await refusedWith(client.consumeSeatReservation(second))) === SAME_ORIGIN_CODE, `${game}: a second seat reserved before the start is refused after it (${SAME_ORIGIN_CODE})`);
  claimIp(third);
  check((await refusedWith(client.consumeSeatReservation(late))) === null, `${game}: a stranger's, reserved as early, still sits down`);
  claimIp(ours);
  again = await back('mid-match');
  await again();
  await Promise.all([A.room.leave(true), B.room.leave(true)]);
}

/** Colyseus: a reconnection token nobody holds a seat for any more. */
const TOKEN_EXPIRED_CODE = 4214;

/** An app that was killed takes its own held seat over, and nobody else does. */
async function takeOver(host: string, game: GameId, name: string, join: Record<string, unknown>): Promise<void> {
  const client = new Client(`ws://${host}`);
  const ours = `10.4.0.${++n}`;
  const theirs = `10.4.1.${n}`;
  const elsewhere = `10.4.2.${n}`;
  const idA = newId();
  const idC = newId();
  const a = { ...join, name: 'A', installId: idA };
  const c = { ...join, name: 'C', installId: idC };

  // --- killed, quick play, and then a stranger's quick play ---
  claimIp(ours);
  let A = side(await quickPlay(client, name, a));
  const code = A.room.roomId;
  let token = A.room.reconnectionToken;
  await A.room.leave(false);
  await wait(200);
  A = side(await quickPlay(client, name, a));
  check(A.room.roomId === code, `${game}: an app that was killed is back at its own table with quick play`);
  claimIp(theirs);
  const C = side(await quickPlay(client, name, c));
  await wait(200);
  check(C.room.roomId === code && seatsIn(C).filter((p) => p.connected).length === 2, `${game}: and the next stranger joins them there (${seatsIn(C).filter((p) => p.connected).length} on the line)`);
  claimIp(ours);
  check((await refusedWith(client.reconnect(token))) === TOKEN_EXPIRED_CODE, `${game}: the token of the seat that was taken over is dead (${TOKEN_EXPIRED_CODE})`);

  /** A's seats at the table, as C sees them. */
  const seatsOfA = () => seatsIn(C).filter((p) => p.installId === publishedId(idA));
  // Not the chair the room would give a newcomer first, so that coming back to it means something.
  A.room.send('sit', { seat: seatsIn(C).length - 1 });
  await wait(200);
  const seat = seatsOfA()[0]?.seat;
  const drop = async () => {
    token = A.room.reconnectionToken;
    await A.room.leave(false);
    await wait(200);
  };
  const inPlace = () => seatsOfA().length === 1 && seatsOfA()[0]!.seat === seat && seatsOfA()[0]!.connected;

  // --- who does not get it: a seat on the line for nobody, a held one only for its own app at its own address ---
  check((await refusedWith(client.joinById(code, a))) === SAME_ORIGIN_CODE && inPlace(), `${game}: a seat whose player is on the line is not taken over, by the same app either (${SAME_ORIGIN_CODE})`);
  await drop();
  check((await refusedWith(client.joinById(code, { ...a, installId: newId() }))) === SAME_ORIGIN_CODE, `${game}: the held seat is not another app's from the same network (${SAME_ORIGIN_CODE})`);
  check((await refusedWith(client.joinById(code, { ...a, installId: publishedId(idA) }))) === SAME_ORIGIN_CODE, `${game}: nor for the digest the table shows (${SAME_ORIGIN_CODE})`);
  check((await refusedWith(client.joinById(code, { ...a, blocked: [publishedId(idC)] }))) === BLOCKED_CODE, `${game}: its own app is refused like anyone when a block stands in the way (${BLOCKED_CODE})`);
  claimIp(elsewhere);
  const copy = await client.joinById(code, a);
  await wait(200);
  check(seatsOfA().length === 2 && seatsOfA().some((p) => p.seat === seat && !p.connected), `${game}: the same ID from another address leaves the held seat alone`);
  await copy.leave(true);
  claimIp(ours);
  const back = await client.reconnect(token).catch(() => null);
  check(back !== null, `${game}: and none of it cost the player their seat: the token still works`);
  if (back === null) return void (await C.room.leave(true));
  A = side(back);
  await wait(200);

  // --- by code, and two at once ---
  await drop();
  A = side(await client.joinById(code, a).catch((e: { code?: number }) => {
    check(false, `${game}: by its code, a killed app is let in (${e.code})`);
    return client.reconnect(token);
  }));
  await wait(200);
  check(inPlace(), `${game}: by its code too, into the same chair`);
  await drop();
  const both = [await reserve(host, code, a), await reserve(host, code, a)];
  const opened = await Promise.all(both.map((r) => client.consumeSeatReservation(r).catch((e: { code?: number }) => e.code ?? -1)));
  await wait(200);
  const inside = opened.filter((o): o is Room => typeof o !== 'number');
  check(inside.length === 1 && opened.includes(SAME_ORIGIN_CODE) && inPlace(), `${game}: of two joins at the same instant one gets the seat and the other ${SAME_ORIGIN_CODE}`);
  if (inside.length !== 1) return void (await Promise.all([...inside, C.room].map((r) => r.leave(true))));
  A = side(inside[0]!);

  // --- the table starts between the reservation and the socket ---
  await drop();
  const early = await reserve(host, code, a);
  C.room.send('start', {});
  await wait(300);
  const bot = () => (seatsIn(C)[seat!] as { bot?: boolean } | undefined)?.bot;
  check(C.last?.status === 'playing' && bot() === true, `${game}: the table starts with a bot in the held seat`);
  const matches = C.last?.matchNumber;
  let mine: number | undefined;
  const late = await client.consumeSeatReservation(early).catch(() => null);
  late?.onMessage(MSG.view, (m: { seat: number }) => (mine = m.seat));
  if (late) A = side(late);
  await wait(300);
  check(late !== null && inPlace() && mine === seat && bot() === false, `${game}: and its player takes it over from the bot, in the same chair`);
  check(C.last?.status === 'playing' && C.last.matchNumber === matches, `${game}: the match goes on`);
  await Promise.all([A.room.leave(true), C.room.leave(true)]);
}

/** Nothing one client sends, and no exception out of one room, ends the others' tables; a stop signal ends them properly. */
async function staysUp(port: number): Promise<void> {
  const { host, child, stderr } = await breakable(port);
  const client = new Client(`ws://${host}`);
  const base = { voice: true, gifts: true, receipts: true, proto: 1 };
  const up = async () => child.exitCode === null && (await fetch(`http://${host}/health`).then((r) => r.ok, () => false));
  fresh();
  const other = side(await client.create(ROOM_NAME_MODES, { ...base, name: 'V', private: true }));
  let closed: number | null = null;
  other.room.onLeave((code) => (closed = code));
  other.room.send('start', {});

  for (const [game, name] of ROOMS) {
    fresh();
    const sender = side(await client.create(name, { ...base, games: [game], name: 'X', private: true }));
    let out = false;
    sender.room.onLeave(() => (out = true));
    // The two names Colyseus itself finds in the map of handlers, each with what cannot be made a string.
    for (const type of ['*', '__no_message_handler']) for (const m of [{ toString: 1 }, { toString: null, valueOf: 1 }, [[]], null]) sender.room.send(type, m);
    await wait(200);
    const alive = await up();
    check(alive && !out && closed === null && !/uncaught exception/.test(stderr()), `${game}: a message named like a handler, with a payload no string can be made of, costs nobody anything`);
    if (!alive) return;
    await sender.room.leave(true);
  }

  child.send('throw');
  await wait(500);
  check(/uncaught exception \(server stays up\): Error: planted by the smoke/.test(stderr()), 'an exception escapes a room, and is logged');
  check((await up()) && closed === null && other.room.connection.isOpen, 'the server and the table next to it carry on');
  if (!(await up())) return;

  const exited = new Promise<number | null>((r) => child.once('exit', (code) => r(code)));
  // Twice, as a terminal and tsx between them send it: the second must not cut the first short.
  for (let i = 0; i < 2; i++) {
    if (process.platform === 'win32') child.send('SIGTERM');
    else child.kill('SIGTERM');
  }
  const code = await Promise.race([exited, wait(8000).then(() => 'still running' as const)]);
  await wait(100);
  check(code === 0, `a stop signal ends the process, with 0 (${code})`);
  check(closed === 4000, `and it closed the table first (close code ${closed})`);
}

async function main(): Promise<void> {
  const banned = newId();
  const [open, closed, strict, part] = await Promise.all([
    server(25995, { banned: [publishedId(banned)] }),
    server(25996, { maintenance: true }),
    server(25997, { minProto: 99 }),
    server(25998, { gamesOff: ['holdem'] }),
  ]);
  const base = { voice: true, gifts: true, receipts: true, proto: 1 };
  const at = (host: string) => new Client(`ws://${host}`);

  for (const [game, name] of ROOMS) {
    const join = { ...base, games: [game] };
    fresh();
    check((await refusedWith(at(closed).create(name, { ...join, name: 'M' }))) === MAINTENANCE_CODE, `${game}: closed for maintenance (${MAINTENANCE_CODE})`);
    check((await refusedWith(at(closed).create(name, { ...join, name: 'M', private: true }))) === MAINTENANCE_CODE, `${game}: a private table too`);
    check((await refusedWith(at(strict).create(name, { ...join, name: 'O' }))) === UPDATE_APP_CODE, `${game}: an app too old is told to update (${UPDATE_APP_CODE})`);
    check((await refusedWith(at(open).create(name, { ...join, name: 'X', installId: banned }))) === BANNED_CODE, `${game}: a banned installation is refused (${BANNED_CODE})`);

    // --- a public table and a block, both ways ---
    const a = newId();
    const b = newId();
    fresh();
    const host = side(await at(open).create(name, { ...join, name: 'A', installId: a, blocked: [publishedId(b)] }));
    await wait(200);
    const shown = seatsIn(host).find((p) => p.name === 'A')?.installId;
    check(shown === publishedId(a), `${game}: the table shows the digest of A's ID`);
    check(!JSON.stringify(host.last).includes(a) && !JSON.stringify(host.last).includes(publishedId(b)), `${game}: and neither A's ID nor A's block list`);
    const code = host.room.roomId;
    fresh();
    check((await refusedWith(at(open).joinById(code, { ...join, name: 'B', installId: b }))) === BLOCKED_CODE, `${game}: whom A blocked is refused (${BLOCKED_CODE})`);
    fresh();
    check((await refusedWith(at(open).joinById(code, { ...join, name: 'C', installId: newId(), blocked: [publishedId(a)] }))) === BLOCKED_CODE, `${game}: and so is who blocked A`);
    fresh();
    check((await refusedWith(at(open).joinById(code, { ...join, name: 'D', installId: newId() }))) === null, `${game}: a stranger nobody blocked sits down`);

    // --- another game's code ---
    const other: GameId = game === 'bela' ? 'osmice' : 'bela';
    fresh();
    check((await refusedWith(at(open).joinById(code, { ...base, name: 'E', games: [other] }))) === WRONG_GAME_CODE, `${game}: its code in a ${other} join is refused as another game's (${WRONG_GAME_CODE})`);
    if (game !== 'bela') {
      fresh();
      check((await refusedWith(at(open).joinById(code, { ...base, name: 'F' }))) === NO_SUCH_ROOM_CODE, `${game}: an app from before the other games is told there is no such table (${NO_SUCH_ROOM_CODE})`);
    }
    await host.room.leave(true);

    // --- a private table: blocked, still seated (the host invited them), but out of reach ---
    fresh();
    const priv = side(await at(open).create(name, { ...join, name: 'H', private: true, installId: a }));
    const guest = side(await at(open).joinById(priv.room.roomId, { ...join, name: 'G', installId: b, blocked: [publishedId(a)] }));
    const third = side(await at(open).joinById(priv.room.roomId, { ...join, name: 'T', installId: newId() }));
    await wait(200);
    priv.room.send('emote', { id: 'bravo' });
    await wait(300);
    check(priv.emotes.length === 1 && third.emotes.length === 1 && guest.emotes.length === 0, `${game}: an emote reaches the third player and not the guest who blocked its sender`);
    await Promise.all([priv.room.leave(true), guest.room.leave(true), third.room.leave(true)]);

    // --- one game closed on its own ---
    fresh();
    const alone = await refusedWith(at(part).create(name, { ...join, name: 'P' }));
    check(alone === (game === 'holdem' ? MAINTENANCE_CODE : null), `${game}: with only holdem closed it ${game === 'holdem' ? 'is refused' : 'still opens'}`);

    await oneSeat(open, game, name, join);
    await takeOver(open, game, name, join);
  }
  const listed = ((await (await fetch(`http://${part}/health`)).json()) as { games: GameId[] }).games;
  check(!listed.includes('holdem') && listed.length === ROOMS.length - 1, `/health lists the open games (${listed.join(', ')})`);

  await staysUp(25999);

  console.log(failures === 0 ? '[door-smoke] PASS' : `[door-smoke] FAIL (${failures})`);
}

main()
  .catch((e) => {
    failures++;
    console.error('[door-smoke] error', e);
  })
  .finally(() => {
    for (const c of children) c.kill();
    process.exit(failures === 0 ? 0 : 1);
  });
