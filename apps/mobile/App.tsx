import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler, Linking, LogBox, Platform } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import Animated, { FadeIn, ReduceMotion, ReducedMotionConfig } from 'react-native-reanimated';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { Lang } from '@belot/i18n';
import { ensureQuests, isoDay, refillChips, type PlayerProfile } from '@belot/progression';
import { HomeScreen, type Launch } from './src/HomeScreen';
import type { OtherGame } from './src/home/MoreGames';
import { DeckGallery } from './src/DeckGallery';
import { WebShell } from './src/WebShell';
import { OfflineGame } from './src/OfflineGame';
import { OnlineGame } from './src/net/OnlineGame';
import { OsmiceGame } from './src/games/osmice/OsmiceGame';
import { CASINO } from './src/games/casino';
import { OnlineTable } from './src/games/OnlineTable';
import { ProfileScreen } from './src/screens/ProfileScreen';
import { LicencesScreen } from './src/screens/LicencesScreen';
import { RulesScreen } from './src/screens/RulesScreen';
import { HistoryScreen } from './src/screens/HistoryScreen';
import { StatsScreen } from './src/screens/StatsScreen';
import { SettingsScreen } from './src/screens/SettingsScreen';
import { ShopScreen } from './src/screens/ShopScreen';
import {
  loadHistory,
  loadProfile,
  loadSeries,
  loadSettings,
  saveProfile,
  saveSettings,
  type Settings,
} from './src/storage';
import { preloadSfx, setMasterVolume, setSoundEnabled, setVoiceVolume } from './src/audio';
import { AudioUnlockChip } from './src/ui/AudioUnlockChip';
import { runBackGuard } from './src/ui/backGuard';
import { useWebBack } from './src/ui/webBack';
import { setAndroidHaptics, setHapticsEnabled, setHapticsStrength } from './src/haptics';
import { useFonts } from 'expo-font';

/** Registered under the names theme.ts's `font` tokens use. */
const FONTS = {
  'Rubik-400': require('./assets/fonts/Rubik-400.ttf'),
  'Rubik-500': require('./assets/fonts/Rubik-500.ttf'),
  'Rubik-700': require('./assets/fonts/Rubik-700.ttf'),
  'Rubik-900': require('./assets/fonts/Rubik-900.ttf'),
};

// ReducedMotionConfig warns on every dev mount; the override is deliberate
// (see the render below). Dev only: the web LogBox is a stub.
LogBox.ignoreLogs(['Reduced motion setting is overwritten']);
import { setCardLocale, setCosmetics, setDeckStyle } from './src/cosmetics';
import { ErrorBoundary } from './src/ui/ErrorBoundary';
import { setBigCards } from './src/table/metrics';
import { APP_VERSION } from './src/screens/common';
import { useMotionPolicy } from './src/anim/useMotionPolicy';
import { MotionProvider } from './src/anim/MotionHere';

/**
 * The menu stack, one level deep: home, or one of its satellite screens.
 * 'gameRules' is the home screen with how to play one of the other games
 * open over it: a step of its own, so Back closes the sheet, not the app.
 */
/** Where Back leads from a menu screen: home, except from the page only Settings opens. */
const menuBehind = (m: MenuScreen): MenuScreen => (m === 'licences' ? 'settings' : 'home');
type MenuScreen = 'home' | 'gameRules' | 'shop' | 'settings' | 'profile' | 'rules' | 'licences' | 'history' | 'stats';

/**
 * A handful of screens and no router: the menu (home plus shop / settings /
 * profile), a local game, or a networked one. A stack navigator would be more
 * machinery than these transitions justify.
 */
export default function App() {
  // The display face. Native waits the few milliseconds the local files
  // take (a system-font first frame that swaps to Rubik would flicker); the
  // web paints at once in the fallback stack and swaps when the files arrive.
  const [fontsLoaded, fontsError] = useFonts(FONTS);
  const [settings, setSettings] = useState(loadSettings);
  const [profile, setProfile] = useState<PlayerProfile>(loadProfile);
  const [launch, setLaunch] = useState<Launch | null>(null);
  const [menu, setMenu] = useState<MenuScreen>('home');
  /** Which game's rules the 'gameRules' step shows. */
  const [rulesFor, setRulesFor] = useState<OtherGame | null>(null);
  const lang = useMemo(() => new Lang(settings.locale), [settings.locale]);
  const motion = useMotionPolicy(settings.motion);

  // Warm the sound bank once, so even the session's first effect is audible.
  useEffect(() => preloadSfx(), []);

  // Invite links (https://belastih.com/join/CODE or belastih://join/CODE)
  // drop the player straight into the friend's table. A link never interrupts
  // a game in progress — mid-match it is simply ignored.
  const launchRef = useRef(launch);
  launchRef.current = launch;
  useEffect(() => {
    const joinFrom = (url: string | null) => {
      // Native deep link .../join/CODE, or the web app's /igra/?code=CODE.
      const code =
        url?.match(/(?:^|\/)join\/([A-Za-z0-9_-]{1,24})\/?$/)?.[1] ??
        url?.match(/[?&]code=([A-Za-z0-9_-]{1,24})/)?.[1];
      if (code && launchRef.current === null) {
        setMenu('home');
        setLaunch({ mode: 'join', code });
      }
    };
    void Linking.getInitialURL().then(joinFrom).catch(() => {});
    const sub = Linking.addEventListener('url', (e) => joinFrom(e.url));
    return () => sub.remove();
  }, []);

  // The cosmetics are read during the children's render, so they are set
  // during ours; sound and haptics are only ever read on a press or a beat,
  // which is never the first render, so those move to an effect.
  setCosmetics(profile);
  // "Velike karte" brings the plain deck with it: big and simple is the point.
  setDeckStyle(settings.bigCards ? 'simple' : settings.deckStyle);
  setBigCards(settings.bigCards);
  setCardLocale(lang);
  useEffect(() => {
    setSoundEnabled(settings.sound);
    setHapticsEnabled(settings.haptics);
    setHapticsStrength(settings.hapticStrength);
    setAndroidHaptics(Platform.OS === 'android');
    setMasterVolume(settings.volume);
    setVoiceVolume(settings.voiceVolume);
  }, [settings.sound, settings.haptics, settings.hapticStrength, settings.volume, settings.voiceVolume]);

  // Nothing in the menus moves casino chips, and on the web a table in another
  // tab may have since this profile was read: the chips on disk are kept.
  // Resetting everything comes here already saved, with its own fresh chips.
  const updateProfile = useCallback((p: PlayerProfile) => {
    const next = { ...p, chips: loadProfile().chips };
    saveProfile(next);
    setProfile(next);
  }, []);

  // Midnight at the menus: the quests roll over without a relaunch. In a game
  // the outcome carries the day (feedback.ts), so only the menus need a clock.
  useEffect(() => {
    if (launch !== null) return;
    const tick = () => {
      const today = isoDay(new Date());
      if (profile.questDay !== today) updateProfile(ensureQuests(profile, today));
    };
    tick();
    const t = setInterval(tick, 60_000);
    return () => clearInterval(t);
  }, [launch, profile, updateProfile]);

  const updateSettings = useCallback((s: Settings) => {
    saveSettings(s);
    setSettings(s);
  }, []);

  // Games keep their own profile copy while playing, so re-read it on the way
  // out to pick up whatever XP and coins were earned.
  const exitToHome = useCallback(() => {
    setLaunch(null);
    setProfile(loadProfile());
  }, []);

  // Back on the menus: the profile on screen is the one on disk, with today's
  // chip top-up in it. A table cashes out as it unmounts, which is after
  // exitToHome read the profile, and the top-up used to wait for the next
  // casino table, so Home and Statistics showed yesterday's balance (0 for a
  // player who went broke). An effect, so the table's cash-out has run first.
  useEffect(() => {
    if (launch !== null) return;
    const stored = loadProfile();
    const fresh = refillChips(stored, isoDay(new Date())).profile;
    if (fresh !== stored) saveProfile(fresh);
    setProfile((prev) => (JSON.stringify(prev) === JSON.stringify(fresh) ? prev : fresh));
  }, [launch, menu]);

  // Back out of a game (or a menu screen) rather than out of the app. Without
  // this, Android's back button drops straight to whatever was behind and
  // takes the deal in progress with it — and people press back constantly.
  // Android only: iOS has no hardware back (its edge swipe is a navigator's,
  // and this app has none; every screen carries its own back chevron), and on
  // the web the API only logs an error. The browser's Back is handled below.
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    if (launch === null && menu === 'home') return; // at the root, let back close the app
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      // A match in progress asks before it is abandoned (see ui/backGuard).
      if (runBackGuard()) return true;
      if (launch !== null) exitToHome();
      else setMenu(menuBehind);
      return true; // handled
    });
    return () => sub.remove();
  }, [launch, menu, exitToHome]);
  // At the root a back press still goes to a sheet or a question over the
  // home screen first, and closes the app only when none takes it. The
  // effect above stands down there, so the two never both listen.
  useEffect(() => {
    if (Platform.OS !== 'android' || !(launch === null && menu === 'home')) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => runBackGuard());
    return () => sub.remove();
  }, [launch, menu]);
  // The browser's Back does the same on the web, instead of leaving the page.
  useWebBack(launch === null && menu === 'home', () => {
    if (runBackGuard()) return;
    if (launchRef.current !== null) exitToHome();
    else setMenu(menuBehind);
  });

  const toHome = useCallback(() => setMenu('home'), []);
  // Read afresh each time the history or the statistics open: a match may have ended since.
  const history = useMemo(() => (menu === 'history' || menu === 'stats' ? loadHistory() : []), [menu]);
  const seriesBook = useMemo(() => (menu === 'stats' ? loadSeries() : {}), [menu]);

  const content =
    launch === null ? (
        menu === 'shop' ? (
          <ShopScreen
            lang={lang}
            profile={profile}
            onProfileChange={updateProfile}
            onBack={toHome}
          />
        ) : menu === 'settings' ? (
          <SettingsScreen
            lang={lang}
            settings={settings}
            onSettingsChange={updateSettings}
            onProfileChange={updateProfile}
            onBack={toHome}
            onOpenRules={() => setMenu('rules')}
            onOpenLicences={() => setMenu('licences')}
          />
        ) : menu === 'licences' ? (
          <LicencesScreen lang={lang} onBack={() => setMenu(menuBehind)} />
        ) : menu === 'rules' ? (
          <RulesScreen lang={lang} settings={settings} onBack={toHome} />
        ) : menu === 'history' ? (
          <HistoryScreen
            lang={lang}
            history={history}
            onBack={toHome}
            onCreateTable={() => {
              setMenu('home');
              setLaunch({ mode: 'create' });
            }}
            onOpenStats={() => setMenu('stats')}
          />
        ) : menu === 'stats' ? (
          <StatsScreen
            lang={lang}
            history={history}
            series={seriesBook}
            profile={profile}
            onBack={toHome}
            onOpenHistory={() => setMenu('history')}
          />
        ) : menu === 'profile' ? (
          <ProfileScreen
            lang={lang}
            profile={profile}
            settings={settings}
            onSettingsChange={updateSettings}
            onProfileChange={updateProfile}
            onOpenShop={() => setMenu('shop')}
            onOpenHistory={() => setMenu('history')}
            onOpenStats={() => setMenu('stats')}
            onBack={toHome}
          />
        ) : (
          <HomeScreen
            lang={lang}
            profile={profile}
            settings={settings}
            onProfileChange={updateProfile}
            onSettingsChange={updateSettings}
            onLaunch={setLaunch}
            onOpenShop={() => setMenu('shop')}
            onOpenSettings={() => setMenu('settings')}
            onOpenProfile={() => setMenu('profile')}
            onOpenRules={() => setMenu('rules')}
            onOpenHistory={() => setMenu('history')}
            onOpenStats={() => setMenu('stats')}
            rulesFor={menu === 'gameRules' ? rulesFor : null}
            onOpenGameRules={(game) => {
              setRulesFor(game);
              setMenu('gameRules');
            }}
            onCloseGameRules={toHome}
          />
        )
    ) : launch.mode === 'gallery' ? (
      <DeckGallery onExit={exitToHome} />
    ) : launch.mode === 'offline' ? (
      <OfflineGame settings={settings} onSettingsChange={updateSettings} onExit={exitToHome} />
    ) : launch.mode === 'game' ? (
      CASINO && launch.game === 'holdem' ? (
        <CASINO.HoldemGame settings={settings} players={launch.players} level={settings.botLevel} onExit={exitToHome} />
      ) : CASINO && launch.game === 'blackjack' ? (
        <CASINO.BlackjackGame settings={settings} players={launch.players} level={settings.botLevel} onExit={exitToHome} />
      ) : CASINO && launch.game === 'baccarat' ? (
        <CASINO.BaccaratGame settings={settings} players={launch.players} level={settings.botLevel} onExit={exitToHome} />
      ) : (
        <OsmiceGame settings={settings} players={launch.players} level={settings.botLevel} onExit={exitToHome} />
      )
    ) : launch.mode === 'online' ? (
      <OnlineTable
        game={launch.game}
        how={launch.how}
        settings={settings}
        // A code for a table of the other client's games changes hands, once:
        // whoever types it, or follows a link (which names no game), need not
        // know which box it belonged in. Handed over already, it stays put.
        onBelaCode={launch.handed ? undefined : (code) => setLaunch({ mode: 'join', code, handed: true })}
        onExit={exitToHome}
      />
    ) : (
      <OnlineGame
        settings={settings}
        onSettingsChange={updateSettings}
        mode={launch.mode}
        joinCode={launch.mode === 'join' ? launch.code : undefined}
        onOtherGame={
          launch.mode === 'join' && !launch.handed
            ? (code) => setLaunch({ mode: 'online', game: null, how: { kind: 'join', code }, handed: true })
            : undefined
        }
        onExit={exitToHome}
      />
    );

  // Screens fade in rather than cutting — entering only: there is no router
  // to hold the old screen for an exit, and a rematch remount would otherwise
  // show two tables. The key remounts the wrapper on every screen change.
  const screenKey = launch
    ? launch.mode === 'game'
      ? `game:${launch.game}:${launch.players}`
      : launch.mode === 'online'
        ? `online:${launch.game ?? 'code'}:${launch.how.kind}`
        : `game:${launch.mode}`
    : // The rules sheet opens over the home screen it belongs to: same key, no remount.
      `menu:${menu === 'gameRules' ? 'home' : menu}`;

  // A render error anywhere below lands on a branded panel whose one button
  // leads home — not a blank page. The boundary sits inside the shell so the
  // panel keeps the web column and the safe-area insets.
  const guarded = (
    <ErrorBoundary
      title={lang.s.ui.crashTitle}
      body={lang.s.ui.crashBody}
      action={lang.s.ui.back}
      copyLabel={lang.s.ui.crashCopy}
      copiedLabel={lang.s.ui.crashCopied}
      version={APP_VERSION}
      resetKey={screenKey}
      onReset={() => {
        setMenu('home');
        exitToHome();
      }}
    >
      <Animated.View
        key={screenKey}
        entering={motion === 'reduced' ? undefined : FadeIn.duration(180)}
        style={{ flex: 1 }}
      >
        {content}
      </Animated.View>
    </ErrorBoundary>
  );

  // Native: the first frame waits for the local font files (milliseconds);
  // the web never gates first paint on them (see theme.ts's fallback stack).
  if (Platform.OS !== 'web' && !fontsLoaded && !fontsError) return null;

  // Reanimated would also obey the phone's reduce-motion switch, read once at
  // start-up, and jump every animation to its end - and a bubble's end is
  // invisible: bids, emotes and the stiglja word never showed with Android's
  // "Remove animations" on (or the web's prefers-reduced-motion). The app's
  // own policy (Animacije, useMotionPolicy) already decides what moves. First
  // child, so its effect runs before any screen's; outside `guarded`, so an
  // error reset never unmounts it and hands the switch back.
  return (
    <SafeAreaProvider>
      <ReducedMotionConfig mode={ReduceMotion.Never} />
      <StatusBar style="light" />
      {/* Now that reanimated obeys nobody else, the policy has to reach the
          shared pieces that take no props: every press in the app. */}
      <MotionProvider value={motion}>
        {/* On the web the app lives in a centred column; phones get the viewport. */}
        {Platform.OS === 'web' ? (
          <WebShell>
            {guarded}
            {/* Browsers refuse audio before a gesture; this says so, once, if it happens. */}
            <AudioUnlockChip label={lang.s.ui.soundBlocked} />
          </WebShell>
        ) : (
          guarded
        )}
      </MotionProvider>
    </SafeAreaProvider>
  );
}
