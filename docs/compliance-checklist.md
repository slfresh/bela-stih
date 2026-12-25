# Compliance checklist

Result of the 2026-08-29 four-area audit (GDPR, Play policy, gambling/consumer
law, IP), with every claim adversarially verified against the code. Status for
the Bela-only app that is published (1.6.1): **clear to launch** — the items
below are the paperwork and form answers that keep it that way.

The version with five games (Bela, Osmice, Texas Hold'em, Blackjack, Baccarat)
is built but **neither deployed nor published**, and that audit did not look at
the casino games. Read "Casino tables" and "Open decision" at the end before a
build with them goes to any track. What this file says about Play's own rules
and ratings is our reading: check it in Play Console.

## Already handled in the repo

- Privacy page (`deploy/site/index.html`): controller identity, legal bases
  (Art. 6(1)(b)+(f)), Hetzner named as processor, retention, IP-address
  mention, data-subject rights, AZOP complaint link, honest "we do not
  **store** your data" wording, bilingual.
- In-app privacy-policy link in Settings (Play User Data policy requires it
  in-app, not just on the listing).
- Nicknames sanitized server-side (control/zero-width/bidi characters
  stripped) — the one free-text surface shown to strangers.
- Docker log rotation capped (10 MB × 3) on both containers, so "nothing is
  stored" holds for logs too. No Caddy access logging, no server-side
  per-connection logging, no database.
- Coin economy invariants (earned-only, non-redeemable, no stakes) — keep
  these facts true and, for Bela and Osmice, gambling law stays out of scope.
  The casino games stake play chips and were not part of that finding.
- Guardrail test (1.5.2, `apps/mobile/test/guardrails.test.ts`): no billing,
  ads or crash-reporting SDK among the dependencies of any workspace, the
  games' own packages included, the store copy and
  the privacy page still say coins are never bought, a crash report goes to
  the player's clipboard and nowhere else, the release ships arm-only with
  its permissions checked by `scripts/verify-artifact.py` (the merged
  manifest's own `<uses-permission>` elements, parsed from the AAB and the
  APK). It fails the build the day any of that changes. Its first run found
  that 1.5.1 asked for SYSTEM_ALERT_WINDOW and READ/WRITE_EXTERNAL_STORAGE
  (Expo's template and expo-file-system; never used) - 1.5.2 blocks them in
  app.json, so the manifest now asks for INTERNET, ACCESS_NETWORK_STATE,
  VIBRATE, RECORD_AUDIO and WAKE_LOCK only.
- Table gifts (1.3.0) keep them true: a gift is a pick from a fixed 15-item
  catalogue (`GIFTS` in `packages/progression`, duplicated as the server's
  `GIFT_IDS` and cross-checked by a test), bought with earned coins at a
  fixed price, nothing random. It spends the SENDER's coins and credits
  nobody — no function adds coins, XP or items to a receiver (pinned in
  `progression.test.ts` and `apps/mobile/test/gift-catalogue.test.ts`). The server only relays `{from, to, id}` with a
  7 s gap per connection, stores nothing, and forwards no text.
- Play's User Generated Content policy (1.3.1): at an online table any other
  player can be HIDDEN (device-local, for that table: name, emotes and
  gifts) or REPORTED (the player's own e-mail with the nickname, table code,
  time and version - nothing sent to the game server). The rules of conduct
  are stated and linked (belastih.com/#pravila) under the nickname field,
  the only place user content is created. Reported nicknames are acted on
  through the server's name filter (apps/server/src/names.ts). The tables of
  the new games offer the same three answers - hide, block, report - in their
  own player sheet (`apps/mobile/src/games/PlayerSheet.tsx`).
- Voice messages (1.5.0): push-to-talk clips, at most 15 s, recorded only
  while the player holds the mic button - or, from 1.5.1 and only if chosen in
  Settings, between two taps on it, with a cross to throw a take away
  (RECORD_AUDIO, asked for at the first press). The server relays each clip to the other players at that table
  whose apps play voice, and drops it: nothing stores, decodes or logs audio
  (apps/server/src/voice.ts, BelaRoom's 'voice' branch; pinned by
  voice-server.test.ts and voice-smoke.ts). Receivers play it from a cache
  file / Blob URL deleted when it ends. On at every table; a private table's
  host can switch it off; every player can switch it off in Settings, mute
  one player, or hide them (which silences them too). Reports cannot carry
  audio - the reporter describes what was said.
  Receipts (1.5.1): a listener's app says when a clip has started playing
  ('heard'), and the room tells the speaker which seat - believed only from a
  seat the clip went to, once, held in memory for a minute
  (apps/server/src/voice.ts VoiceLedger), never stored or logged. It is the
  fact of a play inside a match (App interactions, already declared as
  processed ephemerally): no Data safety or IARC change; the privacy page says
  so in one clause. From 1.6.0 a receipt means the clip was heard to the END.
- One door for every game: blocking, bans, maintenance, the oldest app
  admitted, one seat per network at a public table and strangers' voice off
  until asked for all live in the shared room
  (`apps/server/src/room/GameRoom.ts`), not in Bela's, so no game is a way
  around them (`smoke:door` tries each game's for all but the last two, which
  `smoke:identity` tries at Bela's table on the same code; the codes are in
  [deploy.md](deploy.md), "What the door says"). One game can be closed online
  alone with `gamesOff` in config.json.
- What the new games send is what Bela sends: nickname, avatar, moves, the
  install ID and block list below, the app's version and which games it plays.
  Nothing new is collected or stored, so the Data safety answers do not change.
- Identity without accounts (1.6.0): the app makes itself a random install ID
  (16 bytes, once, kept on the device) and sends it at every join with the
  IDs the player has blocked. At the door the server replaces the ID with a
  one-way digest of it (sha256, cut to the ID's 32 hex digits) and keeps
  only that and the block list, in memory with the seat and nowhere else -
  never stored, never logged (every line the server process can print is
  pinned). Each seat's digest goes to the others at that table: it is what a
  block keeps, a report names and `banned` lists, and as the door hashes
  whatever it is sent, a digest copied from a table cannot be presented as
  one's own ID (`apps/server/src/identity.ts`, `apps/mobile/src/identity.ts`;
  pinned by identity.test.ts, identity-client.test.ts, identity-smoke.ts). Uses: a
  public table refuses a seat to anyone who has blocked, or is blocked by,
  someone there (4302); no clip, emote or gift crosses a block at any table;
  the operator can refuse an installation at the door (`banned` in
  config.json, 4303): a report can lead to a ban, and the ban list then holds
  the banned installation's digest on the server (deploy/private, read by the
  game container alone and never served) until the ban is lifted. Data
  safety: the ID is a "Device or other ID" that
  leaves the device, processed ephemerally (in memory for the join, like the
  moves) - under Play's ephemeral-processing rule it is not "collected"; the
  privacy page names it and what it is for. If it is ever stored (R5's
  accounts), the form changes. The block list is device-local and its player
  can empty it in Settings. It holds digests: the digest came before 1.6.0
  reached players, so no saved list holds a raw ID and nothing needs
  migrating.
- Strangers' clips (1.6.0): at a public table nobody hears strangers' voice
  messages until they opt in for that table (`voiceIn`; a 1.5.x app cannot,
  so it hears none), and the rules of conduct are shown and accepted once
  before the first voice message ever leaves a device (Play's
  terms-before-UGC rule). A clip carries the sender's average level (a
  number, dBFS) so the listener's app can level it; it is relayed and never
  read. The switches `voice` / `strangerClips` in config.json turn either off
  in a minute without a deploy.
- Child safety (1.6.0): belastih.com/#pravila states that any sexual content
  involving minors, and any grooming or sexualised contact with a minor over
  the game's channels, is forbidden and reported to the authorities; the
  report path (prijave@belastih.com) is the in-app feedback mechanism Play's
  Child Safety Standards policy asks for. **Still to do in Play Console
  (the player):** the CSAE point of contact and the self-certification in
  App content → Child safety standards.

## One-time paperwork (do once, ~30 minutes total)

- [ ] **Hetzner DPA (AVV)**: after creating the account, accept the data
      processing agreement at accounts.hetzner.com → Account → DPA. Free,
      self-serve, required by GDPR Art. 28.
- [ ] **One-page processing record (ROPA, Art. 30)** — save this with the DPA:
      *Controller: [full name], Croatia, slavkogrbic25@gmail.com. Activity:
      hosting online card-game matches. Data: self-chosen nickname, avatar id,
      game moves, voice messages the player records (1.5.0), a random
      installation ID and the player's block list (1.6.0), IP address.
      Subjects: players. Recipients: Hetzner Online
      GmbH (processor, Germany). Transfers outside EU: none. Retention: match
      duration in memory; voice clips (1.5.0) only while relayed, never
      stored; the digest of a banned installation's ID until the ban is
      lifted; container logs ≤ a few days by rotation. Security:
      TLS, firewall (22/80/443 only), no database; the ban list is the only
      thing kept, in a file only the game server reads.*
      *Second activity (1.3.1): handling player reports received by e-mail.
      Data: reported nickname, the digest of that player's installation ID
      (1.6.0), table code, time, app version, the reporter's e-mail address
      and message. Basis: Art. 6(1)(f). Recipient: the e-mail
      provider of the reports address. Retention: at most 90 days after the
      report is handled.*

## Handling a report

Reports arrive at **prijave@belastih.com**: Porkbun's free email forwarding
for belastih.com (MX fwd1/fwd2.porkbun.com, set up 2026-09-23) delivers them
to the owner's Gmail. Porkbun → Domain Management → belastih.com → Email is
where the forward is changed.

1. Reply within 7 days (the rules page promises it).
2. If the nickname breaks the rules, add its offending word (not the whole
   name, and in both scripts where it matters) to `BLOCKED_NAME_PARTS` in
   `apps/server/src/names.ts`, run the tests, and deploy the SERVER only
   (between games). The seat then shows "Igrač N".
3. Delete the e-mail at most 90 days after handling it.

## Play Console answers (at listing time)

These are the answers for a build **without** the casino games, which is what is
published. With them, IARC and the target audience change: see "Casino tables".

- **Data safety form**: nickname/avatar/moves are transmitted but qualify for
  the **ephemeral processing** carve-out (in-memory, only as long as the
  match) → declare the flow inside the form; the public badge honestly shows
  "No data collected". Answer the Data deletion section explicitly: no
  accounts, nothing stored, delete-by-uninstall.
  **1.5.0 adds Audio → "Voice or sound recordings"**: transmitted off the
  device (to the server and on to the other players at the table), processed
  ephemerally (relayed, never stored), optional (the player chooses to hold
  the button; can be switched off), purpose App functionality, not shared
  with third parties (a user-initiated transfer to other players). Re-answer
  the form BEFORE 1.5.0 reaches any track.
- **Privacy policy URL**: `https://belastih.com`.
- **Account deletion policy**: N/A — the app has no accounts.
- **UGC questionnaire**: answer truthfully — users choose a display name shown
  to the other players at the table (3 at Bela, up to 5 at Osmice, up to 8 at
  the casino games) and can send emotes from a fixed list and
  gifts from a fixed 15-item list; no free-text chat; from 1.5.0 short voice
  messages (≤ 15 s, push-to-talk) to the other players at the table, relayed
  and never stored, with per-player mute, hide and report; content is
  ephemeral; players can leave a table at any time. In-app (1.3.1): hide a
  player for the table, report a player by e-mail; the rules of conduct are
  accepted at the nickname field; objectionable nicknames are blocked
  server-side.
- **IARC content rating**: answer **"users interact" = yes** (nicknames +
  emotes + gifts with strangers; from 1.5.0 also voice messages between
  players, strangers included - re-answer before 1.5.0 ships). In a build
  without the casino games, answer **no** to every gambling question —
  nothing is wagered, coins cannot be bought or cashed out. Expected rating:
  low (PEGI 3/7 tier with an "interaction" notice). From 1.3.0 see the
  re-answer below: three gifts are drinks.

## 1.3.0 IARC re-answer (prepared — do it BEFORE 1.3.0 reaches any track)

Gifts add three drinks (rakija, pivo, gemišt — pictures and names only,
nothing is consumed or rewarded for drinking). Console → App content →
Content rating → start a new questionnaire and answer:

- **Alcohol, tobacco or drugs — references or depictions: YES**, alcohol,
  shown as a gift icon; no use by characters, no encouragement.
- **Gambling / simulated gambling: NO** to every question, as long as the
  build has no casino games — no wagering, coins are never bought or cashed
  out, gifts cost a fixed price.
- **Loot boxes / random items for purchase: NO** — every gift is picked, never
  drawn.
- **Users interact: YES** (nicknames, emotes and gifts between strangers).
- **Shares location / digital purchases: NO** (no IAP of any kind).

Expect an alcohol-reference descriptor and possibly a higher age tier. Read
the new certificate before promoting 1.3.0. If the rating would cost the
13+ audience declaration, the drinks come out with one line: filter
`alcohol: true` out of `GIFTS` in `packages/progression`.
- **Target audience**: declare **13+** (avoids the Designed-for-Families
  obligations while staying honest about stranger interaction) for a build
  without the casino games; adults only with them.
- **EU DSA trader declaration**: declare **non-trader** (individual, free app,
  no monetization). Note: adding ANY monetization later flips this to trader,
  which publishes a physical address on the listing.
- **Closed testing**: 12 testers × 14 continuous days is the current gate for
  personal accounts — recruit 15–16 so dropouts don't reset the clock.

## Release gates (before the PRODUCTION build, not the beta)

- [ ] **Sentry — decided: NOT shipping it** unless Play Console's free Android
      vitals (crash rates, devices, native stacks) prove insufficient during
      testing. This keeps the "No data collected" badge true forever. If that
      changes, the full gate below applies:
      **Sentry** (if ever added — currently absent): EU data-residency org
      (de.sentry.io); `sendDefaultPii: false`; accept Sentry's DPA; update the
      Data safety form (Crash logs + Diagnostics, collected, shared with
      service provider — possibly also Device IDs for Sentry's installation
      id); add a bilingual crash-reporting section to the privacy page; ship
      all of that in the SAME release as the SDK. Shipping Sentry while the
      listing says "no data collected" is a real removal trigger.
- [x] **Open-source notices**: Settings → Open-source licences
      (`scripts/make-licences.mjs`; the release build stops when a bundled npm
      package has no notice). MIT/BSD/Apache and the like throughout; the one
      weak-copyleft file is OkHttp's Public Suffix List (MPL-2.0, unmodified,
      its source linked on the page).
- [ ] **Trademark sanity check** (10 min): search "bela", "štih" at dziv.hr
      (Croatian IP office, classes 9/28/41). Audit found no collision; the
      name is generic-descriptive, so risk is low.

## Standing invariants — do not break these without re-auditing

1. Coins can never be bought — no in-app purchase of any kind, ever (decided
   2026-09-26: one earned, non-redeemable chip; a second, purchasable one would
   make the table a real-money game). Pinned by `guardrails.test.ts`.
2. Coins can never be redeemed or transferred — a gift spends the sender's
   coins and credits no one.
3. Nothing of value is staked on a match outcome. Casino tables stake play
   chips, which are worth nothing outside them (invariant 7).
4. No accounts / no server-side storage of player data (until the sign-in
   phase, which re-opens the data-safety and deletion questions by design).
5. No free-TEXT channels between players (nicknames stay the only free text,
   sanitized server-side). The one free channel is voice (1.5.0): push-to-talk
   clips, relayed and never stored, with mute / hide / report and an off
   switch at the table and in Settings. Anything that would keep audio (a
   recording, a transcript) re-opens the Data safety form and the privacy page.
6. Hiding is device-local and a report is the player's own e-mail: neither
   ever reaches the game server. A server-side report endpoint would re-open
   the Data safety form and the privacy page.
7. Chips can never be bought or cashed out, never exchanged for coins and never
   won as coins: chips and coins have no way into each other, in either
   direction, and a casino result pays no coins, no XP and no quest.

## Casino tables (Texas Hold'em, Blackjack, Baccarat) — re-answer BEFORE they reach any track

The owner accepted, in November 2026, that these games ship and that the app
takes the rating that comes with them. *When* is still open: see the next
section. What changes, and what must stay true:

- **Chips are staked; coins never are.** The casino games stake *play chips*
  (`packages/progression`: `chipBalance`, `buyIn`, `cashOut`,
  `refillChips`). They cannot be bought, cannot be converted to or from
  coins, carry no prize, and once a day a balance under 2,000 goes back up to
  2,000. Tests pin both directions
  (`packages/progression/test/progression.test.ts`, "play-money chips").
  Coins keep every invariant above. Do not add a chip purchase, a
  chip-for-coin exchange or a prize of any kind: that is the line between
  simulated gambling and gambling.
- **A casino result pays nothing.** Hold'em, Blackjack and Baccarat count in
  the statistics only: no coins, no XP, and a win does not count for the
  "win a match" quest, which pays coins. Osmice pays like Bela, because nothing
  is staked at it (`REWARDED_GAMES` in `packages/progression`).
- **The app says so where it matters.** Home's casino panel, every casino
  table's header and each casino game's rules sheet carry the same line:
  play chips only, never bought, never exchanged for coins or money, topped
  up every day.
- **IARC: answer "simulated gambling" = YES** (the games let players bet
  play currency on games of chance and skill). Expect a higher age rating;
  read the certificate the questionnaire returns rather than assuming a number.
- **Target audience: adults only**, and out of the Families programme. What Play
  asks of an app with simulated gambling, and in which countries: check in Play
  Console before submitting.
- **The store text must say it**: "play chips, no real money, no prizes"
  ([play-store.md](play-store.md) has both versions of the text).
- **The Data safety form does not change**: chips live on the device like
  coins, and the server stores nothing.
- **Online casino tables** use each table's own stack; the server knows no
  balance (there are no accounts). A seat's app settles its own balance on
  standing up, exactly as offline.
- **Osmice** (the shedding game) stakes nothing and changes no answer. Its
  deck, names and art are this app's own; keep the store text from naming or
  comparing it to any trademarked card game.

## Open decision: Bela + Osmice first, or all five games

For the owner; nothing is decided or submitted.

| | Bela + Osmice first | All five at once |
| --- | --- | --- |
| Simulated gambling (IARC) | no | yes |
| Target audience | 13+, the answer above | adults only |
| Who feels it | nobody new | Bela's players too: it is one listing with one rating |
| Forms to redo | read them again; nothing here should change them | IARC, target audience, store text, before any track gets the build |
| Work left in the app | none: `EXPO_PUBLIC_CASINO=0` (below) | none for this |

- **`gamesOff` is not enough for the first column.** It closes the online tables
  only. The casino panel stays on Home and the games still play against bots, so
  the honest answer to "simulated gambling" would still be yes. A Bela + Osmice
  build is made with `EXPO_PUBLIC_CASINO=0`: the casino games' code is not in the
  bundle at all, and both build scripts read the bundle back to be sure. Only
  their translated words remain, which nothing shows. An EAS build must be given
  the same variable in `eas.json`; it is not there yet, because nothing is decided.
- **The web version** at belastih.com/igra has no store rating around it and no
  age question. Building it from this version puts the casino games there for
  anyone. Decide that separately.
- The app asks nobody's age. Whether it must: check in Play Console.
- **iOS**: nothing is submitted. The App Store has an age rating questionnaire of
  its own, and the same choice applies ([ios-eas.md](ios-eas.md)).
