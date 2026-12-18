import React from 'react';
import { Modal, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { Translator } from '../i18n';
import { Button } from '../ui/controls';
import { createThemedStyles, shadows } from '../ui/theme';
import { useTheme } from '../ui/ThemeProvider';

type SheetAction = {
  label: string;
  busy: boolean;
  disabled: boolean;
  onPress: () => void;
};

// «Παύση» keeps «Σταματάω» one step away, so it is not pressed by mistake (founder, 17/12/2026):
// the break in yellow, stopping in red.
export function PauseSheet({
  t,
  pause,
  stop,
  onClose,
}: {
  t: Translator;
  pause: SheetAction;
  stop: SheetAction;
  onClose: () => void;
}) {
  const { scheme, styles } = useTheme();
  const sheetStyles = sheetStylesByTheme[scheme];
  const { bottom } = useSafeAreaInsets();
  const choose = (action: SheetAction) => () => {
    onClose();
    action.onPress();
  };

  return (
    <Modal transparent animationType="none" onRequestClose={onClose}>
      <View style={sheetStyles.scrim}>
        <View
          accessibilityViewIsModal
          style={[sheetStyles.sheet, { paddingBottom: 18 + bottom }]}
        >
          <View style={sheetStyles.grab} />
          <Text accessibilityRole="header" style={[styles.title, sheetStyles.title]}>
            {t('action.pause')}
          </Text>
          <Button
            label={pause.label}
            variant="primary"
            disabled={pause.disabled}
            onPress={choose(pause)}
          />
          <Button
            label={stop.label}
            tone="danger"
            disabled={stop.disabled}
            onPress={choose(stop)}
          />
          <Button label={t('return.cancel')} onPress={onClose} />
        </View>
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
    paddingTop: 10,
    paddingHorizontal: 18,
    gap: 12,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    backgroundColor: colors.surface,
    ...(dark
      ? { borderWidth: 1, borderColor: colors.border }
      : { boxShadow: shadows.sheet }),
  },
  grab: {
    width: 40,
    height: 4,
    alignSelf: 'center',
    marginBottom: 4,
    borderRadius: 4,
    backgroundColor: colors.border,
  },
  title: { fontSize: 22, lineHeight: 27 },
}));
