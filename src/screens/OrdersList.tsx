import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import {
  deliveredTime,
  isDelivered,
  isReturning,
  isToDeliver,
  orderAddress,
  paymentLabels,
  platformLabel,
  timeLabel,
} from '../driver/orders';
import type { OrdersSnapshot } from '../driver/types';
import type { Language, Translator } from '../i18n';
import { Icon } from '../ui/controls';
import { createThemedStyles, hairline, panelRadius } from '../ui/theme';
import { useTheme } from '../ui/ThemeProvider';

export function OrdersList({
  snapshot,
  language,
  t,
  onOpen,
}: {
  snapshot: OrdersSnapshot;
  language: Language;
  t: Translator;
  onOpen: (id: string) => void;
}) {
  const { scheme, styles } = useTheme();
  const listStyles = listStylesByTheme[scheme];
  // Only the orders given to this driver. An order a platform's own courier
  // carries is left out without a word (founder, 26/11/2026).
  const { orders, status } = snapshot;
  const failed = status === 'failed';
  const staleTime =
    status === 'stale' ? timeLabel(snapshot.loaded_at_ms) : null;

  if (!orders.length && !failed && !staleTime) {
    return null;
  }

  return (
    <View>
      <View style={styles.headingRow}>
        <Text accessibilityRole="header" style={styles.subhead}>
          {t('orders.title')}
        </Text>
        {!!orders.length && (
          <Text style={[styles.subhead, styles.numbers]}>
            {t('orders.toDeliver', {
              n: orders.filter(isToDeliver).length,
            })}
          </Text>
        )}
      </View>
      <View style={styles.panel}>
        {orders.map((order, index) => {
          const delivered = isDelivered(order);
          const returning = isReturning(order);
          const meta = [
            order.number && '#' + order.number,
            platformLabel(order.platform),
          ]
            .filter(Boolean)
            .join(' · ');
          const title = orderAddress(order, t);
          const awaiting = !delivered && !returning && order.awaiting_acceptance;
          const payment = delivered || returning || awaiting
            ? []
            : paymentLabels(order.payment, language, t);
          const deliveredLabel = delivered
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
                  (returning || delivered) && listStyles.addressMuted,
                ]}
              >
                {title}
              </Text>
              <View style={listStyles.meta}>
                {!!meta && (
                  <Text style={[styles.meta, styles.numbers]}>{meta}</Text>
                )}
                {returning ? (
                  <Text style={[styles.meta, styles.warning]}>
                    {t('return.returning')}
                  </Text>
                ) : delivered ? (
                  <Text style={[styles.meta, styles.numbers, styles.delivered]}>
                    {deliveredLabel}
                  </Text>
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
                awaiting && t('alert.awaiting'),
                ...payment.map(line => line.summary),
              ]
                .filter(Boolean)
                .join(', ')}
              accessibilityRole="button"
              onPress={() => onOpen(order.id)}
              style={({ pressed }) => [rowStyle, pressed && listStyles.pressed]}
            >
              {content}
              <Icon name="next" />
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
            {t('orders.empty')}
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
  return (
    <Text style={[styles.meta, styles.numbers]}>
      {highlight && line.amount ? (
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
}));
