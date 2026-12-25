import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** The Play listing's texts, held to Play's limits and to what the app promises. */
const text = (lang: string, file: string) => readFileSync(join(__dirname, '../store/listing', lang, `${file}.txt`), 'utf8').replace(/\r\n/g, '\n').trim();
const CASINO = /hold'em|blackjack|baccarat|холдем|блекџек|бакара|casino|žeton|жетон/i;

describe.each(['hr', 'sr', 'en'])('the store listing in %s', (lang) => {
  it('fits', () => {
    for (const f of ['short', 'short-with-casino']) expect([...text(lang, f)].length, f).toBeLessThanOrEqual(80);
    for (const f of ['full', 'full-with-casino']) expect([...text(lang, f)].length, f).toBeLessThanOrEqual(4000);
  });

  it('names the casino games only for the build that has them, and never without the warning', () => {
    for (const f of ['short', 'full']) expect(text(lang, f), f).not.toMatch(CASINO);
    expect(text(lang, 'full-with-casino')).toMatch(CASINO);
    expect(text(lang, 'full-with-casino')).toMatch({ hr: /Nema pravog novca[\s\S]*namijenjena odraslima/, sr: /Нема правог новца[\s\S]*намењена одраслима/, en: /No real money[\s\S]*intended for adults/ }[lang]!);
  });

  it('is the same text otherwise', () => {
    const five = text(lang, 'full-with-casino').split('\n');
    expect(text(lang, 'full').split('\n').filter((l) => !five.includes(l))).toEqual([]);
  });
});
