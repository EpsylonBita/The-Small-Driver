import React from 'react';
import * as ReactNative from 'react-native';
import {
  AccessibilityInfo,
  Animated,
  BackHandler,
  DeviceEventEmitter,
  I18nManager,
  Modal,
  NativeModules,
  PermissionsAndroid,
  StyleSheet,
  Text,
  TextInput,
  Vibration,
} from 'react-native';
import {
  act,
  create,
  type ReactTestInstance,
  type ReactTestRenderer,
} from 'react-test-renderer';
import App from '../App';
import type {
  DriverOffer,
  DriverOrder,
  DriverState,
  OrdersSnapshot,
} from '../src/driver/types';
import { palettes } from '../src/ui/theme';

jest.mock(
  'react-native-safe-area-context',
  () => jest.requireActual('react-native-safe-area-context/jest/mock').default,
);

jest.mock('react-native', () => {
  const reactNative = jest.requireActual('react-native');
  reactNative.NativeModules.TheSmallDriver = {
    addListener: jest.fn(),
    removeListeners: jest.fn(),
    getState: jest.fn(),
    getThemePreference: jest.fn(),
    setThemePreference: jest.fn(),
    getLanguagePreference: jest.fn(),
    setLanguagePreference: jest.fn(),
    getOrders: jest.fn(),
    consumePendingPairingCode: jest.fn(),
    scanPairingCode: jest.fn(),
    pair: jest.fn(),
    markAccepted: jest.fn(),
    acceptOffers: jest.fn(),
    declineOffers: jest.fn(),
    pickUpOffers: jest.fn(),
    dismissDispatchNotice: jest.fn(),
    dismissTakenBack: jest.fn(),
    dismissOrderAlertWindow: jest.fn(),
    claimFullScreenPrompt: jest.fn(),
    openFullScreenSettings: jest.fn(),
    claimOverAppsPrompt: jest.fn(),
    openOverAppsSettings: jest.fn(),
    goOnDuty: jest.fn(),
    goOffDuty: jest.fn(),
    startBreak: jest.fn(),
    markDelivered: jest.fn(),
    markReturned: jest.fn(),
    manualReturn: jest.fn(),
  };
  return reactNative;
});

const native = NativeModules.TheSmallDriver;
const off: DriverState = {
  paired: true,
  driver: { first_name: 'Νίκος', last_name: 'Π.' },
  store: { name: 'Το Μικρό Παρίσι', has_coordinates: true },
  terminal: { name: 'Ταμείο' },
  duty_status: 'off_duty',
  availability: 'unknown',
  availability_since: null,
  uncertainty_reason: null,
  shift_open: false,
  service_running: false,
  service_wanted: false,
  location_permission: 'granted',
  location_enabled: true,
  connection: 'online',
  pending_events: 0,
  blocked_reason: 'no_open_shift',
  last_refusal: null,
  mode: null,
  orders_revision: 'closed',
  orders_count: 0,
  orders_to_deliver: 0,
  handin: null,
  unpaired_by_store: false,
};

const delivering: DriverState = {
  ...off,
  duty_status: 'on_duty',
  availability: 'away',
  availability_since: '2026-11-26T14:05:00.000Z',
  shift_open: true,
  service_running: true,
  service_wanted: true,
  blocked_reason: null,
  orders_revision: '07f506b8ce95c0ee',
  orders_count: 2,
  orders_to_deliver: 2,
};

const cashOrder: DriverOrder = {
  id: 'test-order-a',
  number: '47',
  assigned_at: '2026-11-26T14:05:00.000Z',
  delivered_at: null,
  delivered_pending: false,
  return_state: null,
  returned_at: null,
  return_pending: false,
  platform: null,
  address: {
    street: 'Κηφισίας 124',
    city: 'Μαρούσι',
    postal_code: '151 25',
    floor: '2ος',
    ringer: 'Ιωάννου',
    notes: 'Το κουδούνι δεν δουλεύει.',
    latitude: 38.05,
    longitude: 23.8,
  },
  address_missing: false,
  notes: null,
  customer: { name: 'Μαρία Ι.', phone: '6940000000' },
  items: [
    {
      name: 'Κρέπα σοκολάτα',
      quantity: 2,
      notes: null,
      modifiers: [
        { text: 'μπανάνα', quantity: 1, without: false, little: false },
      ],
      children: [],
    },
  ],
  payment: {
    state: 'cash',
    cash_amount: 18.5,
    card_amount: 0,
    currency: 'EUR',
  },
};

const prepaidOrder: DriverOrder = {
  ...cashOrder,
  id: 'test-order-b',
  number: '48',
  platform: 'Wolt',
  address: { ...cashOrder.address, street: 'Πίνδου 9' },
  payment: {
    state: 'paid_online',
    cash_amount: 0,
    card_amount: 0,
    currency: 'EUR',
  },
};

const orders: OrdersSnapshot = {
  status: 'loaded',
  loaded_at_ms: Date.parse('2026-11-26T14:21:07.000Z'),
  revision: delivering.orders_revision,
  shift_open: true,
  hidden_platform_orders: 0,
  orders: [cashOrder, prepaidOrder],
};

let app: ReactTestRenderer;

beforeEach(() => {
  for (const mock of Object.values(native)) {
    if (jest.isMockFunction(mock)) {
      mock.mockReset();
    }
  }
  delete native.initialLanguage;
  jest.spyOn(I18nManager, 'getConstants').mockReturnValue({
    isRTL: false,
    doLeftAndRightSwapInRTL: true,
    localeIdentifier: 'el_GR',
  });
  jest.spyOn(ReactNative, 'useColorScheme').mockReturnValue('light');
  jest.spyOn(Vibration, 'vibrate').mockReset().mockImplementation(() => {});
  native.getThemePreference.mockResolvedValue(null);
  native.setThemePreference.mockResolvedValue(undefined);
  native.getLanguagePreference.mockResolvedValue(null);
  native.setLanguagePreference.mockResolvedValue(undefined);
  native.consumePendingPairingCode.mockResolvedValue(null);
  native.getOrders.mockResolvedValue(orders);
});

afterEach(async () => {
  if (app) {
    await act(async () => app.unmount());
  }
  jest.restoreAllMocks();
  jest.useRealTimers();
});

async function render(state: DriverState) {
  native.getState.mockResolvedValue(state);
  await act(async () => {
    app = create(<App />);
  });
}

function textContent(node: ReactTestInstance): string {
  return node.children
    .map(child => (typeof child === 'string' ? child : textContent(child)))
    .join('');
}

function textIs(label: string) {
  return (node: ReactTestInstance) =>
    node.type === Text && textContent(node).replace(/\u00a0/g, ' ') === label;
}

function shows(label: string) {
  return app.root.findAll(textIs(label)).length > 0;
}

function control(label: string, role = 'button') {
  return app.root.findAll(candidate => {
    const { accessibilityLabel, accessibilityRole, onPress } = candidate.props;
    return (
      accessibilityRole === role &&
      typeof onPress === 'function' &&
      (accessibilityLabel === label ||
        accessibilityLabel?.startsWith(label + ', '))
    );
  })[0];
}

function button(label: string) {
  const node = control(label);
  if (!node) {
    throw new Error('Expected button was missing');
  }
  return node;
}

async function press(label: string) {
  await act(async () => button(label).props.onPress());
}

const offered: DriverOffer = {
  ...cashOrder, id: 'offer-28', number: '28', stage: 'offered',
  accept_pending: false, pickup_pending: false,
};
const secondOffer: DriverOffer = {
  ...offered, id: 'offer-29', number: '29',
  address: { ...offered.address, street: 'Πίνδου 9' },
};

const dispatchSnapshot: OrdersSnapshot = { ...orders, orders: [], offers: [offered] };

test('rings for ready offers on duty and accepts all without showing payment', async () => {
  native.getOrders.mockResolvedValue({ ...dispatchSnapshot, offers: [offered, secondOffer] });
  native.acceptOffers.mockResolvedValue({
    ...dispatchSnapshot, offers: [{ ...offered, stage: 'accepted', accept_pending: true }],
  });
  await render({ ...delivering, ringing_count: 2, mode: 'auto' });
  expect(shows('Έτοιμες στο κατάστημα')).toBe(true);
  expect(shows('2 παραγγελίες για σένα')).toBe(true);
  expect(shows('#28 · Όροφος: 2ος')).toBe(true);
  expect(shows('Μετρητά 18,50 €')).toBe(false);
  await press('Αποδοχή');
  expect(native.acceptOffers).toHaveBeenCalledWith([offered.id, secondOffer.id]);
  expect(native.markAccepted).not.toHaveBeenCalled();
  expect(shows('Πάρε την από τον πάγκο')).toBe(true);
  expect(shows('#28 · 2 τεμάχια')).toBe(true);
  expect(shows('Η «Αποδοχή» της #28 δεν έφτασε ακόμα στο κατάστημα. Θα σταλεί μόλις βρεις σήμα.')).toBe(false);
});

test('a break stops an offer and an assigned order takes priority', async () => {
  native.getOrders.mockResolvedValue({
    ...dispatchSnapshot, orders: [{ ...prepaidOrder, awaiting_acceptance: true }],
  });
  native.markAccepted.mockResolvedValue(dispatchSnapshot);
  await render({ ...delivering, ringing_count: 1 });
  expect(shows('Νέα παραγγελία')).toBe(true);
  expect(shows('Μία παραγγελία για σένα')).toBe(false);
  await press('Αποδοχή');
  expect(native.markAccepted).toHaveBeenCalledWith([prepaidOrder.id]);
  expect(shows('Μία παραγγελία για σένα')).toBe(true);
  await act(async () => DeviceEventEmitter.emit('driverStateChanged', {
    ...delivering, ringing_count: 0, duty_status: 'on_break',
  }));
  expect(shows('Μία παραγγελία για σένα')).toBe(false);
  expect(shows('Διάλειμμα')).toBe(true);
});

test.each([
  { pending: [offered], choice: null, ids: [offered.id], counter: false },
  { pending: [offered, secondOffer], choice: '#29 · Πίνδου 9, Μαρούσι', ids: [secondOffer.id], counter: false },
  { pending: [offered, secondOffer], choice: 'Καμία', ids: [offered.id, secondOffer.id], counter: true },
])('declines the chosen offers without a reason ($choice)', async ({ pending, choice, ids, counter }) => {
  native.getOrders.mockResolvedValue({
    ...dispatchSnapshot,
    offers: pending.map(offer => ({ ...offer, stage: counter ? 'accepted' : 'offered' })),
  });
  native.declineOffers.mockResolvedValue({
    ...dispatchSnapshot, offers: [], pending_declines: [{ id: offered.id, number: offered.number }],
  });
  await render({
    ...delivering,
    ringing_count: counter ? 0 : pending.length,
    connection: 'offline',
    accepts_waiting: true,
  });
  await press('Δεν μπορώ');
  if (choice) {
    expect(native.declineOffers).not.toHaveBeenCalled();
    await press(choice);
  }
  expect(native.declineOffers).toHaveBeenCalledWith(ids);
  expect(native.markReturned).not.toHaveBeenCalled();
  expect(shows('Η επιλογή για την #28 θα σταλεί μόλις βρεις σήμα.')).toBe(true);
});

test('offer acceptance and decline notices appear only while an upload is waiting', async () => {
  native.getOrders.mockResolvedValue({
    ...dispatchSnapshot,
    offers: [{ ...offered, stage: 'accepted', accept_pending: true }],
    pending_declines: [{ id: secondOffer.id, number: secondOffer.number }],
  });
  const state = { ...delivering, ringing_count: 0, accepts_waiting: false };
  const acceptNotice = 'Η «Αποδοχή» της #28 δεν έφτασε ακόμα στο κατάστημα. Θα σταλεί μόλις βρεις σήμα.';
  const declineNotice = 'Η επιλογή για την #29 θα σταλεί μόλις βρεις σήμα.';
  await render(state);
  expect(shows(acceptNotice)).toBe(false);
  expect(shows(declineNotice)).toBe(false);

  await act(async () => DeviceEventEmitter.emit('driverStateChanged', { ...state, accepts_waiting: true }));
  expect(shows(acceptNotice)).toBe(true);
  expect(shows(declineNotice)).toBe(true);

  await act(async () => DeviceEventEmitter.emit('driverStateChanged', state));
  expect(shows(acceptNotice)).toBe(false);
  expect(shows(declineNotice)).toBe(false);
});

test('keeps an offline pickup available with map, call and contents until the assignment arrives', async () => {
  const picked = { ...offered, stage: 'picked_up' as const, pickup_pending: true };
  native.getOrders.mockResolvedValue({
    ...dispatchSnapshot, offers: [{ ...offered, stage: 'accepted' }],
  });
  native.pickUpOffers.mockResolvedValue({ ...dispatchSnapshot, offers: [picked] });
  await render({ ...delivering, ringing_count: 0, connection: 'offline' });
  expect(shows('Το ποσό που εισπράττεις φαίνεται μόλις πατήσεις «Παρέλαβα».')).toBe(true);
  await press('Παρέλαβα');
  expect(native.pickUpOffers).toHaveBeenCalledWith([offered.id]);
  expect(shows('Το ταμείο τη γράφει επάνω σου…')).toBe(true);
  expect(button('Κηφισίας 124, Μαρούσι').props.onLongPress).toBeUndefined();

  await act(async () => app.unmount());
  native.getOrders.mockResolvedValue({ ...dispatchSnapshot, offers: [picked] });
  await render({ ...delivering, ringing_count: 0, connection: 'offline', service_wanted: false });
  await press('Κηφισίας 124, Μαρούσι');
  expect(button('Χάρτες')).toBeDefined();
  expect(button('Κλήση')).toBeDefined();
  expect(shows('Τι έχει μέσα')).toBe(true);
  expect(control('Παραδόθηκε')).toBeUndefined();
  expect(control('Επιστροφή')).toBeUndefined();
  expect(shows('Παίρνεις μετρητά')).toBe(false);

  native.getOrders.mockResolvedValue({
    ...dispatchSnapshot, offers: [], orders: [{ ...cashOrder, id: picked.id, number: picked.number }],
  });
  await act(async () => DeviceEventEmitter.emit('driverStateChanged', {
    ...delivering, ringing_count: 0, orders_revision: 'assigned-pickup',
  }));
  expect(shows('Παίρνεις μετρητά')).toBe(true);
  expect(button('Παραδόθηκε')).toBeDefined();
  expect(button('Επιστροφή')).toBeDefined();
  expect(shows('Η #28 δόθηκε αλλού.')).toBe(false);
  expect(native.markAccepted).not.toHaveBeenCalled();
});

test('shows dismissible dispatch notices during a shift and after it closes', async () => {
  const dispatch_notices: NonNullable<DriverState['dispatch_notices']> = [
    { id: 'gone', kind: 'offer_gone', number: '28', reason_code: null },
    { id: 'refused', kind: 'pickup_refused', number: '29', reason_code: 'SHIFT_CLOSED' },
  ];
  native.dismissDispatchNotice.mockResolvedValue(off);
  await render({ ...off, dispatch_notices });
  expect(shows('Η #28 δόθηκε αλλού.')).toBe(true);
  expect(shows('Η #29 δεν γράφτηκε επάνω σου. Ρώτα το κατάστημα πριν φύγεις. Έκλεισε η βάρδιά σου.')).toBe(true);
  await press('Εντάξει');
  expect(native.dismissDispatchNotice).toHaveBeenCalledWith('gone');
});

function mockPhoneLanguage(localeIdentifier: string) {
  jest.mocked(I18nManager.getConstants).mockReturnValue({
    ...I18nManager.getConstants(),
    localeIdentifier,
  });
}

test('the globe opens the language sheet and marks the current language', async () => {
  mockPhoneLanguage('en_GB');
  await render(off);
  expect(app.root.findAllByType(Modal)).toHaveLength(0);
  await press('Language');
  expect(shows('Language')).toBe(true);
  for (const label of ['Ελληνικά', 'English', 'Deutsch', 'Français', 'Italiano', 'Shqip']) {
    expect(control(label, 'radio').props.accessibilityState.checked).toBe(label === 'English');
  }
}, 20_000);

test('choosing Greek on an English phone updates the duty screen and native locale', async () => {
  mockPhoneLanguage('en-GB');
  await render(off);
  expect(shows('Off duty')).toBe(true);
  await press('Language');
  await act(async () => control('Ελληνικά', 'radio').props.onPress());
  expect(native.setLanguagePreference).toHaveBeenCalledWith('el');
  expect(app.root.findAllByType(Modal)).toHaveLength(0);
  expect(shows('Εκτός')).toBe(true);
  await press('Γλώσσα');
  expect(control('Ελληνικά', 'radio').props.accessibilityState.checked).toBe(true);
});

test('the backdrop and Android Back dismiss the language sheet without a change', async () => {
  mockPhoneLanguage('en_GB');
  await render(off);
  await press('Language');
  const backdrop = app.root.findAllByProps({ testID: 'language-sheet-backdrop' })[0];
  await act(async () => backdrop.props.onPress());
  expect(app.root.findAllByType(Modal)).toHaveLength(0);
  await press('Language');
  await act(async () => app.root.findByType(Modal).props.onRequestClose());
  expect(app.root.findAllByType(Modal)).toHaveLength(0);
  expect(shows('Off duty')).toBe(true);
  expect(native.setLanguagePreference).not.toHaveBeenCalled();
});

test.each([
  ['de_DE', 'Sprache', 'Außer Dienst'],
  ['ja_JP', 'Γλώσσα', 'Εκτός'],
])('uses the correct first-run language for %s', async (phone, label, status) => {
  mockPhoneLanguage(phone);
  await render(off);
  expect(button(label)).toBeDefined();
  expect(shows(status)).toBe(true);
  expect(native.setLanguagePreference).not.toHaveBeenCalled();
});

test('uses the native startup language before the async preference is available', async () => {
  mockPhoneLanguage('en_GB');
  native.initialLanguage = 'fr';
  native.getLanguagePreference.mockReturnValue(new Promise(() => {}));
  await render(off);
  expect(button('Langue')).toBeDefined();
  expect(shows('Pas en service')).toBe(true);
});

test('the pairing globe changes language and keeps the entered code', async () => {
  mockPhoneLanguage('en_GB');
  await render({ ...off, paired: false, blocked_reason: 'not_paired' });
  const codeInput = () => app.root.findAllByType(TextInput)[0];
  await act(async () => codeInput().props.onChangeText('ABCD2345'));
  await press('Language');
  await act(async () => control('Deutsch', 'radio').props.onPress());
  expect(shows('Mit dem Laden verbinden')).toBe(true);
  expect(codeInput().props.value).toBe('ABCD-2345');
});

test('renders the pairing form and fills it with scanned and pending codes', async () => {
  native.scanPairingCode.mockResolvedValue('abcd2345');
  native.pair.mockResolvedValue(off);
  native.consumePendingPairingCode.mockResolvedValueOnce('pqrs6789');
  const unpaired: DriverState = {
    ...off,
    paired: false,
    blocked_reason: 'not_paired',
    unpaired_by_store: true,
    connection: 'offline',
    driver: null,
    store: null,
    terminal: null,
  };
  await render(unpaired);
  expect(shows('Σύνδεση με το κατάστημα')).toBe(true);
  expect(shows('Το κατάστημα αποσύνδεσε αυτό το κινητό.')).toBe(true);
  expect(
    shows(
      'Δεν έχεις σήμα. Το «Ξεκινάω» χρειάζεται σήμα. Τα υπόλοιπα θα σταλούν μόλις βρεις.',
    ),
  ).toBe(false);

  const input = (label: string) =>
    app.root
      .findAllByType(TextInput)
      .find(node => node.props.accessibilityLabel === label);
  expect(input('Κωδικός από το ταμείο')?.props.value).toBe('PQRS-6789');
  native.consumePendingPairingCode.mockResolvedValueOnce('kjmn4567');
  await act(async () =>
    DeviceEventEmitter.emit('driverStateChanged', unpaired),
  );
  expect(input('Κωδικός από το ταμείο')?.props.value).toBe('KJMN-4567');

  await press('Σκανάρισμα QR');
  expect(input('Κωδικός από το ταμείο')?.props.value).toBe('ABCD-2345');
  const pin = input('Το PIN σου');
  expect(pin?.props.secureTextEntry).toBe(true);
  await act(async () => pin?.props.onChangeText('1a23456'));
  await press('Σύνδεση');
  expect(native.pair).toHaveBeenCalledWith('ABCD-2345', '123456');
});

test('renders off duty with start and disconnect actions', async () => {
  await render(off);
  expect(shows('Εκτός')).toBe(true);
  expect(shows('Το Μικρό Παρίσι')).toBe(true);
  expect(shows('Νίκος Π.')).toBe(true);
  expect(button('Ξεκινάω')).toBeDefined();
  expect(button('Αποσύνδεση του κινητού')).toBeDefined();
  expect(shows('Οι παραγγελίες μου')).toBe(false);
});

function themeSwitch() {
  return control('Σκοτεινό θέμα', 'switch')!;
}

function statusBar() {
  const { backgroundColor, barStyle } = app.root.findByType(ReactNative.StatusBar).props;
  return { backgroundColor, barStyle };
}

function dutyWordColor() {
  return StyleSheet.flatten(app.root.findAll(textIs('Εκτός'))[0].props.style).color;
}

test('switch toggles the theme, exposes its role and state, and saves each choice', async () => {
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
  await render(off);
  expect(themeSwitch().props.accessibilityRole).toBe('switch');
  expect(themeSwitch().props.accessibilityState).toEqual({ checked: false });

  await act(async () => themeSwitch().props.onPress());
  expect(themeSwitch().props.accessibilityState).toEqual({ checked: true });
  expect(dutyWordColor()).toBe(palettes.dark.ink);
  expect(statusBar()).toEqual({ backgroundColor: palettes.dark.canvas, barStyle: 'light-content' });
  expect(native.setThemePreference).toHaveBeenNthCalledWith(1, 'dark');

  await act(async () => themeSwitch().props.onPress());
  expect(themeSwitch().props.accessibilityState).toEqual({ checked: false });
  expect(dutyWordColor()).toBe(palettes.light.ink);
  expect(statusBar()).toEqual({ backgroundColor: palettes.light.canvas, barStyle: 'dark-content' });
  expect(native.setThemePreference).toHaveBeenNthCalledWith(2, 'light');
  expect(native.setThemePreference).toHaveBeenCalledTimes(2);
});

test('gives one haptic tick per switch press', async () => {
  await render(off);
  expect(Vibration.vibrate).not.toHaveBeenCalled();

  await act(async () => themeSwitch().props.onPress());
  expect(Vibration.vibrate).toHaveBeenCalledTimes(1);
  expect(Vibration.vibrate).toHaveBeenNthCalledWith(1, 10);

  await act(async () => themeSwitch().props.onPress());
  expect(Vibration.vibrate).toHaveBeenCalledTimes(2);
  expect(Vibration.vibrate).toHaveBeenNthCalledWith(2, 10);
});

test('follows changes to the phone theme while there is no saved choice', async () => {
  await render(off);
  expect(themeSwitch().props.accessibilityState).toEqual({ checked: false });

  jest.mocked(ReactNative.useColorScheme).mockReturnValue('dark');
  await act(async () => app.update(<App />));
  expect(themeSwitch().props.accessibilityState).toEqual({ checked: true });
  expect(dutyWordColor()).toBe(palettes.dark.ink);
  expect(native.setThemePreference).not.toHaveBeenCalled();
  expect(Vibration.vibrate).not.toHaveBeenCalled();
});

test('renders and toggles immediately with reduced motion enabled', async () => {
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
  const timing = jest.spyOn(Animated, 'timing');
  await render(off);
  expect(themeSwitch().props.accessibilityState).toEqual({ checked: false });

  await act(async () => themeSwitch().props.onPress());
  expect(themeSwitch().props.accessibilityState).toEqual({ checked: true });
  expect(dutyWordColor()).toBe(palettes.dark.ink);
  expect(native.setThemePreference).toHaveBeenCalledWith('dark');
  expect(timing).not.toHaveBeenCalled();
});

test('has a 76 by 48 switch target and removes the standalone moon glyph', async () => {
  await render(off);
  expect(shows('\u263D')).toBe(false);
  expect(StyleSheet.flatten(themeSwitch().props.style)).toMatchObject({
    width: 76,
    height: 48,
  });
});

test('renders immediately with the phone scheme then applies the stored light preference', async () => {
  jest.mocked(ReactNative.useColorScheme).mockReturnValue('dark');
  let finishRead!: (scheme: 'light') => void;
  native.getThemePreference.mockReturnValue(new Promise(resolve => {
    finishRead = resolve;
  }));
  await render(off);
  expect(themeSwitch().props.accessibilityState).toEqual({ checked: true });

  await act(async () => finishRead('light'));
  expect(themeSwitch().props.accessibilityState).toEqual({ checked: false });
  expect(dutyWordColor()).toBe(palettes.light.ink);
  expect(native.setThemePreference).not.toHaveBeenCalled();
});

test('renders delivering with the two assigned orders', async () => {
  await render(delivering);
  expect(shows('Σε διανομή')).toBe(true);
  expect(shows('Το κατάστημα βλέπει πού είσαι')).toBe(true);
  expect(shows('2 για παράδοση')).toBe(true);
  expect(button('Κηφισίας 124, Μαρούσι')).toBeDefined();
  expect(shows('Μετρητά 18,50 €')).toBe(true);
  expect(button('Πίνδου 9, Μαρούσι')).toBeDefined();
  expect(shows('#48 · Wolt')).toBe(true);
  expect(shows('Πληρωμένη')).toBe(true);
});

// Founder 17/12/2026: no «Επέστρεψα». The phone sees him back at the store by itself,
// and when its location fails the till marks him «στο κατάστημα».
const noLocation: DriverState = { ...delivering, location_enabled: false };

test.each([
  ['delivering', delivering],
  ['no location', noLocation],
  ['delivering, nothing left', { ...delivering, orders_count: 0, orders_to_deliver: 0 }],
  ['no location, nothing left', { ...noLocation, orders_count: 0, orders_to_deliver: 0 }],
] as const)('never shows «Επέστρεψα» (%s)', async (_, state) => {
  native.getOrders.mockResolvedValue(state.orders_to_deliver ? orders : { ...orders, orders: [] });
  await render(state);
  expect(control('Επέστρεψα')).toBeUndefined();
  expect(button('Παύση')).toBeDefined();
  expect(button('Ιστορικό')).toBeDefined();
  expect(control('Σταματάω')).toBeUndefined();
  expect(native.manualReturn).not.toHaveBeenCalled();
});

// Founder 03/12/2026: Return shows red and Delivered green, as outline and as light behind.
test('order buttons carry their state colours as outline and glow', async () => {
  await render(delivering);
  await press('Κηφισίας 124, Μαρούσι');
  const look = (label: string) =>
    StyleSheet.flatten(button(label).props.style({ pressed: false }));
  expect(look('Επιστροφή')).toEqual(
    expect.objectContaining({ borderWidth: 2, borderColor: '#e11d48' }),
  );
  expect(look('Παραδόθηκε')).toEqual(
    expect.objectContaining({ borderWidth: 2, borderColor: '#15803d' }),
  );
});

test('renders the order details and marks it delivered by id', async () => {
  let finishDelivery!: (snapshot: OrdersSnapshot) => void;
  native.markDelivered.mockReturnValue(
    new Promise<OrdersSnapshot>(resolve => {
      finishDelivery = resolve;
    }),
  );
  await render(delivering);
  await press('Κηφισίας 124, Μαρούσι');
  expect(shows('Κηφισίας 124')).toBe(true);
  expect(shows('18,50 €')).toBe(true);
  expect(button('Χάρτες')).toBeDefined();
  expect(button('Κλήση')).toBeDefined();
  await press('Παραδόθηκε');
  expect(native.markDelivered).toHaveBeenCalledWith(cashOrder.id);
  expect(button('Παραδόθηκε').props.accessibilityState).toEqual({
    busy: true,
    disabled: true,
  });

  await act(async () =>
    finishDelivery({
      ...orders,
      orders: [{ ...cashOrder, delivered_pending: true }, prepaidOrder],
    }),
  );
  expect(shows('Κηφισίας 124')).toBe(false);
  expect(shows('1 για παράδοση')).toBe(true);
  // Founder 17/12/2026: the delivered order leaves the main list for «Ιστορικό».
  const deliveredLine = () =>
    app.root.findAll(
      node =>
        node.type === Text && /^Παραδόθηκε \d\d:\d\d$/.test(textContent(node)),
    ).length;
  expect(control(cashAddress)).toBeUndefined();
  expect(deliveredLine()).toBe(0);
  await press('Ιστορικό');
  expect(button(cashAddress)).toBeDefined();
  expect(deliveredLine()).toBeGreaterThan(0);
  expect(control('Πίνδου 9, Μαρούσι')).toBeUndefined();
});

/** Presses a row like a finger: down, held past the long-press delay, then lifted. Needs fake timers. */
async function holdAndLift(label: string, role = 'button') {
  const row = control(label, role);
  const host = row.findAll(
    node => typeof node.type === 'string' && typeof node.props.onResponderGrant === 'function',
  )[0];
  const touch = { pageX: 20, pageY: 20, locationX: 20, locationY: 20, timestamp: 0, touches: [], changedTouches: [] };
  const event = { currentTarget: { measure: jest.fn() }, target: null, nativeEvent: touch, persist: () => {} };
  await act(async () => { host.props.onResponderGrant(event); });
  await act(async () => { jest.advanceTimersByTime(600); });
  await act(async () => { host.props.onResponderRelease(event); });
}

// Founder 06/12/2026: no extra button. A long press starts ticking, the driver ticks the
// orders handed over and presses «Παραδόθηκαν» once.
test('a long press ticks orders and «Παραδόθηκαν» marks each ticked order delivered', async () => {
  jest.useFakeTimers();
  let current = orders;
  native.markDelivered.mockImplementation(async (id: string) => {
    current = {
      ...current,
      orders: current.orders.map(order =>
        order.id === id ? { ...order, delivered_pending: true } : order,
      ),
    };
    return current;
  });
  await render(delivering);
  expect(shows('2 για παράδοση')).toBe(true);
  // Lifting the finger after the long press must not untick the order it just ticked.
  await holdAndLift('Κηφισίας 124, Μαρούσι');
  expect(Vibration.vibrate).toHaveBeenCalled();
  expect(shows('Επιλέχθηκε 1')).toBe(true);
  expect(shows('Κηφισίας 124')).toBe(false);
  expect(control('Κηφισίας 124, Μαρούσι', 'checkbox').props.accessibilityState).toEqual({
    checked: true,
  });
  expect(control('Πίνδου 9, Μαρούσι', 'checkbox').props.accessibilityState).toEqual({
    checked: false,
  });
  expect(control('Παραδόθηκε')).toBeDefined();
  // While ticking, a tap ticks the order instead of opening it; a second long press ticks too.
  await act(async () => control('Πίνδου 9, Μαρούσι', 'checkbox').props.onPress());
  expect(shows('Επιλέχθηκαν 2')).toBe(true);
  await holdAndLift('Πίνδου 9, Μαρούσι', 'checkbox');
  expect(shows('Επιλέχθηκε 1')).toBe(true);
  await holdAndLift('Πίνδου 9, Μαρούσι', 'checkbox');
  expect(shows('Επιλέχθηκαν 2')).toBe(true);
  expect(shows('Κηφισίας 124')).toBe(false);
  expect(app.root.findAll(node => node.props.testID === 'tick-on' && typeof node.type === 'string')).toHaveLength(2);
  await press('Παραδόθηκαν · 2');
  await act(async () => {
    for (let i = 0; i < 10; i++) {
      await Promise.resolve();
    }
  });
  expect(native.markDelivered).toHaveBeenCalledTimes(2);
  expect(native.markDelivered).toHaveBeenNthCalledWith(1, cashOrder.id);
  expect(native.markDelivered).toHaveBeenNthCalledWith(2, prepaidOrder.id);
  expect(control('Παραδόθηκαν · 2')).toBeUndefined();
  // Both moved to «Ιστορικό»: nothing is left to deliver on the main screen.
  expect(shows('Οι παραγγελίες μου')).toBe(false);
  await press('Ιστορικό');
  expect(shows('Παραδόθηκαν')).toBe(true);
  expect(button('Κηφισίας 124, Μαρούσι')).toBeDefined();
  expect(button('Πίνδου 9, Μαρούσι')).toBeDefined();
});

test('only orders still to deliver can be ticked, and Back, «Άκυρο» or the last untick leave ticking', async () => {
  const delivered = {
    ...prepaidOrder,
    id: 'test-order-c',
    number: '49',
    address: { ...cashOrder.address, street: 'Αθηνάς 3' },
    delivered_pending: true,
  };
  const waiting = {
    ...cashOrder,
    id: 'test-order-d',
    number: '50',
    address: { ...cashOrder.address, street: 'Σταδίου 5' },
    accepted_at: null,
    awaiting_acceptance: true,
    accept_pending: false,
  };
  native.getOrders.mockResolvedValue({
    ...orders,
    orders: [cashOrder, prepaidOrder, delivered, waiting],
  });
  const backHandler = jest.spyOn(BackHandler, 'addEventListener');
  await render(delivering);
  // A delivered order is not on the main screen at all; it sits in «Ιστορικό».
  expect(control('Αθηνάς 3, Μαρούσι')).toBeUndefined();
  // As on the order screen, an order still waiting for acceptance can be marked delivered.
  expect(typeof button('Σταδίου 5, Μαρούσι').props.onLongPress).toBe('function');

  await act(async () => button('Κηφισίας 124, Μαρούσι').props.onLongPress());
  expect(shows('Επιλέχθηκε 1')).toBe(true);
  expect(control('Σταδίου 5, Μαρούσι', 'checkbox').props.accessibilityState).toEqual({
    checked: false,
  });
  await act(async () => { backHandler.mock.lastCall?.[1](); });
  expect(shows('Επιλέχθηκε 1')).toBe(false);
  // The heading counts every order still to deliver again, the one waiting for acceptance too.
  expect(shows('3 για παράδοση')).toBe(true);

  await act(async () => button('Κηφισίας 124, Μαρούσι').props.onLongPress());
  await press('Άκυρο');
  expect(shows('Επιλέχθηκε 1')).toBe(false);

  await act(async () => button('Κηφισίας 124, Μαρούσι').props.onLongPress());
  await act(async () => control('Κηφισίας 124, Μαρούσι', 'checkbox').props.onPress());
  expect(shows('Επιλέχθηκε 1')).toBe(false);
  expect(control('Παραδόθηκε')).toBeUndefined();
  // Out of ticking, a tap opens the order again.
  await press('Κηφισίας 124, Μαρούσι');
  expect(shows('Κηφισίας 124')).toBe(true);
  expect(native.markDelivered).not.toHaveBeenCalled();
});

test('closes the order when a new snapshot leaves it out and shows the order number', async () => {
  await render(delivering);
  await press('Κηφισίας 124, Μαρούσι');
  expect(shows('Κηφισίας 124')).toBe(true);

  const changed = {
    ...delivering,
    orders_revision: '5be114f7e92a7b5c',
    orders_count: 1,
    orders_to_deliver: 1,
  };
  native.getOrders.mockResolvedValue({
    ...orders,
    revision: changed.orders_revision,
    orders: [prepaidOrder],
  });
  await act(async () => DeviceEventEmitter.emit('driverStateChanged', changed));
  const message = 'Η παραγγελία #47 δεν είναι πια δική σου. Ρώτα το κατάστημα.';
  expect(shows('Κηφισίας 124')).toBe(false);
  expect(shows(message)).toBe(true);
  expect(shows('Πίνδου 9, Μαρούσι')).toBe(true);
  await press('Εντάξει');
  expect(shows(message)).toBe(false);
});

const cashAddress = 'Κηφισίας 124, Μαρούσι';
const returningLabel = 'Επιστρέφεται στο κατάστημα';
const taken = 'Το κατάστημα πήρε πίσω την #47.';
const slow = 'Η #47 δεν έχει φτάσει ακόμα στο ταμείο. Αν αργεί, πες το στο κατάστημα.';
const refused = 'Το κατάστημα δεν πήρε πίσω την #47. Πες το στο κατάστημα.';
const gone = 'Η παραγγελία #47 δεν είναι πια δική σου. Ρώτα το κατάστημα.';

async function updateOrders(
  list: DriverOrder[],
  state: Partial<DriverState> = {},
  revision = 'updated',
) {
  native.getOrders.mockResolvedValue({ ...orders, orders: list, revision });
  await act(async () => DeviceEventEmitter.emit('driverStateChanged', {
    ...delivering,
    orders_count: list.length,
    orders_revision: revision,
    ...state,
  }));
}

test('return sheet starts with one yellow reason and confirms the new selection', async () => {
  native.markReturned.mockResolvedValue({
    ...orders,
    orders: [{ ...cashOrder, return_pending: true }, prepaidOrder],
  });
  await render(delivering);
  await press(cashAddress);
  expect(button('Παραδόθηκε')).toBeDefined();
  await press('Επιστροφή');
  expect(shows('Επιστροφή της #47')).toBe(true);
  expect(shows('Φεύγει από εσένα αμέσως και γυρίζει στο ταμείο, στις ενεργές παραγγελίες.')).toBe(true);
  expect(shows('Γιατί;')).toBe(true);
  const wrong = () => control('Λάθος ανάθεση', 'radio')!;
  const other = () => control('Άλλος λόγος', 'radio')!;
  expect(wrong().props.accessibilityState.checked).toBe(true);
  expect(other().props.accessibilityState.checked).toBe(false);
  expect(StyleSheet.flatten(wrong().props.style({ pressed: false })).backgroundColor).toBe(palettes.light.yellow);
  await act(async () => other().props.onPress());
  expect(wrong().props.accessibilityState.checked).toBe(false);
  expect(other().props.accessibilityState.checked).toBe(true);
  await press('Επιστροφή στο κατάστημα');
  expect(native.markReturned).toHaveBeenCalledTimes(1);
  expect(native.markReturned).toHaveBeenCalledWith(cashOrder.id, 'other');
  expect(shows('Επιστροφή της #47')).toBe(false);
  expect(shows('Οι παραγγελίες μου')).toBe(true);
  expect(shows(returningLabel)).toBe(true);
});

test('cancel and Android Back close the sheet without returning the order', async () => {
  await render(delivering);
  await press(cashAddress);
  await press('Επιστροφή');
  await act(async () => control('Δεν μπορώ να την πάω', 'radio')!.props.onPress());
  await press('Άκυρο');
  expect(shows('Επιστροφή της #47')).toBe(false);
  expect(shows('Κηφισίας 124')).toBe(true);
  await press('Επιστροφή');
  expect(control('Λάθος ανάθεση', 'radio')?.props.accessibilityState.checked).toBe(true);
  await act(async () => app.root.findByType(Modal).props.onRequestClose());
  expect(shows('Επιστροφή της #47')).toBe(false);
  expect(shows('Κηφισίας 124')).toBe(true);
  expect(native.markReturned).not.toHaveBeenCalled();
});

const unavailableReturns: [string, Partial<DriverOrder>][] = [
  ['delivered', { delivered_at: '2026-11-26T14:18:00.000Z' }],
  ['delivery pending', { delivered_pending: true }],
  ['returning', { return_state: 'returning' }],
  ['return pending', { return_pending: true }],
];

test.each(unavailableReturns)('hides Return on the already open detail when %s', async (_label, changes) => {
  await render(delivering);
  await press(cashAddress);
  expect(button('Επιστροφή')).toBeDefined();
  await updateOrders([{ ...cashOrder, ...changes }, prepaidOrder]);
  expect(shows('Κηφισίας 124')).toBe(true);
  expect(control('Επιστροφή')).toBeUndefined();
  expect(control('Παραδόθηκε')).toBeUndefined();
});

const returningStates: Partial<DriverOrder>[] = [
  { return_state: 'returning' },
  { return_pending: true },
];

test.each(returningStates)('makes a returning row static, muted and excluded from the count (%j)', async changes => {
  native.getOrders.mockResolvedValue({ ...orders, orders: [{ ...cashOrder, ...changes }, prepaidOrder] });
  await render(delivering);
  const address = app.root.findAll(textIs(cashAddress))[0];
  const state = app.root.findAll(textIs(returningLabel))[0];
  expect(StyleSheet.flatten(address.props.style).color).toBe(palettes.light.muted);
  expect(StyleSheet.flatten(state.props.style).color).toBe(palettes.light.attention);
  expect(control(cashAddress)).toBeUndefined();
  expect(shows('1 για παράδοση')).toBe(true);
});

test('settled return shows the dismissible taken-back notice without an order loss notice', async () => {
  native.getOrders.mockResolvedValue({ ...orders, orders: [{ ...cashOrder, return_state: 'returning' }, prepaidOrder] });
  await render(delivering);
  await updateOrders([prepaidOrder]);
  expect(shows(taken)).toBe(true);
  expect(shows(gone)).toBe(false);
  await press('Εντάξει');
  await updateOrders([prepaidOrder]);
  expect(shows(taken)).toBe(false);
});

test('does not replay a stored order refusal as an order loss on restart', async () => {
  native.getOrders.mockResolvedValue({
    ...orders,
    orders: [{ ...cashOrder, return_pending: true }, prepaidOrder],
  });
  await render({ ...delivering, last_refusal: 'ORDER_NOT_YOURS' });
  expect(shows(returningLabel)).toBe(true);
  expect(shows('Μια παραγγελία δεν είναι πια δική σου. Ρώτα το κατάστημα.')).toBe(false);
});

test('return warns at two minutes from the server timestamp and clears when settled', async () => {
  jest.useFakeTimers();
  const returnedAt = new Date();
  jest.setSystemTime(returnedAt.getTime() + 105_000);
  native.getOrders.mockResolvedValue({ ...orders, orders: [{
    ...cashOrder, return_state: 'returning', returned_at: returnedAt.toISOString(),
  }, prepaidOrder] });
  await render(delivering);
  await act(async () => jest.advanceTimersByTime(14_999));
  expect(shows(slow)).toBe(false);
  await act(async () => jest.advanceTimersByTime(1));
  expect(shows(slow)).toBe(true);
  await updateOrders([prepaidOrder]);
  expect(shows(slow)).toBe(false);
  expect(shows(taken)).toBe(true);
});

test('pending return without server time warns from the confirmation press', async () => {
  jest.useFakeTimers();
  let finishReturn!: (snapshot: OrdersSnapshot) => void;
  native.markReturned.mockReturnValue(new Promise<OrdersSnapshot>(resolve => { finishReturn = resolve; }));
  await render(delivering);
  await press(cashAddress);
  await press('Επιστροφή');
  await press('Επιστροφή στο κατάστημα');
  await act(async () => jest.advanceTimersByTime(60_000));
  await act(async () => finishReturn({ ...orders, orders: [{ ...cashOrder, return_pending: true }, prepaidOrder] }));
  await act(async () => jest.advanceTimersByTime(59_999));
  expect(shows(slow)).toBe(false);
  await act(async () => jest.advanceTimersByTime(1));
  expect(shows(slow)).toBe(true);
});

test('till refusal restores the row and lets the driver return it again', async () => {
  native.getOrders.mockResolvedValue({ ...orders, orders: [{ ...cashOrder, return_state: 'returning' }, prepaidOrder] });
  await render(delivering);
  await updateOrders([{ ...cashOrder, return_state: 'refused' }, prepaidOrder]);
  expect(shows(refused)).toBe(true);
  expect(shows(returningLabel)).toBe(false);
  expect(shows('2 για παράδοση')).toBe(true);
  await press(cashAddress);
  expect(button('Επιστροφή')).toBeDefined();
});

test.each([
  ['ORDER_NOT_YOURS', refused],
  ['ALREADY_DELIVERED', refused],
  ['ALREADY_RETURNED', 'Η #47 έχει ήδη επιστραφεί.'],
])('uses the native %s code for an unmarked pending return', async (last_refusal, notice) => {
  native.getOrders.mockResolvedValue({ ...orders, orders: [{ ...cashOrder, return_pending: true }, prepaidOrder] });
  await render(delivering);
  await updateOrders([{ ...cashOrder, return_pending: true }, prepaidOrder], { last_refusal }, orders.revision!);
  expect(shows(notice)).toBe(false);
  await updateOrders(last_refusal === 'ORDER_NOT_YOURS' ? [prepaidOrder] : [cashOrder, prepaidOrder], { last_refusal });
  expect(shows(notice)).toBe(true);
  expect(shows(taken)).toBe(false);
  expect(shows(gone)).toBe(false);
  expect(shows('Μια παραγγελία δεν είναι πια δική σου. Ρώτα το κατάστημα.')).toBe(false);
});

test('keeps a return marked while the native queue clears ahead of the refreshed list', async () => {
  native.getOrders.mockResolvedValue({ ...orders, orders: [{ ...cashOrder, return_pending: true }, prepaidOrder] });
  await render(delivering);
  await updateOrders([cashOrder, prepaidOrder], {}, orders.revision!);
  expect(shows(returningLabel)).toBe(true);
  expect(shows(refused)).toBe(false);
  await updateOrders([prepaidOrder]);
  expect(shows(taken)).toBe(true);
  expect(shows(gone)).toBe(false);
});

const handin = {
  total_cents: 4290,
  opening_float_cents: 2000,
  cash_from_orders_cents: 3140,
  expenses_cents: 500,
  kept_tips_cents: 350,
  currency: 'EUR',
  computed_at: new Date(2026, 10, 26, 14, 32).toISOString(),
};

test.each(['unknown', 'at_store', 'away'] as const)('shows the hand-in row on duty with availability %s', async availability => {
  await render({ ...delivering, availability, orders_to_deliver: 0, handin });
  expect(button('Θα παραδώσεις')).toBeDefined();
  expect(shows('42,90 €')).toBe(true);
});

test.each(['off_duty', 'on_break'] as const)('does not show hand-in while %s', async duty_status => {
  await render({ ...delivering, duty_status, handin });
  expect(control('Θα παραδώσεις')).toBeUndefined();
});

test('the dash opens My Shift with a notice and both lists before the till publishes', async () => {
  await render(delivering);
  expect(shows('—')).toBe(true);
  await press('Θα παραδώσεις');
  expect(button('Η βάρδια μου')).toBeDefined();
  expect(shows('Το ταμείο δεν έχει στείλει ακόμα το ποσό. Θα φανεί μόλις το στείλει.')).toBe(true);
  expect(shows('Θα παραδώσεις στο ταμείο')).toBe(false);
  expect(shows('Για παράδοση')).toBe(true);
  expect(shows('Παραδόθηκαν')).toBe(true);
});

test('My Shift shows the till time, four signed terms, and orders with their payment labels', async () => {
  const delivered = { ...cashOrder, delivered_at: new Date(2026, 10, 26, 14, 18).toISOString() };
  const returning = { ...cashOrder, id: 'test-order-c', number: '49', return_pending: true };
  native.getOrders.mockResolvedValue({ ...orders, orders: [delivered, prepaidOrder, returning] });
  const backHandler = jest.spyOn(BackHandler, 'addEventListener');
  await render({ ...delivering, handin });
  await press('Θα παραδώσεις');
  for (const label of [
    'Θα παραδώσεις στο ταμείο', '42,90 €', 'Από το ταμείο · 14:32',
    'Ρέστα που πήρες', '20,00 €', 'Μετρητά παραγγελιών', '31,40 €',
    'Έξοδα', '−5,00 €', 'Φιλοδωρήματά σου', '−3,50 €',
    'Για παράδοση', '#48 · Πίνδου 9', 'Πληρωμένη',
    'Παραδόθηκαν', '#47 · 14:18', 'Μετρητά 18,50 €',
  ]) {
    expect(app.root.findAll(textIs(label)).length).toBeGreaterThan(0);
  }
  expect(shows('#49 · Κηφισίας 124')).toBe(false);
  await act(async () => { backHandler.mock.lastCall?.[1](); });
  expect(shows('Η βάρδια μου')).toBe(false);
  await press('Θα παραδώσεις');
  await press('Η βάρδια μου');
  expect(shows('Η βάρδια μου')).toBe(false);
});

test('My Shift shows a zero term grey and unsigned, the tip, and keeps the payment word whole', async () => {
  const delivered = {
    ...prepaidOrder,
    delivered_at: new Date(2026, 11, 6, 14, 51).toISOString(),
    number: '77',
    payment: { ...prepaidOrder.payment, tip_amount: 1.5 },
  };
  native.getOrders.mockResolvedValue({ ...orders, orders: [delivered] });
  await render({ ...delivering, handin: { ...handin, expenses_cents: 0, kept_tips_cents: 150 } });
  await press('Θα παραδώσεις');
  for (const label of ['#77 · 14:51', 'Πληρωμένη', 'Φιλοδώρημα 1,50 €', '0,00 €', '−1,50 €']) {
    expect(app.root.findAll(textIs(label)).length).toBeGreaterThan(0);
  }
  expect(shows('−0,00 €')).toBe(false);
  const zero = app.root.findAll(textIs('0,00 €'))[0];
  expect(StyleSheet.flatten(zero.props.style).color).toBe(palettes.light.muted);
  const keptTip = app.root.findAll(textIs('−1,50 €'))[0];
  expect(StyleSheet.flatten(keptTip.props.style).color).not.toBe(palettes.light.muted);
  // The payment column never shrinks, so «Πληρωμένη» is not broken mid-word; the order label gives way.
  const paid = app.root.findAll(textIs('Πληρωμένη'))[0];
  const column = paid.parent?.parent;
  expect(StyleSheet.flatten(column?.props.style).flexShrink).toBe(0);
});

test('shows a negative hand-in as a positive payout on both screens', async () => {
  await render({ ...delivering, handin: { ...handin, total_cents: -875 } });
  expect(shows('8,75 €')).toBe(true);
  await press('Θα πάρεις από το ταμείο');
  expect(shows('Θα πάρεις από το ταμείο')).toBe(true);
  expect(shows('8,75 €')).toBe(true);
  expect(shows('-8,75 €')).toBe(false);
});

const newOrder = (order: DriverOrder): DriverOrder => ({
  ...order,
  accepted_at: null,
  awaiting_acceptance: true,
  accept_pending: false,
});

async function ring(list: DriverOrder[], state: Partial<DriverState> = {}) {
  native.getOrders.mockResolvedValue({ ...orders, orders: list });
  await render({ ...delivering, ringing_count: list.length, ...state });
}

test('an incoming order takes over when the language sheet is open', async () => {
  await render(delivering);
  await press('Γλώσσα');
  native.getOrders.mockResolvedValue({ ...orders, orders: [newOrder(cashOrder)] });
  await act(async () => {
    DeviceEventEmitter.emit('driverStateChanged', {
      ...delivering,
      ringing_count: 1,
      ring_open_request: 1,
    });
  });
  expect(shows('Νέα παραγγελία')).toBe(true);
  expect(app.root.findAllByType(Modal)).toHaveLength(0);
  expect(native.setLanguagePreference).not.toHaveBeenCalled();
});

test('rings for one order and queues its acceptance', async () => {
  const order = newOrder(cashOrder);
  native.markAccepted.mockResolvedValue({
    ...orders,
    orders: [{ ...order, awaiting_acceptance: false, accept_pending: true }],
  });
  await ring([order]);
  expect(shows('Νέα παραγγελία')).toBe(true);
  expect(shows('Κηφισίας 124, Μαρούσι')).toBe(true);
  expect(shows('Μετρητά 18,50 €')).toBe(true);
  expect(shows('Όροφος: 2ος · κουδούνι «Ιωάννου» · 2 τεμάχια')).toBe(true);
  await press('Αποδοχή');
  expect(native.markAccepted).toHaveBeenCalledWith([order.id]);
  expect(shows('Νέα παραγγελία')).toBe(false);
  expect(shows('Οι παραγγελίες μου')).toBe(true);
});

test('shows several ringing orders and accepts every displayed order together', async () => {
  const list = [newOrder(cashOrder), newOrder(prepaidOrder)];
  native.markAccepted.mockResolvedValue({
    ...orders,
    orders: list.map(order => ({ ...order, awaiting_acceptance: false, accept_pending: true })),
  });
  await ring(list);
  expect(shows('2 νέες παραγγελίες')).toBe(true);
  expect(shows('#48 · Wolt')).toBe(true);
  expect(shows('Πληρωμένη')).toBe(true);
  await press('Αποδοχή όλων');
  expect(native.markAccepted).toHaveBeenCalledTimes(1);
  expect(native.markAccepted).toHaveBeenCalledWith(list.map(order => order.id));
});

test('opens the existing return reasons for one ringing order', async () => {
  const order = newOrder(cashOrder);
  native.markReturned.mockResolvedValue({
    ...orders,
    orders: [{ ...order, return_pending: true }],
  });
  await ring([order]);
  await press('Δεν μπορώ');
  expect(shows('Επιστροφή της #47')).toBe(true);
  expect(control('Δεν μπορώ να την πάω', 'radio')).toBeDefined();
  await press('Επιστροφή στο κατάστημα');
  expect(native.markReturned).toHaveBeenCalledWith(order.id, 'wrong_assignment');
  expect(native.markAccepted).not.toHaveBeenCalled();
});

test('chooses which of several ringing orders goes into the return sheet', async () => {
  await ring([newOrder(cashOrder), newOrder(prepaidOrder)]);
  await press('Δεν μπορώ');
  expect(shows('Ποια παραγγελία δεν μπορείς να παραδώσεις;')).toBe(true);
  await press('#48, Πίνδου 9, Μαρούσι');
  expect(shows('Επιστροφή της #48')).toBe(true);
  expect(native.markAccepted).not.toHaveBeenCalled();
});

test('Back shows the notice and warning row without accepting, and Open can show the alert again', async () => {
  const back = jest.spyOn(BackHandler, 'addEventListener');
  await ring([newOrder(cashOrder)]);
  const handler = back.mock.calls.at(-1)?.[1];
  await act(async () => { expect(handler?.()).toBe(true); });
  expect(native.markAccepted).not.toHaveBeenCalled();
  expect(native.dismissOrderAlertWindow).toHaveBeenCalledTimes(1);
  expect(shows('Νέα παραγγελία #47. Δεν την έχεις αποδεχτεί.')).toBe(true);
  expect(shows('Περιμένει αποδοχή')).toBe(true);
  expect(control('Επέστρεψα')).toBeUndefined();
  const word = app.root.findAll(textIs('Περιμένει αποδοχή'))[0];
  expect(StyleSheet.flatten(word.props.style).color).toBe(palettes.light.attention);
  await act(async () => {
    DeviceEventEmitter.emit('driverStateChanged', { ...delivering, ringing_count: 1, ring_pulse: 2 });
  });
  expect(shows('Νέα παραγγελία')).toBe(false);
  await act(async () => {
    DeviceEventEmitter.emit('driverStateChanged', { ...delivering, ringing_count: 1, ring_open_request: 1 });
  });
  expect(shows('Νέα παραγγελία')).toBe(true);
});

test.each([true, false])('the horn shakes the bell only with motion enabled (reduced=%s)', async reduced => {
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(reduced);
  const timing = jest.spyOn(Animated, 'timing');
  await ring([newOrder(cashOrder)]);
  await act(async () => {
    DeviceEventEmitter.emit('driverStateChanged', { ...delivering, ringing_count: 1, ring_pulse: 1 });
  });
  const shakes = timing.mock.calls.filter(([, config]) => config.duration === 85);
  expect(shakes).toHaveLength(reduced ? 0 : 6);
});

test('shows offline acceptance and a dismissible store take-back', async () => {
  const pending = { ...newOrder(cashOrder), awaiting_acceptance: false, accept_pending: true };
  const remaining = { ...orders, orders: [pending] };
  native.getOrders.mockResolvedValue({
    ...remaining,
    taken_back: [{ id: prepaidOrder.id, number: prepaidOrder.number }],
  });
  native.dismissTakenBack.mockResolvedValue(remaining);
  await render({ ...delivering, connection: 'offline', accepts_waiting: true });
  expect(shows('Η «Αποδοχή» της #47 δεν έφτασε ακόμα στο κατάστημα. Θα σταλεί μόλις βρεις σήμα.')).toBe(true);
  expect(shows('Το κατάστημα πήρε πίσω την #48.')).toBe(true);
  await press('Εντάξει');
  expect(native.dismissTakenBack).toHaveBeenCalledWith(prepaidOrder.id);
  expect(shows('Το κατάστημα πήρε πίσω την #48.')).toBe(false);
});

test('shows the full-screen permission prompt only when native claims it', async () => {
  jest.spyOn(PermissionsAndroid, 'check').mockResolvedValue(true);
  native.goOnDuty.mockResolvedValue(delivering);
  native.claimFullScreenPrompt.mockResolvedValueOnce(true).mockResolvedValue(false);
  native.openFullScreenSettings.mockResolvedValue(undefined);
  await render(off);
  expect(shows('Να χτυπάει και με κλειδωμένο κινητό')).toBe(false);
  await press('Ξεκινάω');
  expect(shows('Να χτυπάει και με κλειδωμένο κινητό')).toBe(true);
  await press('Άνοιγμα ρυθμίσεων');
  expect(native.openFullScreenSettings).toHaveBeenCalledTimes(1);
  await press('Ξεκινάω');
  expect(shows('Να χτυπάει και με κλειδωμένο κινητό')).toBe(false);
});

// Founder 17/12/2026: a new order opens the app over another app, which needs
// «Display over other apps». It is asked once, after the lock-screen permission.
test('asks for «over other apps» once, after the full-screen prompt', async () => {
  jest.spyOn(PermissionsAndroid, 'check').mockResolvedValue(true);
  native.goOnDuty.mockResolvedValue(delivering);
  native.claimFullScreenPrompt.mockResolvedValueOnce(true).mockResolvedValue(false);
  native.claimOverAppsPrompt.mockResolvedValueOnce(true).mockResolvedValue(false);
  native.openFullScreenSettings.mockResolvedValue(undefined);
  native.openOverAppsSettings.mockResolvedValue(undefined);
  await render(off);
  await press('Ξεκινάω');
  expect(shows('Να χτυπάει και με κλειδωμένο κινητό')).toBe(true);
  await press('Άνοιγμα ρυθμίσεων');
  expect(native.openFullScreenSettings).toHaveBeenCalledTimes(1);
  expect(shows('Να ανοίγει πάνω από άλλες εφαρμογές')).toBe(true);
  expect(shows('2. Βρες «The Small Driver» και άνοιξε τον διακόπτη.')).toBe(true);
  await press('Άνοιγμα ρυθμίσεων');
  expect(native.openOverAppsSettings).toHaveBeenCalledTimes(1);
  expect(shows('Να ανοίγει πάνω από άλλες εφαρμογές')).toBe(false);
  await press('Ξεκινάω');
  expect(shows('Να ανοίγει πάνω από άλλες εφαρμογές')).toBe(false);
});

test('«Όχι τώρα» on the over-apps prompt opens no settings', async () => {
  jest.spyOn(PermissionsAndroid, 'check').mockResolvedValue(true);
  native.goOnDuty.mockResolvedValue(delivering);
  native.claimFullScreenPrompt.mockResolvedValue(false);
  native.claimOverAppsPrompt.mockResolvedValueOnce(true).mockResolvedValue(false);
  await render(off);
  await press('Ξεκινάω');
  expect(shows('Να ανοίγει πάνω από άλλες εφαρμογές')).toBe(true);
  await press('Όχι τώρα');
  expect(shows('Να ανοίγει πάνω από άλλες εφαρμογές')).toBe(false);
  expect(native.openOverAppsSettings).not.toHaveBeenCalled();
});

// Founder 17/12/2026: «Σταματάω» sits behind a red «Παύση», so it is not pressed by mistake,
// and the delivered orders move to a yellow «Ιστορικό».
describe('Pause and History', () => {
  const look = (label: string) =>
    StyleSheet.flatten(button(label).props.style({ pressed: false }));

  test('«Παύση» is red, «Ιστορικό» yellow, and the sheet offers a yellow break and a red stop', async () => {
    await render(delivering);
    expect(look('Παύση')).toEqual(expect.objectContaining({ borderWidth: 2, borderColor: '#e11d48' }));
    expect(look('Ιστορικό').backgroundColor).toBe(palettes.light.yellow);
    await press('Παύση');
    expect(look('Διάλειμμα').backgroundColor).toBe(palettes.light.yellow);
    expect(look('Σταματάω')).toEqual(expect.objectContaining({ borderWidth: 2, borderColor: '#e11d48' }));
  });

  test('«Παύση» and «Ιστορικό» fill the same row height', async () => {
    await render(delivering);
    expect(look('Παύση').flexGrow).toBe(1);
    expect(look('Ιστορικό').flexGrow).toBe(1);
  });

  test('the ring line «Έτοιμη στο κατάστημα» takes the whole row, so it never wraps out of sight', async () => {
    native.getOrders.mockResolvedValue(dispatchSnapshot);
    await render({ ...delivering, ringing_count: 1 });
    expect(shows('Μία παραγγελία για σένα')).toBe(true);
    const line = app.root.findAll(textIs('Έτοιμη στο κατάστημα'))[0];
    expect(StyleSheet.flatten(line.props.style)).toEqual(expect.objectContaining({ flexGrow: 1, flexShrink: 1 }));
  });

  test('«Σταματάω» needs «Παύση» first and stops once', async () => {
    native.goOffDuty.mockResolvedValue({ ...delivering, duty_status: 'off_duty' });
    await render(delivering);
    expect(control('Σταματάω')).toBeUndefined();
    await press('Παύση');
    await press('Σταματάω');
    expect(native.goOffDuty).toHaveBeenCalledTimes(1);
    expect(native.startBreak).not.toHaveBeenCalled();
    expect(app.root.findAllByType(Modal)).toHaveLength(0);
  });

  test('«Διάλειμμα» in the sheet starts the break', async () => {
    native.startBreak.mockResolvedValue({ ...delivering, duty_status: 'on_break' });
    await render(delivering);
    await press('Παύση');
    await press('Διάλειμμα');
    expect(native.startBreak).toHaveBeenCalledTimes(1);
    expect(native.goOffDuty).not.toHaveBeenCalled();
  });

  test('«Άκυρο» and Back close the sheet without stopping', async () => {
    await render(delivering);
    await press('Παύση');
    await press('Άκυρο');
    expect(control('Σταματάω')).toBeUndefined();
    await press('Παύση');
    await act(async () => app.root.findByType(Modal).props.onRequestClose());
    expect(control('Σταματάω')).toBeUndefined();
    expect(native.goOffDuty).not.toHaveBeenCalled();
    expect(native.startBreak).not.toHaveBeenCalled();
  });

  test('«Ιστορικό» lists delivered orders newest first; an order opens and Back returns', async () => {
    const earlier = {
      ...prepaidOrder,
      id: 'test-order-c',
      number: '49',
      address: { ...cashOrder.address, street: 'Αθηνάς 3' },
      delivered_at: new Date(2026, 11, 17, 18, 5).toISOString(),
    };
    const later = {
      ...cashOrder,
      id: 'test-order-d',
      number: '50',
      address: { ...cashOrder.address, street: 'Σταδίου 5' },
      delivered_at: new Date(2026, 11, 17, 18, 44).toISOString(),
    };
    native.getOrders.mockResolvedValue({ ...orders, orders: [earlier, prepaidOrder, later] });
    const backHandler = jest.spyOn(BackHandler, 'addEventListener');
    await render(delivering);
    expect(button('Πίνδου 9, Μαρούσι')).toBeDefined();
    expect(control('Αθηνάς 3, Μαρούσι')).toBeUndefined();
    expect(control('Σταδίου 5, Μαρούσι')).toBeUndefined();
    expect(shows('1 για παράδοση')).toBe(true);

    await press('Ιστορικό');
    expect(control('Πίνδου 9, Μαρούσι')).toBeUndefined();
    const rows = app.root.findAll(
      node => node.props.accessibilityRole === 'button' && typeof node.props.onPress === 'function' &&
        /^(Αθηνάς 3|Σταδίου 5), Μαρούσι/.test(node.props.accessibilityLabel ?? ''),
    ).map(node => node.props.accessibilityLabel as string);
    expect(rows[0]).toMatch(/^Σταδίου 5/);
    expect(rows[rows.length - 1]).toMatch(/^Αθηνάς 3/);
    expect(shows('Παραδόθηκε 18:44')).toBe(true);
    expect(shows('Μετρητά 18,50 €')).toBe(true);

    await press('Σταδίου 5, Μαρούσι');
    expect(shows('Σταδίου 5')).toBe(true);
    await act(async () => { backHandler.mock.lastCall?.[1](); });
    expect(button('Αθηνάς 3, Μαρούσι')).toBeDefined();
    await act(async () => { backHandler.mock.lastCall?.[1](); });
    expect(control('Αθηνάς 3, Μαρούσι')).toBeUndefined();
    expect(button('Πίνδου 9, Μαρούσι')).toBeDefined();
  });

  test('an empty «Ιστορικό» says so, and its back button returns', async () => {
    await render(delivering);
    await press('Ιστορικό');
    expect(shows('Δεν έχεις παραδώσει ακόμα παραγγελίες.')).toBe(true);
    await press('Ιστορικό');
    expect(shows('Δεν έχεις παραδώσει ακόμα παραγγελίες.')).toBe(false);
    expect(button('Παύση')).toBeDefined();
  });

  test('a ringing order closes «Ιστορικό»', async () => {
    await render(delivering);
    await press('Ιστορικό');
    native.getOrders.mockResolvedValue({ ...orders, orders: [newOrder(cashOrder)] });
    native.markAccepted.mockResolvedValue({
      ...orders,
      orders: [{ ...newOrder(cashOrder), awaiting_acceptance: false, accept_pending: true }],
    });
    await act(async () => {
      DeviceEventEmitter.emit('driverStateChanged', { ...delivering, ringing_count: 1, ring_open_request: 1 });
    });
    expect(shows('Νέα παραγγελία')).toBe(true);
    await press('Αποδοχή');
    expect(shows('Δεν έχεις παραδώσει ακόμα παραγγελίες.')).toBe(false);
    expect(button('Παύση')).toBeDefined();
  });
});
