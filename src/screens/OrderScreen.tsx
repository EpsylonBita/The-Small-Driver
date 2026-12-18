import React, { useState } from 'react';
import { Linking, StyleSheet, Text, View } from 'react-native';
import {
  callLink,
  deliveredTime,
  isDelivered,
  isReturning,
  isToDeliver,
  mapLink,
  paymentLabels,
} from '../driver/orders';
import { noticeText } from '../driver/messages';
import type { DriverOffer, DriverOrder, OrderItem, OrderModifier } from '../driver/types';
import type { useDriver } from '../driver/useDriver';
import type { Language, Translator } from '../i18n';
import { Button, Notice, ScreenFrame } from '../ui/controls';
import { createThemedStyles, controlRadius, hairline } from '../ui/theme';
import { useTheme } from '../ui/ThemeProvider';
import { ReturnSheet } from './ReturnSheet';
import { ReturnNotices } from './ReturnNotices';
import { DispatchNotices } from './OrderAlertNotices';

export function OrderScreen({
  driver,
  order,
  language,
  t,
}: {
  driver: ReturnType<typeof useDriver>;
  order: DriverOrder | DriverOffer;
  language: Language;
  t: Translator;
}) {
  const { scheme, styles } = useTheme();
  const orderStyles = orderStylesByTheme[scheme];
  const { busy, error, perform } = driver;
  const [showReturnSheet, setShowReturnSheet] = useState(false);
  const offline = driver.state?.connection === 'offline';
  const { address, customer, items, notes } = order;
  const pickup = 'stage' in order;
  const locality = [address.city, address.postal_code]
    .filter(Boolean)
    .join(' ');
  const addressTitle = !order.address_missing && (address.street || locality);
  const addressDetails = [
    address.street && locality,
    address.floor && t('order.floor', { floor: address.floor }),
    address.ringer && t('order.ringer', { name: address.ringer }),
  ]
    .filter(Boolean)
    .join(' · ');
  const note = [address.notes, notes].filter(Boolean).join('\n');
  const map = mapLink(address);
  const call = callLink(customer.phone);
  const pieces = items.reduce((sum, item) => sum + item.quantity, 0);
  const delivered = !pickup && isDelivered(order);
  const returning = !pickup && isReturning(order);
  const canReturn = !pickup && isToDeliver(order);

  return (
    <ScreenFrame order>
      <View style={orderStyles.header}>
        <Button
          label={t('order.back')}
          variant="back"
          icon="back"
          onPress={driver.closeOrder}
          style={orderStyles.back}
        />
        {order.number && (
          <Text style={[styles.numbers, orderStyles.number]}>
            #{order.number}
          </Text>
        )}
      </View>
      {offline && <Notice>{t('msg.noSignal')}</Notice>}

      <View style={orderStyles.address}>
        <Text accessibilityRole="header" style={styles.title}>
          {addressTitle || t('order.noAddress')}
        </Text>
        {!!addressDetails && <Text style={styles.meta}>{addressDetails}</Text>}
      </View>
      {error && !(error.key === 'msg.noSignal' && offline) && (
        <Notice>{noticeText(t, error)}</Notice>
      )}
      <ReturnNotices driver={driver} t={t} />
      <DispatchNotices driver={driver} t={t} />
      {!!note && <Text style={orderStyles.note}>{note}</Text>}

      {map && (
        <Button
          label={t('order.map')}
          variant="primaryMap"
          icon="map"
          busy={busy === 'order.map'}
          disabled={busy !== null}
          onPress={() => {
            perform('order.map', () => Linking.openURL(map), {
              fallback: 'order.mapFailed',
            });
          }}
        />
      )}

      {(customer.name || customer.phone) && (
        <View style={orderStyles.customer}>
          <View style={orderStyles.customerText}>
            {customer.name && (
              <Text style={[styles.body, styles.strong]}>{customer.name}</Text>
            )}
            {customer.phone && (
              <Text style={[styles.meta, styles.numbers]}>
                {customer.phone}
              </Text>
            )}
          </View>
          {call && (
            <Button
              variant="small"
              icon="call"
              label={t('order.call')}
              busy={busy === 'order.call'}
              disabled={busy !== null}
              onPress={() => {
                perform('order.call', () => Linking.openURL(call));
              }}
            />
          )}
        </View>
      )}

      <View style={[styles.panel, orderStyles.items]}>
        <View style={styles.headingRow}>
          <Text accessibilityRole="header" style={styles.subhead}>
            {t('order.items')}
          </Text>
          <Text style={[styles.subhead, styles.numbers]}>
            {pieces === 1 ? t('alert.onePiece') : t('order.pieces', { n: pieces })}
          </Text>
        </View>
        {items.map((item, index) => (
          <Item key={index} item={item} t={t} />
        ))}
        <View style={orderStyles.payments}>
          {pickup ? (
            <Text style={styles.body}>{t('offer.writing')}</Text>
          ) : (
            paymentLabels(order.payment, language, t).map(line => (
              <View key={line.kind} style={orderStyles.pay}>
                <Text style={[styles.body, styles.strong, orderStyles.paymentLabel]}>
                  {line.title}
                </Text>
                {line.amount && (
                  <Text
                    style={[
                      line.kind === 'tip' ? [styles.body, styles.strong] : styles.money,
                      styles.numbers,
                      orderStyles.amount,
                    ]}
                  >
                    {line.amount}
                  </Text>
                )}
              </View>
            ))
          )}
        </View>
      </View>

      <View style={styles.grow} />
      {!pickup && (returning ? (
        <Text style={[styles.body, styles.warning, orderStyles.delivered]}>
          {t('return.returning')}
        </Text>
      ) : delivered && busy !== 'order.markDelivered' ? (
        <Text
          style={[
            styles.body,
            styles.delivered,
            styles.numbers,
            orderStyles.delivered,
          ]}
        >
          {t('order.delivered', { time: deliveredTime(order) })}
        </Text>
      ) : (
        <View style={styles.actionRow}>
          {canReturn && (
            <Button
              label={t('return.button')}
              disabled={busy !== null}
              tone="danger"
              style={styles.half}
              onPress={() => setShowReturnSheet(true)}
            />
          )}
          <Button
            label={t('order.markDelivered')}
            busy={busy === 'order.markDelivered'}
            disabled={busy !== null}
            tone="success"
            style={styles.half}
            onPress={() => {
              driver.deliver({ id: order.id, number: order.number });
            }}
          />
        </View>
      ))}
      {showReturnSheet && canReturn && (
        <ReturnSheet
          number={order.number}
          t={t}
          onCancel={() => setShowReturnSheet(false)}
          onConfirm={reason => {
            setShowReturnSheet(false);
            driver.markReturned(order.id, reason);
          }}
        />
      )}
    </ScreenFrame>
  );
}

function modifierLabel(modifier: OrderModifier, t: Translator): string | null {
  const { text, quantity, without, little } = modifier;
  if (!text) {
    return null;
  }
  const label = without
    ? t('order.without', { name: text })
    : little
    ? t('order.little', { name: text })
    : text;
  return quantity > 1 ? `${quantity} × ${label}` : label;
}

function Item({ item, t }: { item: OrderItem; t: Translator }) {
  const { scheme, styles } = useTheme();
  const orderStyles = orderStylesByTheme[scheme];
  const options = item.modifiers
    .map(modifier => modifierLabel(modifier, t))
    .filter(Boolean);
  return (
    <View style={orderStyles.item}>
      <Text style={[orderStyles.quantity, styles.numbers]}>
        {item.quantity} ×
      </Text>
      <View style={orderStyles.itemText}>
        <Text style={orderStyles.itemName}>
          {item.name}
          {options.length > 0 && (
            <Text style={styles.small}>
              {item.name && ' · '}
              {options.join(' · ')}
            </Text>
          )}
        </Text>
        {item.notes && <Text style={styles.small}>{item.notes}</Text>}
        {item.children.map((child, index) => (
          <Item key={index} item={child} t={t} />
        ))}
      </View>
    </View>
  );
}

const orderStylesByTheme = createThemedStyles((colors, dark) => StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  back: { flexShrink: 1 },
  number: {
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '700',
    color: colors.muted,
    flexShrink: 1,
    textAlign: 'right',
  },
  address: { gap: 4 },
  note: {
    backgroundColor: colors.warnTint,
    ...(dark ? { borderWidth: 1, borderColor: colors.yellow } : null),
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: controlRadius,
    color: colors.ink,
    fontSize: 14,
    lineHeight: 20,
  },
  customer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  customerText: { flex: 1, minWidth: 0 },
  items: { paddingVertical: 12, paddingHorizontal: 14 },
  item: {
    flexDirection: 'row',
    alignItems: 'baseline',
    paddingVertical: 2,
    gap: 8,
  },
  quantity: {
    fontWeight: '700',
    minWidth: 26,
    color: colors.ink,
    fontSize: 14,
    lineHeight: 20,
  },
  itemText: { flex: 1, minWidth: 0 },
  itemName: { fontSize: 14, lineHeight: 20, color: colors.ink },
  payments: {
    marginTop: 8,
    paddingTop: 8,
    borderTopWidth: hairline,
    borderTopColor: colors.hairline,
    gap: 4,
  },
  pay: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    alignItems: 'baseline',
    columnGap: 10,
  },
  paymentLabel: { flexShrink: 1 },
  amount: { fontSize: 20, lineHeight: 26, flexShrink: 1 },
  delivered: {
    minHeight: 52,
    textAlign: 'center',
    textAlignVertical: 'center',
    paddingVertical: 8,
  },
}));
