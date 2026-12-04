import React from 'react';
import { Text, View } from 'react-native';
import type { useDriver } from '../driver/useDriver';
import type { MessageKey, Translator } from '../i18n';
import { Button, ScreenFrame } from '../ui/controls';
import { useTheme } from '../ui/ThemeProvider';

const steps: MessageKey[] = ['alert.promptStepOne', 'alert.promptStepTwo', 'alert.promptStepThree'];

export function FullScreenPrompt({
  driver,
  t,
}: {
  driver: ReturnType<typeof useDriver>;
  t: Translator;
}) {
  const { styles } = useTheme();
  return (
    <ScreenFrame>
      <Text style={styles.subhead}>{t('brand')}</Text>
      <Text accessibilityRole="header" style={styles.title}>{t('alert.promptTitle')}</Text>
      <Text style={styles.body}>{t('alert.promptExplain')}</Text>
      <Text style={styles.meta}>{t('alert.promptShift')}</Text>
      <View style={styles.actions}>
        {steps.map((step, index) => (
          <Text key={step} style={styles.body}>{index + 1}. {t(step)}</Text>
        ))}
      </View>
      <View style={styles.grow} />
      <Button
        label={t('alert.openSettings')}
        variant="primary"
        busy={driver.busy === 'alert.openSettings'}
        onPress={driver.openFullScreenSettings}
      />
      <Button label={t('alert.notNow')} variant="link" onPress={driver.dismissFullScreenPrompt} />
    </ScreenFrame>
  );
}
