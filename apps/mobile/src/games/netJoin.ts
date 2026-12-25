import { normalizeCode } from '../net/code';
import { BLOCKED_CODE, PROTO } from '../net/proto';
import { SAME_NETWORK_CODE } from '../net/trouble';

/**
 * The way to a table of a game beyond Bela: what every join says, and which
 * door each way in knocks on. Apart from the hook (useNetSession), and with no
 * React Native here, so the tests run it over a stand-in client.
 */

export type NetHow = { kind: 'quick' } | { kind: 'create'; seats: number } | { kind: 'join'; code: string };

/** The three calls of a Colyseus client that seat somebody. */
export interface TableClient<R> {
  joinOrCreate(room: string, options: object): Promise<R>;
  create(room: string, options: object): Promise<R>;
  joinById(code: string, options: object): Promise<R>;
}

export interface JoinOptions {
  name: string;
  avatar: string;
  proto: number;
  appVersion: string;
  games: string[];
  installId: string;
  blocked: string[];
  /** This app draws gifts, and says which clips it has played: the room sends neither to one that does not. */
  gifts: true;
  receipts: true;
  /** It plays and records voice messages, unless the player has them off. */
  voice: boolean;
}

/** What every join says: who sits down, which app it is, what it plays, and whom it keeps away (identity.ts). */
export function joinOptions(
  me: { name: string; avatar: string },
  appVersion: string,
  games: readonly string[],
  identity: { installId: string; blocked: readonly string[] },
  voice: boolean,
): JoinOptions {
  return {
    name: me.name,
    avatar: me.avatar,
    proto: PROTO,
    appVersion,
    games: [...games],
    installId: identity.installId,
    blocked: [...identity.blocked],
    gifts: true,
    receipts: true,
    voice,
  };
}

export async function openTable<R>(client: TableClient<R>, roomName: string, how: NetHow, options: JoinOptions): Promise<R> {
  if (how.kind === 'join') return client.joinById(normalizeCode(how.code), options);
  if (how.kind === 'create') return client.create(roomName, { ...options, private: true, seats: how.seats });
  try {
    return await client.joinOrCreate(roomName, options);
  } catch (err) {
    // The open table already has somebody from this network (a home Wi-Fi, a
    // whole carrier behind one address), or somebody who blocked us, or whom
    // we did. The matchmaker would offer the same table again, so: a fresh
    // public one, which strangers then join - as Bela's quick play does.
    const code = (err as { code?: unknown } | null)?.code;
    if (code !== SAME_NETWORK_CODE && code !== BLOCKED_CODE) throw err;
    return client.create(roomName, options);
  }
}
