import { createContext, useContext } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, { FadeOut, ZoomIn, type CSSAnimationProperties } from 'react-native-reanimated';
import type { Lang } from '@belot/i18n';
import type { GiftId } from '@belot/progression';
import { Avatar } from '../avatars';
import { EmoteFace, hasEmoteFace } from '../emoteArt';
import { emoteText } from '../emotes';
import { GiftArt } from '../giftArt';
import { garb } from '../deck/palette';
import { depth, font, radius, space, theme, type } from '../theme';

/**
 * What the people at an online table say, drawn where they sit. The online
 * table hands it down (as TableBanner hands down the strip) and each table
 * puts the two pieces in its own tiles: the face, with the gift it wears and a
 * ring while its player speaks, and the bubble over it. Neither takes any room
 * in a layout, so nothing on a table moves when somebody waves.
 *
 * Offline nothing provides it: the face is the plain avatar and the bubble is
 * not there at all.
 */
export interface SeatSays {
  gift: GiftId | null;
  speaking: boolean;
  /** Up for a moment; `n` makes the same face twice in a row pop twice. */
  bubble: { kind: 'emote' | 'gift'; id: string; n: number } | null;
}

export interface TableSays {
  lang: Lang;
  reduced: boolean;
  seats: readonly SeatSays[];
}

const Talk = createContext<TableSays | null>(null);

export const SeatTalkProvider = Talk.Provider;

/** A player's face at a table, with what an online table adds to it. */
export function SeatFace({ seat, id, size, dim = false }: { seat: number; id: string; size: number; /** Out of the hand: the face fades, what it says does not. */ dim?: boolean }) {
  const talk = useContext(Talk);
  const face = dim ? (
    <View style={styles.dim}>
      <Avatar id={id} size={size} />
    </View>
  ) : (
    <Avatar id={id} size={size} />
  );
  if (!talk) return face;
  const says = talk.seats[seat];
  const badge = Math.max(13, Math.round(size * 0.55));
  return (
    <View style={{ width: size, height: size }}>
      {face}
      {says?.speaking ? <Animated.View pointerEvents="none" style={[styles.ring, { borderRadius: size }, talk.reduced ? null : pulse]} /> : null}
      {says?.gift ? (
        <View pointerEvents="none" style={[styles.badge, { right: -badge * 0.45 }]} accessible accessibilityLabel={talk.lang.s.ui.giftName(says.gift)}>
          <GiftArt id={says.gift} size={badge} disc />
        </View>
      ) : null}
    </View>
  );
}

/** For a tile read out as one line: the name of the gift a seat wears, or null. */
export function useGiftSaid(): (seat: number) => string | null {
  const talk = useContext(Talk);
  return (seat) => {
    const gift = talk?.seats[seat]?.gift;
    return talk && gift ? talk.lang.s.ui.giftName(gift) : null;
  };
}

/** Whoever says something right now (the first of them), for a table whose tiles can be off the screen's edge. */
export function useTalkingSeat(): number | null {
  const seat = useContext(Talk)?.seats.findIndex((s) => s.speaking || s.bubble !== null) ?? -1;
  return seat < 0 ? null : seat;
}

/**
 * The bubble, over a tile (the last thing in it) or, `mine`, over the start of
 * my own row. A screen reader is told in words instead (useTableTalk).
 */
export function SeatBubble({ seat, mine = false }: { seat: number; mine?: boolean }) {
  const talk = useContext(Talk);
  const bubble = talk?.seats[seat]?.bubble;
  if (!talk || !bubble) return null;
  const art = bubble.kind === 'gift' ? <GiftArt id={bubble.id} size={ART} disc /> : hasEmoteFace(bubble.id) ? <EmoteFace id={bubble.id} size={ART} /> : null;
  return (
    <View pointerEvents="none" style={[styles.over, mine && styles.overMine]} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
      <Animated.View key={bubble.n} entering={talk.reduced ? undefined : ZoomIn.duration(140)} exiting={talk.reduced ? undefined : FadeOut.duration(160)}>
        {art ?? (
          <View style={styles.bubble}>
            <Text style={styles.words} numberOfLines={mine ? 1 : 2} maxFontSizeMultiplier={1.2}>
              {emoteText(talk.lang, bubble.id)}
            </Text>
          </View>
        )}
      </Animated.View>
    </View>
  );
}

/** A drawn face or gift, in the bubble's place. */
const ART = 40;

const pulse: CSSAnimationProperties = {
  animationName: { from: { opacity: 1 }, to: { opacity: 0.35 } },
  animationDuration: 450,
  animationIterationCount: 'infinite',
  animationDirection: 'alternate',
  animationTimingFunction: 'ease-in-out',
};

const styles = StyleSheet.create({
  dim: { opacity: 0.45 },
  ring: { position: 'absolute', top: -3, left: -3, right: -3, bottom: -3, borderWidth: 2, borderColor: theme.okInk },
  badge: { position: 'absolute', bottom: -3 },
  over: { position: 'absolute', top: 0, left: 0, right: 0, alignItems: 'center', zIndex: 2 },
  overMine: { right: undefined, top: -space.sm, left: space.xs, alignItems: 'flex-start' },
  bubble: { maxWidth: '100%', backgroundColor: garb.cream, borderRadius: radius.sm, paddingHorizontal: space.xs, paddingVertical: 3, boxShadow: depth.chip },
  words: { ...type.caption, color: garb.ink, fontFamily: font.bold, textAlign: 'center' },
});
