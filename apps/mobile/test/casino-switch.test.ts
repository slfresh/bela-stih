import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * A build without the casino games (EXPO_PUBLIC_CASINO=0) must not carry
 * them at all: one stray import of theirs anywhere would put them back.
 */
const APP = join(__dirname, '..');
const read = (p: string) => readFileSync(join(APP, p), 'utf8').replace(/\r\n/g, '\n');
const files = [...(readdirSync(join(APP, 'src'), { recursive: true }) as string[]).map((f) => `src/${f.replace(/\\/g, '/')}`), 'App.tsx'].filter((f) => /\.tsx?$/.test(f) && !f.startsWith('src/games/casino/'));

describe('the switch that leaves the casino games out', () => {
  it('is the only way in to them', () => {
    const stray: string[] = [];
    for (const f of files) {
      for (const m of read(f).matchAll(/^import (?!type\b)[^;]*from '([^']+)';/gm)) {
        if (/games-(holdem|blackjack|baccarat)$/.test(m[1]!) || (/(^|\/)casino\/\w/.test(m[1]!) && !/\/people$/.test(m[1]!))) stray.push(`${f}: ${m[1]}`);
      }
    }
    expect(stray).toEqual([]);
  });

  it('is a constant the bundler can fold, and each release build is told and checked', () => {
    expect(read('src/games/casino/index.ts')).toMatch(/process\.env\.EXPO_PUBLIC_CASINO === '0' \? null : \(require\('\.\/tables'\)/);
    const mark = /MARK = '([^']+)'/.exec(read('src/games/casino/tables.ts'))![1]!;
    for (const s of ['build-android.sh', 'build-web.sh']) {
      const sh = readFileSync(join(APP, '../../scripts', s), 'utf8');
      expect(sh, s).toContain(mark);
      expect(sh, s).toMatch(/case "\$\{EXPO_PUBLIC_CASINO:-\}" in/);
    }
  });
});
