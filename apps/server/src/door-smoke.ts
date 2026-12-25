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
import { claimIp, Client } from './smoke-address';

/**
 * The door of every game, tried for real. The rules live in one shared room
 * (room/GameRoom.ts); this shows that each game's table is behind them, by
 * being refused at it:
 *
 *   npx tsx src/door-smoke.ts        # spawns its own servers, about ten seconds
 *
 * - closed for maintenance, and an app too old: nobody sits down at any game;
 * - a banned installation is refused at each game;
 * - a block refuses the seat at each game's public table, both ways round, and
 *   the table shows the digest a block or a report names, never the ID;
 * - an emote does not cross a block at a private table of any game;
 * - a code of another game is refused as such, and an app from before the
 *   other games is told there is no such table;
 * - one game closed on its own (gamesOff) leaves the others open, and /health
 *   stops listing it.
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

const children: ChildProcess[] = [];
async function server(port: number, config: Record<string, unknown>): Promise<string> {
  const root = process.cwd().replace(/[\\/]apps[\\/]server$/, '');
  const child = spawn(process.execPath, [`${root}/node_modules/tsx/dist/cli.mjs`, `${root}/apps/server/src/index.ts`], {
    cwd: root,
    env: { ...process.env, PORT: String(port), CONFIG_JSON: JSON.stringify(config) },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  children.push(child);
  child.stderr?.on('data', (d) => process.stderr.write(`[own server ${port}] ${d}`));
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(`http://127.0.0.1:${port}/health`)).ok) return `127.0.0.1:${port}`;
    } catch {
      // not yet
    }
    await wait(200);
  }
  throw new Error(`the server on ${port} never answered /health`);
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
    const people = host.last?.players ?? (host.last as unknown as { seats?: { name: string; installId?: string }[] })?.seats ?? [];
    const shown = people.find((p) => p.name === 'A')?.installId;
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
  }
  const listed = ((await (await fetch(`http://${part}/health`)).json()) as { games: GameId[] }).games;
  check(!listed.includes('holdem') && listed.length === ROOMS.length - 1, `/health lists the open games (${listed.join(', ')})`);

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
