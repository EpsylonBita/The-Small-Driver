import React from 'react';
import { Text, View } from 'react-native';
import type { AlertPrompt, useDriver } from '../driver/useDriver';
import type { MessageKey, Translator } from '../i18n';
import { Button, ScreenFrame } from '../ui/controls';
import { useTheme } from '../ui/ThemeProvider';

const texts: Record<AlertPrompt, { title: MessageKey; explain: MessageKey; steps: MessageKey[] }> = {
  fullScreen: {
    title: 'alert.promptTitle',
    explain: 'alert.promptExplain',
    steps: ['alert.promptStepOne', 'alert.promptStepTwo', 'alert.promptStepThree'],
  },
  overApps: {
    title: 'alert.overAppsTitle',
    explain: 'alert.overAppsExplain',
    steps: ['alert.promptStepOne', 'alert.overAppsStepTwo', 'alert.promptStepThree'],
  },
};

export function FullScreenPrompt({
  driver,
  kind,
  t,
}: {
  driver: ReturnType<typeof useDriver>;
  kind: AlertPrompt;
  t: Translator;
}) {
  const { styles } = useTheme();
  const { title, explain, steps } = texts[kind];
  return (
    <ScreenFrame>
      <Text style={styles.subhead}>{t('brand')}</Text>
      <Text accessibilityRole="header" style={styles.title}>{t(title)}</Text>
      <Text style={styles.body}>{t(explain)}</Text>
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
        onPress={driver.openAlertSettings}
      />
      <Button label={t('alert.notNow')} variant="link" onPress={driver.dismissAlertPrompt} />
    </ScreenFrame>
  );
}
