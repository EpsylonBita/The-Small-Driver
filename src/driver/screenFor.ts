import type { DriverState } from './types';

export type DriverScreen =
  | 'pairing'
  | 'switched_off'
  | 'off'
  | 'break'
  | 'resume'
  | 'no_location'
  | 'at_store'
  | 'delivering'
  | 'on_duty';

export function hasShiftSummary(screen: DriverScreen | null): boolean {
  return screen === 'on_duty' || screen === 'delivering' || screen === 'at_store';
}

// «Παύση» and «Ιστορικό» sit at the bottom of these screens (founder, 17/12/2026).
export function hasHistory(screen: DriverScreen | null): boolean {
  return hasShiftSummary(screen) || screen === 'no_location';
}

export function screenFor(state: DriverState): DriverScreen {
  if (!state.paired) {
    return 'pairing';
  }
  if (state.blocked_reason === 'switched_off_by_store') {
    return 'switched_off';
  }
  if (!state.shift_open) {
    return 'off';
  }
  if (state.duty_status === 'on_break') {
    return 'break';
  }
  if (state.duty_status === 'on_duty') {
    if (!state.service_wanted) {
      return 'resume';
    }
    if (
      state.location_permission !== 'granted' ||
      !state.location_enabled ||
      state.uncertainty_reason === 'location_unavailable'
    ) {
      return 'no_location';
    }
    // Orders still to hand over mean he is out delivering, even before the phone
    // has seen him leave the store (founder, 26/11/2026: «Ναι, Σε διανομή»).
    if (state.orders_to_deliver > 0) {
      return 'delivering';
    }
    if (state.availability === 'at_store') {
      return 'at_store';
    }
    if (state.availability === 'away') {
      return 'delivering';
    }
    return 'on_duty';
  }
  return 'off';
}
