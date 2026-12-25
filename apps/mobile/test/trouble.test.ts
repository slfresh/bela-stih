import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { Lang, LOCALE_IDS } from '@belot/i18n';
import { WRONG_GAME_CODE } from '../src/net/proto';
import { isWrongGame, retryHelps, troubleOf } from '../src/net/trouble';

const here = dirname(fileURLToPath(import.meta.url));
const src = (f: string) => readFileSync(join(here, '..', f), 'utf8');

describe('a failed way to a table, in the player-s words', () => {
  it('knows the causes by what Colyseus 0.16 actually says (measured on the server)', () => {
    expect(troubleOf({ name: 'MatchMakeError', code: 4212, message: 'room "ZZZZZ" not found' })).toBe('noSuchTable');
    expect(troubleOf({ name: 'MatchMakeError', code: 4212, message: 'room "7NMTP" is locked' })).toBe('tableClosed');
    expect(troubleOf({ name: 'ServerError', message: 'connect ECONNREFUSED 127.0.0.1:9' })).toBe('offline');
    expect(troubleOf(new TypeError('Failed to fetch'))).toBe('offline');
    expect(troubleOf(new TypeError('Network request failed'))).toBe('offline');
    expect(troubleOf({ code: 4216, message: 'application error' })).toBe('server');
    // A public table refusing a second seat from one network (BelaRoom.onAuth).
    expect(troubleOf({ name: 'ServerError', code: 4300, message: 'seat already held from here' })).toBe('sameNetwork');
    expect(troubleOf(null)).toBe('offline');
  });

  it('a code for another game-s table is no table at all to Bela, and trying again does not help', () => {
    // GameRoom.onAuth refuses an app that cannot play the table's game (4305).
    const t = troubleOf({ name: 'ServerError', code: WRONG_GAME_CODE, message: 'wrong game' });
    expect(WRONG_GAME_CODE).toBe(4305);
    // Never the code 1.6.x reads as "somebody here is on your block list".
    expect(troubleOf({ code: 4302, message: 'blocked' })).toBe('blocked');
    expect(t).toBe('noSuchTable');
    expect(retryHelps(t)).toBe(false);
    // ...but the code itself is good, and only this refusal says so.
    expect(isWrongGame({ code: WRONG_GAME_CODE, message: 'wrong game' })).toBe(true);
    for (const e of [{ code: 4212, message: 'room "ZZZZZ" not found' }, { code: 4302 }, new TypeError('Failed to fetch'), null]) {
      expect(isWrongGame(e)).toBe(false);
    }
  });

  it('offers to try again only where that can help', () => {
    expect(retryHelps('offline')).toBe(true);
    expect(retryHelps('server')).toBe(true);
    expect(retryHelps('noSuchTable')).toBe(false);
    expect(retryHelps('tableClosed')).toBe(false);
    // The same rule meets every retry: it says so instead, with no button.
    expect(retryHelps('sameNetwork')).toBe(false);
    expect(src('src/net/OnlineGame.tsx')).toMatch(/net\.trouble === 'sameNetwork'\s*\? ui\.troubleSameNetwork/);
    const o = src('src/net/OnlineGame.tsx');
    // ...and after a dropped lobby, which it never did.
    expect(o).toMatch(/const canRetry = \(net\.status === 'error' && retryHelps\(net\.trouble\)\) \|\| net\.status === 'disconnected';/);
  });

  it('never shows the server-s address or the library-s words', () => {
    const o = src('src/net/OnlineGame.tsx');
    expect(o).not.toMatch(/cannotConnect\(SERVER_URL\)/);
    expect(o).not.toMatch(/\{net\.error\}/);
    expect(o).toMatch(/\? ui\.troubleNoSuchTable/);
    // A failed or dropped table's code and invitation lead nowhere: gone.
    expect(o).toMatch(/net\.roomId && columnW > 0 && \(net\.status === 'waiting' \|\| net\.status === 'connecting'\) \?/);
    expect(src('src/net/useNetGame.ts')).toMatch(/setTrouble\(troubleOf\(err\)\);/);
  });

  it('in every language, each cause its own sentence', () => {
    for (const id of LOCALE_IDS) {
      const ui = new Lang(id).s.ui;
      const all = [ui.troubleNoSuchTable, ui.troubleTableClosed, ui.troubleOffline, ui.troubleServer, ui.troubleDropped];
      expect(new Set(all).size, id).toBe(5);
      for (const t of all) expect(t, id).not.toMatch(/wss?:\/\/|4212|locked|not found/);
    }
  });
});
