# Play Store runbook

Everything for the Console, in order. Form answers live in
[compliance-checklist.md](compliance-checklist.md) — this file is the
click-path plus the copy-paste texts and assets.

**Where things stand (25 December 2026).** Published: 1.6.1, version code 35,
Bela only, on the internal and the closed testing (alpha) tracks; production is
empty ([release-2026-10-12.md](release-2026-10-12.md)). The version with five
games is built but not published. **The next upload needs version code 36 or
higher**: 35 is taken, and in October Play rejected a reused code. Set it in `apps/mobile/app.json`; an EAS production build raises its own remote counter
instead, so read the code off the finished bundle.

Before a build with Texas Hold'em, Blackjack or Baccarat goes to **any** track,
the owner decides whether to ship Bela + Osmice first or all five
([compliance-checklist.md](compliance-checklist.md), "Open decision"). The texts
and forms below are for a build without the casino games; section 2a is what
changes with them.

## 0. One-time: the developer account

play.google.com/console → sign in with your Google account → **Personal**
account type → $25 one-time fee. Identity verification can take a day or two —
start it before anything else. (Personal accounts must do the 12-tester closed
test before production; that is our plan anyway.)

## 1. Create the app

Console → **Create app** → name **Bela Štih** · language **Croatian** ·
**Game** · **Free** → accept declarations.

## 2. Store listing (copy-paste)

**App name:** `Bela Štih`

**Short description (hr, ≤80 chars):**
`Prava bela s prijateljima — online ili protiv botova. Bez prijave i reklama.`

**Full description (hr):**
```
Bela kakvu igraš nedjeljom — na mobitelu.

• Igraj online s prijateljima: napravi stol i pošalji im poveznicu, upadaju
  jednim dodirom
• Ili odmah protiv botova, bez interneta
• Prave mađarice: zvanja, bela, štih-mač... sve po pravilima do 1001
• Zovi zvanja na vrijeme — što se ne zove, propada!
• Skupljaj novčiće, otključavaj avatare, poleđine karata i stolove
• Dnevni bonusi i zadaci

Bez prijave. Bez reklama. Bez kupnji — novčići se zarađuju samo igranjem i
ne mogu se kupiti ni unovčiti.

Napravljeno s ljubavlju prema beli. Dobar štih!
```

**Short description (en):**
`Real Balkan Bela with friends — online or vs bots. No sign-up, no ads.`

**Full description (en):**
```
The card game you play on Sunday afternoons — on your phone.

• Play online with friends: open a table and send them a link, they join in
  one tap
• Or play instantly against bots, no internet needed
• Authentic Tell-pattern cards: declarations, bela, all the real rules to 1001
• Earn coins, unlock avatars, card backs and table felts
• Daily bonuses and quests

No account. No ads. No purchases — coins are earned by playing only, and can
never be bought or cashed out.
```

### 2a. Drafts for the version with more games (not published)

Use these only with a build that has these games. Names of other companies' card
games stay out of the text.

**Bela + Osmice** - add this line to the full description, the rest stays:

- hr: `• Nova igra: Osmice, za 2 do 6 igrača, s vlastitim špilom`
- en: `• New game: Osmice, for 2 to 6 players, with a deck of its own`

**All five** - the line above, and this paragraph before "Bez prijave" /
"No account":

```
Uz Belu i Osmice: Texas Hold'em, Blackjack i Baccarat, samo za žetone za igru.
Nema pravog novca i nema nagrada. Žetoni se ne mogu kupiti, unovčiti ni
zamijeniti za novčiće. Uspjeh u ovoj igri ne znači uspjeh u kockanju za pravi
novac. Za odrasle.
```

```
Beside Bela and Osmice: Texas Hold'em, Blackjack and Baccarat, for play chips
only. No real money and no prizes. Chips can never be bought, cashed out or
exchanged for coins. Success in this game does not mean success at real-money
gambling. For adults.
```

The screenshots have to show the build they come with: the set below is Bela
only. What Play requires in the text of an app with simulated gambling: check in
Play Console.

**Assets** (all in `apps/mobile/store/` + screenshots below):
- App icon 512×512: `store/icon-512.png`
- Feature graphic 1024×500: `store/feature-graphic.png`
- Phone screenshots (need 2–8): `store/screens-cropped/*.png`, 1080×2160, 24-bit PNG.
  Play refuses a frame whose long side is more than twice its short side, so the
  raw 1080×2400 captures in `store/screens/` are NOT uploadable: the cropped set
  is the same frames with 120 px taken off the top and 120 off the bottom, which
  removes both system bars and lands on exactly 1:2.

**Category:** Games → Card. **Contact email:** slavkogrbic25@gmail.com.
**Privacy policy URL:** `https://belastih.com`

## 3. App content forms

Work through Console → App content, with the answers from
[compliance-checklist.md](compliance-checklist.md): Data safety (ephemeral →
"No data collected" badge), no account-deletion (no accounts), UGC
questionnaire (nicknames + fixed emotes + fixed gifts + voice messages,
ephemeral, leave-table; hide, block and report in the app), IARC ("users
interact" = yes, all gambling = no), target audience **13+**, **non-trader** DSA
declaration, no ads.

**With the casino games in the build** three of those change: IARC "simulated
gambling" = **yes**, target audience **adults only**, and the store text (2a).
Do all three before the build reaches any track, testing included. Data safety
stays as it is. Osmice alone changes none of these answers; in the user-content
questionnaire only the number of others who see a name grows (up to 5).

**Before 1.3.0 goes to any track:** re-answer the UGC and IARC
questionnaires as prepared in the compliance checklist ("1.3.0 IARC
re-answer" — the drinks are alcohol references). Read the new certificate
before promoting.

### Release notes

Next version (DRAFT, not published; version code 36 or higher; for Bela + Osmice - the casino games are left out on purpose, see 2a) -
- hr: *Nova igra: Osmice, za 2 do 6 igrača, protiv botova ili online s
  prijateljima i u brzoj igri. Ista poveznica ili šifra vodi za pravi stol,
  koja god igra bila. Jaki bot u Beli sada bolje surađuje s partnerom.*
- sr: *Нова игра: Осмице, за 2 до 6 играча, против ботова или онлајн са
  пријатељима и у брзој игри. Иста веза или шифра води за прави сто, која год
  игра била. Јаки бот у Бели сада боље сарађује са партнером.*
- en: *New game: Osmice, for 2 to 6 players, against bots or online with
  friends and in quick play. One link or code opens the right table, whatever
  the game. The hard bot in Bela now works better with its partner.*

Next version, all five games (DRAFT, not published; only after the forms are redone) -
- hr: *Nove igre uz Belu: Osmice za 2 do 6 igrača te Texas Hold'em, Blackjack i
  Baccarat za žetone za igru: bez pravog novca i bez nagrada, žetoni se ne mogu
  kupiti ni unovčiti. Sve se igra protiv botova ili online. Ista poveznica ili
  šifra vodi za pravi stol, koja god igra bila. Jaki bot u Beli sada bolje
  surađuje s partnerom.*
- sr: *Нове игре уз Белу: Осмице за 2 до 6 играча и Тексас холдем, Блекџек и
  Бакара за жетоне за игру: без правог новца и без награда, жетони не могу да се
  купе ни уновче. Све се игра против ботова или онлајн. Иста веза или шифра води
  за прави сто, која год игра била. Јаки бот у Бели сада боље сарађује са
  партнером.*
- en: *New games beside Bela: Osmice for 2 to 6 players, and Texas Hold'em,
  Blackjack and Baccarat for play chips: no real money, no prizes, and chips can
  never be bought or cashed out. All of them against bots or online. One link or
  code opens the right table, whatever the game. The hard bot in Bela now works
  better with its partner.*

1.6.1 (versionCode 35: combines the 1.6.0 fixes, new game features and the
previously local large-text/display-zoom fixes; code 33 was used on a test phone) -
- Added configurable bot strength, the optional double-win rule, and a Statistics
  screen with lifetime and head-to-head results. Online bot strength and the
  double-win rule also require the corresponding server update, which was
  deployed the same day (12 October 2026).
- hr: *Bolji raspored uz povećana slova i zum zaslona. Karte i tipke za igru
  ostaju dostupne, a informacije o partiji možeš pomicati. Početni zaslon
  prilagođava raspored kada nema dovoljno mjesta.*
- sr: *Бољи распоред уз повећана слова и зум екрана. Карте и дугмад за игру
  остају доступни, а информације о партији можеш померати. Почетни екран
  прилагођава распоред када нема довољно места.*
- en: *Improved layouts for larger text and display zoom. Cards and game
  buttons stay accessible while game information can scroll. The home
  screen adjusts its layout when space is limited.*

1.6.0 (versionCode 32: Play forms - Data safety unchanged on the ephemeral-processing basis (the install ID and block list live in memory for the join; see compliance-checklist.md); UGC answers already say block + report; NEW: the Child safety standards self-certification and CSAE contact in App content) -
- hr: *Blokiraj igrača: trajno, na svom uređaju - u brzoj igri više ne sjedate
  za isti stol, a njegove poruke ne dolaze do tebe. Za stolom s nepoznatima
  glasovne poruke čuješ tek kad ih uključiš. Pregled ruke nakon dijeljenja:
  tko je što odigrao. Tempo igre, jačina vibracije i velike karte u
  postavkama. Karte se bacaju iz lepeze pod svojim kutom, a tinta je
  čitljivija. Niz dnevnih bonusa se više ne gubi, samo pauzira; u Učenju
  zvanja koja aplikacija nađe ne donose XP, a kraće partije donose manje.*
- sr: *Блокирај играча: трајно, на своме уређају - у брзој игри више не седате
  за исти сто, а његове поруке не стижу до тебе. За столом са непознатима
  гласовне поруке чујеш тек кад их укључиш. Преглед руке након дељења: ко
  је шта одиграо. Темпо игре, јачина вибрације и велике карте у
  подешавањима. Карте се бацају из лепезе под својим углом, а мастило је
  читљивије. Низ дневних бонуса се више не губи, само паузира; у Учењу
  звања која апликација нађе не доносе XP, а краће партије доносе мање.*
- en: *Block a player: for good, on your device - quick play never seats you
  together again and their messages never reach you. At a table with strangers
  you hear voice messages only once you turn them on. Review the deal after
  every hand: who played what. Pace, vibration strength and big cards in
  Settings. Cards leave the fan at their own angle, and the ink reads better.
  The daily streak pauses instead of resetting; in Learn mode the zvanja the
  app finds earn no XP, and shorter matches pay less.*

1.5.2 (versionCode 31: no Play form changes - nothing new is collected; a crash report is copied to the player's own clipboard and sent by the player, never by the app) -
- hr: *Ako se aplikacija sruši, jednim dodirom kopiraš izvještaj o grešci i
  pošalješ ga na prijave@belastih.com. Web-verzija se sada može dodati na
  početni zaslon kao aplikacija. Ponovno spajanje je mirnije, a verzija koja
  je prestara za igru online to sada i kaže. Aplikacija više ne traži dozvole
  koje nikad nije koristila (crtanje preko drugih aplikacija, pristup pohrani).*
- sr: *Ако се апликација сруши, једним додиром копираш извештај о грешци и
  пошаљеш га на prijave@belastih.com. Веб-верзија се сада може додати на
  почетни екран као апликација. Поновно повезивање је мирније, а верзија
  која је престара за игру онлајн то сада и каже. Апликација више не тражи
  дозволе које никад није користила (цртање преко других апликација, приступ
  складишту).*
- en: *If the app crashes, one tap copies an error report to send to
  prijave@belastih.com. The web version can now be added to the home screen
  as an app. Reconnecting is calmer, and a version too old to play online
  now says so. The app no longer asks for permissions it never used (drawing
  over other apps, storage access).*

1.5.1 (versionCode 30: no Play form changes - a receipt is the fact of a play, relayed like the clip and never stored) -
- hr: *Glasovne poruke: vidiš je li poruka stigla - „Poslano”, pa „Čuje te
  Marko ✓” kad je druga strana pusti. Mikrofon je sada i na obračunu
  dijeljenja i na kraju partije, a poruka koju govoriš dok dijeljenje
  završava ide tek kad pustiš tipku. U postavkama biraš: drži tipku dok
  govoriš ili dodirni za početak i kraj.*
- sr: *Гласовне поруке: видиш да ли је порука стигла - „Послато”, па „Чује
  те Марко ✓” кад је друга страна пусти. Микрофон је сада и на обрачуну
  дељења и на крају партије, а порука коју говориш док дељење завршава иде
  тек кад пустиш тастер. У подешавањима бираш: држи тастер док говориш или
  додирни за почетак и крај.*
- en: *Voice messages: see whether yours arrived - "Sent", then "Marko heard
  it ✓" once it plays on their side. The mic is now on the results sheet and
  at the end of a match too, and a message you are speaking as the deal ends
  goes when you let go. In Settings, choose: hold while speaking, or tap to
  start and stop.*

1.5.0 (versionCode 29: voice messages - re-answer Data safety (Audio) and the IARC questionnaire first) -
- hr: *Novo: glasovne poruke. Za stolom drži tipku s mikrofonom i govori (do
  15 sekundi), pusti i poruka ode ostalima; njihove čuješ same od sebe, a
  valovi pokazuju tko govori. Domaćin privatnog stola može ih isključiti, a ti
  ih možeš isključiti u postavkama ili utišati jednog igrača. Ništa se ne
  sprema: poslužitelj poruku samo proslijedi.*
- sr: *Ново: гласовне поруке. За столом држи тастер са микрофоном и говори
  (до 15 секунди), пусти и порука оде осталима; њихове чујеш саме од себе, а
  таласи показују ко говори. Домаћин приватног стола може да их искључи, а ти
  их можеш искључити у подешавањима или утишати једног играча. Ништа се не
  чува: сервер поруку само проследи.*
- en: *New: voice messages. At the table, hold the mic button and speak (up to
  15 seconds), let go and it goes to the others; theirs play by themselves,
  with waves showing who is talking. The host of a private table can switch
  them off, and you can switch them off in Settings or mute one player.
  Nothing is stored: the server only passes a message on.*

1.4.3 (versionCode 28: three versions of the game - Učenje, Lagana, Prava bela) -
- hr: *Novo: tri verzije igre. Učenje te vodi kroz partiju: savjet za svaki
  potez i zašto, i pazi na štiglju. U Laganoj zvanja tražiš i prijavljuješ bez
  pomoći, a kriva karta se ne može odigrati. U Pravoj beli kriva karta gubi
  dijeljenje, a aplikacija pokaže koja je karta odigrana i koja je trebala ići.
  Na privatnom stolu verziju bira domaćin i svi vide koja se igra; brza igra je
  uvijek Lagana. Popravak: Prijavi i Nemam više nisu ispod Androidovih tipki.*
- sr: *Ново: три верзије игре. Учење те води кроз партију: савет за сваки
  потез и зашто, и пази на штигљу. У Лаганој звања тражиш и пријављујеш без
  помоћи, а погрешна карта не може да се одигра. У Правој бели погрешна карта
  губи дељење, а апликација покаже која је карта одиграна и која је требало да
  иде. За приватним столом верзију бира домаћин и сви виде која се игра; брза
  игра је увек Лагана. Поправка: Пријави и Немам више нису испод Андроидових
  тастера.*
- en: *New: three versions of the game. Learning guides you through the match:
  a tip for every move and why, and a watch on štiglja. In Casual you find and
  call your declarations without help, and a wrong card cannot be played. In
  True bela a wrong card loses the deal, and the app shows which card went and
  which should have. At a private table the host picks the version and
  everyone sees it; quick play is always Casual. Fix: Declare and Nothing no
  longer sit under Android's buttons.*

1.4.2 (versionCode 27: the first 1.4 build whose reports reach someone - prijave@belastih.com. 25 and 26 carried the placeholder; all three carry 1.3.1, which never shipped on its own) -
- hr: *Novo: pozovi prijatelje kodom, poveznicom ili QR kodom; povijest
  partija s prijateljima i statistika; domaćin bira dužinu partije
  (501/701/1001) i Pravu belu; pauza dok se prijatelj vrati; „Kako se igra”;
  nove brze poruke; pogled na zadnji štih. Trgovina pita prije kupnje, profil
  i postavke su pregledniji, karte složiš dugim pritiskom, a online potez ide
  samo jednom. Igrača možeš sakriti ili prijaviti. I puno sitnih popravaka.*
- sr: *Ново: позови пријатеље кодом, везом или QR кодом; историја партија са
  пријатељима и статистика; домаћин бира дужину партије (501/701/1001) и
  Праву белу; пауза док се пријатељ врати; „Како се игра”; нове брзе поруке;
  поглед на задњи штих. Продавница пита пре куповине, профил и подешавања су
  прегледнији, карте сложиш дугим притиском, а онлајн потез иде само једном.
  Играча можеш да сакријеш или пријавиш. И пуно ситних поправки.*
- en: *New: invite friends by code, link or QR code; your match history with
  friends and its statistics; the host picks the match length (501/701/1001)
  and True bela; a pause while a friend reconnects; "How to play"; new quick
  phrases; a look at the last trick. The shop asks before you buy, the profile
  and settings are clearer, hold your cards to arrange them, and an online move
  is sent exactly once. You can hide or report a player. Plus many small fixes.*

1.3.1 (not shipped on its own; folded into 1.4.0) -
- hr: *Novo: dodirni igrača za stolom → Prijavi da ga sakriješ do kraja stola
  ili prijaviš neprimjeren nadimak. Popravci: nakon partije uvijek imaš put
  natrag, traka iskustva više ne ide unatrag, oblačići se vide i kad su
  animacije na telefonu isključene, a online stol jasnije javlja odbijen potez
  i za koga igra bot. Povratak za stol nakon prekida veze više ne pokazuje
  brojke prethodnog dijeljenja.*
- sr: *Ново: додирни играча за столом → Пријави да га сакријеш до краја стола
  или пријавиш неприкладан надимак. Поправке: после партије увек имаш пут
  назад, трака искуства више не иде уназад, облачићи се виде и кад су
  анимације на телефону искључене, а онлајн сто јасније јавља одбијен потез и
  за кога игра бот. Повратак за сто након прекида везе више не приказује
  бројке претходног дељења.*
- en: *New: tap a player at the table → Report to hide them for the rest of
  the table or report an offensive nickname. Fixes: a way home after every
  match, the XP bar never runs backwards, speech bubbles show even with the
  phone's animations off, and the online table says clearly when a move is
  refused and who a bot is playing for. Coming back after a dropped connection
  no longer shows the previous deal's numbers.*


Internal testing goes out without notes. For closed testing and production:

1.3.0 —
- hr: *Novo: darovi za stolom! Dodirni igrača i pošalji mu kavu, kolač ili
  ružu — ili počasti cijeli stol. Dar je samo za veselje: plaća se
  novčićima, a primatelj ne dobiva ništa. Igra je glađa, zvukovi više ne
  zaustavljaju tvoju glazbu, a ispravljeno je ponovno pokretanje telefona
  koje se na nekim Samsung uređajima događalo nakon duže igre.*
- sr (the app's Serbian is Cyrillic): *Ново: поклони за столом! Додирни
  играча и пошаљи му кафу, колач или ружу — или почасти цео сто. Поклон је
  само за забаву: плаћа се новчићима, а прималац не добија ништа. Игра је
  глађа, звукови више не заустављају твоју музику, а исправљено је поновно
  покретање телефона које се на неким Samsung уређајима дешавало после дуже
  игре.*
- en: *New: table gifts! Tap a player to send them a coffee, a cake or a rose
  — or treat the whole table. Gifts are just for fun: they cost your coins
  and give the receiver nothing. Smoother play, sound effects no longer
  pause your music, and a phone restart some Samsung devices hit after a
  long game is fixed.*

## 4. Upload the build

Two ways to a signed AAB:

- **`bash scripts/build-android.sh`**, on this PC: the preferred one. It reads
  the finished bundle back and refuses a build whose report address is still the
  placeholder, whose server URL is wrong or whose audio patch did not take, and
  it keeps the source map (`apps/mobile/sourcemaps/`) a crash report is read
  with.
- **An EAS cloud build**, as 1.6.1 / 35 was made. It runs none of those checks
  and keeps no source map here, so download the AAB and check it by hand as
  [release-2026-10-12.md](release-2026-10-12.md) lists, with
  `scripts/verify-artifact.py`.

Without `apps/mobile/credentials/` on the machine the local build is signed with
the debug key and Play refuses it: check the signature before uploading.

Then put the AAB on a track by hand:
Console → Testing →
**Internal testing** → create release → upload the `.aab` → add your own
Google account as tester → install via the opt-in link and sanity-check.

Then **Closed testing** → create track → same AAB → add testers (12 minimum,
recruit 15–16) → they opt in via the link and must stay opted in for **14
continuous days** before Console unlocks the production application.

## 5. App Links fingerprint (after first upload)

Console → Setup → App integrity → App signing → copy the **SHA-256
certificate fingerprint** → check it is among the ones in
`deploy/site/.well-known/assetlinks.json` and add it if not (keep the
upload-key entry too — both may be listed) → redeploy
(`bash scripts/deploy-server.sh root@167.233.205.118 belastih.com`). This
makes `https://belastih.com/join/…` links open the app directly on Android 12+.

## 6. Signing & rebuilds — facts to not lose

- **Upload keystore**: `apps/mobile/credentials/upload-keystore.jks` +
  passwords in `keystore.properties` next to it. **Back this folder up**
  (password manager / USB stick). Losing it is recoverable via Play support,
  but painful. Never commit it to a public repo.
- EAS production builds use the credentials stored at EAS
  (`credentialsSource: "remote"` in `apps/mobile/eas.json`).
- Local release builds read the keystore folder above;
  `apps/mobile/plugins/withUploadSigning.js` puts the signing config back after
  every `expo prebuild`, so nothing is edited by hand.
- Colyseus versions stay pinned in lockstep: 0.16.22 client + server.

## 7. Before the production application

- Re-run the on-device pass with the **release** build (install the internal-
  testing version from Play, not the dev APK): offline deal, online match on
  mobile data, invite link, emotes, shop, language switch. With the new games
  in the build: a table of each against bots and online, a link to an Osmice
  table, hide / block / report there, leaving and coming back mid-match.
- **Server first**: deploy the server that knows the new games before the app
  that asks for them ([deploy.md](deploy.md)).
- OSS notices page (see compliance checklist release gates).
- UptimeRobot on `https://belastih.com/health` if not yet done.
