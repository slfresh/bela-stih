import { createContext, useContext, type ReactNode } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { space } from '../theme';

/**
 * A strip under a table's header for what only an online table says: the
 * room's clock on my move, the countdown to the next round, a rematch vote.
 * The online table hands its content down; the tables draw the strip in
 * their own layout, so it pushes the table down rather than lying over the
 * others' names, and it keeps its height whether or not it has anything to
 * say, so the table does not jump each time the turn comes round.
 *
 * Offline nothing provides it, and the tables look exactly as they did.
 */
const Banner = createContext<ReactNode | undefined>(undefined);

export const TableBannerProvider = Banner.Provider;

/** The strip's own height: one line of text and the clock's bar under it. */
export const BANNER_HEIGHT = 34;

/**
 * Where the strip goes. On a phone on its side a line of its own cost the
 * table a tenth of its height: at blackjack my box lay over the report button
 * and the others' results went under the bar. The title's row has the room.
 */
function useBannerPlace(): 'none' | 'row' | 'under' {
  const online = useContext(Banner) !== undefined;
  const { width, height } = useWindowDimensions();
  if (!online) return 'none';
  return width > height && height < 600 ? 'row' : 'under';
}

/** What the strip takes from the table's height, for a table that sizes its cards from the window. */
export function useBannerHeight(): number {
  return useBannerPlace() === 'under' ? BANNER_HEIGHT : 0;
}

/**
 * The strip, in a table's header: nothing at all when the table is offline.
 * A header draws it twice, `inRow` between its title and the count at the
 * end, and plain under the row; only the one that fits the screen shows.
 */
export function TableBanner({ inRow = false }: { inRow?: boolean }) {
  const content = useContext(Banner);
  const place = useBannerPlace();
  if (place !== (inRow ? 'row' : 'under')) return null;
  return <View style={[styles.strip, inRow && styles.inRow]}>{content}</View>;
}

const styles = StyleSheet.create({
  strip: {
    minHeight: BANNER_HEIGHT,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: space.lg,
    paddingVertical: 2,
  },
  inRow: { flex: 1, minWidth: 0, paddingHorizontal: space.sm, paddingVertical: 0 },
});
