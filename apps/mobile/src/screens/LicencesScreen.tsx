import { useState } from 'react';
import { StyleSheet, Text } from 'react-native';
import type { Lang } from '@belot/i18n';
import { LICENCE_TEXTS, LICENSED } from '../licences.gen';
import { PressScale } from '../ui/PressScale';
import { font, theme } from '../theme';
import { Panel, ScreenShell } from './common';

/**
 * Whose work ships inside the app, and on what terms: most of these licences
 * ask that their notice travels with the program. A tap opens the text.
 */
export function LicencesScreen({ lang, onBack }: { lang: Lang; onBack: () => void }) {
  const { ui } = lang.s;
  const [open, setOpen] = useState<string | null>(null);
  return (
    <ScreenShell title={ui.licences} onBack={onBack} backLabel={ui.back}>
      <Text style={styles.intro}>{ui.licencesIntro}</Text>
      {LICENSED.map((l) => (
        <Panel key={l.name}>
          <PressScale
            onPress={() => setOpen(open === l.name ? null : l.name)}
            accessibilityLabel={`${l.name}, ${l.licence}`}
            accessibilityState={{ expanded: open === l.name }}
            testID={`licence-${l.name}`}
          >
            <Text style={styles.name}>{l.name}</Text>
            <Text style={styles.by}>{`${l.licence} · ${l.by}`}</Text>
          </PressScale>
          {open === l.name && (
            <Text style={styles.text} testID="licence-text">
              {LICENCE_TEXTS[l.text]}
            </Text>
          )}
        </Panel>
      ))}
    </ScreenShell>
  );
}

const styles = StyleSheet.create({
  intro: { color: theme.textDim, fontSize: 14, lineHeight: 20, fontFamily: font.regular },
  name: { color: theme.text, fontSize: 15, fontFamily: font.medium },
  by: { color: theme.textDim, fontSize: 12, lineHeight: 17, fontFamily: font.regular, marginTop: 2 },
  text: { color: theme.textDim, fontSize: 12, lineHeight: 17, fontFamily: font.regular, marginTop: 12 },
});
