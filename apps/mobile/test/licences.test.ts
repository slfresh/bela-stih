import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Lang, LOCALE_IDS } from '@belot/i18n';
import { LICENCE_TEXTS, LICENSED } from '../src/licences.gen';

const ROOT = join(__dirname, '../../..');

describe('the licences page', () => {
  it('is what the installed packages say today', () => {
    execFileSync(process.execPath, ['scripts/make-licences.mjs', '--check'], { cwd: ROOT, stdio: 'pipe' });
  });

  it('names everything the app depends on, each once and with its text', () => {
    const names = LICENSED.map((l) => l.name);
    expect(new Set(names).size).toBe(names.length);
    const deps = Object.keys(JSON.parse(readFileSync(join(ROOT, 'apps/mobile/package.json'), 'utf8')).dependencies).filter((d) => !d.startsWith('@belot/'));
    // The development client is left out of a release build.
    expect(deps.filter((d) => !names.includes(d))).toEqual(['expo-dev-client']);
    for (const l of LICENSED) {
      expect(LICENCE_TEXTS[l.text]?.length, l.name).toBeGreaterThan(150);
      expect(l.by, l.name).not.toBe('');
    }
  });

  it('opens from the settings in every language', () => {
    expect(readFileSync(join(ROOT, 'apps/mobile/src/screens/SettingsScreen.tsx'), 'utf8')).toMatch(/onPress=\{onOpenLicences\}/);
    // And Back (the arrow, Android's button, the browser's) returns there.
    const app = readFileSync(join(ROOT, 'apps/mobile/App.tsx'), 'utf8');
    expect(app).toMatch(/m === 'licences' \? 'settings' : 'home'/);
    expect(app.match(/setMenu\(menuBehind\)/g)).toHaveLength(3);
    for (const id of LOCALE_IDS) expect(new Lang(id).s.ui.licencesIntro, id).not.toBe('');
  });
});
