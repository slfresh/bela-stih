import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * The server runs in a container built from two hand-written lists: what
 * deploy-server.sh packs for the box, and what the Dockerfile copies into the
 * image. A package missing from either passes every other test and only fails
 * on the live box, so both are checked here against the manifests.
 */

const here = dirname(fileURLToPath(import.meta.url));
const ROOT = join(here, '..', '..', '..');
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');

/** Every @belot/* workspace, by name: its folder and the @belot/* packages it runs on. */
const WORKSPACES = new Map(
  (JSON.parse(read('package.json')).workspaces as string[])
    .map((w) => w.replace(/\/\*$/, ''))
    .flatMap((d) => readdirSync(join(ROOT, d)).map((w) => `${d}/${w}`))
    .filter((dir) => existsSync(join(ROOT, dir, 'package.json')))
    .map((dir) => {
      const pkg = JSON.parse(read(`${dir}/package.json`));
      const deps = Object.keys(pkg.dependencies ?? {}).filter((d) => d.startsWith('@belot/'));
      return [pkg.name as string, { dir, deps }] as const;
    }),
);

/** The folders of everything the server needs, itself included, transitively. */
function serverFolders(): string[] {
  const seen = new Set<string>();
  const queue = ['@belot/server'];
  while (queue.length > 0) {
    const name = queue.pop()!;
    if (seen.has(name)) continue;
    seen.add(name);
    const ws = WORKSPACES.get(name);
    expect(ws, `${name} is no workspace`).toBeDefined();
    queue.push(...ws!.deps);
  }
  return [...seen].map((n) => WORKSPACES.get(n)!.dir);
}

const FOLDERS = serverFolders();
/** Is `dir` one of `listed`, or inside one of them? */
const covered = (dir: string, listed: string[]) => listed.some((l) => dir === l || dir.startsWith(`${l}/`));

/** The TypeScript files under a folder. */
const sources = (dir: string): string[] =>
  readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? sources(`${dir}/${e.name}`) : e.name.endsWith('.ts') ? [`${dir}/${e.name}`] : [],
  );

describe('what the server image is made of', () => {
  it('follows the dependencies all the way: the games, and the packages only they use', () => {
    for (const d of ['apps/server', 'packages/engine', 'packages/game-core', 'packages/cards']) expect(FOLDERS).toContain(d);
    for (const g of ['bela', 'osmice', 'baccarat', 'blackjack', 'holdem']) expect(FOLDERS).toContain(`packages/games/${g}`);
  });

  it('every @belot import is declared, so the manifests can be trusted for the lists below', () => {
    let seen = 0;
    for (const [name, { dir, deps }] of WORKSPACES) {
      if (!FOLDERS.includes(dir)) continue;
      for (const f of sources(`${dir}/src`)) {
        for (const [, used] of read(f).matchAll(/(?:from|import)\s*\(?\s*'(@belot\/[a-z0-9-]+)/g)) {
          seen++;
          if (used !== name) expect(deps, `${f} imports ${used}`).toContain(used);
        }
      }
    }
    expect(seen).toBeGreaterThan(40);
  });

  it('the Dockerfile copies every manifest before the install and every source after it', () => {
    const docker = read('apps/server/Dockerfile');
    const install = docker.indexOf('\nRUN npm install');
    expect(install).toBeGreaterThan(-1);
    const before = docker.slice(0, install);
    const after = [...docker.slice(install).matchAll(/^COPY (\S+) (\S+)$/gm)].filter((m) => m[1] === m[2]).map((m) => m[1]!);
    for (const dir of FOLDERS) {
      expect(before, `${dir}: manifest`).toContain(`\nCOPY ${dir}/package.json ${dir}/\n`);
      expect(covered(dir, after), `${dir}: sources`).toBe(true);
    }
  });

  it('.dockerignore holds none of them back', () => {
    const lines = read('.dockerignore').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
    // A pattern could hide a package in ways a plain comparison misses: only these are known to be safe.
    const patterns = lines.filter((l) => /[*?[!]/.test(l));
    expect(patterns.sort()).toEqual(['**/*.test.ts', '**/node_modules', '**/test']);
    const ignored = lines.filter((l) => !patterns.includes(l)).map((l) => l.replace(/^\.?\//, '').replace(/\/+$/, ''));
    for (const dir of FOLDERS) {
      expect(covered(dir, ignored), dir).toBe(false);
      for (const l of ignored) expect(l.startsWith(`${dir}/`), `${l} is inside ${dir}`).toBe(false);
    }
  });

  it('deploy-server.sh packs every one of them, and the root files the Dockerfile copies', () => {
    const tar = /^tar czf "\$TAR" \\\n((?:.*\\\n)*.*)$/m.exec(read('scripts/deploy-server.sh'))?.[1] ?? '';
    const packed = tar.split(/[\s\\]+/).filter(Boolean);
    for (const dir of FOLDERS) expect(covered(dir, packed), dir).toBe(true);
    const root = /^COPY (.*) \.\/$/m.exec(read('apps/server/Dockerfile'))![1]!.split(' ');
    for (const f of [...root, '.dockerignore', 'deploy']) expect(packed, f).toContain(f);
  });
});

describe('a deploy whose build fails', () => {
  it('has touched nothing yet: the tag, the live files and the old images only change after the build', () => {
    const script = read('scripts/deploy-server.sh');
    const remote = script.slice(script.indexOf('<<REMOTE\n'), script.indexOf('\nREMOTE\n'));
    const at = (s: string) => {
      const i = remote.indexOf(s);
      expect(i, s).toBeGreaterThan(-1);
      expect(remote.indexOf(s, i + 1), `${s} once`).toBe(-1);
      return i;
    };
    // The staging copy is what gets built, and a failure ends the deploy there.
    const build = at('( cd next/deploy && docker compose build bela ) || {');
    expect(remote.slice(build, remote.indexOf('\n', build))).toMatch(/exit 1; \}$/);
    // Everything before the build, command by command: whatever else is added there is read here first.
    const before = remote.slice('<<REMOTE\n'.length, build).split('\n').filter((l) => l.trim() && !l.startsWith('#'));
    expect(before).toEqual(['set -euo pipefail', 'cd /opt/bela', 'rm -rf next && mkdir next', 'tar xzf deploy.tgz -C next', 'export DOMAIN=$DOMAIN', 'export BELA_TAG=$SHA']);
    for (const later of ['tar xzf deploy.tgz \\$EX', '> .env', 'docker compose up -d\n', 'docker rmi', 'docker image prune', 'mv deploy/site/config.json']) {
      expect(at(later), later).toBeGreaterThan(build);
    }
    // The build a rollback returns to is read before the new one replaces it.
    expect(at("PREV=\\$(docker ps --filter health=healthy --format '{{.Image}}'")).toBeLessThan(at('docker compose up -d\n'));
  });
});

describe('what the Linux box is sent', () => {
  it('has Linux line ends, also from a checkout on Windows', () => {
    // As the files are on this disk: the deploy sends these, not what git has stored.
    for (const f of [...readdirSync(join(ROOT, 'scripts')).filter((x) => x.endsWith('.sh')).map((x) => `scripts/${x}`), 'apps/server/Dockerfile', 'deploy/docker-compose.yml', 'deploy/Caddyfile']) {
      expect(readFileSync(join(ROOT, f), 'utf8').includes('\r'), f).toBe(false);
    }
  });
});

describe('the server smokes', () => {
  it('each have an npm script', () => {
    const scripts = Object.values(JSON.parse(read('apps/server/package.json')).scripts as Record<string, string>);
    const files = readdirSync(join(ROOT, 'apps/server/src')).filter((f) => f.endsWith('.ts'));
    const all = files.map((f) => read(`apps/server/src/${f}`)).join('\n');
    // A file another one imports is a smoke's helper, not a smoke of its own.
    const smokes = files.filter((f) => /(^|-)smoke(-|\.)/.test(f) && !all.includes(`'./${f.slice(0, -3)}'`));
    expect(smokes.length).toBeGreaterThanOrEqual(9);
    for (const f of smokes) expect(scripts, f).toContain(`tsx src/${f}`);
  });
});
