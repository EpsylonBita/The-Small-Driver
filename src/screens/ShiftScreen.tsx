import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import {
  formatAmount,
  isDelivered,
  isToDeliver,
  paymentLabels,
  pickedUpOffers,
  timeLabel,
} from '../driver/orders';
import type { DriverHandin, DriverOffer, DriverOrder } from '../driver/types';
import type { useDriver } from '../driver/useDriver';
import type { Language, MessageKey, Translator } from '../i18n';
import { Button, Icon, Notice, ScreenFrame } from '../ui/controls';
import { createThemedStyles, hairline } from '../ui/theme';
import { useTheme } from '../ui/ThemeProvider';
import { PaymentSummary } from './OrdersList';
import { ReturnNotices } from './ReturnNotices';
import { DispatchNotices } from './OrderAlertNotices';

export function HandinRow({
  handin,
  language,
  t,
  onOpen,
}: {
  handin: DriverHandin | null;
  language: Language;
  t: Translator;
  onOpen: () => void;
}) {
  const { scheme, styles } = useTheme();
  const shiftStyles = shiftStylesByTheme[scheme];
  const label = t(
    handin && handin.total_cents < 0 ? 'shift.payout' : 'shift.handin',
  );
  const amount = handin
    ? formatAmount(Math.abs(handin.total_cents) / 100, handin.currency, language)
    : '—';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${label}, ${amount}`}
      onPress={onOpen}
      style={({ pressed }) => [
        styles.panel,
        shiftStyles.handinRow,
        pressed && shiftStyles.pressed,
      ]}
    >
      <Text style={[styles.meta, styles.strong, shiftStyles.label]}>
        {label}
      </Text>
      <View style={shiftStyles.rowValue}>
        <Text
          style={[
            styles.numbers,
            shiftStyles.rowAmount,
            handin?.total_cents === 0 && shiftStyles.zero,
          ]}
        >
          {amount}
        </Text>
        <Icon name="next" />
      </View>
    </Pressable>
  );
}

export function ShiftScreen({
  driver,
  language,
  t,
}: {
  driver: ReturnType<typeof useDriver>;
  language: Language;
  t: Translator;
}) {
  const { scheme } = useTheme();
  const shiftStyles = shiftStylesByTheme[scheme];
  const handin = driver.state?.handin;
  const orders = driver.snapshot?.orders ?? [];

  return (
    <ScreenFrame order>
      <Button
        label={t('shift.title')}
        variant="back"
        icon="back"
        style={shiftStyles.back}
        onPress={driver.closeShiftSummary}
      />
      {handin ? (
        <HandinPanel handin={handin} language={language} t={t} />
      ) : (
        <Notice>{t('shift.noHandin')}</Notice>
      )}
      <ReturnNotices driver={driver} t={t} />
      <DispatchNotices driver={driver} t={t} />
      <ShiftOrders
        title={t('shift.toDeliver')}
        orders={[...orders.filter(isToDeliver), ...pickedUpOffers(driver.snapshot)]}
        language={language}
        t={t}
      />
      <ShiftOrders
        title={t('shift.delivered')}
        orders={orders.filter(isDelivered)}
        delivered
        language={language}
        t={t}
      />
    </ScreenFrame>
  );
}

function HandinPanel({
  handin,
  language,
  t,
}: {
  handin: DriverHandin;
  language: Language;
  t: Translator;
}) {
  const { scheme, styles } = useTheme();
  const shiftStyles = shiftStylesByTheme[scheme];
  const amount = (cents: number) =>
    formatAmount(cents / 100, handin.currency, language);
  const deduction = (cents: number) => amount(-Math.abs(cents)).replace('-', '−');
  // A zero is grey and carries no sign: «−0,00 €» read as money taken (founder, 26/11 and 06/12/2026).
  const terms: [MessageKey, number, boolean][] = [
    ['shift.openingFloat', handin.opening_float_cents, false],
    ['shift.orderCash', handin.cash_from_orders_cents, false],
    ['shift.expenses', handin.expenses_cents, true],
    ['shift.keptTips', handin.kept_tips_cents, true],
  ];
  const time = timeLabel(handin.computed_at);

  return (
    <View style={[styles.panel, shiftStyles.totalPanel]}>
      <Text style={[styles.meta, styles.strong]}>
        {t(handin.total_cents < 0 ? 'shift.payout' : 'shift.handinToTill')}
      </Text>
      <Text
        style={[
          styles.numbers,
          shiftStyles.totalAmount,
          handin.total_cents === 0 && shiftStyles.zero,
        ]}
      >
        {amount(Math.abs(handin.total_cents))}
      </Text>
      {time && (
        <Text style={[styles.small, styles.numbers]}>
          {t('shift.when', { time })}
        </Text>
      )}
      <View style={shiftStyles.terms}>
        {terms.map(([key, cents, deducted]) => {
          const zero = cents === 0;
          return (
            <View key={key} style={shiftStyles.split}>
              <Text style={[styles.meta, shiftStyles.label]}>{t(key)}</Text>
              <Text
                style={[
                  styles.meta,
                  styles.numbers,
                  styles.strong,
                  shiftStyles.termValue,
                  zero && shiftStyles.zero,
                ]}
              >
                {zero ? amount(0) : deducted ? deduction(cents) : amount(cents)}
              </Text>
            </View>
          );
        })}
      </View>
    </View>
  );
}

function ShiftOrders({
  title,
  orders,
  delivered = false,
  language,
  t,
}: {
  title: string;
  orders: (DriverOrder | DriverOffer)[];
  delivered?: boolean;
  language: Language;
  t: Translator;
}) {
  const { scheme, styles } = useTheme();
  const shiftStyles = shiftStylesByTheme[scheme];
  return (
    <View>
      <View style={styles.headingRow}>
        <Text accessibilityRole="header" style={styles.subhead}>
          {title}
        </Text>
        <Text style={[styles.subhead, styles.numbers]}>{orders.length}</Text>
      </View>
      {orders.length > 0 && (
        <View style={[styles.panel, shiftStyles.miniPanel]}>
          {orders.map((order, index) => {
            const pickup = 'stage' in order;
            const detail = delivered && !pickup ? timeLabel(order.delivered_at) : order.address.street;
            const number = order.number ? `#${order.number}` : '—';
            const label = detail ? `${number} · ${detail}` : number;
            return (
              <View
                key={order.id}
                style={[
                  shiftStyles.split,
                  shiftStyles.miniRow,
                  index > 0 && shiftStyles.rule,
                ]}
              >
                <Text style={[styles.meta, styles.numbers, shiftStyles.orderLabel]}>
                  {label}
                </Text>
                <View style={shiftStyles.payment}>
                  {pickup ? (
                    <Text style={styles.meta}>{t('offer.writing')}</Text>
                  ) : (
                    paymentLabels(order.payment, language, t).map(line => (
                      <PaymentSummary key={line.kind} line={line} highlight={line.kind === 'cash'} />
                    ))
                  )}
                </View>
              </View>
            );
          })}
        </View>
      )}
    </View>
  );
}

const shiftStylesByTheme = createThemedStyles((colors) => StyleSheet.create({
  handinRow: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  label: { flexShrink: 1 },
  pressed: { backgroundColor: colors.pressed },
  rowValue: { flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1 },
  rowAmount: { fontSize: 20, fontWeight: '800', color: colors.ink, flexShrink: 1 },
  back: { alignSelf: 'flex-start' },
  totalPanel: { padding: 16 },
  totalAmount: {
    fontSize: 36,
    lineHeight: 40,
    fontWeight: '800',
    letterSpacing: -0.36,
    color: colors.ink,
    marginTop: 4,
    marginBottom: 2,
  },
  terms: {
    marginTop: 10,
    paddingTop: 8,
    gap: 4,
    borderTopWidth: hairline,
    borderTopColor: colors.hairline,
  },
  termValue: { color: colors.ink, textAlign: 'right', flexShrink: 1 },
  zero: { color: colors.muted },
  split: { flexDirection: 'row', justifyContent: 'space-between', gap: 12 },
  miniPanel: { paddingHorizontal: 14 },
  miniRow: { paddingVertical: 7, gap: 10 },
  orderLabel: { color: colors.ink, flex: 1, minWidth: 0 },
  // The payment words never break mid-word («Πληρωμένη», founder 06/12/2026): the order label gives way.
  payment: { alignItems: 'flex-end', flexShrink: 0, maxWidth: '70%' },
  rule: { borderTopWidth: hairline, borderTopColor: colors.hairline },
}));
