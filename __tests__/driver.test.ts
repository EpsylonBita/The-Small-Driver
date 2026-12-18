import {
  dispatchNoticeText,
  messageForCode,
  noticeText,
  orderGone,
} from '../src/driver/messages';
import {
  callLink,
  mapLink,
  paymentLabels,
  platformLabel,
  timeLabel,
} from '../src/driver/orders';
import { screenFor, type DriverScreen } from '../src/driver/screenFor';
import type {
  DriverState,
  OrderAddress,
  OrderPayment,
} from '../src/driver/types';
import {
  dictionaries,
  languageFor,
  translator,
  type MessageKey,
} from '../src/i18n';

const working: DriverState = {
  paired: true,
  driver: null,
  store: null,
  terminal: null,
  duty_status: 'on_duty',
  availability: 'unknown',
  availability_since: null,
  uncertainty_reason: null,
  shift_open: true,
  service_running: true,
  service_wanted: true,
  location_permission: 'granted',
  location_enabled: true,
  connection: 'online',
  pending_events: 0,
  blocked_reason: null,
  last_refusal: null,
  mode: null,
  orders_revision: null,
  orders_count: 0,
  orders_to_deliver: 0,
  handin: null,
  unpaired_by_store: false,
};

describe('screenFor', () => {
  const cases: [string, Partial<DriverState>, DriverScreen][] = [
    [
      'unpaired before store gate',
      { paired: false, blocked_reason: 'switched_off_by_store' },
      'pairing',
    ],
    [
      'store gate before closed shift',
      { blocked_reason: 'switched_off_by_store', shift_open: false },
      'switched_off',
    ],
    [
      'closed shift before break',
      { shift_open: false, duty_status: 'on_break' },
      'off',
    ],
    [
      'break before service recovery',
      {
        duty_status: 'on_break',
        service_wanted: false,
        location_enabled: false,
      },
      'break',
    ],
    [
      'service recovery before location',
      { service_wanted: false, location_enabled: false, availability: 'away' },
      'resume',
    ],
    [
      'permission before availability',
      { location_permission: 'denied', availability: 'at_store' },
      'no_location',
    ],
    [
      'disabled location before away',
      { location_enabled: false, availability: 'away' },
      'no_location',
    ],
    [
      'unavailable fix before availability',
      { uncertainty_reason: 'location_unavailable', availability: 'at_store' },
      'no_location',
    ],
    ['at the store', { availability: 'at_store' }, 'at_store'],
    ['away', { availability: 'away' }, 'delivering'],
    ['unknown availability', {}, 'on_duty'],
    [
      'orders to deliver before the phone saw him leave',
      { orders_to_deliver: 3 },
      'delivering',
    ],
    [
      'orders to deliver while still at the store',
      { orders_to_deliver: 1, availability: 'at_store' },
      'delivering',
    ],
    [
      'every order delivered, back to availability',
      { orders_to_deliver: 0, availability: 'at_store' },
      'at_store',
    ],
    [
      'missing location still comes first',
      { orders_to_deliver: 2, location_enabled: false },
      'no_location',
    ],
    [
      'a break still comes first',
      { orders_to_deliver: 2, duty_status: 'on_break' },
      'break',
    ],
    [
      'off duty with an open shift',
      {
        duty_status: 'off_duty',
        availability: 'at_store',
        location_enabled: false,
      },
      'off',
    ],
    [
      'service status is not service intent',
      { service_running: false },
      'on_duty',
    ],
  ];

  test.each(cases)('%s', (_name, input, expected) => {
    expect(screenFor({ ...working, ...input })).toBe(expected);
  });
});

const address: OrderAddress = {
  street: 'Main Street 4',
  city: 'Berlin',
  postal_code: '10115',
  floor: null,
  ringer: null,
  notes: null,
  latitude: null,
  longitude: null,
};
const maps = 'https://www.google.com/maps/dir/?api=1&destination=';
const navigation = '&travelmode=driving&dir_action=navigate';

describe('links', () => {
  test('maps gives precedence to a coordinate pair, including zero', () => {
    expect(mapLink({ ...address, latitude: 0, longitude: 23.8 })).toBe(
      maps + '0,23.8' + navigation,
    );
  });

  test('maps uses the address when one coordinate is missing', () => {
    expect(mapLink({ ...address, latitude: 52.5 })).toBe(
      maps + 'Main%20Street%204%2C%2010115%20Berlin' + navigation,
    );
  });

  test('maps encodes a Greek address', () => {
    expect(
      mapLink({
        ...address,
        street: 'Κηφισίας 124',
        city: 'Μαρούσι',
        postal_code: '151 25',
      }),
    ).toBe(
      maps +
        '%CE%9A%CE%B7%CF%86%CE%B9%CF%83%CE%AF%CE%B1%CF%82%20124%2C%20151%2025%20%CE%9C%CE%B1%CF%81%CE%BF%CF%8D%CF%83%CE%B9' +
        navigation,
    );
  });

  test('maps needs a destination', () => {
    expect(
      mapLink({ ...address, street: null, postal_code: null, city: null }),
    ).toBeNull();
  });

  test.each([
    [' +30 (694) 000-0000 ', 'tel:+306940000000'],
    ['694 000 0000', 'tel:6940000000'],
    ['6+9', 'tel:69'],
    [null, null],
    ['-', null],
  ])('call link for %p', (phone, expected) => {
    expect(callLink(phone)).toBe(expected);
  });
});

describe('order text', () => {
  const t = translator('el');
  const cases: [OrderPayment['state'], string[], string[]][] = [
    ['cash', ['Μετρητά 18,50 €'], ['Παίρνεις μετρητά']],
    ['card', ['Κάρτα 2,50 €'], ['Πληρώνει με κάρτα']],
    [
      'cash_and_card',
      ['Μετρητά 18,50 €', 'Κάρτα 2,50 €'],
      ['Παίρνεις μετρητά', 'Πληρώνει με κάρτα'],
    ],
    ['paid_online', ['Πληρωμένη'], ['Πληρωμένη']],
    ['unknown', ['Ρώτα το κατάστημα'], ['Ρώτα το κατάστημα τι εισπράττεις']],
  ];

  test.each(cases)('payment labels for %s', (state, summary, titles) => {
    const payment = paymentLabels(
      { state, cash_amount: 18.5, card_amount: 2.5, currency: 'EUR' },
      'el',
      t,
    );
    expect(payment.map(line => line.summary.replace(/\u00a0/g, ' '))).toEqual(
      summary,
    );
    expect(payment.map(line => line.title)).toEqual(titles);
  });

  test('adds the driver tip after the payment only when there is one', () => {
    const paid = { state: 'paid_online', cash_amount: 0, card_amount: 0, currency: 'EUR' } as const;
    const withTip = paymentLabels({ ...paid, tip_amount: 1.5 }, 'el', t);
    expect(withTip.map(line => line.summary.replace(/ /g, ' '))).toEqual([
      'Πληρωμένη',
      'Φιλοδώρημα 1,50 €',
    ]);
    expect(withTip.map(line => line.title)).toEqual(['Πληρωμένη', 'Το φιλοδώρημά σου']);
    expect(withTip.map(line => line.kind)).toEqual(['paid', 'tip']);
    const cash = paymentLabels(
      { state: 'cash', cash_amount: 12.7, card_amount: 0, currency: 'EUR', tip_amount: 0.5 },
      'el',
      t,
    );
    expect(cash.map(line => line.kind)).toEqual(['cash', 'tip']);
    for (const tip_amount of [undefined, 0, -1, Number.NaN]) {
      expect(paymentLabels({ ...paid, tip_amount }, 'el', t).map(line => line.kind)).toEqual(['paid']);
    }
  });

  test('uses the order currency and language formatting', () => {
    const payment = {
      state: 'cash',
      cash_amount: 18.5,
      card_amount: 0,
      currency: 'CHF',
    } as const;
    expect(paymentLabels(payment, 'de', translator('de'))[0].summary).toBe(
      'Bar 18,50\u00a0CHF',
    );
  });

  test('shows a platform by its name and never the store’s own channel', () => {
    expect(platformLabel('pos')).toBeNull();
    expect(platformLabel('POS')).toBeNull();
    expect(platformLabel('kiosk')).toBeNull();
    expect(platformLabel(null)).toBeNull();
    expect(platformLabel('box')).toBe('BOX');
    expect(platformLabel('wolt')).toBe('Wolt');
    expect(platformLabel('efood')).toBe('efood');
    expect(platformLabel('Glovo')).toBe('Glovo');
  });

  test('uses local 24-hour time', () => {
    expect(timeLabel(new Date(2026, 10, 26, 0, 3).toISOString())).toBe('00:03');
    expect(timeLabel(new Date(2026, 10, 26, 14, 21).getTime())).toBe('14:21');
    expect(timeLabel(null)).toBeNull();
  });
});

describe('native failures', () => {
  const cases: [string | undefined, MessageKey | null, MessageKey | null][] = [
    ['OFFLINE', 'pair.offline', 'msg.noSignal'],
    // Online but no answer (phone trials 26/11 and 03/12): never "no signal";
    // it says the store did not answer in time.
    ['NO_RESPONSE', 'msg.noResponse', 'msg.noResponse'],
    ['NO_OPEN_SHIFT', 'msg.noShift', 'msg.noShift'],
    ['ON_BREAK', 'msg.onBreak', 'msg.onBreak'],
    ['DUTY_NOT_APPLIED', 'msg.general', 'msg.general'],
    ['LOCATION_PERMISSION_DENIED', 'msg.needPermission', 'msg.needPermission'],
    ['LOCATION_DISABLED', 'msg.locationOff', 'msg.locationOff'],
    ['APP_NOT_VISIBLE', 'msg.general', 'msg.general'],
    ['SERVICE_START_FAILED', 'msg.general', 'msg.general'],
    ['PAIRING_FAILED', 'pair.failed', 'msg.general'],
    ['RATE_LIMITED', 'pair.tooMany', 'msg.general'],
    ['VALIDATION_ERROR', 'pair.failed', 'msg.general'],
    ['ALREADY_PAIRED', 'msg.general', 'msg.general'],
    ['NOT_PAIRED', 'msg.general', 'msg.general'],
    ['STALE_FIX', 'msg.returnLate', 'msg.returnLate'],
    ['OUTSIDE_STORE_ZONE', 'msg.notAtStore', 'msg.notAtStore'],
    ['DISPATCH_DISABLED', 'msg.switchedOff', 'msg.switchedOff'],
    ['MODULE_REQUIRED', 'msg.switchedOff', 'msg.switchedOff'],
    ['DRIVER_DEVICE_REVOKED', null, null],
    ['DRIVER_AUTH_REQUIRED', null, null],
    ['HTTP_401', null, null],
    ['SCAN_CANCELLED', null, null],
    ['SCAN_FAILED', 'pair.scanFailed', 'pair.scanFailed'],
    ['INVALID_PAIRING_CODE', 'pair.scanInvalid', 'pair.scanInvalid'],
    ['ORDER_NOT_FOUND', 'msg.orderGone', 'msg.orderGone'],
    ['ORDER_NOT_YOURS', 'msg.orderGone', 'msg.orderGone'],
    ['ALREADY_DELIVERED', null, null],
    ['ALREADY_RETURNED', 'msg.alreadyReturned', 'msg.alreadyReturned'],
    ['INVALID_RESPONSE', 'msg.general', 'msg.general'],
    ['LOCAL_ERROR', 'msg.general', 'msg.general'],
    ['HTTP_502', 'msg.general', 'msg.general'],
    ['NOT_RECOGNIZED', 'msg.general', 'msg.general'],
    [undefined, 'msg.general', 'msg.general'],
  ];

  test.each(cases)('%s', (code, pairing, elsewhere) => {
    expect(messageForCode(code, true)).toBe(pairing);
    expect(messageForCode(code, false)).toBe(elsewhere);
  });
});

describe('languages', () => {
  test.each(Object.entries(dictionaries))(
    '%s has all non-empty messages and placeholders',
    (_lang, messages) => {
      const keys = Object.keys(dictionaries.el) as MessageKey[];
      expect(Object.keys(messages).sort()).toEqual(keys.slice().sort());
      for (const key of keys) {
        expect(messages[key].trim()).not.toBe('');
        expect(messages[key].match(/\{\w+\}/g)?.sort()).toEqual(
          dictionaries.el[key].match(/\{\w+\}/g)?.sort(),
        );
      }
    },
  );

  test('uses the language part of the phone locale and falls back to Greek', () => {
    expect(languageFor('el_GR')).toBe('el');
    expect(languageFor('de-CH')).toBe('de');
    expect(languageFor('sq-AL')).toBe('sq');
    expect(languageFor('en_GB')).toBe('en');
    expect(languageFor('pt-BR')).toBe('el');
    expect(languageFor(null)).toBe('el');
  });
});

describe('an order that is no longer his', () => {
  const t = translator('el');

  test('names the order when its number is known', () => {
    expect(noticeText(t, orderGone('47'))).toBe(
      'Η παραγγελία #47 δεν είναι πια δική σου. Ρώτα το κατάστημα.',
    );
  });

  test('never shows a placeholder number when the order has left the list', () => {
    const text = noticeText(t, orderGone(null));
    expect(text).toBe(
      'Μια παραγγελία δεν είναι πια δική σου. Ρώτα το κατάστημα.',
    );
    expect(text).not.toContain('#');
  });
});

describe('refused pickups', () => {
  test.each([
    ['ALREADY_ASSIGNED', 'Την έχει άλλος διανομέας.'],
    ['ORDER_CANCELLED', 'Ακυρώθηκε.'],
    ['SHIFT_CLOSED', 'Έκλεισε η βάρδιά σου.'],
    ['NO_OPEN_SHIFT', 'Δεν έχεις ανοιχτή βάρδια.'],
    ['OFF_DUTY', 'Είσαι εκτός υπηρεσίας.'],
    ['ON_BREAK', 'Είσαι σε διάλειμμα.'],
    ['ORDER_NOT_AVAILABLE', 'Η παραγγελία δεν είναι διαθέσιμη.'],
    ['toString', ''],
    [null, ''],
  ])('adds plain wording for %s when the reason is known', (code, reason) => {
    const message = dispatchNoticeText(translator('el'), {
      id: 'pickup', kind: 'pickup_refused', number: '28', reason_code: code,
    });
    expect(message).toBe([
      'Η #28 δεν γράφτηκε επάνω σου. Ρώτα το κατάστημα πριν φύγεις.',
      reason,
    ].filter(Boolean).join(' '));
  });
});
