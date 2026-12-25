import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { Lang, LOCALE_IDS } from '@belot/i18n';
import { publishedId } from '../../server/src/identity';
import { joinOptions, openTable, type JoinOptions, type NetHow, type TableClient } from '../src/games/netJoin';
import { playerKey, shownName, strangersAt } from '../src/games/players';
import type { NetPlayer } from '../src/games/useNetSession';

/**
 * Online tables of the games beyond Bela, around the table itself: what a join
 * says, what a refusal says, whose name is shown, and where a code goes.
 */

const here = dirname(fileURLToPath(import.meta.url));
const src = (f: string) => readFileSync(join(here, '..', f), 'utf8').split('\r\n').join('\n');
const table = src('src/games/OnlineTable.tsx');

const ID = 'a'.repeat(32);
const FOE = 'b'.repeat(32);
const options = joinOptions({ name: 'Mara', avatar: 'fox' }, '1.7.0', ['osmice'], { installId: ID, blocked: [FOE] }, true);

/** A client that writes down each knock and refuses the first with `refuse`. */
function client(refuse?: unknown) {
  const calls: [string, string, JoinOptions & Record<string, unknown>][] = [];
  const knock = (how: string) => async (where: string, o: object) => {
    calls.push([how, where, o as JoinOptions & Record<string, unknown>]);
    if (calls.length === 1 && refuse !== undefined) throw refuse;
    return `${how}:${where}`;
  };
  const c: TableClient<string> = { joinOrCreate: knock('joinOrCreate'), create: knock('create'), joinById: knock('joinById') };
  return { c, calls };
}

describe('every way to a table', () => {
  it('says who this installation is and whom it blocks, whichever door it knocks on', async () => {
    const ways: NetHow[] = [{ kind: 'quick' }, { kind: 'create', seats: 5 }, { kind: 'join', code: 'k7m-2q' }];
    for (const how of ways) {
      const { c, calls } = client();
      await openTable(c, 'osmice', how, options);
      expect(calls.length, how.kind).toBe(1);
      expect(calls[0]![2], how.kind).toMatchObject({ name: 'Mara', avatar: 'fox', proto: 1, appVersion: '1.7.0', games: ['osmice'], installId: ID, blocked: [FOE] });
    }
    const made = client();
    await openTable(made.c, 'osmice', { kind: 'create', seats: 5 }, options);
    expect(made.calls[0]).toMatchObject(['create', 'osmice', { private: true, seats: 5 }]);
    const joined = client();
    await openTable(joined.c, 'osmice', { kind: 'join', code: 'k7m-2q' }, options);
    expect(joined.calls[0]!.slice(0, 2)).toEqual(['joinById', 'K7M2Q']);
  });

  it('quick play opens a fresh public table after 4300 and 4302, the identity with it, and after nothing else', async () => {
    for (const code of [4300, 4302]) {
      const { c, calls } = client({ code });
      expect(await openTable(c, 'holdem', { kind: 'quick' }, options), String(code)).toBe('create:holdem');
      expect(calls.map((x) => x[0])).toEqual(['joinOrCreate', 'create']);
      expect(calls[1]![2]).toMatchObject({ installId: ID, blocked: [FOE] });
      expect(calls[1]![2]).not.toHaveProperty('private');
    }
    for (const err of [{ code: 4301 }, { code: 4303 }, { code: 4304 }, { code: 4305 }, { code: 4212 }, new TypeError('Failed to fetch')]) {
      const { c, calls } = client(err);
      await expect(openTable(c, 'holdem', { kind: 'quick' }, options)).rejects.toBe(err);
      expect(calls.length).toBe(1);
    }
    // A friend's code never turns into a table of my own.
    const { c, calls } = client({ code: 4302 });
    await expect(openTable(c, 'holdem', { kind: 'join', code: 'K7M2Q' }, options)).rejects.toEqual({ code: 4302 });
    expect(calls.length).toBe(1);
  });

  it('is the only way the hook joins, with the stored identity', () => {
    const hook = src('src/games/useNetSession.ts');
    expect(hook).toMatch(/joinOptions\(me, APP_VERSION, games, \{ installId: installId\(\), blocked: blockedIds\(loadBlocked\(\)\) \}, talk\?\.voice \?\? false\)/);
    expect(hook).toMatch(/openTable<Room>\(client, roomName, how, options\)/);
    expect(hook).not.toMatch(/\.(joinOrCreate|joinById|create)\(/);
  });

  it("Bela's own joins name Bela, so another game's code is refused as that", () => {
    const joins = src('src/net/useNetGame.ts').match(/c\.(joinOrCreate|create|joinById)\(.*\{[^}]*\}\)/g) ?? [];
    expect(joins.length).toBe(4);
    for (const j of joins) expect(j, j).toMatch(/games: \['bela'\]/);
  });
});

describe('a refusal', () => {
  // The function as written, run: every reason in words of its own.
  const fn = /function troubleText\([\s\S]*?\n\}\n/.exec(table)?.[0] ?? '';
  const troubleText = new Function(`${ts.transpile(fn)}; return troubleText;`)() as (l: Lang, t: string, rejoining: boolean) => string | undefined;

  it('says what happened: blocked, banned and maintenance are never "check your internet"', () => {
    for (const id of LOCALE_IDS) {
      const lang = new Lang(id);
      const ui = lang.s.ui;
      const said = {
        noSuchTable: ui.troubleNoSuchTable,
        tableClosed: ui.troubleTableClosed,
        sameNetwork: ui.troubleSameNetwork,
        appTooOld: ui.troubleAppTooOld,
        blocked: ui.troubleBlocked,
        banned: ui.troubleBanned,
        maintenance: ui.troubleMaintenance,
        offline: ui.troubleOffline,
        server: ui.troubleServer,
        dropped: ui.troubleDropped,
        gone: ui.troubleDropped,
      };
      for (const [t, words] of Object.entries(said)) expect(troubleText(lang, t, false), `${id} ${t}`).toBe(words);
      // Every reason there is, read off the type.
      const all = [.../export type Trouble = ([^;]+);/.exec(src('src/net/trouble.ts'))![1]!.matchAll(/'(\w+)'/g)].map((m) => m[1]!);
      expect(Object.keys(said)).toEqual(expect.arrayContaining(all));
    }
  });

  it('has no silent default, and an app too old gets the way to the store', () => {
    expect(fn).not.toMatch(/default:/);
    expect(table).toMatch(/t === 'appTooOld' \? <Button label=\{ui\.updateApp\}[^\n]*Linking\.openURL\(STORE_URL\)/);
  });
});

describe('strangers', () => {
  const p = (seat: number, name: string, more: Partial<NetPlayer> = {}): NetPlayer => ({ seat, name, avatar: 'fox', connected: true, bot: false, installId: publishedId(`${name}`), ...more });
  const lang = new Lang('en');

  it('are the other people: a dropped one too, never me, a bot or an empty chair', () => {
    const at = [p(0, 'Me'), p(1, 'Ana'), p(2, 'Bot', { bot: true, installId: undefined }), p(3, 'Dropped', { connected: false, bot: true }), p(4, 'Igrač 5', { connected: false, installId: undefined })];
    expect(strangersAt(at, 0).map((x) => x.seat)).toEqual([1, 3]);
  });

  it('a hidden one shows by the seat, in every language, and hiding follows the person, not the chair', () => {
    const rude = p(2, 'Rude Name');
    const hidden = [playerKey(rude)];
    expect(shownName(lang, rude, [])).toBe('Rude Name');
    for (const id of LOCALE_IDS) expect(shownName(new Lang(id), rude, hidden)).toBe(new Lang(id).s.ui.playerN(3));
    expect(shownName(lang, { ...rude, seat: 4 }, hidden)).toBe('Player 5');
    expect(shownName(lang, p(2, 'Next Person'), hidden)).toBe('Next Person');
    // An app that sent no ID: by the chair and the name, the best there is.
    const old = p(1, 'Old', { installId: undefined });
    expect(shownName(lang, old, [playerKey(old)])).toBe('Player 2');
  });

  it("no name reaches the online table's screen but through shownName", () => {
    expect(table).not.toMatch(/\bp\??\.name\b/);
    expect(table).not.toMatch(/\bseatName\(/);
    expect((table.match(/shownName\(lang, p, hidden\)/g) ?? []).length).toBe(2); // the lobby's chairs, and `people`
    const sheet = src('src/games/PlayerSheet.tsx');
    // In the sheet the real one goes only to the block list and the report.
    expect(sheet.split('\n').filter((l) => /\b(p|who)\.name\b/.test(l)).map((l) => l.trim().slice(0, 40))).toEqual([
      'if (p.installId) saveBlocked(withBlock(l',
      'const url = reportMailto(ui, { name: p.n',
    ]);
    expect(sheet).toMatch(/id: p\.installId/);
    expect(sheet).toMatch(/onHide\(p, true\)/);
  });

  it('can be reached from a chair in the lobby and from the strip at every table', () => {
    expect(table).toMatch(/onPress=\{\(\) => setSheet\(\{ who: p \}\)\}/);
    expect(table).toMatch(/setSheet\(\{ who: strangers\.length === 1 \? strangers\[0\]! : null \}\)/);
    // The lobby, Osmice, and the casino tables each draw the sheet.
    // The lobby draws the player sheet itself; the tables with their other sheets.
    expect((table.match(/\{playerSheet\}/g) ?? []).length).toBe(2);
    expect((table.match(/\{sheets\}/g) ?? []).length).toBe(2);
  });
});

describe("a code for the other client's games", () => {
  it('changes hands once, both ways, and never back', () => {
    const app = src('App.tsx');
    expect(app).toMatch(/onBelaCode=\{launch\.handed \? undefined : \(code\) => setLaunch\(\{ mode: 'join', code, handed: true \}\)\}/);
    expect(app).toMatch(/launch\.mode === 'join' && !launch\.handed\s*\? \(code\) => setLaunch\(\{ mode: 'online', game: null, how: \{ kind: 'join', code \}, handed: true \}\)\s*: undefined/);
    expect(src('src/net/OnlineGame.tsx')).toMatch(/if \(net\.wrongGame && joinCode\) onOtherGame\?\.\(joinCode\);/);
    expect(table).toMatch(/if \(net\.wrongGame && asked === null && how\.kind === 'join' && !rejoining\) onBelaCode\?\.\(how\.code\);/);
    // The two screens are two mounts, or the second would never connect.
    expect(app).toMatch(/`online:\$\{launch\.game \?\? 'code'\}:\$\{launch\.how\.kind\}`\s*: `game:\$\{launch\.mode\}`/);
  });
});

describe('the lobby', () => {
  it('sends an invitation that names the game, the code and the link', () => {
    for (const id of LOCALE_IDS) {
      const lang = new Lang(id);
      for (const g of ['osmice', 'holdem', 'blackjack', 'baccarat'] as const) {
        const text = lang.online.inviteText(lang[g].name, 'K7M2Q', 'https://belastih.com/join/K7M2Q');
        expect(text).toContain(lang[g].name);
        expect(text).toContain('K7M2Q\nhttps://belastih.com/join/K7M2Q');
        expect(text).not.toMatch(/bel[aue]\b|бел[ауе]/i);
      }
    }
    expect(table).toMatch(/<InviteCode lang=\{lang\} code=\{net\.code\}/);
  });

  it("keeps the screen awake as Bela's table does", () => {
    const line = /if \(Platform\.OS !== 'web'\) useKeepAwake\(\);/;
    expect(src('src/net/OnlineGame.tsx')).toMatch(line);
    expect(table).toMatch(line);
  });
});

describe('the home screen', () => {
  it('offers online play only for the games the server lists, and play against the bots always', () => {
    const more = src('src/home/MoreGames.tsx');
    expect(more).toMatch(/const listed = useRemoteConfig\(\)\.games;\s*const open = \(game: OtherGame\) => listed\.includes\(game\);/);
    expect(more).toMatch(/\{online \? \(\s*<View style=\{styles\.onlineRow\}>/);
    expect(more).toMatch(/online=\{open\('osmice'\)\}/);
    expect(more).toMatch(/online=\{open\(row\.game\)\}/);
    expect(more).toMatch(/codeFor\.length > 0 \? <JoinOther/);
    const play = more.indexOf('onPress={() => onPlay(row.game, players)}');
    expect(play).toBeGreaterThan(0);
    expect(play).toBeLessThan(more.indexOf('{online ? ('));
  });
});
