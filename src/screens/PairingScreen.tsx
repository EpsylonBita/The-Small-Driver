import React, { useEffect, useState } from 'react';
import {
  Keyboard,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { driverBridge } from '../driver/bridge';
import type { useDriver } from '../driver/useDriver';
import type { Translator } from '../i18n';
import { Button, Notice, ScreenFrame } from '../ui/controls';
import { createThemedStyles, controlRadius, hairline, shadows } from '../ui/theme';
import { useTheme } from '../ui/ThemeProvider';
import { LanguageButton } from '../ui/LanguageButton';

export function formatPairingCode(raw: string): string {
  const compact = raw
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 8);
  return compact.length > 4
    ? compact.slice(0, 4) + '-' + compact.slice(4)
    : compact;
}

export function PairingScreen({
  driver,
  t,
}: {
  driver: ReturnType<typeof useDriver>;
  t: Translator;
}) {
  const { colors, scheme, styles } = useTheme();
  const pairStyles = pairStylesByTheme[scheme];
  const { pendingCode, state, error, busy, perform } = driver;
  const [code, setCode] = useState(() =>
    formatPairingCode(pendingCode?.text ?? ''),
  );
  const [pin, setPin] = useState('');
  const [debugUrl, setDebugUrl] = useState<string | null>(null);

  useEffect(() => {
    if (pendingCode) {
      setCode(formatPairingCode(pendingCode.text));
    }
  }, [pendingCode]);

  function submit() {
    Keyboard.dismiss();
    perform('pair.submit', () => driverBridge.pair(code, pin));
  }

  const brand = <Text style={pairStyles.brand}>{t('brand')}</Text>;

  return (
    <ScreenFrame>
      <View>
        <View style={pairStyles.header}>
          {__DEV__ ? (
            <Pressable
              accessibilityLabel={t('brand')}
              accessibilityRole="button"
              accessibilityState={{
                busy: busy === 'pair.debugUrl',
                disabled: busy !== null,
              }}
              disabled={busy !== null}
              onLongPress={() => setDebugUrl(url => url ?? '')}
              style={pairStyles.brandControl}
            >
              {brand}
            </Pressable>
          ) : (
            brand
          )}
          <LanguageButton />
        </View>
        <Text
          accessibilityRole="header"
          style={[styles.title, pairStyles.title]}
        >
          {t('pair.title')}
        </Text>
      </View>

      {state?.unpaired_by_store && <Notice danger>{t('msg.revoked')}</Notice>}
      {error && (
        <Notice>
          {t(error.key, error.number ? { number: error.number } : undefined)}
        </Notice>
      )}
      {__DEV__ && debugUrl !== null && (
        <View style={pairStyles.field}>
          <Text style={pairStyles.label}>{t('pair.debugUrl')}</Text>
          <TextInput
            accessibilityLabel={t('pair.debugUrl')}
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="off"
            editable={busy === null}
            inputMode="url"
            onChangeText={setDebugUrl}
            onSubmitEditing={() => {
              perform('pair.debugUrl', async () => {
                await driverBridge.setDebugBaseUrl(debugUrl.trim());
                setDebugUrl(null);
              });
            }}
            returnKeyType="done"
            style={[pairStyles.input, pairStyles.url]}
            value={debugUrl}
          />
        </View>
      )}

      <Button
        label={t('pair.scan')}
        icon="scan"
        busy={busy === 'pair.scan'}
        disabled={busy !== null}
        onPress={() => {
          Keyboard.dismiss();
          perform('pair.scan', async () => {
            setCode(formatPairingCode(await driverBridge.scanPairingCode()));
          });
        }}
      />

      <View style={pairStyles.divider}>
        <View style={pairStyles.rule} />
        <Text style={[styles.small, pairStyles.dividerText]}>
          {t('pair.or')}
        </Text>
        <View style={pairStyles.rule} />
      </View>

      <View style={pairStyles.field}>
        <Text style={pairStyles.label}>{t('pair.code')}</Text>
        <TextInput
          accessibilityLabel={t('pair.code')}
          accessibilityHint={t('pair.codeHint')}
          autoCapitalize="characters"
          autoComplete="off"
          autoCorrect={false}
          editable={busy === null}
          importantForAutofill="no"
          onChangeText={raw => setCode(formatPairingCode(raw))}
          placeholder="XXXX-XXXX"
          placeholderTextColor={colors.muted}
          style={pairStyles.input}
          value={code}
        />
      </View>
      <Text style={styles.small}>{t('pair.codeHint')}</Text>

      <View style={pairStyles.field}>
        <Text style={pairStyles.label}>{t('pair.pin')}</Text>
        <TextInput
          accessibilityLabel={t('pair.pin')}
          autoComplete="off"
          editable={busy === null}
          importantForAutofill="no"
          inputMode="numeric"
          maxLength={128}
          onChangeText={value => setPin(value.replace(/\D/g, ''))}
          onSubmitEditing={submit}
          returnKeyType="done"
          secureTextEntry
          style={pairStyles.input}
          value={pin}
        />
      </View>

      <View style={styles.grow} />
      <Button
        label={t('pair.submit')}
        variant="primary"
        busy={busy === 'pair.submit'}
        disabled={busy !== null}
        onPress={submit}
      />
    </ScreenFrame>
  );
}

const pairStylesByTheme = createThemedStyles((colors, dark) => StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  brand: {
    fontSize: 13,
    lineHeight: 18,
    letterSpacing: 0.26,
    color: colors.muted,
    fontWeight: '700',
  },
  brandControl: {
    minHeight: 48,
    justifyContent: 'center',
  },
  title: { marginTop: 10 },
  field: { gap: 6 },
  label: {
    fontSize: 13,
    lineHeight: 18,
    color: colors.muted,
    fontWeight: '600',
  },
  input: {
    minHeight: 52,
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: controlRadius,
    backgroundColor: colors.surface,
    borderWidth: dark ? 1 : hairline,
    borderColor: colors.border,
    boxShadow: dark ? undefined : shadows.well,
    color: colors.ink,
    fontSize: 20,
    fontWeight: '700',
    letterSpacing: 4.4,
    fontVariant: ['tabular-nums'],
  },
  url: { fontSize: 16, letterSpacing: 0 },
  divider: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  dividerText: { flexShrink: 1, textAlign: 'center' },
  rule: { flex: 1, height: hairline, backgroundColor: colors.border },
}));
