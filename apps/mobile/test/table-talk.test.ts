import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { GIFT_IDS, spendOnGift, emptyProfile } from '@belot/progression';
import { joinOptions } from '../src/games/netJoin';
import { giftTargets, parseEmote, parseGift, parseVoice, shownGift, wornAfter } from '../src/games/talk';

/**
 * Emotes, gifts and voice at the online tables beyond Bela, which seat up to
 * nine: what is drawn, whom a gift reaches and what it costs, and that a
 * hidden player's never shows.
 */

const src = (p: string) => readFileSync(join(__dirname, '..', 'src/games', p), 'utf8').replace(/\r\n/g, '\n');

describe('what the room sends', () => {
  it('reads an emote from any seat of the table, and nothing else', () => {
    expect(parseEmote({ seat: 8, id: 'bravo' }, 9)).toEqual({ seat: 8, id: 'bravo' });
    for (const bad of [null, undefined, 'x', {}, { seat: 9, id: 'bravo' }, { seat: -1, id: 'bravo' }, { seat: 1.5, id: 'bravo' }, { seat: 1, id: 'free text' }]) expect(parseEmote(bad, 9)).toBeNull();
  });

  it('reads a gift this app knows, to others at the table, each once', () => {
    expect(parseGift({ from: 7, to: [0, 8], id: 'kava' }, 9)).toEqual({ from: 7, to: [0, 8], id: 'kava' });
    for (const to of [[], [7], [0, 0], [9], ['0'], 0]) expect(parseGift({ from: 7, to, id: 'kava' }, 9)).toBeNull();
    expect(parseGift({ from: 7, to: [0], id: 'yacht' }, 9)).toBeNull();
    expect(parseGift({ from: 9, to: [0], id: 'kava' }, 9)).toBeNull();
  });

  it('tells my own echo from a clip', () => {
    const data = new Uint8Array(300);
    expect(parseVoice({ from: 6, id: 3, ms: 900, data }, 9, 2)).toEqual({ clip: { from: 6, id: 3, ms: 900, data, loudness: undefined } });
    expect(parseVoice({ from: 2, id: 3, ms: 900, to: [6, 12, 'x'], noReceipt: [6] }, 9, 2)).toEqual({ echo: { id: 3, ms: 900, to: [6], noReceipt: [6] } });
    // An echo of somebody else's, audio said to be mine, a seat that is not there, no audio in it.
    expect(parseVoice({ from: 6, id: 3, ms: 900 }, 9, 2)).toBeNull();
    expect(parseVoice({ from: 2, id: 3, ms: 900, data }, 9, 2)).toBeNull();
    expect(parseVoice({ from: 9, id: 3, ms: 900, data }, 9, 2)).toBeNull();
    expect(parseVoice({ from: 6, id: 3, ms: 900, data: 'aaaa' }, 9, 2)).toBeNull();
    expect(parseVoice({ from: 6, id: 3, ms: Number.NaN, data }, 9, 2)).toBeNull();
  });
});

describe('a gift', () => {
  const players = [{ seat: 0, seesGifts: true }, { seat: 1, seesGifts: true }, { seat: 2 }, { seat: 3, seesGifts: true }];

  it('reaches one or everyone else, never me and never an app that cannot draw it', () => {
    expect(giftTargets(players, 0, 'table')).toEqual([1, 3]);
    expect(giftTargets(players, 0, 3)).toEqual([3]);
    expect(giftTargets(players, 0, 2)).toEqual([]);
    expect(giftTargets(players, 0, 0)).toEqual([]);
    expect(giftTargets(players, null, 'table')).toEqual([]);
  });

  it('costs its sender coins and touches no play chips', () => {
    const p = { ...emptyProfile(), coins: 500 };
    const after = spendOnGift(p, 'kava', 2);
    expect(after.coins).toBeLessThan(500);
    expect(after.chips).toEqual(p.chips);
  });

  it('keeps its giver while the room agrees, and gives way when the record moves on', () => {
    const worn = { 1: { id: 'kava' as const, by: 'giver' } };
    expect(wornAfter([{ seat: 1, gift: 'kava' }, { seat: 2, gift: 'burek' }], worn)).toEqual({ 1: { id: 'kava', by: 'giver' }, 2: { id: 'burek', by: null } });
    expect(wornAfter([{ seat: 1, gift: 'burek' }], worn)).toEqual({ 1: { id: 'burek', by: null } });
    expect(wornAfter([{ seat: 1 }], worn)).toEqual({});
    expect(wornAfter([{ seat: 1, gift: 'yacht' }], worn)).toEqual({});
  });

  it('of a hidden player is not drawn, and is again once they are shown', () => {
    const worn = { id: GIFT_IDS[0]!, by: 'giver' };
    expect(shownGift(worn, ['giver'])).toBeNull();
    expect(shownGift(worn, [])).toBe(GIFT_IDS[0]);
    expect(shownGift(undefined, [])).toBeNull();
    // Nor does it take a friend's gift off the seat.
    const over = { ...worn, under: { id: 'kava' as const, by: 'friend' } };
    expect(shownGift(over, ['giver'])).toBe('kava');
    expect(shownGift(over, ['giver', 'friend'])).toBeNull();
    expect(shownGift(over, [])).toBe(GIFT_IDS[0]);
  });
});

describe('the wiring', () => {
  it('tells the room what this app can do, and voice only when the player has it on', () => {
    const id = { installId: 'x'.repeat(16), blocked: [] };
    const join = (voice: boolean) => joinOptions({ name: '', avatar: '' }, '1.7.0', ['holdem'], id, voice);
    expect(join(true)).toMatchObject({ gifts: true, receipts: true, voice: true });
    expect(join(false).voice).toBe(false);
    expect(src('OnlineTable.tsx')).toMatch(/\{ voice: settings\.voice, sink \}/);
  });

  it('puts the face and the bubble in every table, for the others and for me', () => {
    for (const f of ['casino/HoldemGame.tsx', 'casino/BlackjackGame.tsx', 'casino/BaccaratGame.tsx', 'osmice/OsmiceGame.tsx']) {
      expect(src(f), f).toMatch(/<SeatFace seat=\{seat\}/);
      expect(src(f), f).toMatch(/<SeatFace seat=\{me\}/);
      expect(src(f), f).toMatch(/<SeatBubble seat=\{seat\} \/>/);
      expect(src(f), f).toMatch(/<SeatBubble seat=\{me\} mine \/>/);
    }
  });

  it('asks the rules of conduct before the first clip, and strangers only after a yes', () => {
    const hook = src('useTableTalk.ts');
    expect(hook).toMatch(/if \(!conductAccepted\(\)\) \{\s*setConductAsk\(true\);\s*return;/);
    expect(hook.match(/say\('voiceIn', \{ on: true \}\)/g)).toHaveLength(2);
    expect(hook).toMatch(/if \(yes\) say\('voiceIn'/);
    expect(hook).toMatch(/optInRef\.current === 'yes'\) say\('voiceIn'/);
  });

  it('pays for a gift only when the room says it was given', () => {
    const hook = src('useTableTalk.ts');
    const send = hook.slice(hook.indexOf('const sendGift'), hook.indexOf('// Leaving with a gift'));
    expect(send).not.toMatch(/pay\(|spendOnGift|saveProfile/);
  });
});
