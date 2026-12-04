import React from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { Language, Translator } from '../i18n';
import { Button } from '../ui/controls';
import { createThemedStyles, shadows } from '../ui/theme';
import { useTheme } from '../ui/ThemeProvider';

const languages = [
  { tag: 'el', name: 'Ελληνικά', code: 'ΕΛ' },
  { tag: 'en', name: 'English', code: 'EN' },
  { tag: 'de', name: 'Deutsch', code: 'DE' },
  { tag: 'fr', name: 'Français', code: 'FR' },
  { tag: 'it', name: 'Italiano', code: 'IT' },
  { tag: 'sq', name: 'Shqip', code: 'SQ' },
] as const;

export function LanguageSheet({
  language,
  t,
  onClose,
  onChoose,
}: {
  language: Language;
  t: Translator;
  onClose: () => void;
  onChoose: (language: Language) => void;
}) {
  const { scheme, styles } = useTheme();
  const sheet = sheetStyles[scheme];
  const { bottom } = useSafeAreaInsets();

  return (
    <Modal transparent animationType="none" onRequestClose={onClose}>
      <View style={sheet.scrim}>
        <Pressable
          accessibilityElementsHidden
          accessible={false}
          importantForAccessibility="no-hide-descendants"
          onPress={onClose}
          style={StyleSheet.absoluteFill}
          testID="language-sheet-backdrop"
        />
        <ScrollView
          accessibilityViewIsModal
          style={sheet.panel}
          contentContainerStyle={[sheet.content, { paddingBottom: 18 + bottom }]}
          showsVerticalScrollIndicator={false}
        >
          <View style={sheet.grab} />
          <Text accessibilityRole="header" style={[styles.title, sheet.title]}>
            {t('language.title')}
          </Text>
          <View accessibilityRole="radiogroup" style={sheet.rows}>
            {languages.map(({ tag, name, code }) => (
              <Button
                key={tag}
                variant="choice"
                label={name}
                trailingLabel={code}
                checked={tag === language}
                onPress={() => onChoose(tag)}
              />
            ))}
          </View>
        </ScrollView>
      </View>
    </Modal>
  );
}

const sheetStyles = createThemedStyles((colors, dark) => StyleSheet.create({
  scrim: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: colors.scrim,
  },
  panel: {
    flexGrow: 0,
    maxHeight: '96%',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    backgroundColor: colors.surface,
    ...(dark
      ? { borderWidth: 1, borderColor: colors.border }
      : { boxShadow: shadows.sheet }),
  },
  content: { paddingTop: 10, paddingHorizontal: 18, gap: 8 },
  grab: {
    width: 40,
    height: 4,
    alignSelf: 'center',
    marginBottom: 4,
    borderRadius: 4,
    backgroundColor: colors.border,
  },
  title: { fontSize: 22, lineHeight: 27 },
  rows: { gap: 8 },
}));
