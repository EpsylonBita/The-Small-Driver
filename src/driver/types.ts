export interface DriverState {
  paired: boolean;
  driver: { first_name: string | null; last_name: string | null } | null;
  store: { name: string | null; has_coordinates: boolean } | null;
  terminal: { name: string | null } | null;
  duty_status: 'off_duty' | 'on_duty' | 'on_break';
  availability: 'unknown' | 'at_store' | 'away';
  availability_since: string | null;
  uncertainty_reason: string | null;
  shift_open: boolean;
  service_running: boolean;
  service_wanted: boolean;
  location_permission: 'granted' | 'denied';
  location_enabled: boolean;
  connection: 'online' | 'offline';
  pending_events: number;
  blocked_reason:
    | 'not_paired'
    | 'switched_off_by_store'
    | 'no_open_shift'
    | null;
  last_refusal: string | null;
  mode: string | null;
  orders_revision: string | null;
  orders_version?: number;
  orders_count: number;
  orders_to_deliver: number;
  ringing_count?: number;
  ring_pulse?: number;
  ring_open_request?: number;
  accepts_waiting?: boolean;
  dispatch_notices?: DispatchNotice[];
  handin: DriverHandin | null;
  unpaired_by_store: boolean;
  /** Wall clock of the break's start, known only while this run of the app saw it start. */
  break_since_ms?: number | null;
}

export interface DriverHandin {
  total_cents: number;
  opening_float_cents: number;
  cash_from_orders_cents: number;
  expenses_cents: number;
  kept_tips_cents: number;
  currency: string;
  computed_at: string;
}

export type ReturnReason =
  | 'wrong_assignment'
  | 'cannot_deliver'
  | 'customer_unreachable'
  | 'other';

export interface OrderAddress {
  street: string | null;
  city: string | null;
  postal_code: string | null;
  floor: string | null;
  ringer: string | null;
  notes: string | null;
  latitude: number | null;
  longitude: number | null;
}

export interface OrderModifier {
  text: string | null;
  quantity: number;
  without: boolean;
  little: boolean;
}

export interface OrderItem {
  name: string | null;
  quantity: number;
  notes: string | null;
  modifiers: OrderModifier[];
  children: OrderItem[];
}

export interface OrderPayment {
  state: 'cash' | 'card' | 'cash_and_card' | 'paid_online' | 'unknown';
  cash_amount: number;
  card_amount: number;
  /** The driver's tip on this order; absent from servers before 06/12/2026. */
  tip_amount?: number;
  currency: string | null;
}

export interface DriverOrder {
  id: string;
  number: string | null;
  platform: string | null;
  assigned_at: string | null;
  accepted_at?: string | null;
  accept_pending?: boolean;
  awaiting_acceptance?: boolean;
  delivered_at: string | null;
  delivered_pending: boolean;
  return_state: 'returning' | 'refused' | null;
  returned_at: string | null;
  return_pending: boolean;
  address: OrderAddress;
  address_missing: boolean;
  customer: { name: string | null; phone: string | null };
  notes: string | null;
  items: OrderItem[];
  payment: OrderPayment;
}

export interface DriverOffer extends Pick<
  DriverOrder, 'id' | 'number' | 'platform' | 'address' | 'address_missing' | 'customer' | 'notes' | 'items'
> {
  stage: 'offered' | 'accepted' | 'picked_up';
  accept_pending: boolean;
  pickup_pending: boolean;
}

export interface DispatchNotice {
  id: string;
  kind: 'offer_gone' | 'offer_refused' | 'pickup_refused';
  number: string | null;
  reason_code: string | null;
}

export interface OrdersSnapshot {
  status: 'never_loaded' | 'loaded' | 'stale' | 'failed';
  loaded_at_ms: number | null;
  revision: string | null;
  shift_open: boolean;
  hidden_platform_orders: number;
  taken_back?: { id: string; number: string | null }[];
  offers?: DriverOffer[];
  pending_declines?: { id: string; number: string | null }[];
  orders: DriverOrder[];
}
