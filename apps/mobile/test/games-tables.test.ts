import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { Lang, LOCALE_IDS } from '@belot/i18n';
import { makeDeck52 } from '@belot/cards';
import { paysRewards } from '@belot/progression';

/**
 * The tables beyond Bela (Osmice, Hold'em, Blackjack, Baccarat): a casino
 * result never earns anything a shop takes, the screen stays on, and a screen
 * reader is told the cards, the turn and every button, with nothing under an
 * open sheet left in its way.
 */

const here = dirname(fileURLToPath(import.meta.url));
const GAMES = join(here, '../src/games');
const src = (p: string) => readFileSync(join(GAMES, p), 'utf8').replace(/\r\n/g, '\n');
const CASINO = readdirSync(join(GAMES, 'casino')).filter((f) => /\.tsx?$/.test(f));
const TABLES = ['casino/HoldemGame.tsx', 'casino/BlackjackGame.tsx', 'casino/BaccaratGame.tsx', 'osmice/OsmiceGame.tsx'];

/** A source file parsed: its JSX elements with their attributes as written, and its calls. */
function parse(file: string) {
  const sf = ts.createSourceFile(file, src(file), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const elements: { tag: string; attrs: Record<string, string> }[] = [];
  const calls: { fn: string; args: string[] }[] = [];
  const visit = (n: ts.Node) => {
    if (ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) {
      const attrs: Record<string, string> = {};
      for (const a of n.attributes.properties) {
        if (!ts.isJsxAttribute(a)) continue;
        const init = a.initializer;
        attrs[a.name.getText(sf)] = !init ? 'true' : ts.isJsxExpression(init) ? (init.expression?.getText(sf) ?? '') : init.getText(sf);
      }
      elements.push({ tag: n.tagName.getText(sf), attrs });
    }
    if (ts.isCallExpression(n)) calls.push({ fn: n.expression.getText(sf), args: n.arguments.map((a) => a.getText(sf)) });
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return { elements, calls };
}

describe('what a casino table may earn', () => {
  it('nothing: it takes only the tally and the chips from progression, and its games are not rewarded ones', () => {
    // Everything else there either pays (deals, matches, quests, the daily bonus) or spends coins.
    const allowed = ['applyRoundOutcome', 'applyGameMatchOutcome', 'buyIn', 'cashOut', 'chipBalance', 'holdAtTable', 'isoDay', 'refillChips'];
    const recorded: string[] = [];
    // Every casino table's file, and the frame that seats them online.
    for (const f of [...CASINO.map((x) => `casino/${x}`), 'OnlineTable.tsx']) {
      const s = src(f);
      for (const m of s.matchAll(/import (?:type )?\{([^}]*)\} from '@belot\/progression'/g)) {
        for (const name of m[1]!.split(',').map((x) => x.trim()).filter(Boolean)) expect(allowed, `${f}: ${name}`).toContain(name);
      }
      expect(s, f).not.toMatch(/import \* as \w+ from '@belot\/progression'|import\('@belot\/progression'\)/);
      // No coins or XP by hand.
      expect(s, f).not.toMatch(/\bcoins\s*[:+]|\bxp\s*[:+]|\.coins\b|\.xp\b/);
      if (!f.endsWith('.tsx')) continue;
      for (const c of parse(f).calls) {
        if (c.fn === 'applyRoundOutcome' || c.fn === 'applyGameMatchOutcome') recorded.push(c.args[1]!.replace(/'/g, ''));
      }
    }
    expect([...new Set(recorded)].sort()).toEqual(['baccarat', 'blackjack', 'holdem']);
    for (const game of recorded) expect(paysRewards(game), game).toBe(false);
  });

  it("Osmice is rewarded, on the profile of the moment and with today's date", () => {
    const calls = parse('osmice/OsmiceGame.tsx').calls.filter((c) => /^apply\w*Outcome$/.test(c.fn));
    expect(calls.map((c) => c.fn).sort()).toEqual(['applyGameMatchOutcome', 'applyRoundOutcome']);
    for (const c of calls) expect(c.args).toEqual(['loadProfile()', "'osmice'", 'mine', 'isoDay(new Date())']);
    expect(paysRewards('osmice')).toBe(true);
  });
});

describe('a player hidden at a table', () => {
  it("leaves the line about Osmice's last move too: it is worded from the names as they are now", () => {
    const s = src('osmice/OsmiceGame.tsx');
    expect(s).toMatch(/const remark = useMemo\(\(\) => describeMove\(lastMove, me, t, \(seat\) => people\[seat\]!\.name\) \?\? '', \[lastMove, me, t, people\]\);/);
    // The event handler words nothing itself.
    expect(s.match(/people\[seat\]!\.name\)/g)?.length).toBeGreaterThan(0);
    expect(s).toMatch(/describeMove\(events, me, t, \(\) => ''\)/);
    expect(s).not.toMatch(/setRemark/);
  });
});

describe('the screen at a table', () => {
  it('stays on, as at Bela, and is left alone on the web', () => {
    // CasinoScreen is every casino table's frame, OsmiceTable Osmice's own.
    for (const f of ['casino/CasinoScreen.tsx', 'osmice/OsmiceGame.tsx']) expect(src(f), f).toMatch(/if \(Platform\.OS !== 'web'\) useKeepAwake\(\);/);
    for (const f of TABLES.slice(0, 3)) expect(src(f), f).toMatch(/<CasinoScreen /);
  });
});

describe('a screen reader at the new tables', () => {
  it('has a name for all 52 cards and for a face-down one, in every language', () => {
    const deck = makeDeck52();
    for (const id of LOCALE_IDS) {
      const c = new Lang(id).casino;
      const names = deck.map((x) => c.card(x.rank, x.suit));
      expect(new Set(names).size, id).toBe(52);
      for (const n of names) expect(n, id).not.toMatch(/undefined|\d/);
      expect(c.faceDown.length, id).toBeGreaterThan(5);
    }
    expect(new Lang('hr').casino.card('A', 'spades')).toBe('as pik');
    expect(new Lang('sr-Cyrl').casino.card('Q', 'hearts')).toBe('дама херц');
    expect(new Lang('en').casino.card('T', 'diamonds')).toBe('ten of diamonds');
  });

  it('hears every card on a table: each is drawn with the language to be named in', () => {
    const card = src('casino/Card52.tsx');
    expect(card).toMatch(/accessible accessibilityRole="image" accessibilityLabel=\{card \? lang\.casino\.card\(card\.rank, card\.suit\) : lang\.casino\.faceDown\}/);
    for (const f of TABLES.slice(0, 3)) {
      const cards = parse(f).elements.filter((e) => e.tag === 'Card52View' || e.tag === 'Cards');
      expect(cards.length, f).toBeGreaterThan(0);
      for (const c of cards) expect(c.attrs.lang, `${f} ${JSON.stringify(c.attrs)}`).toBe('lang');
    }
  });

  it("is told whose turn it is at Hold'em, aloud when it is the player's, and what each raise comes to", () => {
    const s = src('casino/HoldemGame.tsx');
    expect(s).toMatch(/v\.toAct === me \? lang\.osmice\.yourTurn : lang\.osmice\.turnOf\(people\[v\.toAct\]!\.name\)/);
    const line = /<Text [^>]*accessibilityLiveRegion=\{myTurn \? 'polite' : 'none'\}[^>]*>\s*\{turnLine\}/;
    expect(s).toMatch(line);
    // Twice in a row on turn (closing a street, first on the next): new words and a new cue each time.
    expect(s).toMatch(/turnSaid = [^\n]*v\.board\.map/);
    expect(s).toMatch(/const decision = myTurn \? `\$\{v\.handNumber\}:\$\{v\.board\.length\}` : null;[\s\S]{0,120}\}, \[decision\]\);/);
    const raise = parse('casino/HoldemGame.tsx').elements.find((e) => e.attrs.testID === '`raise-${i}`');
    expect(raise?.attrs.accessibilityLabel).toBe('`${p.label}, ${betWord(p.to)}`');
    // Every other seat is one tile said in one breath.
    expect(s).toMatch(/accessible\s+accessibilityLabel=\{seatSaid\(seat\)\}/);
  });

  it('reaches nothing under an open sheet: the table steps out, and is never flattened', () => {
    const layers = (f: string) => parse(f).elements.filter((e) => e.tag === 'View' && e.attrs['aria-hidden'] !== undefined);
    const casino = layers('casino/CasinoScreen.tsx');
    // The table, the result sheet, which can come up under an open leave question, and the hold panel.
    expect(casino.map((e) => [e.attrs['aria-hidden'], e.attrs.collapsable])).toEqual([['finished !== null || held || confirmLeave', 'false'], ['held || confirmLeave', 'false'], ['confirmLeave', 'false']]);
    // The last is the hold panel's: online, each table draws it over itself, and it steps out under the leave question.
    expect(layers('OnlineTable.tsx')).toEqual([]);
    // Home, under a game's rules.
    expect(layers('../HomeScreen.tsx').map((e) => [e.attrs['aria-hidden'], e.attrs.collapsable])).toEqual([['rulesFor !== null', 'false']]);
    const osmice = layers('osmice/OsmiceGame.tsx');
    // The header, the table, the colour picker, the round's sheet and the hold panel.
    expect(osmice.map((e) => e.attrs['aria-hidden'])).toEqual(['covered', 'sheetUp || covered', 'covered', 'covered', 'confirmLeave']);
    expect(src('osmice/OsmiceGame.tsx')).toMatch(/const covered = overlay !== null \|\| confirmLeave;/);
    for (const e of osmice) expect(e.attrs.collapsable).toBe('false');
    expect(src('osmice/OsmiceGame.tsx')).toMatch(/const sheetUp = wildFor !== null \|\| game\.roundOver \|\| game\.matchOver;/);
  });
});

describe('text on the new tables', () => {
  it("caps the system's font scaling, as Bela's fixed rows do", () => {
    for (const f of [...CASINO.filter((x) => x.endsWith('.tsx')).map((x) => `casino/${x}`), 'osmice/OsmiceGame.tsx', 'OnlineOverlay.tsx']) {
      const bare = parse(f).elements.filter((e) => e.tag === 'Text' && !e.attrs.maxFontSizeMultiplier);
      expect(bare, f).toEqual([]);
      const buttons = parse(f).elements.filter((e) => e.tag === 'Button' && !e.attrs.maxFontSizeMultiplier && f !== 'OnlineOverlay.tsx');
      expect(buttons, f).toEqual([]);
    }
  });
});

describe('turning the phone', () => {
  it('makes a new box for the sideways column, never the upright one turned into it (seen on the phone: the hand went off the screen)', () => {
    const read = (f: string) => readFileSync(join(__dirname, '../src/games', f), 'utf8');
    expect(read('osmice/OsmiceGame.tsx')).toContain('<View key="side" style={styles.main}>');
    expect(read('casino/BlackjackGame.tsx')).toMatch(/<View key="side" style=\{styles\.wide\}>[^]*<View key="upright" style=\{styles\.tall\}>/);
  });
});

describe('the IDs the device flows tap', () => {
  it('are on every button and card a flow plays with', () => {
    const want: Record<string, string[]> = {
      'casino/CasinoScreen.tsx': ['"leave"', '"back"', '"play-again"'],
      'casino/HoldemGame.tsx': ['"fold"', '"check"', '"call"', '`raise-${i}`', '"next-round"'],
      'casino/BlackjackGame.tsx': ['"clear"', '"deal"', '"hit"', '"stand"', '"double"', '"split"', '"next-round"'],
      'casino/BaccaratGame.tsx': ['`spot-${spot}`', '"clear"', '"deal"', '"next-round"'],
      'casino/Chips.tsx': ['`chip-${v}`'],
      'osmice/OsmiceGame.tsx': ['"leave"', '`card-${c.id}`', '"deck"', '"draw"', '"pass"', '`colour-${c}`', '"next-round"', '"new-match"', '"back"'],
      'RulesSheet.tsx': ['"back"'],
      'OnlineTable.tsx': ['"back"', '"retry"', '"start-bots"', '"players"', '`chair-${seat}`'],
      'PlayerSheet.tsx': ['"player-hide"', '"player-block"', '"player-report"'],
      '../home/MoreGames.tsx': ['`play-${row.game}`', '`rules-${row.game}`', '`quick-${row.game}`', '`private-${row.game}`', '`seats-${row.game}-${n}`', '"other-code"', '"other-join"'],
      '../ui/ConfirmDialog.tsx': ['"confirm-yes"', '"confirm-no"'],
    };
    for (const [f, ids] of Object.entries(want)) {
      const { elements } = parse(f);
      const have = elements.map((e) => e.attrs.testID).filter(Boolean);
      for (const id of ids) expect(have, `${f} ${id}`).toContain(id);
      // And no button is left without one.
      for (const b of elements.filter((e) => e.tag === 'Button')) expect(b.attrs.testID, `${f} ${b.attrs.label}`).toBeDefined();
    }
  });
});
