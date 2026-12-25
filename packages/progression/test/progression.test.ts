import { describe, expect, it } from 'vitest';
import * as progression from '@belot/progression';
import {
  COSMETICS,
  DAILY_BONUS,
  GIFTS,
  GIFT_IDS,
  canAffordGift,
  giftBlock,
  giftById,
  spendOnGift,
  MAX_LEVEL,
  STARTING_COINS,
  applyDealOutcome,
  applyMatchOutcome,
  buy,
  canBuy,
  canClaimDaily,
  claimDaily,
  previewDaily,
  claimQuest,
  dailyBonusFor,
  emptyProfile,
  ensureQuests,
  isOwned,
  isQuestComplete,
  isoDay,
  levelFromXp,
  levelProgress,
  questsForDay,
  selectCosmetic,
  selectedId,
  xpToReachLevel,
  type Cosmetic,
  type DealOutcome,
  type PlayerProfile,
  MATCH_LENGTH_FACTOR,
  migrateProfile,
  PROFILE_VERSION,
  XP
} from '@belot/progression';

const deal = (over: Partial<DealOutcome> = {}): DealOutcome => ({
  won: false,
  points: 0,
  zvanjaCalled: 0,
  belaCalled: false,
  valat: false,
  ...over,
});

describe('levels', () => {
  it('starts everybody at level 1 with no xp', () => {
    expect(levelFromXp(0)).toBe(1);
    expect(xpToReachLevel(1)).toBe(0);
  });

  it('needs strictly more xp for each level', () => {
    for (let n = 2; n <= MAX_LEVEL; n++) {
      expect(xpToReachLevel(n)).toBeGreaterThan(xpToReachLevel(n - 1));
    }
  });

  it('agrees with its own thresholds', () => {
    for (let n = 1; n <= MAX_LEVEL; n++) {
      expect(levelFromXp(xpToReachLevel(n))).toBe(n);
      if (n > 1) expect(levelFromXp(xpToReachLevel(n) - 1)).toBe(n - 1);
    }
  });

  it('caps at the maximum level', () => {
    expect(levelFromXp(99_999_999)).toBe(MAX_LEVEL);
    const p = levelProgress(99_999_999);
    expect(p.isMax).toBe(true);
    expect(p.fraction).toBe(1);
  });

  it('reports progress between 0 and 1', () => {
    for (const xp of [0, 10, 250, 1000, 5000, 20000]) {
      const p = levelProgress(xp);
      expect(p.fraction).toBeGreaterThanOrEqual(0);
      expect(p.fraction).toBeLessThanOrEqual(1);
      expect(p.levelEnd).toBeGreaterThanOrEqual(p.levelStart);
    }
  });
});

describe('deal rewards', () => {
  it('pays something just for finishing a deal', () => {
    const { profile, award } = applyDealOutcome(emptyProfile(), deal());
    expect(award.xp).toBeGreaterThan(0);
    expect(profile.dealsPlayed).toBe(1);
    expect(profile.dealsWon).toBe(0);
  });

  it('pays more for winning it', () => {
    const lost = applyDealOutcome(emptyProfile(), deal()).award;
    const won = applyDealOutcome(emptyProfile(), deal({ won: true })).award;
    expect(won.xp).toBeGreaterThan(lost.xp);
    expect(won.coins).toBeGreaterThan(lost.coins);
  });

  it('rewards the flourishes: zvanja, bela and valat', () => {
    const base = applyDealOutcome(emptyProfile(), deal({ won: true })).award.xp;
    expect(applyDealOutcome(emptyProfile(), deal({ won: true, zvanjaCalled: 2 })).award.xp)
      .toBeGreaterThan(base);
    expect(applyDealOutcome(emptyProfile(), deal({ won: true, belaCalled: true })).award.xp)
      .toBeGreaterThan(base);
    expect(applyDealOutcome(emptyProfile(), deal({ won: true, valat: true })).award.xp)
      .toBeGreaterThan(base);
  });

  it('tracks the personal best deal score', () => {
    let p = emptyProfile();
    p = applyDealOutcome(p, deal({ points: 120 })).profile;
    p = applyDealOutcome(p, deal({ points: 80 })).profile;
    expect(p.bestDealScore).toBe(120);
  });

  it('announces a level-up exactly once, when the boundary is crossed', () => {
    let p = emptyProfile();
    const ups: number[] = [];
    for (let i = 0; i < 40; i++) {
      const r = applyDealOutcome(p, deal({ won: true }));
      p = r.profile;
      if (r.award.levelUp !== null) ups.push(r.award.levelUp);
    }
    expect(ups.length).toBeGreaterThan(0);
    // Strictly ascending, never repeating a level.
    expect([...ups].sort((a, b) => a - b)).toEqual(ups);
    expect(new Set(ups).size).toBe(ups.length);
    expect(ups.at(-1)).toBe(levelFromXp(p.xp));
  });

  it('never mutates the profile it was given', () => {
    const p = emptyProfile();
    const snapshot = JSON.stringify(p);
    applyDealOutcome(p, deal({ won: true, valat: true }));
    applyMatchOutcome(p, true);
    expect(JSON.stringify(p)).toBe(snapshot);
  });
});

describe('match rewards', () => {
  it('pays more for a win than a loss, but never nothing', () => {
    const lost = applyMatchOutcome(emptyProfile(), false).award;
    const won = applyMatchOutcome(emptyProfile(), true).award;
    expect(lost.coins).toBeGreaterThan(0); // a reward currency, not a stake
    expect(won.coins).toBeGreaterThan(lost.coins);
    expect(won.xp).toBeGreaterThan(lost.xp);
  });

  it('counts matches played and won', () => {
    let p = emptyProfile();
    p = applyMatchOutcome(p, true).profile;
    p = applyMatchOutcome(p, false).profile;
    expect(p.matchesPlayed).toBe(2);
    expect(p.matchesWon).toBe(1);
  });

  it('pays a shorter match less: 501 is 0.6 of 1001, 701 is 0.8, anything unknown is whole', () => {
    const full = applyMatchOutcome(emptyProfile(), true).award;
    const short = applyMatchOutcome(emptyProfile(), true, { target: 501 }).award;
    const mid = applyMatchOutcome(emptyProfile(), true, { target: 701 }).award;
    expect(short.coins).toBe(Math.round(full.coins * MATCH_LENGTH_FACTOR[501]!));
    expect(short.xp).toBe(Math.round(full.xp * MATCH_LENGTH_FACTOR[501]!));
    expect(mid.coins).toBe(Math.round(full.coins * 0.8));
    expect(applyMatchOutcome(emptyProfile(), true, { target: 1001 }).award).toEqual(full);
    expect(applyMatchOutcome(emptyProfile(), true, { target: 999 }).award).toEqual(full);
    // A lost short match still pays something.
    expect(applyMatchOutcome(emptyProfile(), false, { target: 501 }).award.coins).toBeGreaterThan(0);
  });

  it('rolls the quests over first when told the day, so a match past midnight counts for the new day', () => {
    const p = ensureQuests(emptyProfile(), '2026-03-01');
    const after = applyMatchOutcome(p, true, { today: '2026-03-02' }).profile;
    expect(after.questDay).toBe('2026-03-02');
    const dealAfter = applyDealOutcome(p, deal({ won: true }), '2026-03-02').profile;
    expect(dealAfter.questDay).toBe('2026-03-02');
    // Without a day nothing rolls (the callers that never knew the day behave as before).
    expect(applyMatchOutcome(p, true).profile.questDay).toBe('2026-03-01');
  });
});

describe('zvanja the app announced for the player', () => {
  it('count in the statistics but earn no XP', () => {
    const own = applyDealOutcome(emptyProfile(), deal({ won: false, zvanjaCalled: 2 }));
    const auto = applyDealOutcome(emptyProfile(), deal({ won: false, zvanjaCalled: 2, autoZvanja: true }));
    expect(own.award.xp - auto.award.xp).toBe(2 * XP.perZvanje);
    expect(own.award.reasons).toContain('zvanja');
    expect(auto.award.reasons).not.toContain('zvanja');
    expect(auto.profile.zvanjaCalled).toBe(2);
  });
});

describe('the stored profile', () => {
  it('is stamped with its version, and an old record is brought up whole', () => {
    expect(emptyProfile().version).toBe(PROFILE_VERSION);
    // A 1.5.x profile: no version, every field it had then.
    const old = { ...emptyProfile(), xp: 1234, coins: 5678, streakDays: 4, ownedAvatars: ['djed', 'baka', 'brko'] } as Partial<PlayerProfile> & { version?: number };
    delete old.version;
    const up = migrateProfile(JSON.parse(JSON.stringify(old)));
    expect(up.version).toBe(PROFILE_VERSION);
    expect(up.xp).toBe(1234);
    expect(up.coins).toBe(5678);
    expect(up.streakDays).toBe(4);
    expect(up.ownedAvatars).toEqual(['djed', 'baka', 'brko']);
    // A field this app added since is there with its default.
    expect(up.giftsSent).toBe(0);
  });

  it('never cuts a newer record down, and treats junk as a fresh profile', () => {
    const newer = migrateProfile({ ...emptyProfile(), version: PROFILE_VERSION + 1, coins: 9 });
    expect(newer.version).toBe(PROFILE_VERSION + 1);
    expect(newer.coins).toBe(9);
    for (const junk of [null, undefined, 3, 'x', []]) expect(migrateProfile(junk)).toEqual(emptyProfile());
  });
});

/** Coins are earned, never staked — nothing may ever take them at the table. */
describe('coins are rewards, never a wager', () => {
  it('never falls below the starting balance through play alone', () => {
    let p = emptyProfile();
    for (let i = 0; i < 200; i++) {
      p = applyDealOutcome(p, deal({ won: i % 3 === 0 })).profile;
      if (i % 10 === 0) p = applyMatchOutcome(p, false).profile;
    }
    expect(p.coins).toBeGreaterThanOrEqual(STARTING_COINS);
  });

  it('only ever loses coins by buying a cosmetic or a table gift, never through play', () => {
    let p: PlayerProfile = { ...emptyProfile(), xp: xpToReachLevel(20) };
    const before = p.coins;
    const item = COSMETICS.find((c) => c.price > 0 && c.price <= before)!;
    p = buy(p, item);
    expect(p.coins).toBe(before - item.price);
  });
});

describe('daily bonus', () => {
  it('can be claimed once a day', () => {
    const p = emptyProfile();
    expect(canClaimDaily(p, '2026-03-01')).toBe(true);
    const first = claimDaily(p, '2026-03-01');
    expect(first.coins).toBeGreaterThan(0);
    expect(canClaimDaily(first.profile, '2026-03-01')).toBe(false);
    expect(claimDaily(first.profile, '2026-03-01').coins).toBe(0);
  });

  it('grows the streak on consecutive days', () => {
    let p = emptyProfile();
    const days = ['2026-03-01', '2026-03-02', '2026-03-03'];
    const paid: number[] = [];
    for (const d of days) {
      const r = claimDaily(p, d);
      p = r.profile;
      paid.push(r.coins);
    }
    expect(p.streakDays).toBe(3);
    expect(paid).toEqual([DAILY_BONUS[0], DAILY_BONUS[1], DAILY_BONUS[2]]);
  });

  it('pauses the streak after a missed day: it neither grows nor falls back, and pays its last day again', () => {
    let p = claimDaily(emptyProfile(), '2026-03-01').profile;
    p = claimDaily(p, '2026-03-02').profile;
    const skipped = claimDaily(p, '2026-03-05');
    expect(skipped.streakPaused).toBe(true);
    expect(skipped.streakDays).toBe(2);
    expect(skipped.coins).toBe(DAILY_BONUS[1]);
    // The day after, it climbs on from where it stood.
    const resumed = claimDaily(skipped.profile, '2026-03-06');
    expect(resumed.streakPaused).toBe(false);
    expect(resumed.streakDays).toBe(3);
    expect(resumed.coins).toBe(DAILY_BONUS[2]);
    // The first claim ever is day 1, not a pause.
    expect(claimDaily(emptyProfile(), '2026-03-09').streakPaused).toBe(false);
  });

  it('crosses month boundaries correctly', () => {
    const p = claimDaily(emptyProfile(), '2026-02-28').profile;
    const next = claimDaily(p, '2026-03-01');
    expect(next.streakPaused).toBe(false);
    expect(next.streakDays).toBe(2);
  });

  it('cycles the reward table rather than growing forever', () => {
    expect(dailyBonusFor(1)).toBe(DAILY_BONUS[0]);
    expect(dailyBonusFor(DAILY_BONUS.length + 1)).toBe(DAILY_BONUS[0]);
    for (let d = 1; d < 60; d++) {
      expect(dailyBonusFor(d)).toBeLessThanOrEqual(Math.max(...DAILY_BONUS));
    }
  });

  it('formats local ISO days without drifting a day', () => {
    expect(isoDay(new Date(2026, 0, 5))).toBe('2026-01-05');
    expect(isoDay(new Date(2026, 11, 31))).toBe('2026-12-31');
  });
});

describe('daily quests', () => {
  it('gives the same three quests for the same day', () => {
    expect(questsForDay('2026-03-01')).toEqual(questsForDay('2026-03-01'));
    expect(questsForDay('2026-03-01')).toHaveLength(3);
  });

  it('gives three distinct quests', () => {
    for (const day of ['2026-03-01', '2026-06-14', '2026-11-02']) {
      const kinds = questsForDay(day).map((q) => q.kind);
      expect(new Set(kinds).size).toBe(3);
    }
  });

  it('rolls over to a new set on a new day', () => {
    const p = ensureQuests(emptyProfile(), '2026-03-01');
    expect(p.questDay).toBe('2026-03-01');
    const next = ensureQuests({ ...p, quests: [] }, '2026-03-02');
    expect(next.questDay).toBe('2026-03-02');
    expect(next.quests).toHaveLength(3);
  });

  it('advances from real play and pays out once complete', () => {
    let p = ensureQuests(emptyProfile(), '2026-03-01');
    // Force a known quest so the test does not depend on the day's roll.
    p = { ...p, quests: [{ kind: 'playDeals', target: 2, progress: 0, reward: 100, claimed: false }] };

    p = applyDealOutcome(p, deal()).profile;
    expect(isQuestComplete(p.quests[0]!)).toBe(false);
    expect(claimQuest(p, 0).coins).toBe(0); // not yet

    p = applyDealOutcome(p, deal()).profile;
    expect(isQuestComplete(p.quests[0]!)).toBe(true);

    const before = p.coins;
    const claimed = claimQuest(p, 0);
    expect(claimed.coins).toBe(100);
    expect(claimed.profile.coins).toBe(before + 100);
    // and never twice
    expect(claimQuest(claimed.profile, 0).coins).toBe(0);
  });

  it('never counts past the target', () => {
    let p: PlayerProfile = {
      ...emptyProfile(),
      quests: [{ kind: 'playDeals', target: 2, progress: 0, reward: 100, claimed: false }],
    };
    for (let i = 0; i < 5; i++) p = applyDealOutcome(p, deal()).profile;
    expect(p.quests[0]!.progress).toBe(2);
  });
});

describe('cosmetics', () => {
  it('starts with exactly the free defaults owned', () => {
    const p = emptyProfile();
    expect(p.ownedCardBacks).toEqual(['classic']);
    expect(p.ownedFelts).toEqual(['green']);
    expect(p.ownedAvatars).toEqual(['djed', 'baka']);
    expect(p.selectedCardBack).toBe('classic');
    expect(p.selectedFelt).toBe('green');
    expect(p.selectedAvatar).toBe('djed');
  });

  it('refuses a purchase below the required level', () => {
    const locked = COSMETICS.find((c) => c.requiredLevel > 1)!;
    const p: PlayerProfile = { ...emptyProfile(), coins: 999_999, xp: 0 };
    expect(canBuy(p, locked)).toBe(false);
    expect(buy(p, locked)).toEqual(p);
  });

  it('refuses a purchase you cannot afford', () => {
    const item = COSMETICS.find((c) => c.price > 0)!;
    const p: PlayerProfile = { ...emptyProfile(), coins: 0, xp: xpToReachLevel(MAX_LEVEL) };
    expect(canBuy(p, item)).toBe(false);
  });

  it('will not sell the same thing twice', () => {
    const item = COSMETICS.find((c) => c.price > 0)!;
    const rich: PlayerProfile = {
      ...emptyProfile(),
      coins: 999_999,
      xp: xpToReachLevel(MAX_LEVEL),
    };
    const owned = buy(rich, item);
    expect(canBuy(owned, item)).toBe(false);
    expect(buy(owned, item).coins).toBe(owned.coins);
  });

  it('auto-selects whatever was just bought', () => {
    const rich: PlayerProfile = {
      ...emptyProfile(),
      coins: 999_999,
      xp: xpToReachLevel(MAX_LEVEL),
    };
    const p = buy(rich, COSMETICS.find((c) => c.id === 'walnut')!);
    expect(selectedId(p, 'felt')).toBe('walnut');
    expect(p.selectedCardBack).toBe('classic'); // other kinds untouched
  });
});

describe('avatars', () => {
  const avatar = (id: string): Cosmetic =>
    COSMETICS.find((c) => c.kind === 'avatar' && c.id === id)!;

  it('offers the whole cast at the agreed prices and levels', () => {
    const avatars = COSMETICS.filter((c) => c.kind === 'avatar');
    expect(avatars.map((c) => [c.id, c.price, c.requiredLevel])).toEqual([
      ['djed', 0, 1],
      ['baka', 0, 1],
      ['brko', 400, 2],
      ['snasa', 400, 2],
      ['student', 600, 4],
      ['teta', 600, 4],
      ['sofer', 800, 6],
      ['majstor', 800, 6],
      ['gazda', 1000, 9],
      ['profesorica', 1000, 9],
      ['ribar', 1400, 12],
      ['kapetan', 2000, 15],
    ]);
  });

  it('gives everybody djed and baka for free', () => {
    const p = emptyProfile();
    expect(isOwned(p, avatar('djed'))).toBe(true);
    expect(isOwned(p, avatar('baka'))).toBe(true);
    expect(isOwned(p, avatar('brko'))).toBe(false);
    expect(selectedId(p, 'avatar')).toBe('djed');
  });

  it('auto-selects an avatar on purchase', () => {
    const rich: PlayerProfile = {
      ...emptyProfile(),
      coins: 999_999,
      xp: xpToReachLevel(MAX_LEVEL),
    };
    const bought = buy(rich, avatar('brko'));
    expect(bought.ownedAvatars).toContain('brko');
    expect(selectedId(bought, 'avatar')).toBe('brko');
    expect(bought.coins).toBe(rich.coins - 400);
  });

  it('selects an owned avatar, and hands back the same profile for an unowned one', () => {
    const p = emptyProfile();
    expect(selectCosmetic(p, avatar('kapetan'))).toBe(p); // the very same object
    const picked = selectCosmetic(p, avatar('baka'));
    expect(selectedId(picked, 'avatar')).toBe('baka');
  });

  it('gates avatars behind their required level', () => {
    const kapetan = avatar('kapetan');
    const p: PlayerProfile = { ...emptyProfile(), coins: 999_999, xp: xpToReachLevel(14) };
    expect(canBuy(p, kapetan)).toBe(false);
    expect(canBuy({ ...p, xp: xpToReachLevel(15) }, kapetan)).toBe(true);
  });

  it('will not sell the same avatar twice', () => {
    const rich: PlayerProfile = {
      ...emptyProfile(),
      coins: 999_999,
      xp: xpToReachLevel(MAX_LEVEL),
    };
    const once = buy(rich, avatar('snasa'));
    const twice = buy(once, avatar('snasa'));
    expect(twice).toBe(once); // nothing to do, same object back
    expect(once.ownedAvatars.filter((id) => id === 'snasa')).toHaveLength(1);
  });
});

describe('previewDaily', () => {
  it('previews exactly what claiming would pay, streak intact or broken', () => {
    const started = claimDaily({ ...emptyProfile() }, '2026-03-01').profile;

    // Claiming the very next day continues the streak: day 2 pays 150.
    expect(previewDaily(started, '2026-03-02')).toEqual({ coins: 150, streakDays: 2 });
    expect(claimDaily(started, '2026-03-02').coins).toBe(150);

    // A missed day pauses at day 1 (the streak stood at 1): 100 again, and the banner must not promise 150.
    expect(previewDaily(started, '2026-03-04')).toEqual({ coins: 100, streakDays: 1 });
    expect(claimDaily(started, '2026-03-04').coins).toBe(100);
    // Paused higher up, it promises exactly the day it stands on.
    const day3 = claimDaily(claimDaily(started, '2026-03-02').profile, '2026-03-03').profile;
    expect(previewDaily(day3, '2026-03-10')).toEqual({ coins: DAILY_BONUS[2], streakDays: 3 });
  });
});

describe('table gifts', () => {
  const rich = (): PlayerProfile => ({ ...emptyProfile(), xp: xpToReachLevel(20), coins: 5000 });

  it('is a fixed catalogue in picker order, priced in fives', () => {
    expect(GIFTS.map((g) => g.id)).toEqual([...GIFT_IDS]);
    expect(new Set(GIFT_IDS).size).toBe(GIFT_IDS.length);
    for (const g of GIFTS) {
      expect(g.price % 5, g.id).toBe(0);
      expect(g.price, g.id).toBeGreaterThanOrEqual(20);
      expect(g.price, g.id).toBeLessThanOrEqual(150);
      expect(g.requiredLevel, g.id).toBeGreaterThanOrEqual(1);
    }
    expect(GIFTS.filter((g) => g.alcohol).map((g) => g.id).sort()).toEqual(['gemist', 'pivo', 'rakija']);
  });

  it('charges the sender price times recipients, and counts them', () => {
    const p = rich();
    const kava = giftById('kava')!;
    const one = spendOnGift(p, 'kava', 1);
    expect(one.coins).toBe(p.coins - kava.price);
    expect(one.giftsSent).toBe(1);
    const table = spendOnGift(one, 'kruna', 3);
    expect(table.coins).toBe(one.coins - 3 * giftById('kruna')!.price);
    expect(table.giftsSent).toBe(4);
  });

  it('touches nothing but the wallet and the count', () => {
    const p = rich();
    const q = spendOnGift(p, 'burek', 2);
    const { coins: _c, giftsSent: _g, ...rest } = q;
    const { coins: _c0, giftsSent: _g0, ...before } = p;
    expect(rest).toEqual(before);
  });

  it('hands back the very same profile when blocked', () => {
    const poor = { ...emptyProfile(), coins: 10 };
    expect(spendOnGift(poor, 'kava', 1)).toBe(poor);
    expect(giftBlock(poor, 'kava', 1)).toBe('coins');
    const fresh = emptyProfile();
    expect(spendOnGift(fresh, 'kruna', 1)).toBe(fresh);
    expect(giftBlock(fresh, 'kruna', 1)).toBe('level');
    const r = rich();
    expect(spendOnGift(r, 'kava', 0)).toBe(r);
    expect(canAffordGift(r, 'kava', 1)).toBe(true);
  });

  it('never credits anyone: the only gift function that returns a profile never raises its coins', () => {
    for (const id of GIFT_IDS) {
      for (const n of [1, 2, 3]) {
        const p = rich();
        expect(spendOnGift(p, id, n).coins).toBeLessThan(p.coins);
      }
    }
    // A receiver-side function would have to be one of these; there is none.
    expect(Object.keys(progression).filter((k) => /gift/i.test(k)).sort()).toEqual(
      ['GIFTS', 'GIFT_IDS', 'canAffordGift', 'giftBlock', 'giftById', 'giftCost', 'isGiftId', 'spendOnGift'].sort(),
    );
  });

  it('an old saved profile without the count still spends correctly', () => {
    const old: Partial<PlayerProfile> = { ...rich() };
    delete old.giftsSent;
    expect(spendOnGift(old as PlayerProfile, 'kava', 1).giftsSent).toBe(1);
  });
});

describe('the games beyond Bela', () => {
  it('keep their own tally and leave the Bela counters alone', async () => {
    const { applyRoundOutcome, applyGameMatchOutcome, gameStats, emptyProfile } = await import('@belot/progression');
    let p = emptyProfile();
    const bela = { dealsPlayed: p.dealsPlayed, matchesPlayed: p.matchesPlayed };
    p = applyRoundOutcome(p, 'osmice', true).profile;
    p = applyRoundOutcome(p, 'osmice', false).profile;
    const m = applyGameMatchOutcome(p, 'osmice', true);
    p = m.profile;
    expect(gameStats(p, 'osmice')).toEqual({ roundsPlayed: 2, roundsWon: 1, matchesPlayed: 1, matchesWon: 1 });
    expect(gameStats(p, 'holdem')).toEqual({ roundsPlayed: 0, roundsWon: 0, matchesPlayed: 0, matchesWon: 0 });
    expect({ dealsPlayed: p.dealsPlayed, matchesPlayed: p.matchesPlayed }).toEqual(bela);
    expect(m.award.coins).toBeGreaterThan(0);
  });

  it('only ever add coins', async () => {
    const { applyRoundOutcome, applyGameMatchOutcome, emptyProfile } = await import('@belot/progression');
    let p = emptyProfile();
    const start = p.coins;
    for (let i = 0; i < 50; i++) {
      p = applyRoundOutcome(p, 'osmice', i % 3 === 0).profile;
      if (i % 10 === 9) p = applyGameMatchOutcome(p, 'osmice', i % 20 === 19).profile;
      expect(p.coins).toBeGreaterThanOrEqual(start);
    }
  });

  it('a match won in any game counts for the win-a-match quest', async () => {
    const { applyGameMatchOutcome, ensureQuests, emptyProfile } = await import('@belot/progression');
    let day = 1;
    let p = emptyProfile();
    // Find a day whose quests include winning a match.
    while (!ensureQuests(p, `2026-01-${String(day).padStart(2, '0')}`).quests.some((q) => q.kind === 'winMatch')) day++;
    p = ensureQuests(p, `2026-01-${String(day).padStart(2, '0')}`);
    const before = p.quests.find((q) => q.kind === 'winMatch')!.progress;
    p = applyGameMatchOutcome(p, 'osmice', true).profile;
    expect(p.quests.find((q) => q.kind === 'winMatch')!.progress).toBe(before + 1);
  });
});

describe('a casino game (played for chips)', () => {
  const CASINO = ['holdem', 'blackjack', 'baccarat'];
  /** A day whose quests include winning a match (250 coins), the one quest a game beyond Bela can feed. */
  const winMatchDay = async () => {
    const { questsForDay } = await import('@belot/progression');
    for (let d = 1; d <= 31; d++) {
      const day = `2026-01-${String(d).padStart(2, '0')}`;
      if (questsForDay(day).some((q) => q.kind === 'winMatch')) return day;
    }
    throw new Error('no such day in January');
  };

  it('pays no coins, no XP, no level and no quest, however much is won; the statistics count', async () => {
    const { applyRoundOutcome, applyGameMatchOutcome, claimQuest, ensureQuests, emptyProfile, gameStats, levelFromXp } = await import('@belot/progression');
    const day = await winMatchDay();
    for (const game of CASINO) {
      const start = ensureQuests(emptyProfile(), day);
      let p = start;
      for (let i = 0; i < 200; i++) {
        const r = applyRoundOutcome(p, game, true, day);
        expect(r.award).toMatchObject({ xp: 0, coins: 0, levelUp: null });
        p = r.profile;
      }
      for (const won of [true, false, true]) {
        const m = applyGameMatchOutcome(p, game, won, day);
        expect(m.award).toMatchObject({ xp: 0, coins: 0, levelUp: null });
        p = m.profile;
      }
      expect(gameStats(p, game)).toEqual({ roundsPlayed: 200, roundsWon: 200, matchesPlayed: 3, matchesWon: 2 });
      // Nothing to claim either: every quest is where it was, and claiming them all pays nothing.
      expect(p.quests, game).toEqual(start.quests);
      for (let i = 0; i < p.quests.length; i++) p = claimQuest(p, i).profile;
      expect({ coins: p.coins, xp: p.xp, level: levelFromXp(p.xp) }, game).toEqual({ coins: start.coins, xp: 0, level: 1 });
      // The tally apart, the profile is the one that sat down.
      expect({ ...p, games: undefined }).toEqual({ ...start, games: undefined });
    }
  });

  it('is what any game is until it is listed as rewarded, and only Osmice is', async () => {
    const { applyRoundOutcome, applyGameMatchOutcome, emptyProfile, paysRewards } = await import('@belot/progression');
    expect(paysRewards('osmice')).toBe(true);
    for (const game of [...CASINO, 'roulette', 'Osmice', '']) {
      expect(paysRewards(game), game).toBe(false);
      expect(applyRoundOutcome(emptyProfile(), game, true).award.coins, game).toBe(0);
      expect(applyGameMatchOutcome(emptyProfile(), game, true).award.coins, game).toBe(0);
    }
  });
});

describe('Osmice across midnight', () => {
  it('counts a match that ends on the new day for the new day, as Bela does', async () => {
    const { applyRoundOutcome, applyGameMatchOutcome, ensureQuests, emptyProfile, questsForDay } = await import('@belot/progression');
    const has = (d: string) => questsForDay(d).some((q) => q.kind === 'winMatch');
    let yesterday = '';
    let today = '';
    for (let d = 1; d < 31 && !today; d++) {
      const [a, b] = [d, d + 1].map((x) => `2026-01-${String(x).padStart(2, '0')}`);
      if (has(a!) && has(b!)) [yesterday, today] = [a!, b!];
    }
    expect(today).not.toBe('');
    const p = ensureQuests(emptyProfile(), yesterday);
    const won = applyGameMatchOutcome(p, 'osmice', true, today).profile;
    expect(won.questDay).toBe(today);
    expect(won.quests.find((q) => q.kind === 'winMatch')!.progress).toBe(1);
    // A round rolls the board over too, and the same day's progress is kept.
    expect(applyRoundOutcome(p, 'osmice', false, today).profile.questDay).toBe(today);
    expect(applyRoundOutcome(won, 'osmice', true, today).profile.quests).toEqual(won.quests);
  });
});

describe('play-money chips', () => {
  it('start at the floor, buy in and cash out, and top up once a day', async () => {
    const { chipBalance, buyIn, cashOut, refillChips, CHIPS_FLOOR, emptyProfile } = await import('@belot/progression');
    let p = emptyProfile();
    expect(chipBalance(p)).toBe(CHIPS_FLOOR);
    p = buyIn(p, 1500, 'seat')!;
    expect(chipBalance(p)).toBe(CHIPS_FLOOR - 1500);
    expect(buyIn(p, 600, 'seat')).toBeNull();
    p = cashOut(p, 100, 'seat');
    expect(chipBalance(p)).toBe(600);
    const r = refillChips(p, '2026-11-02');
    expect(r.added).toBe(CHIPS_FLOOR - 600);
    p = buyIn(r.profile, 2000, 'seat')!;
    // Lost the lot and stood up with nothing.
    p = cashOut(p, 0, 'seat');
    // The same day: no second top-up.
    expect(refillChips(p, '2026-11-02').added).toBe(0);
    expect(refillChips(p, '2026-11-03').added).toBe(CHIPS_FLOOR);
  });

  it('hold what is in front of the player at a table, and give it back on standing up', async () => {
    const { chipBalance, chipsAtTable, buyIn, holdAtTable, cashOut, emptyProfile } = await import('@belot/progression');
    let p = buyIn(emptyProfile(), 1000, 'seat')!;
    expect(chipBalance(p)).toBe(1000);
    expect(chipsAtTable(p)).toBe(1000);
    p = holdAtTable(p, 1350, 'seat');
    // Holding is not a cash-out: the balance does not move.
    expect(chipBalance(p)).toBe(1000);
    expect(chipsAtTable(p)).toBe(1350);
    p = cashOut(p, 1350, 'seat');
    expect(chipBalance(p)).toBe(2350);
    expect(chipsAtTable(p)).toBe(0);
  });

  it('survive a closed app: the next top-up puts the chips left at a table back first', async () => {
    const { chipBalance, chipsAtTable, buyIn, holdAtTable, refillChips, CHIPS_FLOOR, emptyProfile } = await import('@belot/progression');
    // Already topped up today, sat down with 1500 of 2000 and won to 2500, then the app was swiped away.
    let p = refillChips(emptyProfile(), '2026-11-02').profile;
    p = buyIn(p, 1500, 'seat')!;
    p = holdAtTable(p, 2500, 'seat');
    const r = refillChips(p, '2026-11-02');
    expect(r.added).toBe(0);
    expect(chipBalance(r.profile)).toBe(CHIPS_FLOOR - 1500 + 2500);
    expect(chipsAtTable(r.profile)).toBe(0);
    // Settled once: a second call gives nothing more.
    expect(chipBalance(refillChips(r.profile, '2026-11-02').profile)).toBe(CHIPS_FLOOR + 1000);
  });

  it('count chips left at a table towards the floor before topping up', async () => {
    const { chipBalance, buyIn, holdAtTable, refillChips, CHIPS_FLOOR, emptyProfile } = await import('@belot/progression');
    // Sat down with everything yesterday and lost some: 1200 left at the table, 0 on the balance.
    let p = buyIn(emptyProfile(), CHIPS_FLOOR, 'seat')!;
    p = holdAtTable(p, 1200, 'seat');
    const r = refillChips(p, '2026-11-03');
    // The 1200 come back first; the top-up only makes up the rest of the floor.
    expect(r.added).toBe(CHIPS_FLOOR - 1200);
    expect(chipBalance(r.profile)).toBe(CHIPS_FLOOR);
  });

  it('belong to one seat: settled by another tab, that seat holds and is paid nothing more', async () => {
    const { chipBalance, chipsAtTable, buyIn, holdAtTable, cashOut, refillChips, emptyProfile } = await import('@belot/progression');
    let p = buyIn(refillChips(emptyProfile(), '2026-11-02').profile, 1000, 'tab A')!;
    // The other tab opens, and takes them for chips left by a crash.
    p = refillChips(p, '2026-11-02').profile;
    expect(p.chips).toEqual({ balance: 2000, refillDay: null });
    expect(holdAtTable(p, 1000, 'tab A')).toBe(p);
    expect(cashOut(p, 1000, 'tab A')).toBe(p);
    // Nor may it touch the chips of the seat the other tab then takes.
    p = buyIn(p, 500, 'tab B')!;
    expect(holdAtTable(p, 9999, 'tab A')).toBe(p);
    expect(cashOut(p, 9999, 'tab A')).toBe(p);
    p = cashOut(holdAtTable(p, 700, 'tab B'), 700, 'tab B');
    expect([chipBalance(p), chipsAtTable(p)]).toEqual([2200, 0]);
    // Paid once.
    expect(cashOut(p, 700, 'tab B')).toBe(p);
  });

  it('left by a seat nobody settled go back on the balance when another sits down', async () => {
    const { chipsAtTable, buyIn, emptyProfile } = await import('@belot/progression');
    const p = buyIn(buyIn(emptyProfile(), 1000, 'tab A')!, 600, 'tab B')!;
    expect(p.chips!.balance + chipsAtTable(p)).toBe(2000);
    expect(p.chips).toMatchObject({ balance: 1400, atTable: 600, seat: 'tab B' });
  });

  it('saved by an app from before the seats had ids still settle, once', async () => {
    const { chipBalance, holdAtTable, refillChips, migrateProfile } = await import('@belot/progression');
    const old = migrateProfile({ version: 2, chips: { balance: 500, refillDay: '2026-11-02', atTable: 1700 } });
    expect(holdAtTable(old, 5000, 'seat')).toBe(old);
    const p = refillChips(old, '2026-11-02').profile;
    expect(chipBalance(p)).toBe(2200);
    expect(p.chips!.atTable).toBeUndefined();
    expect(chipBalance(refillChips(p, '2026-11-02').profile)).toBe(2200);
  });

  it('never touch coins, and coins never touch them', async () => {
    const { buyIn, cashOut, refillChips, applyRoundOutcome, emptyProfile } = await import('@belot/progression');
    let p = emptyProfile();
    const coins = p.coins;
    p = buyIn(p, 500, 'seat')!;
    p = cashOut(p, 9999, 'seat');
    p = refillChips(p, '2026-01-01').profile;
    expect(p.coins).toBe(coins);
    const chips = p.chips;
    p = applyRoundOutcome(p, 'holdem', true).profile;
    expect(p.chips).toEqual(chips);
  });
});
