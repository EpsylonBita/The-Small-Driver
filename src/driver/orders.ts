import type { Language, MessageKey, Translator } from '../i18n';
import type { DriverOffer, DriverOrder, OrderAddress, OrderPayment, OrdersSnapshot } from './types';

export function mapLink(address: OrderAddress): string | null {
  const {
    latitude,
    longitude,
    street,
    city,
    postal_code: postalCode,
  } = address;
  const locality = [postalCode, city].filter(Boolean).join(' ');
  const destination =
    typeof latitude === 'number' && typeof longitude === 'number'
      ? `${latitude},${longitude}`
      : encodeURIComponent([street, locality].filter(Boolean).join(', '));

  return destination
    ? `https://www.google.com/maps/dir/?api=1&destination=${destination}&travelmode=driving&dir_action=navigate`
    : null;
}

export function callLink(phone: string | null): string | null {
  const digits = phone?.replace(/\D/g, '');
  return digits
    ? `tel:${phone?.trimStart().startsWith('+') ? '+' : ''}${digits}`
    : null;
}

export function timeLabel(value: string | number | null): string | null {
  if (value === null) {
    return null;
  }
  const time = new Date(value);
  if (!Number.isFinite(time.getTime())) {
    return null;
  }
  const hours = String(time.getHours()).padStart(2, '0');
  const minutes = String(time.getMinutes()).padStart(2, '0');
  return `${hours}:${minutes}`;
}

export function isDelivered(order: DriverOrder): boolean {
  return order.delivered_pending || order.delivered_at !== null;
}

export function isReturning(order: DriverOrder): boolean {
  return order.return_pending || order.return_state === 'returning';
}

export function isToDeliver(order: DriverOrder): boolean {
  return !isDelivered(order) && !isReturning(order);
}

export function orderAddress(order: Pick<DriverOrder, 'address' | 'address_missing'>, t: Translator): string {
  const address = [order.address.street, order.address.city].filter(Boolean).join(', ');
  return order.address_missing || !address ? t('order.noAddress') : address;
}

export function pickedUpOffers(snapshot?: OrdersSnapshot | null): DriverOffer[] {
  return snapshot?.offers?.filter(offer => offer.stage === 'picked_up') ?? [];
}

export function deliveredTime(order: DriverOrder): string {
  return (
    timeLabel(order.delivered_pending ? Date.now() : order.delivered_at) ?? ''
  );
}

const paymentKeys = {
  cash: { summary: 'pay.cash', detail: 'order.takeCash' },
  card: { summary: 'pay.card', detail: 'order.takeCard' },
  paid: { summary: 'pay.paid', detail: 'order.paid' },
  unknown: { summary: 'pay.unknown', detail: 'order.askStore' },
  tip: { summary: 'pay.tip', detail: 'order.tip' },
} satisfies Record<string, { summary: MessageKey; detail: MessageKey }>;

export function formatAmount(
  amount: number,
  currency: string | null,
  language: Language,
) {
  if (currency && /^[a-z]{3}$/i.test(currency)) {
    return new Intl.NumberFormat(language, {
      style: 'currency',
      currency,
    }).format(amount);
  }
  return new Intl.NumberFormat(language, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount);
}

export function paymentLabels(
  payment: OrderPayment,
  language: Language,
  t: Translator,
) {
  const entry = (kind: keyof typeof paymentKeys, value?: number) => {
    const amount =
      value === undefined
        ? undefined
        : formatAmount(value, payment.currency, language);
    const keys = paymentKeys[kind];
    return {
      kind,
      summary: t(keys.summary, { amount: amount ?? '' }),
      title: t(keys.detail),
      amount,
    };
  };

  // The driver's tip on the order follows its payment, only when there is one (founder, 06/12/2026).
  const tip = payment.tip_amount;
  const tips =
    typeof tip === 'number' && Number.isFinite(tip) && tip > 0
      ? [entry('tip', tip)]
      : [];

  switch (payment.state) {
    case 'cash':
      return [entry('cash', payment.cash_amount), ...tips];
    case 'card':
      return [entry('card', payment.card_amount), ...tips];
    case 'cash_and_card':
      return [
        entry('cash', payment.cash_amount),
        entry('card', payment.card_amount),
        ...tips,
      ];
    case 'paid_online':
      return [entry('paid'), ...tips];
    case 'unknown':
      return [entry('unknown'), ...tips];
  }
}

// The store's own channels are not shown to a driver; a platform keeps its own name.
const OWN_CHANNELS = new Set(['pos', 'kiosk', 'web', 'android-ios', 'android', 'ios', 'phone', 'qr']);
const PLATFORM_NAMES: Record<string, string> = {
  box: 'BOX',
  wolt: 'Wolt',
  efood: 'efood',
  'e-food': 'efood',
};

export function platformLabel(platform: string | null): string | null {
  const slug = platform?.trim().toLowerCase();
  if (!slug || OWN_CHANNELS.has(slug)) {
    return null;
  }
  return PLATFORM_NAMES[slug] ?? platform?.trim() ?? null;
}
