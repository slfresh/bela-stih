import { useCallback, useEffect, useRef, useState } from 'react';
import { Keyboard, Platform, ScrollView, TextInput, View, type ScrollViewProps } from 'react-native';

/** Air between the field and the keyboard, so the panel's edge shows and not only the letters. */
const CLEARANCE = 24;

/**
 * A screen's scroll with a text field somewhere in it: the field stays in
 * sight while it is typed in, and a tap on a button beside it presses the
 * button rather than only closing the keyboard.
 *
 * iOS moves the field clear by itself (automaticallyAdjustKeyboardInsets).
 * Android used to shrink the window; now that an app draws edge to edge the
 * keyboard lies over it instead, and a table's code was typed blind with its
 * Enter button out of reach (seen on the phone). So here the keyboard's height
 * is added under the content and the field scrolled above it.
 */
export function KeyboardScroll({ children, onScroll, ...rest }: ScrollViewProps) {
  const scroll = useRef<ScrollView>(null);
  const offset = useRef(0);
  /** Where the keyboard's top edge is, in the window; null while it is down. */
  const edge = useRef<number | null>(null);
  const [room, setRoom] = useState(0);

  const reveal = useCallback(() => {
    const field = TextInput.State.currentlyFocusedInput();
    if (!field || edge.current === null) return;
    field.measureInWindow((_x, y, _w, h) => {
      if (edge.current === null) return;
      const under = y + h + CLEARANCE - edge.current;
      if (under > 0) scroll.current?.scrollTo({ y: offset.current + under, animated: false });
    });
  }, []);

  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const show = Keyboard.addListener('keyboardDidShow', (e) => {
      edge.current = e.endCoordinates.screenY;
      setRoom(Math.ceil(e.endCoordinates.height));
    });
    const hide = Keyboard.addListener('keyboardDidHide', () => {
      edge.current = null;
      setRoom(0);
    });
    return () => {
      show.remove();
      hide.remove();
    };
  }, [reveal]);

  return (
    <ScrollView
      {...rest}
      ref={scroll}
      keyboardShouldPersistTaps="handled"
      automaticallyAdjustKeyboardInsets
      scrollEventThrottle={16}
      onScroll={(e) => {
        offset.current = e.nativeEvent.contentOffset.y;
        onScroll?.(e);
      }}
      // Only once the room is there, and a frame later: Android put a scroll made
      // while the content was growing straight back to where it was (seen on the phone).
      onContentSizeChange={() => requestAnimationFrame(reveal)}
      // And for a second field tapped while the keyboard is already up.
      onFocus={reveal}
    >
      {children}
      {room > 0 ? <View style={{ height: room }} /> : null}
    </ScrollView>
  );
}
