# Bela Štih

A modern, fair, authentically-localized **Balkan Belot (Bela)** — 4-player partnership card game.
Online multiplayer first; on-device vs-AI play shares the exact same rules engine.

**And now more games at the same table.** Behind one game contract (`packages/game-core`) the app
also plays **Osmice** (a shedding game of the Crazy Eights family, with its own deck), and three
casino games for play chips only: **Texas Hold'em**, **Blackjack** and **Baccarat**. Each is a pure
engine with bots, tests and a golden corpus, plays offline against bots and online through the same
shared server room; see [docs/multi-game-plan.md](docs/multi-game-plan.md) for the plan and its
status, and [the games section](#the-games-beyond-bela) below.

> **Status (25 December 2026).** Published: **1.6.1** (version code 35), Bela only, on Google Play's
> internal and closed testing tracks, against its own server at belastih.com. This branch is the next
> version: Bela plus the four games above, on one server. It is **not deployed and not published**.
> Before it is: the owner decides whether Bela + Osmice go first or all five
> ([docs/compliance-checklist.md](docs/compliance-checklist.md), "Open decision"), the server goes live
> before the app ([docs/deploy.md](docs/deploy.md)), and the app is built with version code 36 or higher
> ([docs/play-store.md](docs/play-store.md)).

## Play it now

```bash
npm install
```

```bash
npm run play
```

You take the south seat against three bots — you call trump, your own zvanja and your own bela.
To watch four bots play instead:

```bash
npm run play -- --auto --seed 21
```

Useful flags: `--seed N` (reproducible deal), `--deals N` (stop after N hands), `--level easy`.

## Monorepo layout

```
packages/
  shared-types/   pure card/state/protocol TS types shared by client + server
  engine/         the crown jewels: pure, deterministic, configurable Belot rules + scoring
  bots/           one decision function over a redacted view; rule-based now, ISMCTS later
  table/          session layer: plays the bot seats, emits the events a UI animates from
  i18n/           the words AND the deck: madarice suits, ranks, hr / sr-Cyrl / en
  progression/    levels, coins, daily bonus, quests — pure, no storage, no clock
  game-core/      the contract every card game implements (GameDefinition) and the Session that drives any of them
  cards/          the French 52-card deck and shoes the casino games share
  games/bela/     Bela as a game module: the untouched engine and bots behind that contract
  games/osmice/   Osmice: a shedding game with its own 108-card deck
  games/holdem/   Texas Hold'em, no-limit sit-and-go for 2-9
  games/blackjack/ Blackjack, 1-5 against the dealer
  games/baccarat/ Baccarat (punto banco), 1-7 against the house
apps/
  cli/            playable terminal Bela — a real client for the engine, not a mock
  mobile/         Expo client (SDK 57, RN 0.86) — Android and iOS (docs/play-store.md, docs/ios-eas.md)
  server/         authoritative Colyseus rooms, one shared GameRoom under all five games
deploy/           the server's containers, and the site: privacy page, invite page, web version
scripts/          make-icons.mjs and make-sfx.mjs — all art and audio is generated
```

## Commands that matter

```bash
npm run android
```

```bash
npm run server
```

```bash
npm run smoke
```

`smoke` connects four real clients to a running server, plays a deal, and asserts no client was
ever shown a card held by another seat; it is one of ten tests over websockets, listed in
[docs/deploy.md](docs/deploy.md) with the way to run them all at once. `npm run fill -- <roomId> 3`
seats three headless players at an existing table, which is how one phone gets tested against a full room. `npm run play` is the
terminal client; `npm run icons` and `npm run sfx` regenerate the artwork and the sound kit.

```bash
npm run arena -- --a medium --b easy --matches 200
```

`arena` sits two bot levels against each other over duplicate deals (every seed played from both
sides, so the cards cancel out) and prints A's win rate with a 95% interval, the paired points
margin, how often a deal was a muss, a pad or a valat, and decision times. Medium against medium
is the baseline (30% muss, 20% pad, exactly 50% by construction); a stronger bot has to beat
medium here before it sits at a table. The three levels (`packages/bots`): **easy** is a beginner
(calls only a clearly good hand, leads its fattest card, takes a trick with its biggest), **medium**
the rule-based baseline, **hard** medium's rules plus a memory of the deal (voids and ceilings
read off every forced play) and a look-ahead - every candidate card played out over hands dealt
from the cards still unseen, scored with the contract. Measured at 300 seeds: hard beats medium
64.5% of the time (95% CI 60.6-68.2%, +142 points a match) in every version, hard beats easy
75%, medium beats easy 68%; a hard decision takes 0.01 ms typically and 3-9 ms at the 95th
percentile in Node. The hard bot has since learnt a partner's conventions; at 150 seeds that version
beat medium 61.7% (95% CI 56.1-67.0%, +107), which overlaps the older figure, so it is not shown to be
stronger or weaker. `npm run transcript` records the wire between a client and
the server (see `docs/deploy.md`), `npm run golden:chromium` replays the golden corpus in a real
Chromium, `npm run typecheck:all` runs the three TypeScript projects.

### Playing online from a device over USB

```bash
adb reverse tcp:8081 tcp:8081 && adb reverse tcp:2567 tcp:2567
```

The client reads `EXPO_PUBLIC_SERVER_URL`. Without it a development build uses
`ws://localhost:2567`, and a packaged one the real server.

## How online is put together

One screen renders both modes. `TableScreen` is purely presentational and seat-agnostic — it takes
a `PublicView` and a list of legal actions and knows nothing about where they came from — so
`useGame` (a local `Table`) and `useNetGame` (a Colyseus room) render through exactly the same
component. Progression is driven off the `TableEvent` stream, which the server emits identically,
so XP and coins work online without a second implementation.

The room never syncs state. Each client is sent only its own `PublicView`, built by the same
`publicView()` the leak tests cover, and only the (public) event stream is broadcast. A dropped
player becomes a bot via `Table.setSeatHuman` and gets the seat back on reconnect.

**The server's safety rules hold at every game's table**, because they live in the shared `GameRoom`
and not in Bela's room: players who blocked each other are never seated together at a public table and
nothing they send reaches the other; an installation can be banned by the digest a report names; the
server can be closed for a moment, refuse apps that are too old, or close a single game (`gamesOff` in
`/etc/bela/config.json`); and nobody hears a stranger's voice at a public table until they ask to. A
refused player gets one of six codes, 4300 to 4305: [docs/deploy.md](docs/deploy.md), "What the door
says".

### Two dependency traps worth knowing about

- **Colyseus versions must be pinned exactly.** `colyseus.js` has no 0.17 release, so the server is
  held at `@colyseus/core` **0.16.22** to match. A caret range drifts to 0.16.25, which publishes a
  broken `"workspace:^"` dependency npm cannot install at all.
- **`colyseus.js` needs `metro.config.js`.** Its package exports map a `browser` condition that
  still points at the Node build, which pulls in `ws` and needs `https`/`stream`. The real browser
  bundle is `dist/colyseus.js`, and Metro is pointed straight at it — scoped to that one package so
  nothing else's resolution changes.

### Running the app

```bash
cd apps/mobile && npx expo run:android
```

Verified end to end on a physical device (Xiaomi, Android 15, arm64): Gradle build, install,
Metro bundle, and real taps driving the shared engine. `npx expo-doctor` passes 21/21.

iOS builds in the cloud, no Mac needed (`apps/mobile/eas.json`: `development`, `preview`,
`production`, each with a `-simulator` twin where it makes sense):

```bash
cd apps/mobile && eas build -p ios --profile preview
```

What the iOS build is made of, and the one placeholder to fill before invite links open the app
(the Apple Team ID in `deploy/site/.well-known/apple-app-site-association`), is in
[docs/ios-eas.md](docs/ios-eas.md).

`Table` is now Bela's face of the shared
`Session`, pinned step for step against its old implementation by `packages/table/test/shim.test.ts`.

The **same engine** runs on-device and on the authoritative server. The **same bot** is the offline
opponent and the online disconnect-fill. The **same `Table`** backs the terminal client, the Expo
app, and the server's seat-filling. Nothing in `packages/` imports a UI or does any IO.

## The games beyond Bela

| Game | Seats | Engine | Bots (measured head to head) |
|---|---|---|---|
| Osmice | 2–6 | `packages/games/osmice` | medium beats easy 87%; hard (looks ahead) beats medium 53.1% ± 2.4 two-handed, level at four |
| Texas Hold'em | 2–9 | `packages/games/holdem` | medium beats easy 60.8% ± 4.8; hard (reads the bet) beats medium 56.8% ± 4.9 heads up |
| Blackjack | 1–5 | `packages/games/blackjack` | return per unit staked: easy −5.31%, medium (basic strategy) −0.30%, hard (counts cards) +0.52% |
| Baccarat | 1–7 | `packages/games/baccarat` | every bet loses to the house; the levels differ in how they bet |

Every engine is pure and deterministic like Bela's, and pinned the same way: self-play with
conservation invariants after every move (every card, every chip), the hidden-information check
(`findLeaks` in `packages/game-core`) over whole matches, the rules case by case, the wire
normaliser, and a golden corpus that names the round a rules change moves. Hold'em's evaluator is
checked against all 2,598,960 five-card hands; Baccarat's tableau against the published odds over
200,000 coups.

The casino games stake **play chips**, never coins: a balance that cannot be bought, cashed out or
exchanged for coins, and that goes back up to 2,000 once a day when it is below. Their results pay no
coins and no XP. They are simulated gambling all the same, for the store's age rating: see the
[compliance checklist](docs/compliance-checklist.md) before a build with them reaches any track.

These games send the server nothing Bela does not: the nickname, the avatar, the moves, the random
installation ID with the block list, and what the app can do. Chip balances stay on the phone.

Online, every new game is served by the shared `GameRoom` (`apps/server/src/room/GameRoom.ts`).
Quick play seats strangers, a private table has a code to share, and
empty seats fill with bots; a code or a link opens the right table whatever its game. With a server
running:

```bash
npm run smoke:osmice -w @belot/server
```

```bash
npm run smoke:casino -w @belot/server
```

The casino smoke also proves a betting window's clock: a seat that never answers is closed out
one clock after the window opened, however late anyone else answers.

## Commands

```bash
npm test
```

```bash
npm run typecheck
```

The self-play harness defaults to 10,000 deals (~30s). Shorten it while iterating:

```bash
SELFPLAY_DEALS=300 npx vitest run
```

`.github/workflows/ci.yml` runs all of it on every pull request and every push to `main` (not on pushes
to other branches): the dependency patchers' `--check`,
the control-byte scan, the three typechecks, vitest, and the golden corpus replayed in Chromium.
Nightly it runs the self-play harness over 100,000 deals.

## What the test suite guarantees

`npm test` runs about 1,200 tests. Bela's, and the ones every game shares:

- **Two value systems, context-derived.** A card stores only `suit + rank`; power and points are
  derived from `{ contractType, trumpSuit }`. The same Jack is 20 in trump and 2 outside it.
- **Three orderings that never cross.** Trick power (trump `J 9 A 10 K Q 8 7`, plain
  `A 10 K Q J 9 8 7`) is kept strictly apart from the natural order used for sequence detection.
  Tests assert that `9-10-J` of trump is a terca even though its trump powers are `7 5 8`.
- **The legality chain**, including the branch most engines get wrong: void in the led suit with
  your *partner* already winning. Tested both ways against the config flag.
- **Declarations** — terca 20 / kvarta 50 / kvinta 100; carré J 200, 9 150, A/10/K/Q 100; four 8s
  and 7s score nothing. Winner takes all of its team's declarations; exact ties cancel.
- **Announce or forfeit.** Zvanja must be called in trick 1 *before* the card, or score nothing, so
  staying silent to conceal your hand is a real option and a weaker announced holding beats a
  stronger silent one. Seats holding nothing are never prompted. An announcement publishes its
  **value, length and top rank but never its cards** — at a real table you call "terca" and only the
  winner shows cards, and the server has already verified the holding.
- **Bela is announce-or-forfeit too**, called *as you play the first of the trump K/Q pair*. "First
  of the pair" needs no bookkeeping: it is exactly the moment both are still in your hand, so a late
  call is impossible by construction. A called bela always scores, including on a failed contract.
- **The contract threshold is a comparison, not a hardcoded 82.** An exact 81-81 board is a *pad*.
- **Valat** pays 90 on top of the last trick for 252 — awarded to whoever actually swept, which may
  be the defenders.
- **Self-play harness:** 10,000 deals across 2,737 matches of random legal play, asserting after
  every deal that all 32 cards were played exactly once, card points total 152, trick points total
  162, `rawTotal` equals its declared parts, and the deal conserves
  `(162 + valat) x multiplier + declarations + bela`. It also spot-checks that `applyAction` never
  mutates its input, and that a seat's view never contains a card currently in somebody else's hand.
  Random play reaches the hard cases: **5,218 pads, 144 valats, 1,149 belas, 3,951 declaration
  contests (64 cancelled), 13,189 doublings.** The harness deliberately runs with `allowKontra: true`
  so the doubling path stays under test even though the shipped game does not use it.
- **Self-play on what ships.** The same invariants over the three overlays a player can actually
  choose (learn, easy, hard: 2,000 deals each per push, 20,000 nightly), not only the harness's
  house rules.
- **The golden corpus** (`packages/engine/test/golden/`): 15 seeded matches, 95 deals, every step's
  action, all four seats' views and the events it produced, hashed deal by deal and committed. A
  hash that moves is a rules change, named by scenario and deal; two planted defects (a blind marking
  that always counts, a renons that pays no zvanja) were shown to turn it red. `npm run golden:chromium`
  proves a real browser hashes the corpus byte for byte as Node does.
- **The wire only grows.** Every message, view field and event type is written out by the
  TypeScript checker into `apps/mobile/test/wire-schema.snapshot.json`; a field removed or changed
  while apps that read it are in the wild fails the build. A wire generation number (`proto`) is
  sent at every join, and a server may refuse an app too old to talk to it (code 4301).
- **The phone plays the same rules.** Settings hides a diagnostics panel (five taps on the version
  line) that replays the golden corpus on the phone's own JavaScript engine and compares the play
  hash with the fixture; `bash scripts/device-flows.sh` drives it, and a deal, through Maestro
  (`apps/mobile/maestro/`), with the release APK on the test phone.

### Rule constants, externally cross-checked

Card values, the 162 total, the dix-de-der 10, sequence and carré values, the four-8s/7s exclusion,
belote 20 scoring separately, and capot totalling 252 were verified against
[pagat.com](https://www.pagat.com/jass/belote.html) and Balkan sources
([belaklub.com](https://belaklub.com/zvanja.html),
[legalbet](https://legalbet.rs/kazino-skola/kako-se-igra-belot-bela-kompletna-pravila-za-pocetnike/)),
which also confirm the base rule: on success each team keeps its own points, on a pad the defenders
take everything.

Two genuine splits surfaced, and neither is hardcoded:

1. **The contract tie.** pagat gives the French rule as the taker succeeding on "at least as many
   points" — a tie *succeeds* — while noting variants where the taker must win outright. Balkan Bela
   uses the latter (81-81 = *pad*), which is the default.
2. **A made kontra.** A *failed* kontra always hands the defenders the whole table doubled; sources
   do not settle the mirror case. Moot for now — kontra is switched off (see below).

## Nobody signs in

There are no accounts anywhere. Progress lives on the device under an anonymous MMKV store, and
online play needs nothing but a websocket. A player types a **nickname** on the home screen — local
only, sent to the room on join so opponents are not all "Igrač 2". The one other thing that identifies
anything is a random **installation ID** the app makes once (1.6.0): the server turns it into a one-way
digest at the door, and blocks, reports and bans name that digest. It is not tied to a person or a
phone.

That is a deliberate beta choice, not a shortcut: with no accounts the Play **data-safety** form is
close to "no data collected" and there are no GDPR account obligations to service. Accounts become
worth their cost when progress needs to survive a lost phone or be server-authoritative, which is
also when coins should move server-side.

## The deck

Bela is played with **mađarice** — Hungarian-suited cards, not the French deck:

| Engine id | Mađarica | Croatian | Colour |
|---|---|---|---|
| `clubs` | acorns | žir | brown |
| `spades` | leaves | list | green |
| `hearts` | hearts | srce | red |
| `diamonds` | bells | bundeva | gold |

Ranks read **VII, VIII, IX, X** then **D** (dečko), **B** (baba), **K** (kralj), **A** (as). Unlike the
French deck this is a **four-colour** deck, which is a real legibility win and a visual signature.
The engine keeps French suit identifiers internally — they are just names — and `@belot/i18n` maps
everything a player ever sees.

Every one of the 32 faces is drawn as SVG in `apps/mobile/src/deck`, so there is no licensed card
art anywhere and it stays sharp at any size. Three details do the work of making it read as a real
pack rather than an app:

- **Number cards repeat the pip.** VII really shows seven acorns, laid out in columns with the lower
  half inverted, exactly as a printed card is.
- **Courts are double-headed** — a half figure mirrored about a central rule, so the card reads from
  either end of a fan. Dečko, baba and kralj are told apart by headwear: a feathered cap, a coronet,
  a five-point crown.
- **The ace carries a wreath** around a single large pip.

## Regional variation is configuration, not forks

`EngineConfig` (see `packages/shared-types/src/index.ts`) — v1 defaults are the ex-Yu conventions:

| Knob | Default | What it changes |
|---|---|---|
| `matchTarget` | `1001` | Balkan Bela target |
| `forcedOvertrumpOverPartner` | `false` | Free discard over a winning partner ("ne piši po partneru") |
| `contractTieSucceeds` | `false` | An exact tie is a *pad*; `true` gives the French rule |
| `keepBelaOnFailedContract` | `true` | A failed team still keeps its bela 20 |
| `allowKontra` | `false` | **Kontra is off**: calling trump goes straight to play |
| `kontraScope` | `'trickPoints'` | Dormant unless kontra is switched on |
| `kontraSuccessSweeps` | `false` | Dormant unless kontra is switched on |
| `declarationTieCancels` | `true` | Exactly-equal best declarations cancel for both teams |
| `declarationMode` | `'announce'` | Announce-or-forfeit zvanja; `'auto'` counts them all |
| `belaMode` | `'announce'` | Bela called on the first of the trump K/Q; `'auto'` awards it on sight |
| `dealerMustCall` | `true` | Dealer is forced to call after three passes (*muss*) |
| `lastTrickBonus` / `valatBonus` | `10` / `90` | 162 per deal, 252 on a sweep |

`ContractType` is already `SUIT | ALL_TRUMPS | NO_TRUMPS` and all derivations route through it, so
the Bulgarian contracts slot in later without reshaping the engine. v1 plays **suit contracts only**.

## Progression, and why coins are not a wager

`packages/progression` is pure and unit-tested like the engine: XP per deal and match, a 50-level
curve, a seven-day daily bonus with streaks, three deterministic daily quests, and cosmetics and
table gifts as the only coin sinks.

Coins are **earned rewards, never staked**. Nothing charges an entry fee or splits a pot. That is a
compliance decision rather than a design accident: a stake-and-pot mechanic is what pushes the IARC
questionnaire toward a *Simulated Gambling* descriptor and a higher age rating. A test asserts the
balance can never fall below its starting value through play alone — only a cosmetic or a table gift
ever subtracts coins.

The casino games do have stakes and pots, which is why they have a currency of their own. **Chips**
(`chipBalance`, `buyIn`, `cashOut`, `refillChips` in the same package) never turn into coins and coins
never turn into chips; neither can be bought. Coins therefore stay what the paragraph above says, and
the rating question is about the chips.

Progress is stored locally with MMKV under an anonymous device id. No accounts in beta, which keeps
the Play data-safety declaration close to "no data collected".

## Assets are generated, not sourced

There is **no free mađarice deck** — Wikimedia's William Tell files are mostly photographs of modern
Piatnik decks, whose redrawings are still in copyright, and the CC0 packs are all French-suited. So
all 32 faces are drawn as SVG in `apps/mobile/src/deck`, and the sound kit is synthesised from
oscillators and filtered noise by `scripts/make-sfx.mjs` (40 effects, 1.4 MB). The new games' cards,
Osmice's own deck and the French one, are drawn in the app the same way. Nothing here needs
a licence or an attribution, and both are one command away from being retuned.

## Driving the device

`scripts/ui.sh` reads the live view hierarchy so a check can tap **by label**
rather than by pixel, which is the only way a UI test survives a panel changing
the layout:

```bash
source scripts/ui.sh && ui_tap "Igraj online"
```

Two traps it works around, both of which produced silent wrong answers before
they were fixed: Git Bash needs `MSYS_NO_PATHCONV` for the `/sdcard` argument to
adb, but that same setting stops it translating paths for Windows Python — so
the dump goes in on stdin and the label goes in base64. Without the base64 step
every label with a diacritic ("Vaše karte", "zovi žir") failed to match and the
caller just saw "not found".

It also refuses to dump unless our app is in the foreground. This runs on a real
phone, a notification can pull another app in front at any moment, and a UI dump
would otherwise scrape someone's private messages into the log.

`scripts/play-deal.sh` plays a deal through to its scoring panel on the device.

## Kontra is switched off

This game does not play kontra/rekontra: `allowKontra: false` skips the doubling round entirely, so
calling trump goes straight to the cards and the multiplier is always 1.

The machinery is kept, tested and reachable behind the flag, because it is standard Bela elsewhere
and the engine is meant to model the game faithfully. Switching it back on re-opens one genuinely
unsettled rule — what a *made* kontra pays — which is why `kontraSuccessSweeps` exists with both
readings implemented. A failed kontra clearly hands the defenders the whole table doubled; no source
found settles the mirror case. **Settle it with real players before ever enabling kontra.**

## What the client has to render

Beyond "tap a card", three moments need UI, all already in `PublicView`:

- `mustDeclare` — this seat owes an announce-or-skip call before it may play in trick 1.
  `myDeclarations` says what is on offer; `announcedDeclarations` is what the table has heard.
- `canAnnounceBela` — the same card appears twice in `legalActions`, once silent and once with
  `announceBela: true`; the UI shows a "Bela!" toggle. `belaAnnouncedBy` is set once anyone calls.
- `TableEvent[]` from `Table.drainEvents()` is the animation script: dealt, bid, doubled, declared,
  bela called, card played, trick won, deal scored, match over.

## Next

What is built, what is left and what waits for a decision is in one place: the status at the top of
[docs/multi-game-plan.md](docs/multi-game-plan.md).
