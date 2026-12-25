# Putting the server on the internet

The whole stack is two containers on one small VPS: the game server (private,
one process that serves the tables of every game) behind Caddy (public,
automatic HTTPS). One script provisions the box, one script deploys. Nothing
else to install or configure by hand.

> **What is live (25 December 2026):** the 1.6.1 server, Bela only, deployed
> from `17d09fb` on 12 October. The version described here, with Osmice,
> Texas Hold'em, Blackjack and Baccarat beside Bela, is **not deployed yet**.

## What you need

1. **A Hetzner Cloud VPS** — smallest shared instance (CX22 / CAX11, ~€4/mo),
   image **Ubuntu 24.04**, with your SSH key added. Note its IP.
2. **A domain** (~€10/yr, any registrar). Create one DNS record:
   `A  bela.yourdomain.com  →  YOUR.SERVER.IP`. Wait until
   `ping bela.yourdomain.com` answers from that IP (usually minutes).

## First time: provision the box

```bash
bash scripts/setup-server.sh root@YOUR.SERVER.IP
```

Installs Docker and locks the firewall down to SSH + 80/443.

## Every deploy (first one included)

```bash
bash scripts/deploy-server.sh root@YOUR.SERVER.IP bela.yourdomain.com
```

Packs the server and every package it needs - `shared-types`, `engine`, `bots`,
`table`, `game-core`, `cards` and the five games under `packages/games` -
uploads, builds on the box, restarts, and waits for
`https://bela.yourdomain.com/health` to answer with the commit it was built
from. Caddy fetches the Let's Encrypt certificate automatically on first start —
that needs the DNS record to already resolve. The image is built from a separate
copy first, so a build that fails leaves the running version alone. Deploys drop
running matches; ship between games (`/health` says how many are on).

A new package the server imports has to be named in two places: the `COPY`
lines of `apps/server/Dockerfile` and the `tar` list in
`scripts/deploy-server.sh`. `apps/mobile/test/server-packaging.test.ts` checks
both against what the server depends on.

**The server goes first, the app after.** An app with the new games asks for
rooms (`osmice`, `holdem`, `blackjack`, `baccarat`) that the 1.6.1 server does
not have. It offers a game online only while `/health` lists it, so until this
server is live - or after a rollback to one from before the new games - it plays
those against bots only. The other way round is safe too: 1.6.1 and older apps
keep playing Bela on the new server as before.

Every image is tagged with its commit (`bela-server:<sha>`, `-dirty` when the
tree had local or untracked changes; the tag is `BELA_TAG` in
`/opt/bela/deploy/.env`, and the build that ran before it is `BELA_PREV`).
The box keeps exactly those two, whatever their age, so the build to go back
to is always there - even after a rollback followed by a fix.

### The web version

The deploy also ships whatever is in `deploy/site/igra`, the browser version at
`belastih.com/igra`. That folder is not in git: build it first with
`EXPO_PUBLIC_CASINO=0 bash scripts/build-web.sh` (1 with the casino games), or an old copy (or none) goes up. A web build of
this version puts all five games on the open web, outside the Play rating, so
decide that separately from the server ([compliance-checklist.md](compliance-checklist.md),
"Open decision").

## Health, and going back

`https://bela.yourdomain.com/health` answers
`{ ok, room, games, sha, proto, minProto, rooms, players, uptimeSeconds, config }`:
the games open for online play, the commit running, the wire generation served
and the oldest app still admitted, whether anyone is at a table, and the
switches in force (below). Compose polls it every 30 s and `docker compose
ps` shows the container unhealthy when it stops answering.

If a deploy goes wrong:

```bash
bash scripts/rollback-server.sh root@YOUR.SERVER.IP          # the previous tag
bash scripts/rollback-server.sh root@YOUR.SERVER.IP <sha>    # a named one
```

swaps the tags (`BELA_TAG` becomes the previous build, `BELA_PREV` the one just
left, so a second rollback returns), restarts from the image already on the box
(no build), and ends only when `/health` reports that sha - as the deploy does
for the build it just made. Then fix forward.

## The kill switch: config.json

`/opt/bela/deploy/private/config.json` on the box. The game server re-reads it
every minute (`CONFIG_FILE`, apps/server/src/config.ts; compose mounts
`deploy/private` read-only into the game container alone) and `/health` shows
what it read. It is not public: it lists banned installations, so caddy never
serves it (`/config.json` is a 404), and the app reads the switches from
`/health`, which counts the bans and names none:

```json
{ "v": 1, "minProto": 0, "maintenance": false, "voice": true,
  "strangerClips": true, "gifts": true, "emotes": true, "gamesOff": [],
  "banned": [] }
```

Every switch works at the tables of every game, because all five share one room
(`apps/server/src/room/GameRoom.ts`).

- `maintenance: true` refuses every new seat (the app says the server is
  closed for a moment); tables already playing go on. Flip it back when done.
- `gamesOff` closes single games the same way and leaves the rest open: any of
  `"bela"`, `"osmice"`, `"holdem"`, `"blackjack"`, `"baccarat"`. For example
  `"gamesOff": ["holdem", "blackjack", "baccarat"]` closes the online casino
  tables. `/health` stops listing a closed game and the app takes its online
  buttons away. Bela's own buttons stay (no app reads the list for it): the
  player is told the server is closed for a moment. It does not touch games
  played on the phone against bots.
- `voice`, `gifts`, `emotes` switch a feature off everywhere; `strangerClips`
  only at public tables (private tables keep voice). With it on, a player at a
  public table still hears no stranger until they ask to, for that table.
- `minProto` raises the oldest app admitted without a deploy (protocol.ts).
- `banned` lists installations refused at the door: the 32 hex digits a report
  names, copied as they are (a table shows a digest of each app's install ID,
  and the door compares digests). A ban holds for every game. Reinstalling the
  app makes a new ID and so gets round it, until there are accounts.

Edit it on the box (`nano /opt/bela/deploy/private/config.json`); within a
minute `/health` reflects it. A deploy leaves the box's copy alone (the repo's
`deploy/private/config.json` only seeds a new box), so a ban survives
releases - and is lost with the box. A box from before this layout kept the
file in `deploy/site`, where caddy served it: a deploy moves that copy here,
switches and bans with it, when `deploy/private` has none yet, and deletes
any copy left in `deploy/site`. Never put one there: caddy would serve it to
anyone.
Every field is optional; a typo in one field falls back to that field's
default, and a file that fails to parse changes nothing (`/health` says
`"lastError": "not valid JSON"`, never a line of the file). A rollback to a
build from before `CONFIG_FILE` reads no file: it runs on the defaults, bans
off, until you roll forward. A build from before `gamesOff` ignores that field.

## What the door says

Every game's table checks a new player in this order and refuses with a code;
the app turns it into words (`apps/mobile/src/net/trouble.ts`):

| Code | Means | Where |
| --- | --- | --- |
| 4304 | closed for a moment: `maintenance`, or this game is in `gamesOff` | every table |
| 4301 | this app is too old for the server (`minProto`) | every table |
| 4303 | this installation is banned (`banned`) | every table |
| 4305 | the code belongs to a table of another game | every table |
| 4300 | someone from the same network already sits here, or has a seat held here while their connection is down | public tables |
| 4302 | someone here has blocked this player, or the other way round | public tables |

An app from before the other games (1.6.1 and older) does not say which games
it plays and does not know 4305. When it types a code of an Osmice or casino
table it gets 4212 "not found" instead, which it shows as "no such table".
4300 and 4302 cost nobody a game: quick play opens a fresh table instead.
Those two are not checked at private tables, where people come by invitation;
there a block still stops messages, emotes and gifts between the two.

An app that was killed is not refused its own held seat: the same install ID
from the same address takes that seat over, in quick play and by code, and the
old connection's token stops working. That needs the seat's connection to be
down: until the server has noticed the drop, it is 4300. It is also 4300 for an
app that sends no install ID, for as long as the seat is held: a minute in the
lobby, half an hour once the table plays (a started table lets nobody new in by
code or quick play anyway).

## Wire transcripts

```bash
npm run transcript apps/server/transcripts/<version>
```

plays four scripted sessions against `SERVER_URL` (default the local server) —
a full match with everything a table can say, bots and a reconnect, quick play
and its refusals, garbage — and records every WebSocket frame and matchmake
request, raw and decoded, gzipped; each tape's `meta.server` is what `/health`
said about the server it was recorded against. `apps/server/transcripts/1.5.1/`
is what a 1.5.1 app says and hears (the sessions join without `proto`, as that
app does). Record a set before a protocol change and diff the decoded messages
after it; an app in the wild speaks the old set. One tape can be redone alone:
`npm run transcript apps/server/transcripts/1.5.1 full-match`.

## Verify like you mean it

Ten tests play against a real server over websockets. Each is an npm script
of the server's (`-w @belot/server`):

| Script | What it proves |
| --- | --- |
| `smoke` | Bela: four clients play a deal; no client is ever sent a card held by another seat |
| `smoke:emote` | emotes are relayed and rate-limited, unknown ones dropped |
| `smoke:gift` | gifts: rate limit, the table gift, a seat keeping its gift through a dropped connection and losing it when its player leaves |
| `smoke:rules` | a private Bela table's rules: match length and version, the host's last clock counting even if they drop or leave right after it, and a 501 match (and its rematch) really ending at 501 |
| `smoke:hold` | pausing, waiting for a dropped friend, the next-deal countdown, short codes (over a minute: it waits out the old 60 s seat hold on purpose) |
| `smoke:voice` | voice clips: relayed to the seats that can hear, the sender's echo, the limiter, junk dropped with the socket kept open, the host's switch |
| `smoke:identity` | install IDs shown only as digests, blocks, bans, and strangers' voice off until asked for |
| `smoke:door` | every game's table refuses with the right code (all of the table above), a killed app takes its own held seat over and nobody else does, `gamesOff` closes one game alone, and neither a hostile message nor an escaped exception stops the server |
| `smoke:osmice` | a whole Osmice match with nobody's hidden cards leaking, and codes of another game refused |
| `smoke:casino` | Hold'em, Blackjack and Baccarat: nobody is sent a hidden card, and a betting window closes on its own clock |

**On this PC, before a deploy.** `smoke:identity` and `smoke:door` start their
own servers (ports 25995-25999). The others need one running. They can all run
at the same time, as long as each has its own server: `PORT` is where a server
listens, `SERVER_URL` is where a test connects. From the repo root, in Git Bash:

```bash
port=2600
for t in smoke smoke:emote smoke:gift smoke:rules smoke:hold smoke:voice smoke:osmice smoke:casino; do
  port=$((port + 1))
  (
    PORT=$port node --import tsx apps/server/src/index.ts >/dev/null 2>&1 & server=$!
    # Up to a minute; a server that never starts ends as FAIL below, not as a hang.
    for i in $(seq 60); do
      curl -fs "http://localhost:$port/health" >/dev/null && break
      kill -0 $server 2>/dev/null || break
      sleep 1
    done
    if SERVER_URL=ws://localhost:$port npm run -s "$t" -w @belot/server >/dev/null 2>&1
    then echo "PASS $t"; else echo "FAIL $t"; fi
    kill $server
  ) &
done
for t in smoke:identity smoke:door; do
  (if npm run -s "$t" -w @belot/server >/dev/null 2>&1; then echo "PASS $t"; else echo "FAIL $t"; fi) &
done
wait
```

It took 72 seconds on this PC, all ten passing (25 December 2026). Run a failed
one again by itself, without the `>/dev/null`, to see what it says.

**After a deploy**, over real TLS, one at a time:

```bash
export SERVER_URL=wss://bela.yourdomain.com
for t in smoke smoke:emote smoke:gift smoke:rules smoke:hold smoke:voice smoke:identity smoke:osmice smoke:casino; do
  npm run -s "$t" -w @belot/server || echo "FAIL $t"
done
unset SERVER_URL
```

Against production `smoke:identity` cannot test a ban or a block at a public
table (one machine is one network, and the ban list is not a test's to write);
it says so and checks the rest. `smoke:door` always uses its own servers, so it
says nothing about production. `smoke:osmice` and `smoke:casino` fail against a
server from before the new games.

The new quick phrases (`dobro`, `ups`, `idemo`) and the rules message need
the new server first too: an older server drops both, silently.

A server that knows gifts must be live BEFORE any app build that sends them:
an older server drops the message silently, and the sender, who pays only on
the server's echo, loses nothing — but sees nothing either.

Then install the app on a phone, turn **Wi-Fi off** (mobile data only), and
play an online match — that is the test that catches everything USB and LAN
were hiding.

## Point the app at production

Nothing to do for belastih.com: every profile in `apps/mobile/eas.json` already
sets `EXPO_PUBLIC_SERVER_URL` to `wss://belastih.com`, `scripts/build-android.sh`
and `scripts/build-web.sh` default to it, and a packaged build falls back to it
(`PRODUCTION_SERVER_URL` in `apps/mobile/src/net/useNetGame.ts`). For another
domain, change it in all of those. Only a development build falls back to
`ws://localhost:2567`.

## Uptime monitoring

Free [UptimeRobot](https://uptimerobot.com) monitor, type HTTP(S), URL
`https://bela.yourdomain.com/health`, interval 5 min. It emails you when the
box or the container dies.

## The privacy page

`https://bela.yourdomain.com/` serves `deploy/site/index.html` — the bilingual
privacy policy. That URL is what goes into the Play Console listing. It is
written to be true for 1.6.1 and for the version with the new games alike, so
it can go up with either; a deploy of the server ships it.

## Invite links (deep linking)

`https://belastih.com/join/CODE` opens the app straight into that table; for
anyone without the app it renders `deploy/site/join.html` (shows the code +
Play Store button). For the links to open the app **directly** on Android 12+,
`deploy/site/.well-known/assetlinks.json` must carry the real signing
fingerprint: the **SHA-256 certificate fingerprint** from Play Console → Setup → App
integrity → App signing. The file carries three fingerprints today; check that
one is among them, add it if not, and redeploy. Without it the links still work
through the landing page's "Open in app" button (custom-scheme handoff, no
verification needed).

One link works for every game: the code decides. The app tries it as a Bela
table, and when the server answers 4305 (another game) it takes the same code to
the screen that plays the others. 1.6.1 has no such screen and says there is no
such table; `join.html` tells its reader to update the app then.

## Useful on the box

```bash
ssh root@YOUR.SERVER.IP
cd /opt/bela/deploy
docker compose logs -f bela      # game server logs
docker compose logs -f caddy     # TLS / proxy logs
DOMAIN=... docker compose restart bela
```

## Rules that keep it working

- **Colyseus versions move together**: `@colyseus/core` (server) and
  `colyseus.js` (app + smoke tests) are pinned to **0.16.22 exactly**.
  Upgrade both in the same commit or not at all.
- The server holds no state worth backing up but the ban list in
  `deploy/private/config.json` — a dead box is replaced by running the two
  scripts again on a fresh one, and the list copied back by hand if you have it.
