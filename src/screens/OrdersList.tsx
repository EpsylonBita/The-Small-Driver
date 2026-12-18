import React, { useEffect, useState } from 'react';
import { BackHandler, Pressable, StyleSheet, Text, Vibration, View } from 'react-native';
import {
  deliveredTime,
  isDelivered,
  isReturning,
  isToDeliver,
  orderAddress,
  paymentLabels,
  pickedUpOffers,
  platformLabel,
  timeLabel,
} from '../driver/orders';
import type { DriverOrder, OrdersSnapshot } from '../driver/types';
import type { Language, MessageKey, Translator } from '../i18n';
import { Button, Icon } from '../ui/controls';
import { createThemedStyles, hairline, panelRadius } from '../ui/theme';
import { useTheme } from '../ui/ThemeProvider';

export function OrdersList({
  snapshot,
  language,
  t,
  onOpen,
  busy = null,
  onDeliver,
  history = false,
}: {
  snapshot: OrdersSnapshot;
  language: Language;
  t: Translator;
  onOpen: (id: string) => void;
  busy?: MessageKey | null;
  onDeliver?: (orders: DriverOrder[]) => unknown;
  /** «Ιστορικό»: only the delivered orders, newest first, never ticked. */
  history?: boolean;
}) {
  const { scheme, styles } = useTheme();
  const listStyles = listStylesByTheme[scheme];
  // Only the orders given to this driver. An order a platform's own courier
  // carries is left out without a word (founder, 26/11/2026).
  // The main screen keeps only what he still has to deal with; delivered orders live in
  // «Ιστορικό», so the two never mix (founder, 17/12/2026).
  const { status } = snapshot;
  const assigned = history
    ? snapshot.orders.filter(isDelivered).sort((a, b) => deliveredSince(b) - deliveredSince(a))
    : snapshot.orders.filter(order => !isDelivered(order));
  const pickups = history ? [] : pickedUpOffers(snapshot);
  const orders = [...assigned, ...pickups];
  const failed = status === 'failed';
  const staleTime =
    status === 'stale' ? timeLabel(snapshot.loaded_at_ms) : null;
  // A long press on an order starts ticking; the driver ticks the ones handed over and presses
  // «Παραδόθηκαν» once (founder, 06/12/2026). No extra button in the list. Any order the order
  // screen can mark delivered can be ticked.
  const [ticked, setTicked] = useState<ReadonlySet<string> | null>(null);
  const chosen = ticked ? assigned.filter(order => ticked.has(order.id) && isToDeliver(order)) : [];
  const ticking = chosen.length > 0;

  useEffect(() => {
    if (ticked && !ticking) {
      setTicked(null);
    }
  }, [ticked, ticking]);

  useEffect(() => {
    if (!ticking) {
      return;
    }
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      setTicked(null);
      return true;
    });
    return () => back.remove();
  }, [ticking]);

  const toggle = (id: string) =>
    setTicked(previous => {
      const next = new Set(previous ?? []);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });

  const startTicking = (id: string) => {
    Vibration.vibrate(20);
    setTicked(new Set([id]));
  };

  if (!orders.length && !failed && !staleTime && !history) {
    return null;
  }

  return (
    <View>
      <View style={styles.headingRow}>
        <Text accessibilityRole="header" style={styles.subhead}>
          {t(history ? 'shift.delivered' : 'orders.title')}
        </Text>
        {!!orders.length && (
          <Text style={[styles.subhead, styles.numbers]}>
            {history
              ? orders.length
              : ticking
              ? chosen.length === 1
                ? t('orders.tickedOne')
                : t('orders.ticked', { n: chosen.length })
              : t('orders.toDeliver', {
                  n: assigned.filter(isToDeliver).length + pickups.length,
                })}
          </Text>
        )}
      </View>
      <View style={styles.panel}>
        {orders.map((order, index) => {
          const pickup = 'stage' in order;
          const delivered = !pickup && isDelivered(order);
          const returning = !pickup && isReturning(order);
          const meta = [
            order.number && '#' + order.number,
            platformLabel(order.platform),
          ]
            .filter(Boolean)
            .join(' · ');
          const title = orderAddress(order, t);
          const awaiting = !pickup && !delivered && !returning && order.awaiting_acceptance;
          const payment = pickup || returning || awaiting
            ? []
            : paymentLabels(order.payment, language, t);
          const deliveredLabel = !pickup && delivered
            ? t('order.delivered', { time: deliveredTime(order) })
            : null;
          const rowStyle = [
            listStyles.row,
            index > 0 && listStyles.hairline,
            index === 0 && listStyles.first,
            index === orders.length - 1 && !staleTime && listStyles.last,
          ];
          const content = (
            <View style={listStyles.rowText}>
              <Text
                style={[
                  listStyles.address,
                  returning && listStyles.addressMuted,
                ]}
              >
                {title}
              </Text>
              <View style={listStyles.meta}>
                {!!meta && (
                  <Text style={[styles.meta, styles.numbers]}>{meta}</Text>
                )}
                {pickup ? (
                  <Text style={styles.meta}>{t('offer.writing')}</Text>
                ) : returning ? (
                  <Text style={[styles.meta, styles.warning]}>
                    {t('return.returning')}
                  </Text>
                ) : delivered ? (
                  <>
                    <Text style={[styles.meta, styles.numbers, styles.delivered]}>
                      {deliveredLabel}
                    </Text>
                    {payment.map(line => (
                      <PaymentSummary key={line.kind} line={line} highlight={line.kind === 'cash'} />
                    ))}
                  </>
                ) : awaiting ? (
                  <Text style={[styles.meta, styles.warning]}>
                    {t('alert.awaiting')}
                  </Text>
                ) : (
                  payment.map(line => (
                    <PaymentSummary key={line.kind} line={line} />
                  ))
                )}
              </View>
            </View>
          );
          const tickable = !!onDeliver && !pickup && isToDeliver(order);
          const isTicked = ticking && chosen.some(item => item.id === order.id);
          return returning ? (
            <View key={order.id} style={rowStyle}>
              {content}
            </View>
          ) : (
            <Pressable
              key={order.id}
              accessibilityLabel={[
                title,
                meta,
                deliveredLabel,
                pickup && t('offer.writing'),
                awaiting && t('alert.awaiting'),
                ...payment.map(line => line.summary),
              ]
                .filter(Boolean)
                .join(', ')}
              accessibilityRole={ticking && tickable ? 'checkbox' : 'button'}
              accessibilityState={ticking && tickable ? { checked: isTicked } : undefined}
              accessibilityActions={!ticking && tickable ? [{ name: 'longpress', label: t('orders.tick') }] : undefined}
              onAccessibilityAction={event => {
                if (event.nativeEvent.actionName === 'longpress' && !ticking && tickable) {
                  startTicking(order.id);
                }
              }}
              disabled={ticking && !tickable}
              onPress={() => (ticking ? toggle(order.id) : onOpen(order.id))}
              // Stays set while ticking: React Native skips the press on the finger lift only when
              // the row still has a long press, so the lift does not untick the order just ticked.
              onLongPress={
                tickable
                  ? () => (ticking ? toggle(order.id) : startTicking(order.id))
                  : undefined
              }
              style={({ pressed }) => [rowStyle, pressed && listStyles.pressed]}
            >
              {content}
              {ticking ? (
                tickable && (
                  <View
                    testID={isTicked ? 'tick-on' : 'tick-off'}
                    style={[listStyles.tick, isTicked && listStyles.tickOn]}
                  >
                    {isTicked && <Text style={listStyles.tickMark}>✓</Text>}
                  </View>
                )
              ) : (
                <Icon name="next" />
              )}
            </Pressable>
          );
        })}
        {failed && (
          <Text style={[styles.meta, listStyles.info]}>
            {t('orders.failed')}
          </Text>
        )}
        {!failed && !orders.length && (
          <Text style={[styles.meta, listStyles.info]}>
            {t(history ? 'history.empty' : 'orders.empty')}
          </Text>
        )}
        {staleTime && (
          <Text
            style={[
              styles.meta,
              styles.numbers,
              listStyles.info,
              orders.length > 0 && listStyles.hairline,
            ]}
          >
            {t('orders.stale', { time: staleTime })}
          </Text>
        )}
      </View>
      {ticking && (
        <View style={[styles.actionRow, listStyles.tickBar]}>
          <Button
            label={t('return.cancel')}
            disabled={busy !== null}
            style={styles.half}
            onPress={() => setTicked(null)}
          />
          {/* The ticks clear on the press; each delivered order then moves to «Ιστορικό». */}
          <Button
            label={
              chosen.length === 1
                ? t('order.markDelivered')
                : t('orders.deliverTicked', { n: chosen.length })
            }
            disabled={busy !== null}
            tone="success"
            style={styles.half}
            onPress={() => {
              setTicked(null);
              onDeliver?.(chosen);
            }}
          />
        </View>
      )}
    </View>
  );
}

export function PaymentSummary({
  line,
  highlight = true,
}: {
  line: ReturnType<typeof paymentLabels>[number];
  highlight?: boolean;
}) {
  const { styles } = useTheme();
  // Green marks money to collect; the driver's tip is not collected at the door.
  return (
    <Text style={[styles.meta, styles.numbers]}>
      {highlight && line.amount && line.kind !== 'tip' ? (
        <>
          {line.summary.slice(0, -line.amount.length)}
          <Text style={styles.money}>{line.amount}</Text>
        </>
      ) : (
        line.summary
      )}
    </Text>
  );
}

// A delivery still being sent counts as the newest.
function deliveredSince(order: DriverOrder): number {
  return order.delivered_pending ? Number.MAX_SAFE_INTEGER : Date.parse(order.delivered_at ?? '') || 0;
}

const listStylesByTheme = createThemedStyles((colors) => StyleSheet.create({
  row: {
    minHeight: 64,
    paddingVertical: 8,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  rowText: { flex: 1, minWidth: 0, gap: 2 },
  first: {
    borderTopLeftRadius: panelRadius,
    borderTopRightRadius: panelRadius,
  },
  last: {
    borderBottomLeftRadius: panelRadius,
    borderBottomRightRadius: panelRadius,
  },
  pressed: { backgroundColor: colors.pressed },
  hairline: { borderTopWidth: hairline, borderTopColor: colors.hairline },
  address: {
    fontWeight: '700',
    fontSize: 16,
    lineHeight: 21,
    color: colors.ink,
  },
  addressMuted: { fontWeight: '600', color: colors.muted },
  meta: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 10, rowGap: 2 },
  info: { paddingHorizontal: 14, paddingVertical: 10 },
  tickBar: { marginTop: 12 },
  // A ticked order uses the selection yellow with dark ink, in both themes (founder rule).
  tick: {
    width: 28,
    height: 28,
    borderRadius: 14,
    borderWidth: 2,
    borderColor: colors.muted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tickOn: { backgroundColor: colors.yellow, borderColor: colors.yellow },
  tickMark: { color: colors.yellowInk, fontSize: 17, fontWeight: '800', lineHeight: 20 },
}));
