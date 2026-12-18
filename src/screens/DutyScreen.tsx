import React, { useEffect, useRef, useState } from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';
import { driverBridge } from '../driver/bridge';
import { noticeText } from '../driver/messages';
import { timeLabel } from '../driver/orders';
import { openLocationSettings } from '../driver/permissions';
import { hasHistory, hasShiftSummary, type DriverScreen } from '../driver/screenFor';
import type { DriverState } from '../driver/types';
import type { useDriver } from '../driver/useDriver';
import type { Language, MessageKey, Translator } from '../i18n';
import { Button, Notice, ScreenFrame, ThemeSwitch } from '../ui/controls';
import { createThemedStyles } from '../ui/theme';
import { useTheme } from '../ui/ThemeProvider';
import { LanguageButton } from '../ui/LanguageButton';
import { OrderAlertNotices } from './OrderAlertNotices';
import { OfferActions } from './OfferActions';
import { OrdersList } from './OrdersList';
import { PauseSheet } from './PauseSheet';
import { ReturnNotices } from './ReturnNotices';
import { HandinRow } from './ShiftScreen';

type DutyView = Exclude<DriverScreen, 'pairing'>;
type WordView = Exclude<DutyView, 'resume' | 'switched_off'>;

const stateWord: Record<WordView, MessageKey> = {
  off: 'state.off',
  break: 'state.break',
  no_location: 'state.noLocation',
  at_store: 'state.atStore',
  delivering: 'state.delivering',
  on_duty: 'state.onDuty',
};

const explanation: Partial<Record<WordView, MessageKey>> = {
  off: 'off.explain',
  break: 'break.explain',
  no_location: 'noLocation.explain',
};

export function DutyScreen({
  driver,
  state,
  screen,
  language,
  t,
}: {
  driver: ReturnType<typeof useDriver>;
  state: DriverState;
  screen: DutyView;
  language: Language;
  t: Translator;
}) {
  const { scheme, styles } = useTheme();
  const dutyStyles = dutyStylesByTheme[scheme];
  const { busy, perform, error, gone, snapshot } = driver;
  const confirming = useRef(false);
  const [pauseOpen, setPauseOpen] = useState(false);
  const pausable = hasHistory(screen);
  const name = [state.driver?.first_name, state.driver?.last_name]
    .filter(Boolean)
    .join(' ');
  const seen =
    state.service_running &&
    state.connection === 'online' &&
    (screen === 'on_duty' || screen === 'delivering' || screen === 'at_store');
  const stopped = screen === 'off' || screen === 'switched_off';
  const counterOffers = snapshot?.offers?.filter(offer => offer.stage === 'accepted') ?? [];

  function handleUnpair() {
    if (confirming.current) {
      return;
    }
    confirming.current = true;
    const dismiss = () => {
      confirming.current = false;
    };
    Alert.alert(
      t('unpair.ask'),
      undefined,
      [
        { text: t('unpair.no'), style: 'cancel', onPress: dismiss },
        {
          text: t('unpair.yes'),
          style: 'destructive',
          onPress: () => {
            dismiss();
            perform('action.unpair', () => driverBridge.unpair());
          },
        },
      ],
      { cancelable: true, onDismiss: dismiss },
    );
  }

  const run = (key: MessageKey, action: () => Promise<unknown>) => ({
    label: t(key),
    busy: busy === key,
    disabled: busy !== null,
    onPress: () => {
      perform(key, action);
    },
  });

  const stop = run('action.stop', () => driverBridge.goOffDuty());
  const pause = run('action.break', () => driverBridge.startBreak());

  const goneMessage = gone ?? (error?.key === 'msg.orderGone' ? error : null);

  useEffect(() => {
    if (!pausable) {
      setPauseOpen(false);
    }
  }, [pausable]);

  return (
    <ScreenFrame>
      <View style={dutyStyles.header}>
        <View style={dutyStyles.who}>
          {!!state.store?.name && (
            <Text style={[styles.small, dutyStyles.store]}>
              {state.store.name}
            </Text>
          )}
          {!!name && <Text style={[styles.body, styles.strong]}>{name}</Text>}
        </View>
        <View style={dutyStyles.tools}>
          <LanguageButton />
          <ThemeSwitch label={t('theme.dark')} />
        </View>
      </View>
      {!stopped && driver.awaitingAcceptance.map(order => (
        <Notice
          key={order.id}
          fullWidthAction
          action={{
            label: t('alert.accept'),
            variant: 'primary',
            disabled: busy !== null,
            onPress: () => driver.acceptOrders([order]),
          }}
        >
          {t('alert.unaccepted', { number: order.number ?? '—' })}
        </Notice>
      ))}
      {state.connection === 'offline' && <Notice>{t('msg.noSignal')}</Notice>}
      <OrderAlertNotices driver={driver} t={t} />
      {!!counterOffers.length && (
        <OfferActions driver={driver} offers={counterOffers} counter canAct={state.duty_status === 'on_duty'} t={t} />
      )}

      {screen === 'resume' ? (
        <Notice action={run('action.continue', () => driverBridge.goOnDuty())}>
          {t('msg.appClosed')}
        </Notice>
      ) : screen === 'switched_off' ? (
        <Notice action={run('action.retry', () => driverBridge.refresh())}>
          {t('msg.switchedOff')}
        </Notice>
      ) : (
        <StateBlock state={state} screen={screen} t={t} />
      )}

      {error &&
        error.key !== 'msg.orderGone' &&
        !(error.key === 'msg.noSignal' && state.connection === 'offline') &&
        !(error.key === 'msg.switchedOff' && screen === 'switched_off') && (
          <Notice>{noticeText(t, error)}</Notice>
        )}
      {goneMessage && (
        <Notice action={{ label: t('action.ok'), onPress: driver.dismissGone }}>
          {noticeText(t, goneMessage)}
        </Notice>
      )}
      <ReturnNotices driver={driver} t={t} />

      {seen && (
        <View style={dutyStyles.signal}>
          <View style={dutyStyles.dot} />
          <Text style={[styles.meta, dutyStyles.signalText]}>
            {t('signal.seen')}
          </Text>
        </View>
      )}
      {hasShiftSummary(screen) && (
        <HandinRow
          handin={state.handin}
          language={language}
          t={t}
          onOpen={driver.showShiftSummary}
        />
      )}
      {snapshot && (!stopped || snapshot.offers?.some(offer => offer.stage === 'picked_up')) && (
        <OrdersList
          snapshot={stopped ? { ...snapshot, orders: [] } : snapshot}
          language={language}
          t={t}
          onOpen={driver.selectOrder}
          busy={busy}
          onDeliver={driver.deliverMany}
        />
      )}

      <View style={styles.grow} />
      {screen === 'off' && (
        <Button
          {...run('action.start', driver.startDuty)}
          variant="primary"
        />
      )}
      {stopped && (
        <Button
          label={t('action.unpair')}
          onPress={handleUnpair}
          variant="link"
          busy={busy === 'action.unpair'}
          disabled={busy !== null}
        />
      )}
      {screen === 'break' && (
        <View style={styles.actions}>
          <Button
            {...run('action.endBreak', () => driverBridge.endBreak())}
            variant="primary"
          />
          <Button {...stop} />
        </View>
      )}
      {screen === 'resume' && <Button {...stop} />}
      {/* No «Επέστρεψα» (founder, 17/12/2026): the phone sees him back at the store by
          itself, and when its location fails the till marks him «στο κατάστημα». */}
      {screen === 'no_location' && (
        <View style={styles.actions}>
          <Button
            {...run('action.openLocationSettings', () =>
              openLocationSettings(state.location_permission),
            )}
            variant="primaryLong"
          />
        </View>
      )}
      {/* Founder, 17/12/2026: «Σταματάω» moves behind «Παύση» (red, left) so it is not pressed by
          mistake; «Ιστορικό» (yellow, right) holds the delivered orders. */}
      {pausable && (
        <View style={styles.actionRow}>
          <Button
            label={t('action.pause')}
            tone="danger"
            busy={pause.busy || stop.busy}
            disabled={busy !== null}
            onPress={() => setPauseOpen(true)}
            stretch
            style={styles.half}
          />
          <Button
            label={t('action.history')}
            variant="primary"
            onPress={driver.showHistory}
            stretch
            style={styles.half}
          />
        </View>
      )}
      {pausable && pauseOpen && (
        <PauseSheet t={t} pause={pause} stop={stop} onClose={() => setPauseOpen(false)} />
      )}
    </ScreenFrame>
  );
}

function StateBlock({
  state,
  screen,
  t,
}: {
  state: DriverState;
  screen: WordView;
  t: Translator;
}) {
  const { scheme, styles } = useTheme();
  const dutyStyles = dutyStylesByTheme[scheme];
  // Availability and the break carry separate times; the break's is known only
  // while this run of the app saw the break start.
  // «Σε διανομή» can come from orders still to deliver while the phone sees him at
  // the store: then the at-store time is not his departure time, so none is shown.
  const time =
    screen === 'at_store' ||
    (screen === 'delivering' && state.availability === 'away')
      ? timeLabel(state.availability_since)
      : screen === 'break'
      ? timeLabel(state.break_since_ms ?? null)
      : null;
  const explain = explanation[screen];
  return (
    <View
      style={[dutyStyles.state, screen === 'delivering' && dutyStyles.tight]}
    >
      <Text
        accessibilityRole="header"
        style={[
          dutyStyles.word,
          screen === 'at_store' && dutyStyles.ready,
          screen === 'no_location' && dutyStyles.warning,
        ]}
      >
        {t(stateWord[screen])}
      </Text>
      {time && (
        <Text style={[styles.body, styles.numbers, dutyStyles.since]}>
          {t(screen === 'at_store' ? 'availableSince' : 'since', { time })}
        </Text>
      )}
      {explain && (
        <Text style={[styles.body, dutyStyles.explain]}>{t(explain)}</Text>
      )}
    </View>
  );
}

const dutyStylesByTheme = createThemedStyles((colors) => StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
  },
  who: { flex: 1, gap: 2 },
  tools: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  store: { fontWeight: '500' },
  state: { marginTop: 22 },
  tight: { marginTop: 8 },
  word: {
    fontSize: 34,
    lineHeight: 37,
    fontWeight: '800',
    letterSpacing: -0.34,
    color: colors.ink,
  },
  ready: { color: colors.green },
  warning: { color: colors.attention },
  since: { marginTop: 8, color: colors.muted },
  explain: { marginTop: 10, maxWidth: 254 },
  signal: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 2,
    gap: 10,
  },
  dot: {
    width: 9,
    height: 9,
    borderRadius: 4.5,
    backgroundColor: colors.green,
  },
  signalText: { flexShrink: 1 },
}));
