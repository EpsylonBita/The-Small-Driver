import React, { useState } from 'react';
import { Modal, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { ReturnReason } from '../driver/types';
import type { Translator } from '../i18n';
import { Button } from '../ui/controls';
import { createThemedStyles, shadows } from '../ui/theme';
import { useTheme } from '../ui/ThemeProvider';

const reasons: readonly ReturnReason[] = [
  'wrong_assignment',
  'cannot_deliver',
  'customer_unreachable',
  'other',
];

export function ReturnSheet({
  number,
  t,
  onCancel,
  onConfirm,
}: {
  number: string | null;
  t: Translator;
  onCancel: () => void;
  onConfirm: (reason: ReturnReason) => void;
}) {
  const { scheme, styles } = useTheme();
  const sheetStyles = sheetStylesByTheme[scheme];
  const [reason, setReason] = useState<ReturnReason>('wrong_assignment');
  const { bottom } = useSafeAreaInsets();

  return (
    <Modal transparent animationType="none" onRequestClose={onCancel}>
      <View style={sheetStyles.scrim}>
        <ScrollView
          accessibilityViewIsModal
          style={sheetStyles.sheet}
          contentContainerStyle={[
            sheetStyles.content,
            { paddingBottom: 18 + bottom },
          ]}
          showsVerticalScrollIndicator={false}
        >
          <View style={sheetStyles.grab} />
          <Text
            accessibilityRole="header"
            style={[styles.title, sheetStyles.title]}
          >
            {t('return.title', { number: number ?? '—' })}
          </Text>
          <Text style={[styles.meta, sheetStyles.explanation]}>
            {t('return.explain')}
          </Text>
          <Text style={[styles.subhead, sheetStyles.question]}>
            {t('return.why')}
          </Text>
          <View accessibilityRole="radiogroup" style={sheetStyles.choices}>
            {reasons.map(choice => (
              <Button
                key={choice}
                variant="choice"
                checked={choice === reason}
                label={t(`return.${choice}`)}
                onPress={() => setReason(choice)}
              />
            ))}
          </View>
          <Button
            label={t('return.confirm')}
            variant="primary"
            onPress={() => onConfirm(reason)}
          />
          <Button label={t('return.cancel')} onPress={onCancel} />
        </ScrollView>
      </View>
    </Modal>
  );
}

const sheetStylesByTheme = createThemedStyles((colors, dark) => StyleSheet.create({
  scrim: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: colors.scrim,
  },
  sheet: {
    flexGrow: 0,
    maxHeight: '96%',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    backgroundColor: colors.surface,
    ...(dark
      ? { borderWidth: 1, borderColor: colors.border }
      : { boxShadow: shadows.sheet }),
  },
  content: { paddingTop: 10, paddingHorizontal: 18, gap: 12 },
  grab: {
    width: 40,
    height: 4,
    alignSelf: 'center',
    marginBottom: 4,
    borderRadius: 4,
    backgroundColor: colors.border,
  },
  title: { fontSize: 22, lineHeight: 27 },
  explanation: { fontSize: 15 },
  question: { marginTop: 2, marginBottom: -4 },
  choices: { gap: 8 },
}));
