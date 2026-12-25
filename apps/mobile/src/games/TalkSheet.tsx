import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { Lang } from '@belot/i18n';
import { GIFTS, giftBlock, giftCost, type GiftId } from '@belot/progression';
import { playSfx } from '../audio';
import { EmoteFace, hasEmoteFace } from '../emoteArt';
import { EMOTES, emoteText } from '../emotes';
import { GiftArt } from '../giftArt';
import { pattern } from '../haptics';
import { loadProfile } from '../storage';
import { MicButton, TakeClock } from '../table/MicButton';
import { Button } from '../ui/Button';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { Close, Coin, Lock } from '../ui/icons';
import { PressScale } from '../ui/PressScale';
import { Shake } from '../ui/Shake';
import { depth, font, ink, num, radius, space, stroke, surface, theme, type } from '../theme';
import type { VoiceMic } from '../voice/useVoiceRecorder';
import { giftTargets } from './talk';
import type { NetPlayer } from './useNetSession';
import type { TableTalk } from './useTableTalk';

/**
 * Saying something at an online table beyond Bela: the faces and phrases, and
 * under them the gifts, first for whom and then which. Bela has a tray and
 * pucks to press; these tables have neither the room nor the pucks, so it is
 * one sheet behind one button in the strip. A Modal, so a screen reader stays
 * inside it and Android's Back closes it.
 */
export function TalkSheet({
  lang,
  talk,
  players,
  me,
  nameOf,
  ground,
  reduced,
  onClose,
}: {
  lang: Lang;
  talk: TableTalk;
  players: readonly NetPlayer[];
  me: number;
  nameOf: (seat: number) => string;
  /** The room's page colour. */
  ground: string;
  reduced: boolean;
  onClose: () => void;
}) {
  const ui = lang.s.ui;
  const { sendEmote, sendGift, giftReadyAt } = talk;
  const [shake, setShake] = useState(0);
  const emote = (id: string) => {
    if (sendEmote?.(id)) {
      onClose();
      return;
    }
    // Too soon after the last one: said, and the sheet stays for the retry.
    playSfx('denied');
    pattern('error');
    setShake((n) => n + 1);
  };

  // Everybody a gift can reach; the first of them a person, if there is one.
  const reach = giftTargets(players, me, 'table');
  const [to, setTo] = useState<number | 'table'>(() => reach.find((s) => players.some((p) => p.seat === s && !p.bot)) ?? reach[0] ?? 'table');
  const [chosen, setChosen] = useState<GiftId | null>(null);
  const recipients = giftTargets(players, me, to).length;
  const priced = Math.max(1, recipients);
  const profile = loadProfile();
  // The wait ends by itself: one more render when it does.
  const [now, setNow] = useState(() => Date.now());
  const cooling = now < giftReadyAt;
  useEffect(() => {
    const left = giftReadyAt - Date.now();
    setNow(Date.now());
    if (left <= 0) return;
    const h = setTimeout(() => setNow(Date.now()), left + 20);
    return () => clearTimeout(h);
  }, [giftReadyAt]);
  const block = chosen ? giftBlock(profile, chosen, priced) : null;
  const gift = GIFTS.find((g) => g.id === chosen);
  const note =
    reach.length === 0 ? ui.giftNobodySees : recipients === 0 ? ui.giftNotSeen : cooling ? ui.giftWait : block === 'coins' ? ui.giftNoCoins : ui.giftForFun;
  const send = () => {
    if (chosen && sendGift?.(chosen, to)) onClose();
    else playSfx('denied');
  };

  return (
    <Modal visible transparent supportedOrientations={['portrait', 'landscape']} animationType={reduced ? 'none' : 'fade'} onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel={ui.close} />
        <View style={[styles.panel, { backgroundColor: ground }]}>
          <View style={styles.header}>
            <Text style={styles.title} accessibilityRole="header" numberOfLines={1} maxFontSizeMultiplier={1.3}>
              {sendEmote ? ui.emoteToggle : ui.giftSend}
            </Text>
            {sendGift ? (
              <View style={styles.coins}>
                <Coin size={12} />
                <Text style={[styles.coinsText, num]} maxFontSizeMultiplier={1.3}>
                  {profile.coins}
                </Text>
              </View>
            ) : null}
            <PressScale onPress={onClose} accessibilityRole="button" accessibilityLabel={ui.close} hitSlop={8} style={styles.close} testID="talk-close">
              <Close size={16} />
            </PressScale>
          </View>
          <ScrollView style={styles.scroll} contentContainerStyle={styles.body}>
            {sendEmote ? (
              <Shake n={shake} style={styles.section}>
                <View style={styles.row}>
                  {EMOTES.filter((e) => e.glyph).map((e) => (
                    // No click of its own: the pop comes with the bubble.
                    <PressScale key={e.id} sound={null} onPress={() => emote(e.id)} accessibilityRole="button" accessibilityLabel={ui.emoteName(e.id)} testID={`emote-${e.id}`} style={styles.face}>
                      {hasEmoteFace(e.id) ? <EmoteFace id={e.id} size={34} /> : <Text style={styles.phrase}>{emoteText(lang, e.id)}</Text>}
                    </PressScale>
                  ))}
                </View>
                <View style={styles.row}>
                  {EMOTES.filter((e) => !e.glyph).map((e) => (
                    <PressScale key={e.id} sound={null} onPress={() => emote(e.id)} accessibilityRole="button" testID={`emote-${e.id}`} style={styles.chip}>
                      <Text style={styles.phrase} maxFontSizeMultiplier={1.3}>
                        {emoteText(lang, e.id)}
                      </Text>
                    </PressScale>
                  ))}
                </View>
              </Shake>
            ) : null}
            {sendGift ? (
              <View style={styles.section}>
                {sendEmote ? (
                  <Text style={styles.heading} accessibilityRole="header" maxFontSizeMultiplier={1.3}>
                    {ui.giftSend}
                  </Text>
                ) : null}
                {reach.length > 0 ? (
                  <View style={styles.row}>
                    {[...reach, ...(reach.length > 1 ? (['table'] as const) : [])].map((s) => (
                      <PressScale
                        key={s}
                        onPress={() => setTo(s)}
                        accessibilityRole="button"
                        accessibilityState={{ selected: to === s }}
                        testID={`gift-to-${s}`}
                        style={[styles.chip, to === s && styles.chipOn]}
                      >
                        <Text style={[styles.phrase, to !== s && styles.quiet]} numberOfLines={1} maxFontSizeMultiplier={1.3}>
                          {s === 'table' ? ui.giftToEveryone(reach.length) : nameOf(s)}
                        </Text>
                      </PressScale>
                    ))}
                  </View>
                ) : null}
                <View style={styles.row}>
                  {GIFTS.map((g) => {
                    const why = giftBlock(profile, g.id, priced);
                    const locked = why === 'level';
                    const off = locked || cooling || recipients === 0;
                    const price = giftCost(g, priced);
                    const name = ui.giftName(g.id);
                    return (
                      <PressScale
                        key={g.id}
                        disabled={off}
                        onPress={() => setChosen(g.id)}
                        accessibilityRole="button"
                        accessibilityLabel={locked ? `${name}, ${ui.needsLevel(g.requiredLevel)}` : why === 'coins' ? `${ui.giftCellLabel(name, price)}, ${ui.giftNoCoins}` : ui.giftCellLabel(name, price)}
                        accessibilityState={{ disabled: off, selected: chosen === g.id }}
                        testID={`gift-${g.id}`}
                        style={[styles.cell, chosen === g.id && styles.chipOn]}
                      >
                        {/* Dimmed on a child: the press animation owns the cell's own opacity. */}
                        <View style={(off || why === 'coins') && styles.dim}>
                          <GiftArt id={g.id} size={38} disc />
                        </View>
                        <View style={styles.price}>
                          {locked ? <Lock size={10} colour={ink.mid} /> : <Coin size={10} />}
                          <Text style={[styles.priceText, num]} numberOfLines={1} maxFontSizeMultiplier={1.2}>
                            {locked ? g.requiredLevel : price}
                          </Text>
                        </View>
                      </PressScale>
                    );
                  })}
                </View>
              </View>
            ) : null}
          </ScrollView>
          {sendGift ? (
            <View style={styles.foot}>
              <Text style={styles.note} numberOfLines={2} maxFontSizeMultiplier={1.3}>
                {note}
              </Text>
              {/* Under the scroll, so the price and the button never slide out of sight. */}
              <Button
                label={gift ? ui.giftSendFor(giftCost(gift, priced)) : ui.giftSend}
                testID="gift-send"
                tone="strong"
                compact
                maxFontSizeMultiplier={1.3}
                disabled={!chosen || block !== null || cooling || recipients === 0}
                onPress={send}
              />
            </View>
          ) : null}
        </View>
      </View>
    </Modal>
  );
}

/** The strip's own buttons: say something, and speak. While a tapped take runs, a cross to throw it away stands in for the first. */
export function TalkButtons({ lang, talk, mode, onOpen }: { lang: Lang; talk: TableTalk; mode: 'hold' | 'tap'; onOpen: () => void }) {
  const ui = lang.s.ui;
  const { mic } = talk;
  const canSay = talk.sendEmote !== undefined || talk.sendGift !== undefined;
  const dropping = mic !== null && mode === 'tap' && mic.phase === 'recording';
  return (
    <>
      {dropping ? (
        <PressScale onPress={() => void mic.finish(false)} accessibilityRole="button" accessibilityLabel={ui.micCancel} hitSlop={SLOP} testID="mic-cancel" style={styles.round}>
          <Close size={12} />
        </PressScale>
      ) : canSay ? (
        <PressScale onPress={onOpen} accessibilityRole="button" accessibilityLabel={talk.sendEmote ? ui.emoteToggle : ui.giftSend} hitSlop={SLOP} testID="talk" style={styles.round}>
          <EmoteFace id="smile" size={22} />
        </PressScale>
      ) : null}
      {mic ? (
        <MicButton
          lang={lang}
          size={ROUND}
          phase={mic.phase}
          startedAt={mic.startedAt}
          mode={mode}
          caption="none"
          hitSlop={SLOP}
          onStart={() => void mic.start()}
          onFinish={(send) => void mic.finish(send)}
        />
      ) : null}
    </>
  );
}

/** What the strip says while I speak and just after, in the clock's words' place; null when there is nothing. */
export function talkWords(talk: TableTalk): ReactNode {
  const { mic, micWords } = talk;
  if (mic?.phase === 'recording') return <TakeClock startedAt={mic.startedAt} style={styles.words} />;
  if (micWords === null) return null;
  return (
    <Text style={[styles.words, styles.wordsSmall]} numberOfLines={2} maxFontSizeMultiplier={1.15}>
      {micWords}
    </Text>
  );
}

/** The two questions voice asks before it does anything: may strangers be heard here, and the rules of conduct. */
export function VoiceQuestions({ lang, talk, ground, reduced }: { lang: Lang; talk: TableTalk; ground: string; reduced: boolean }) {
  const ui = lang.s.ui;
  if (!talk.conductAsk && !talk.askOptIn) return null;
  const answer = talk.conductAsk ? talk.answerConduct : talk.answerOptIn;
  return (
    <Modal visible transparent supportedOrientations={['portrait', 'landscape']} animationType="none" onRequestClose={() => answer(false)}>
      <ConfirmDialog
        title={talk.conductAsk ? ui.conductTitle : ui.voiceOptInTitle}
        body={talk.conductAsk ? ui.conductBody : ui.voiceOptInBody}
        confirmLabel={talk.conductAsk ? ui.conductAccept : ui.voiceOptInYes}
        cancelLabel={talk.conductAsk ? ui.close : ui.voiceOptInNo}
        ground={ground}
        reduced={reduced}
        onConfirm={() => answer(true)}
        onCancel={() => answer(false)}
      />
    </Modal>
  );
}

const ROUND = 30;
const SLOP = { top: 8, bottom: 8, left: 4, right: 4 };

const styles = StyleSheet.create({
  backdrop: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: space.md, backgroundColor: surface.scrim },
  panel: {
    width: '100%',
    maxWidth: 420,
    maxHeight: '100%',
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: stroke.edge,
    padding: space.md,
    gap: space.md,
    boxShadow: depth.sheet,
  },
  header: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  title: { flex: 1, minWidth: 0, ...type.h3, color: ink.hi },
  coins: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  coinsText: { ...type.sub, color: theme.accent, fontFamily: font.bold },
  close: { padding: space.xs },
  // A phone on its side is shorter than the gifts: they scroll, the button stays.
  scroll: { flexGrow: 0, flexShrink: 1 },
  body: { gap: space.lg },
  section: { gap: space.sm },
  heading: { ...type.sub, color: ink.mid, textAlign: 'center' },
  row: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: space.sm },
  face: { width: 46, height: 46, alignItems: 'center', justifyContent: 'center', borderRadius: radius.pill, borderWidth: 1, borderColor: stroke.hair, backgroundColor: surface.chip },
  chip: {
    minHeight: 36,
    maxWidth: 170,
    justifyContent: 'center',
    paddingHorizontal: space.md,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: stroke.hair,
    backgroundColor: surface.chip,
  },
  chipOn: { borderColor: theme.accent },
  phrase: { ...type.sub, color: ink.hi, fontFamily: font.medium },
  quiet: { color: ink.mid },
  cell: { width: 56, alignItems: 'center', gap: 2, paddingVertical: space.xs, borderRadius: radius.sm, borderWidth: 1, borderColor: stroke.hair, backgroundColor: surface.raised },
  dim: { opacity: 0.45 },
  price: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  priceText: { ...type.caption, color: ink.hi },
  foot: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  note: { flex: 1, minWidth: 0, ...type.caption, color: ink.mid },
  round: { width: ROUND, height: ROUND, alignItems: 'center', justifyContent: 'center', borderRadius: radius.pill, borderWidth: 1, borderColor: stroke.hair, backgroundColor: surface.chip },
  words: { ...type.sub, color: ink.hi, fontFamily: font.bold, textAlign: 'center' },
  // Two small lines in the strip's height: where to allow the microphone does not fit on one.
  wordsSmall: { ...type.caption, fontFamily: font.bold },
});
