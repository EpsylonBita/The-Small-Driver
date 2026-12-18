import React, { useEffect, useState } from 'react';
import { Animated, Easing, Pressable, StyleSheet, Text, View } from 'react-native';
import { orderAddress, paymentLabels, platformLabel, timeLabel } from '../driver/orders';
import type { DriverOrder, DriverState } from '../driver/types';
import type { useDriver } from '../driver/useDriver';
import type { Language, Translator } from '../i18n';
import { Button, Icon, ScreenFrame, useReducedMotion } from '../ui/controls';
import { createThemedStyles, hairline } from '../ui/theme';
import { useTheme } from '../ui/ThemeProvider';
import { OrderAlertNotices } from './OrderAlertNotices';
import { OfferActions } from './OfferActions';
import { PaymentSummary } from './OrdersList';
import { ReturnSheet } from './ReturnSheet';

export function RingScreen({
  driver,
  state,
  language,
  t,
}: {
  driver: ReturnType<typeof useDriver>;
  state: DriverState;
  language: Language;
  t: Translator;
}) {
  const { scheme, styles } = useTheme();
  const ring = ringStyles[scheme];
  const { ringingOrders: orders, ringingOffers: offers, busy } = driver;
  const [choosing, setChoosing] = useState(false);
  const [returnId, setReturnId] = useState<string | null>(null);
  const returning = orders.find(order => order.id === returnId);
  const multiple = orders.length > 1;
  const name = [state.driver?.first_name, state.driver?.last_name].filter(Boolean).join(' ');
  const time = timeLabel(orders[0]?.assigned_at ?? null) ??
    timeLabel(driver.snapshot?.loaded_at_ms ?? null);
  const acceptLabel = multiple ? 'alert.acceptAll' : 'alert.accept';
  const who = (
    <View>
      {!!state.store?.name && <Text style={styles.small}>{state.store.name}</Text>}
      {!!name && <Text style={[styles.body, styles.strong]}>{name}</Text>}
    </View>
  );

  if (offers.length) {
    const single = offers.length === 1;
    return (
      <ScreenFrame>
        {who}
        <View style={ring.heading}>
          <View style={ring.fromTill}>
            <Bell pulse={state.ring_pulse ?? 0} />
            <Text style={[styles.meta, ring.fromTillText]}>{t(single ? 'offer.readyOne' : 'offer.readyMany')}</Text>
          </View>
          <Text accessibilityRole="header" style={[styles.title, ring.title]}>
            {single ? t('offer.one') : t('offer.many', { n: offers.length })}
          </Text>
        </View>
        <OrderAlertNotices driver={driver} t={t} />
        <OfferActions driver={driver} offers={offers} t={t} />
      </ScreenFrame>
    );
  }

  return (
    <ScreenFrame>
      {who}
      <View style={ring.heading}>
        <View style={ring.fromTill}>
          <Bell pulse={state.ring_pulse ?? 0} />
          {time && <Text style={[styles.meta, styles.numbers]}>{t('shift.when', { time })}</Text>}
        </View>
        <Text accessibilityRole="header" style={[styles.title, ring.title]}>
          {choosing ? t('alert.chooseOrder') :
            multiple ? t('alert.many', { n: orders.length }) : t('alert.one')}
        </Text>
      </View>
      <View style={styles.panel}>
        {orders.map((order, index) => {
          const address = orderAddress(order, t);
          return choosing ? (
            <Pressable
              key={order.id}
              accessibilityRole="button"
              accessibilityLabel={['#' + (order.number ?? '—'), address].join(', ')}
              onPress={() => {
                setChoosing(false);
                setReturnId(order.id);
              }}
              style={({ pressed }) => [
                ring.choice, index > 0 && ring.divider, pressed && ring.pressed,
              ]}
            >
              <View style={ring.choiceText}>
                <Text style={[styles.body, styles.strong]}>{address}</Text>
                <Text style={styles.meta}>#{order.number ?? '—'}</Text>
              </View>
              <Icon name="next" />
            </Pressable>
          ) : (
            <View key={order.id} style={[ring.card, index > 0 && ring.divider]}>
              {multiple && <Text style={[styles.body, styles.strong]}>{address}</Text>}
              <OrderPaymentLine order={order} language={language} separate={!multiple} t={t} />
              {!multiple && (
                <>
                  <Text style={[styles.title, ring.address]}>{address}</Text>
                  <OrderDetails order={order} t={t} />
                </>
              )}
            </View>
          );
        })}
      </View>
      <OrderAlertNotices driver={driver} t={t} />
      <View style={styles.grow} />
      {choosing ? (
        <Button label={t('return.cancel')} onPress={() => setChoosing(false)} />
      ) : (
        <>
          <Button
            label={t(acceptLabel)}
            variant="primaryHuge"
            busy={busy === acceptLabel}
            disabled={busy !== null}
            onPress={() => driver.acceptOrders(orders)}
          />
          <Button
            label={t('alert.cannot')}
            disabled={busy !== null}
            onPress={() => multiple ? setChoosing(true) : setReturnId(orders[0].id)}
          />
        </>
      )}
      {returning && (
        <ReturnSheet
          number={returning.number}
          t={t}
          onCancel={() => setReturnId(null)}
          onConfirm={reason => {
            setReturnId(null);
            driver.markReturned(returning.id, reason);
          }}
        />
      )}
    </ScreenFrame>
  );
}

function OrderPaymentLine({
  order,
  language,
  separate,
  t,
}: {
  order: DriverOrder;
  language: Language;
  separate: boolean;
  t: Translator;
}) {
  const { scheme, styles } = useTheme();
  const ring = ringStyles[scheme];
  const platform = platformLabel(order.platform);
  const number = ['#' + (order.number ?? '—'), platform].filter(Boolean).join(' · ');
  return (
    <View style={[ring.payment, separate && ring.separatePayment]}>
      <Text style={[styles.meta, styles.numbers, styles.strong]}>{number}</Text>
      <View style={ring.payment}>
        {paymentLabels(order.payment, language, t).map(line => (
          <PaymentSummary key={line.kind} line={line} />
        ))}
      </View>
    </View>
  );
}

function OrderDetails({ order, t }: { order: DriverOrder; t: Translator }) {
  const { styles } = useTheme();
  const { floor, ringer } = order.address;
  const pieces = order.items.reduce((sum, item) => sum + item.quantity, 0);
  const detail = [
    floor && t('order.floor', { floor }),
    ringer && t('order.ringer', { name: ringer }),
    pieces === 1 ? t('alert.onePiece') : pieces > 1 && t('order.pieces', { n: pieces }),
  ].filter(Boolean).join(' · ');
  return detail ? <Text style={styles.meta}>{detail}</Text> : null;
}

function Bell({ pulse }: { pulse: number }) {
  const { scheme } = useTheme();
  const ring = ringStyles[scheme];
  const reducedMotion = useReducedMotion();
  const [angle] = useState(() => new Animated.Value(0));

  useEffect(() => {
    if (reducedMotion || pulse === 0) return;
    const shake = Animated.sequence([14, -12, 9, -6, 3, 0].map(toValue =>
      Animated.timing(angle, {
        toValue,
        duration: 85,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
        isInteraction: false,
      }),
    ));
    shake.start();
    return () => {
      shake.stop();
      angle.setValue(0);
    };
  }, [pulse, reducedMotion, angle]);

  return (
    <Animated.View
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      style={[
        ring.bell,
        !reducedMotion && {
          transformOrigin: '50% 10%',
          transform: [{ rotate: angle.interpolate({ inputRange: [-15, 15], outputRange: ['-15deg', '15deg'] }) }],
        },
      ]}
    >
      <View style={ring.dome} />
      <View style={[ring.flare, ring.leftFlare]} />
      <View style={[ring.flare, ring.rightFlare]} />
      <View style={ring.rim} />
      <View style={ring.clapper} />
    </Animated.View>
  );
}

const ringStyles = createThemedStyles(colors => StyleSheet.create({
  heading: { gap: 8 },
  fromTill: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  // The line takes the whole row: on his Samsung (17/12/2026) its own measured width was a few
  // pixels short, so «κατάστημα» wrapped onto a second line that the row then cut off.
  fromTillText: { flexGrow: 1, flexShrink: 1 },
  title: { fontSize: 28, lineHeight: 33 },
  card: { paddingVertical: 12, paddingHorizontal: 16, gap: 5 },
  divider: { borderTopWidth: hairline, borderTopColor: colors.hairline },
  address: { fontSize: 22, lineHeight: 26 },
  payment: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 10, rowGap: 2 },
  separatePayment: { justifyContent: 'space-between' },
  choice: { minHeight: 60, padding: 14, gap: 10, flexDirection: 'row', alignItems: 'center' },
  choiceText: { flex: 1, minWidth: 0 },
  pressed: { backgroundColor: colors.pressed },
  bell: { width: 28, height: 28 },
  dome: {
    position: 'absolute', top: 3, left: 6, width: 16, height: 14,
    borderTopLeftRadius: 8, borderTopRightRadius: 8,
    borderWidth: 2, borderBottomWidth: 0, borderColor: colors.ink,
  },
  flare: {
    position: 'absolute', top: 14, width: 2, height: 8,
    borderRadius: 1, backgroundColor: colors.ink,
  },
  leftFlare: { left: 5, transform: [{ rotate: '26deg' }] },
  rightFlare: { right: 5, transform: [{ rotate: '-26deg' }] },
  rim: {
    position: 'absolute', bottom: 6, left: 3, right: 3,
    height: 2, borderRadius: 1, backgroundColor: colors.ink,
  },
  clapper: {
    position: 'absolute', left: 11, bottom: 1, width: 6, height: 4,
    borderWidth: 2, borderTopWidth: 0, borderColor: colors.ink,
    borderBottomLeftRadius: 4, borderBottomRightRadius: 4,
  },
}));
