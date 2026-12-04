import React, { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useLanguage } from '../i18n/LanguageProvider';
import { LanguageSheet } from '../screens/LanguageSheet';
import { useTheme } from './ThemeProvider';

export function LanguageButton() {
  const { language, t, chooseLanguage } = useLanguage();
  const { colors } = useTheme();
  const [open, setOpen] = useState(false);

  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('language.title')}
        onPress={() => setOpen(true)}
        style={styles.target}
      >
        {({ pressed }) => (
          <View
            needsOffscreenAlphaCompositing
            style={[styles.globe, pressed && styles.pressed, { borderColor: colors.ink }]}
          >
            <View style={[styles.meridian, { borderColor: colors.ink }]} />
            <View style={[styles.equator, { backgroundColor: colors.ink }]} />
          </View>
        )}
      </Pressable>
      {open && (
        <LanguageSheet
          language={language}
          t={t}
          onClose={() => setOpen(false)}
          onChoose={next => {
            setOpen(false);
            chooseLanguage(next);
          }}
        />
      )}
    </>
  );
}

const styles = StyleSheet.create({
  target: {
    width: 48,
    height: 48,
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  globe: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  meridian: {
    position: 'absolute',
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 2.5,
    transform: [{ scaleX: 0.46 }],
  },
  equator: { width: '100%', height: 1.5 },
  pressed: { opacity: 0.5, transform: [{ scale: 0.9 }] },
});
