import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * The open-source notices the app shows (Settings → licences): every library
 * whose code ships inside it, whose it is and on what terms.
 *
 *   node scripts/make-licences.mjs            writes apps/mobile/src/licences.gen.ts
 *   node scripts/make-licences.mjs --check    fails if that file is out of date
 *   node scripts/make-licences.mjs --map F    fails if the source map F names a package missing here
 *
 * The npm packages' notices are read from node_modules. The native libraries
 * inside React Native, Fresco, Hermes and MMKV carry none there: their texts
 * are kept in apps/mobile/licences, as their projects publish them. After an
 * upgrade of React Native, compare NATIVE with the libraries the bundle names
 * (BUNDLE-METADATA/com.android.tools.build.libraries/dependencies.pb).
 */
const ROOT = join(import.meta.dirname, '..');
const OUT = join(ROOT, 'apps/mobile/src/licences.gen.ts');
const text = (id) => readFileSync(join(ROOT, 'apps/mobile/licences', `${id}.txt`), 'utf8').replace(/\r\n/g, '\n').replace(/<br>/g, '').trim();

/** Everything of npm's in the Android bundle or the web build. */
const NPM = `@react-native/assets-registry @react-native/js-polyfills @react-native/normalize-colors
  @react-native/virtualized-lists @ungap/structured-clone abort-controller base64-js buffer colyseus.js
  @colyseus/schema @colyseus/msgpackr @colyseus/httpie event-target-shim expo expo-asset expo-audio
  expo-clipboard expo-constants expo-crypto expo-file-system expo-font expo-haptics expo-keep-awake
  expo-modules-core expo-splash-screen expo-system-ui expo-status-bar flow-enums-runtime ieee754 invariant
  memoize-one nullthrows promise react react-dom react-native react-native-gesture-handler
  react-native-is-edge-to-edge react-native-mmkv react-native-nitro-modules react-native-reanimated
  react-native-safe-area-context react-native-svg react-native-web react-native-worklets regenerator-runtime
  scheduler semver stacktrace-parser warn-once whatwg-fetch whatwg-url-minimum`.trim().split(/\s+/);
/** Packages that ship no licence file of their own: their project's. */
const FROM = { '@react-native/': 'react-native', 'react-native-mmkv': 'mmkv', 'react-native-nitro-modules': 'nitro' };
/** In a source map, but only as a name: Metro's own runtime, covered by React Native's and Expo's notices. */
const TOOLING = new Set(['@expo/cli']);

/** name, licence, whose, the text. */
const NATIVE = [
  ['AndroidX, Jetpack Media3', 'Apache-2.0', 'The Android Open Source Project', 'apache'],
  ['Material Components for Android', 'Apache-2.0', 'Google LLC', 'apache'],
  ['Kotlin, kotlinx.coroutines, JetBrains annotations', 'Apache-2.0', 'JetBrains s.r.o. and contributors', 'apache'],
  ['OkHttp, Okio, zstd-kmp', 'Apache-2.0', 'Square, Inc.', 'apache'],
  ['Guava, Gson, Error Prone annotations', 'Apache-2.0', 'Google LLC and contributors', 'apache'],
  ['JSR 305, javax.inject, JSpecify', 'Apache-2.0', 'Their authors', 'apache'],
  ['Apache Commons Codec, Apache Commons IO', 'Apache-2.0', 'Copyright The Apache Software Foundation. This product includes software developed at The Apache Software Foundation (http://www.apache.org/).', 'apache'],
  ['Folly, fbjni, SoLoader', 'Apache-2.0', 'Meta Platforms, Inc. and affiliates', 'apache'],
  ['FarmHash (in Folly)', 'MIT', 'Google, Inc.', 'farmhash'],
  ['Public Suffix List (in OkHttp)', 'MPL-2.0', 'Mozilla Foundation and contributors. Source: https://publicsuffix.org/list/public_suffix_list.dat', 'mpl'],
  ['Hermes', 'MIT', 'Meta Platforms, Inc. and affiliates', 'hermes'],
  ['LLVM (in Hermes), libc++', 'Apache-2.0 WITH LLVM-exception', 'The LLVM Project', 'llvm'],
  ['dtoa (in Hermes)', 'dtoa', 'Lucent Technologies', 'dtoa'],
  ['Yoga, Infer annotations, React Native for Android', 'MIT', 'Meta Platforms, Inc. and affiliates', 'hermes'],
  ['Fresco', 'MIT', 'Meta Platforms, Inc. and affiliates', 'fresco'],
  ['Bolts', 'BSD-3-Clause', 'Facebook, Inc.', 'bolts'],
  ['Boost', 'BSL-1.0', 'The Boost authors', 'boost'],
  ['double-conversion', 'BSD-3-Clause', 'The V8 project authors', 'doubleconv'],
  ['fast_float', 'MIT', 'The fast_float authors', 'fastfloat'],
  ['{fmt}', 'MIT', 'Victor Zverovich and {fmt} contributors', 'fmt'],
  ['glog', 'BSD-3-Clause', 'Google Inc.', 'glog'],
  ['JSON for Modern C++', 'MIT', 'Niels Lohmann', 'json'],
  ['libjpeg-turbo', 'IJG AND BSD-3-Clause', 'D. R. Commander, Viktor Szathmáry. This software is based in part on the work of the Independent JPEG Group.', 'jpegturbo'],
  ['libpng', 'libpng', 'The PNG Reference Library Authors', 'libpng'],
  ['libwebp', 'BSD-3-Clause', 'Google Inc.', 'libwebp'],
  ['GIFLIB', 'MIT', 'Eric S. Raymond', 'giflib'],
  ['MMKV (with OpenSSL and zlib)', 'BSD-3-Clause', 'THL A29 Limited, a Tencent company. This product includes software developed by the OpenSSL Project for use in the OpenSSL Toolkit (http://www.openssl.org/), and cryptographic software written by Eric Young (eay@cryptsoft.com).', 'mmkvcore'],
  ['Zstandard', 'BSD-3-Clause', 'Meta Platforms, Inc. and affiliates', 'zstd'],
  ['Brotli', 'MIT', 'The Brotli Authors', 'brotli'],
  ['Pika', 'MIT', 'Lukasz Kosmaty', 'pika'],
];

const texts = {};
const parts = [];
/** One copy of each text, however many share it. */
const keep = (id, body) => {
  const same = Object.keys(texts).find((k) => texts[k] === body);
  if (same) return same;
  texts[id] = body;
  return id;
};

parts.push({ name: 'Rubik', licence: 'OFL-1.1', by: 'The Rubik Project Authors', text: keep('rubik', readFileSync(join(ROOT, 'apps/mobile/assets/fonts/OFL.txt'), 'utf8').replace(/\r\n/g, '\n').trim()) });
parts.push({ name: 'Tell cards (vintage deck photos)', licence: 'Public domain', by: 'Zakupak, Wikimedia Commons', text: keep('vintage', 'The photographs of the vintage deck were released into the public domain by their author, the Wikimedia Commons user Zakupak, in 2011: https://commons.wikimedia.org/wiki/Category:William_Tell_pattern') });
for (const name of NPM) {
  const from = FROM[name] ?? (name.startsWith('@react-native/') ? FROM['@react-native/'] : name);
  const dir = join(ROOT, 'node_modules', name);
  const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  const src = join(ROOT, 'node_modules', from);
  const file = existsSync(src) ? readdirSync(src).find((f) => /^(licen[cs]e|copying)/i.test(f)) : undefined;
  const body = file ? readFileSync(join(src, file), 'utf8').replace(/\r\n/g, '\n').trim() : text(from);
  const by = body.split('\n').filter((l) => /^\W*copyright\b.*(\(c\)|©|\d{4})/i.test(l)).map((l) => l.replace(/^\W*copyright\s*(\(c\)|©)?\s*/i, '').replace(/\s*all rights reserved\.?/i, '').trim());
  if (!by.length) throw new Error(`${name}: no copyright line in its licence`);
  parts.push({ name, licence: pkg.license, by: by.join(' ').replace(/,$/, ''), text: keep(name, body) });
}
for (const [name, licence, by, id] of NATIVE) parts.push({ name, licence, by, text: keep(id, text(id)) });

const out = `/** Written by scripts/make-licences.mjs: change that, not this. */
export interface Licensed {
  name: string;
  /** The SPDX name of its licence. */
  licence: string;
  by: string;
  /** Its text, in LICENCE_TEXTS. */
  text: string;
}

export const LICENSED: readonly Licensed[] = ${JSON.stringify(parts, null, 2)};

export const LICENCE_TEXTS: Readonly<Record<string, string>> = ${JSON.stringify(texts, null, 2)};
`;

const [flag, map] = process.argv.slice(2);
if (flag === '--map') {
  const m = JSON.parse(readFileSync(map, 'utf8'));
  const shipped = new Set((m.sources ?? m.sections.flatMap((s) => s.map.sources)).flatMap((s) => /.*node_modules\/((?:@[^/]+\/)?[^/]+)/.exec(s)?.[1] ?? []));
  const missing = [...shipped].filter((p) => !NPM.includes(p) && !TOOLING.has(p));
  if (missing.length) {
    console.error(`!! shipped without a notice on the licences page: ${missing.join(', ')} (add to scripts/make-licences.mjs)`);
    process.exit(1);
  }
  console.log(`   licences page: all ${shipped.size} bundled packages are named`);
} else if (flag === '--check') {
  if (!existsSync(OUT) || readFileSync(OUT, 'utf8').replace(/\r\n/g, '\n') !== out) {
    console.error('!! apps/mobile/src/licences.gen.ts is out of date: node scripts/make-licences.mjs');
    process.exit(1);
  }
} else {
  writeFileSync(OUT, out);
  console.log(`${parts.length} libraries, ${Object.keys(texts).length} texts, ${Math.round(out.length / 1024)} KB`);
}
