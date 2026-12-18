import { NativeEventEmitter, NativeModules } from 'react-native';
import type { Language } from '../i18n';
import type { DriverState, OrdersSnapshot, ReturnReason } from './types';

export type ThemePreference = 'light' | 'dark';

interface DriverNativeModule {
  readonly initialLanguage?: Language;
  getLanguagePreference(): Promise<Language | null>;
  setLanguagePreference(language: Language): Promise<void>;
  getThemePreference(): Promise<ThemePreference | null>;
  setThemePreference(value: ThemePreference): Promise<void>;
  addListener(eventName: string): void;
  removeListeners(count: number): void;
  getState(): Promise<DriverState>;
  refresh(): Promise<DriverState>;
  pair(code: string, pin: string): Promise<DriverState>;
  scanPairingCode(): Promise<string>;
  consumePendingPairingCode(): Promise<string | null>;
  goOnDuty(): Promise<DriverState>;
  goOffDuty(): Promise<DriverState>;
  startBreak(): Promise<DriverState>;
  endBreak(): Promise<DriverState>;
  manualReturn(): Promise<DriverState>;
  unpair(): Promise<DriverState>;
  setDebugBaseUrl(url: string): Promise<DriverState>;
  getDiagnostics(): Promise<{
    queue_length: number;
    set_aside_count: number;
    last_error_code: string | null;
  }>;
  getOrders(): Promise<OrdersSnapshot>;
  refreshOrders(): Promise<OrdersSnapshot>;
  markAccepted(orderIds: string[]): Promise<OrdersSnapshot>;
  acceptOffers(orderIds: string[]): Promise<OrdersSnapshot>;
  declineOffers(orderIds: string[]): Promise<OrdersSnapshot>;
  pickUpOffers(orderIds: string[]): Promise<OrdersSnapshot>;
  dismissDispatchNotice(id: string): Promise<DriverState>;
  dismissTakenBack(orderId: string): Promise<OrdersSnapshot>;
  claimFullScreenPrompt(): Promise<boolean>;
  openFullScreenSettings(): Promise<void>;
  claimOverAppsPrompt(): Promise<boolean>;
  openOverAppsSettings(): Promise<void>;
  dismissOrderAlertWindow(): void;
  markDelivered(orderId: string): Promise<OrdersSnapshot>;
  markReturned(orderId: string, reason: ReturnReason): Promise<OrdersSnapshot>;
}

export const driverBridge = NativeModules.TheSmallDriver as DriverNativeModule;

export function subscribeToDriverState(listener: (state: DriverState) => void) {
  return new NativeEventEmitter(driverBridge).addListener(
    'driverStateChanged',
    listener,
  );
}

export function codeFrom(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null) {
    return undefined;
  }
  if ('code' in error && typeof error.code === 'string') {
    return error.code;
  }
  if ('message' in error && typeof error.message === 'string') {
    return error.message;
  }
  return undefined;
}
