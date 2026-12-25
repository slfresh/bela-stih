import { useEffect, useRef, useState } from 'react';
import { Platform, Share, StyleSheet, Text, View } from 'react-native';
import type { Lang } from '@belot/i18n';
import { copyText } from '../net/clipboard';
import { Button } from '../ui/Button';
import { PressScale } from '../ui/PressScale';
import { Copy } from '../ui/icons';
import { font, ink, num, radius, space, surface, theme, type } from '../theme';

/** How long "copied" stays on screen. */
const COPIED_MS = 4000;

/**
 * The code of an online table of a game beyond Bela, to copy or to send with
 * its link, as Bela's lobby has (net/OnlineGame.tsx). The link is the same
 * belastih.com/join/CODE: Bela's client opens it, learns the table plays
 * another game, and hands the code over (App.tsx).
 */
export function InviteCode({ lang, code, game }: { lang: Lang; code: string; game: string }) {
  const ui = lang.s.ui;
  const [copied, setCopied] = useState<'code' | 'invite' | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // The clipboard answers asynchronously; the table may have been dealt by then.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);
  const copy = (text: string, what: 'code' | 'invite') =>
    void copyText(text).then((ok) => {
      if (!ok || !mounted.current) return;
      setCopied(what);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(null), COPIED_MS);
    });
  const invite = () => {
    const text = lang.online.inviteText(game, code, `https://belastih.com/join/${code}`);
    Share.share({ message: text }).catch((err: unknown) => {
      // A browser with no share sheet refuses at once: the clipboard instead.
      // A share the player cancelled is not a failure.
      if (Platform.OS !== 'web' || (err as { name?: string } | null)?.name === 'AbortError') return;
      copy(text, 'invite');
    });
  };
  return (
    <View style={styles.block}>
      <Text style={styles.label}>{lang.games.codeIs}</Text>
      {/* The code copies itself: tap it, or the chip beside it. */}
      <PressScale onPress={() => copy(code, 'code')} accessibilityRole="button" accessibilityLabel={ui.copyCodeLabel(code)} style={styles.codeRow}>
        <Text style={[styles.code, num]} numberOfLines={1} adjustsFontSizeToFit>
          {code}
        </Text>
        <View style={styles.chip}>
          <Copy size={15} colour={ink.mid} />
          <Text style={styles.chipText}>{ui.copy}</Text>
        </View>
      </PressScale>
      <Text style={styles.hint}>{ui.shareCode}</Text>
      <Button label={ui.invite} tone="strong" onPress={invite} style={styles.invite} />
      {/* An alert, so a screen reader says it the moment it appears. */}
      {copied !== null ? (
        <Text style={styles.copied} role="alert">
          {copied === 'code' ? ui.codeCopied : ui.inviteCopied}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  block: { gap: space.xs, alignItems: 'center' },
  label: { ...type.sub, color: ink.mid, textAlign: 'center' },
  codeRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.sm },
  // flexShrink: an older server's nine-character code gives way to the chip.
  code: { ...type.display, color: ink.hi, textAlign: 'center', letterSpacing: 4, flexShrink: 1 },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: space.sm,
    paddingVertical: 4,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: theme.line,
    backgroundColor: surface.chip,
  },
  chipText: { ...type.caption, color: ink.mid, fontFamily: font.medium },
  hint: { ...type.caption, color: ink.lo, textAlign: 'center' },
  invite: { alignSelf: 'stretch', marginTop: space.xs },
  copied: { ...type.sub, color: theme.okInk, textAlign: 'center' },
});
