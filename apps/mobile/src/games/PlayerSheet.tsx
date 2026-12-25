import { Linking, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { Lang } from '@belot/i18n';
import { isoDay } from '@belot/progression';
import { withBlock } from '../identity';
import { REPORT_EMAIL, reportMailto, reportStamp } from '../report';
import { APP_VERSION } from '../screens/common';
import { loadBlocked, saveBlocked } from '../storage';
import { Avatar } from '../avatars';
import { AVATAR_IDS } from '../avatarIds';
import { Button } from '../ui/Button';
import { PressScale } from '../ui/PressScale';
import { Close, Flag } from '../ui/icons';
import { depth, ink, radius, space, stroke, surface, type } from '../theme';
import { playerKey, shownName } from './players';
import type { NetPlayer } from './useNetSession';

/**
 * Hide, block or report somebody at an online table of a game beyond Bela:
 * the same three answers, words and block list as Bela's player view
 * (table/GiftPicker.tsx). Opened on one player from their chair in the lobby,
 * or on the list of everybody here from the strip under the table's header.
 * A Modal, so a screen reader stays inside it and Android's Back closes it.
 */
export function PlayerSheet({
  lang,
  players,
  who,
  hidden,
  muted,
  code,
  ground,
  reduced,
  onPick,
  onHide,
  onMute,
  onClose,
}: {
  lang: Lang;
  /** Everybody it can be about. */
  players: readonly NetPlayer[];
  /** The one it is about, as they were when picked: leaving the table does not end a report. Null: ask which. */
  who: NetPlayer | null;
  hidden: readonly string[];
  /** Whose voice messages are off on this device (playerKey). */
  muted: readonly string[];
  code: string;
  /** The room's page colour. */
  ground: string;
  reduced: boolean;
  onPick: (p: NetPlayer) => void;
  onHide: (p: NetPlayer, on: boolean) => void;
  /** Absent where there is no voice to mute. */
  onMute?: (p: NetPlayer, on: boolean) => void;
  onClose: () => void;
}) {
  const ui = lang.s.ui;
  const isHidden = who !== null && hidden.includes(playerKey(who));
  const isMuted = who !== null && muted.includes(playerKey(who));
  const block = (p: NetPlayer) => {
    if (p.installId) saveBlocked(withBlock(loadBlocked(), p.installId, p.name, isoDay(new Date())));
    // Out of sight at this table too, as at Bela's.
    onHide(p, true);
    onClose();
  };
  const report = (p: NetPlayer) => {
    // The player's own mail app: the nickname as the room has it, the table,
    // the time and the version; nothing about the reporter.
    const url = reportMailto(ui, { name: p.name, code, at: reportStamp(new Date()), version: APP_VERSION, id: p.installId });
    void Linking.openURL(url).catch(() => {});
  };
  return (
    <Modal visible transparent animationType={reduced ? 'none' : 'fade'} onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel={ui.close} />
        <View style={[styles.panel, { backgroundColor: ground }]}>
          <View style={styles.header}>
            <Text style={styles.title} numberOfLines={2}>
              {who ? ui.playerTitle(shownName(lang, who, hidden)) : lang.online.aboutPlayers}
            </Text>
            <PressScale onPress={onClose} accessibilityRole="button" accessibilityLabel={ui.close} hitSlop={8} style={styles.close} testID="player-close">
              <Close size={16} />
            </PressScale>
          </View>
          <ScrollView style={styles.scroll} contentContainerStyle={styles.body}>
            {who === null ? (
              players.map((p) => (
                <PressScale
                  key={p.seat}
                  testID={`player-${p.seat}`}
                  onPress={() => onPick(p)}
                  accessibilityRole="button"
                  accessibilityLabel={ui.playerTitle(shownName(lang, p, hidden))}
                  style={styles.person}
                >
                  <Avatar id={p.avatar || AVATAR_IDS[0]!} size={28} />
                  <Text style={styles.name} numberOfLines={1}>
                    {shownName(lang, p, hidden)}
                  </Text>
                  <Flag size={14} colour={ink.mid} />
                </PressScale>
              ))
            ) : (
              <>
                <Button
                  label={isHidden ? ui.showPlayer : ui.hidePlayer}
                  testID="player-hide"
                  tone="strong"
                  onPress={() => {
                    onHide(who, !isHidden);
                    onClose();
                  }}
                />
                <Text style={styles.note}>{ui.hidePlayerNote}</Text>
                {/* Only where "for good" can be kept: a seat whose app sent an install ID. */}
                {who.installId ? (
                  <>
                    <Button label={ui.blockPlayer} testID="player-block" onPress={() => block(who)} />
                    <Text style={styles.note}>{ui.blockPlayerNote}</Text>
                  </>
                ) : null}
                {/* Fine to see but not to hear; hiding already silences. */}
                {onMute && !isHidden ? (
                  <>
                    <Button
                      label={isMuted ? ui.unmuteVoice : ui.muteVoice}
                      testID="player-mute"
                      onPress={() => {
                        onMute(who, !isMuted);
                        onClose();
                      }}
                    />
                    <Text style={styles.note}>{ui.muteVoiceNote}</Text>
                  </>
                ) : null}
                <Button label={ui.reportPlayer} testID="player-report" onPress={() => report(who)} />
                <Text style={styles.note}>{ui.reportPlayerNote}</Text>
                <Text style={styles.note} selectable>
                  {ui.reportFallback(REPORT_EMAIL)}
                </Text>
              </>
            )}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: space.lg, backgroundColor: surface.scrim },
  panel: {
    width: '100%',
    maxWidth: 360,
    maxHeight: '100%',
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: stroke.edge,
    padding: space.lg,
    gap: space.md,
    boxShadow: depth.sheet,
  },
  header: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  title: { flex: 1, minWidth: 0, ...type.h3, color: ink.hi },
  close: { padding: space.xs },
  // flexShrink: nine players on a phone held sideways scroll inside the panel.
  scroll: { flexGrow: 0, flexShrink: 1 },
  body: { gap: space.sm },
  person: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    padding: space.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: stroke.hair,
    backgroundColor: surface.chip,
  },
  name: { flex: 1, minWidth: 0, ...type.body, color: ink.hi },
  note: { ...type.caption, color: ink.mid, textAlign: 'center', marginBottom: space.xs },
});
