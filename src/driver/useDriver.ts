import { useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler } from 'react-native';
import type { MessageKey } from '../i18n';
import { codeFrom, driverBridge, subscribeToDriverState } from './bridge';
import {
  messageForCode,
  orderGone,
  returnMessage,
  type NoticeMessage,
} from './messages';
import { isReturning, isToDeliver, pickedUpOffers } from './orders';
import { requestStartPermissions } from './permissions';
import {
  isReturnRefusal,
  reconcileReturns,
  useSlowReturns,
  type ReturnNotice,
  type ReturnRefusal,
} from './returns';
import { hasHistory, hasShiftSummary, screenFor } from './screenFor';
import type {
  DriverOrder,
  DriverOffer,
  DriverState,
  OrdersSnapshot,
  ReturnReason,
} from './types';

interface DriverView {
  state: DriverState | null;
  snapshot: OrdersSnapshot | null;
  openOrderId: string | null;
  error: NoticeMessage | null;
  gone: NoticeMessage | null;
  shiftSummaryOpen: boolean;
  historyOpen: boolean;
  returnStartedAt: ReadonlyMap<string, number>;
  returnNotices: ReturnNotice[];
  returnRefusal: ReturnRefusal | null;
}

interface ErrorOptions {
  fallback?: MessageKey;
  order?: Pick<DriverOrder, 'id' | 'number'>;
}

/** «fullScreen»: ring over the lock screen; «overApps»: open over another app (founder, 17/12/2026). */
export type AlertPrompt = 'fullScreen' | 'overApps';

const noOrders: DriverOrder[] = [];
const noOffers: DriverOffer[] = [];
const noReturnStarts: ReadonlyMap<string, number> = new Map();

function canReadOrders(state: DriverState | null): boolean {
  return (
    !!state?.paired &&
    state.shift_open &&
    state.blocked_reason !== 'switched_off_by_store'
  );
}

function openOrderIn(view: DriverView) {
  return findOrder(view.snapshot, view.openOrderId);
}

function findOrder(snapshot: OrdersSnapshot | null, id: string | null) {
  return snapshot?.orders.find(order => order.id === id) ??
    pickedUpOffers(snapshot).find(order => order.id === id);
}

export function useDriver() {
  const [view, setView] = useState<DriverView>({
    state: null,
    snapshot: null,
    openOrderId: null,
    error: null,
    gone: null,
    shiftSummaryOpen: false,
    historyOpen: false,
    returnStartedAt: noReturnStarts,
    returnNotices: [],
    returnRefusal: null,
  });
  const [pendingCode, setPendingCode] = useState<{ text: string } | null>(null);
  const [dismissedRings, setDismissedRings] = useState<ReadonlySet<string>>(() => new Set());
  // The permissions a new order needs to reach the driver, asked once each, one after the other.
  const [alertPrompts, setAlertPrompts] = useState<AlertPrompt[]>([]);
  const alertPrompt = alertPrompts[0] ?? null;
  const nextAlertPrompt = () => setAlertPrompts(previous => previous.slice(1));
  const [busy, setBusy] = useState<MessageKey | null>(null);
  const activeAction = useRef<MessageKey | null>(null);
  const alive = useRef(false);
  const latestState = useRef<DriverState | null>(null);
  const orderSession = useRef(0);
  const nextRead = useRef(0);
  const latestRead = useRef(0);

  useEffect(() => {
    alive.current = true;
    let mounted = true;
    let eventCount = 0;
    let ringOpenRequest = 0;

    function invalidateOrders() {
      orderSession.current++;
    }

    async function consumeCode() {
      try {
        const code = await driverBridge.consumePendingPairingCode();
        if (mounted && code && !latestState.current?.paired) {
          setPendingCode({ text: code });
        }
      } catch {
        // The manual field remains available.
      }
    }

    function readOrders() {
      const session = orderSession.current;
      const request = ++nextRead.current;
      driverBridge
        .getOrders()
        .then(snapshot => {
          if (
            !mounted ||
            session !== orderSession.current ||
            request < latestRead.current
          ) {
            return;
          }
          latestRead.current = request;
          const observedAt = Date.now();
          setView(previous => updateSnapshot(previous, snapshot, observedAt));
        })
        .catch(() => {
          // A concurrent unpair is reported by the state event.
        });
    }

    function receiveState(state: DriverState) {
      const previousState = latestState.current;
      latestState.current = state;
      const requested = state.ring_open_request ?? 0;
      if (requested !== ringOpenRequest) {
        ringOpenRequest = requested;
        setDismissedRings(new Set());
      }
      if (!state.paired || !state.shift_open || state.blocked_reason === 'switched_off_by_store') {
        setAlertPrompts(previous => previous.length ? [] : previous);
      }
      if (!(state.ringing_count ?? 0)) {
        setDismissedRings(previous => previous.size ? new Set() : previous);
      }
      if (previousState?.paired !== state.paired && state.paired) {
        setPendingCode(null);
      }
      const ordersAllowed = canReadOrders(state);
      if (canReadOrders(previousState) !== ordersAllowed) {
        invalidateOrders();
      }
      const stateChanged = JSON.stringify(previousState) !== JSON.stringify({
        ...state,
        ring_pulse: previousState?.ring_pulse,
        ring_open_request: previousState?.ring_open_request,
        orders_version: previousState?.orders_version,
      });

      setView(previous => {
        const open = openOrderIn(previous);
        const refusalChanged =
          state.last_refusal &&
          // A persisted order-related code has no corresponding prior snapshot.
          (previousState || !isReturnRefusal(state.last_refusal)) &&
          state.last_refusal !== previousState?.last_refusal;
        const newReturnRefusal =
          refusalChanged &&
          isReturnRefusal(state.last_refusal) &&
          previous.snapshot?.orders.some(order => order.return_pending)
            ? state.last_refusal
            : null;
        const refusal =
          refusalChanged && !newReturnRefusal
            ? messageForCode(state.last_refusal ?? undefined, !state.paired)
            : null;
        let error = stateChanged ? null : previous.error;
        if (refusal === 'msg.orderGone') {
          error = orderGone(null);
        } else if (refusal === 'msg.alreadyReturned') {
          if (open && !('stage' in open) && isReturning(open)) {
            error = returnMessage(refusal, open.number);
          }
        } else if (refusal) {
          error = { key: refusal };
        }
        return {
          ...previous,
          state,
          snapshot: ordersAllowed ? previous.snapshot : null,
          openOrderId: ordersAllowed ? previous.openOrderId : null,
          shiftSummaryOpen:
            previous.shiftSummaryOpen && hasShiftSummary(screenFor(state)),
          historyOpen: previous.historyOpen && hasHistory(screenFor(state)),
          returnStartedAt: ordersAllowed
            ? previous.returnStartedAt
            : noReturnStarts,
          returnNotices: state.paired ? previous.returnNotices : [],
          returnRefusal: ordersAllowed
            ? newReturnRefusal ?? previous.returnRefusal
            : null,
          error,
          gone: !state.paired
            ? null
            : open && !('stage' in open) && !ordersAllowed && !isReturning(open)
            ? orderGone(open.number)
            : previous.gone,
        };
      });

      if (ordersAllowed && (!canReadOrders(previousState) ||
        state.orders_version === undefined || state.orders_version !== previousState?.orders_version ||
        state.orders_revision !== previousState?.orders_revision)) {
        readOrders();
      }
    }

    const subscription = subscribeToDriverState(state => {
      eventCount++;
      receiveState(state);
      consumeCode();
    });
    driverBridge
      .getState()
      .then(state => {
        if (mounted && eventCount === 0) {
          receiveState(state);
        }
      })
      .catch(() => {
        if (mounted && eventCount === 0) {
          setView(previous => ({ ...previous, error: { key: 'msg.general' } }));
        }
      });
    consumeCode();

    return () => {
      mounted = false;
      alive.current = false;
      invalidateOrders();
      subscription.remove();
    };
  }, []);

  const openOrder = openOrderIn(view);
  const hasOpenOrder = !!openOrder;
  const slowReturns = useSlowReturns(view.snapshot, view.returnStartedAt);
  const awaitingAcceptance = useMemo(() => view.snapshot?.orders.filter(
    order => order.awaiting_acceptance && isToDeliver(order),
  ) ?? noOrders, [view.snapshot]);
  const ringingOrders = view.state?.ringing_count ? awaitingAcceptance : noOrders;
  const offered = useMemo(() => view.snapshot?.offers?.filter(
    offer => offer.stage === 'offered',
  ) ?? noOffers, [view.snapshot]);
  const ringingOffers = view.state?.ringing_count && view.state.duty_status === 'on_duty' &&
    !ringingOrders.length ? offered : noOffers;
  const ringingKeys = useMemo(
    () => ringingOrders.length ? ringingOrders.map(order => `order:${order.id}`) :
      ringingOffers.map(offer => `offer:${offer.id}`),
    [ringingOrders, ringingOffers],
  );
  const ringScreenOpen = ringingKeys.some(key => !dismissedRings.has(key));

  function closeOrder() {
    setView(previous => ({
      ...previous,
      openOrderId: null,
      error: previous.error?.key === 'order.mapFailed' ? null : previous.error,
    }));
  }

  function closeShiftSummary() {
    setView(previous => ({ ...previous, shiftSummaryOpen: false }));
  }

  function closeHistory() {
    setView(previous => ({ ...previous, historyOpen: false }));
  }

  useEffect(() => {
    if (ringScreenOpen) {
      setView(previous => previous.openOrderId || previous.shiftSummaryOpen || previous.historyOpen
        ? { ...previous, openOrderId: null, shiftSummaryOpen: false, historyOpen: false }
        : previous);
    }
  }, [ringScreenOpen]);

  useEffect(() => {
    if (!ringScreenOpen && !alertPrompt && !hasOpenOrder && !view.shiftSummaryOpen && !view.historyOpen) {
      return;
    }
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      if (ringScreenOpen) {
        setDismissedRings(new Set(ringingKeys));
        driverBridge.dismissOrderAlertWindow();
        closeShiftSummary();
        closeHistory();
        closeOrder();
      } else if (alertPrompt) {
        nextAlertPrompt();
      } else if (hasOpenOrder) {
        // An order opened from «Ιστορικό» sits on top of it: Back returns to the list.
        closeOrder();
      } else if (view.shiftSummaryOpen) {
        closeShiftSummary();
      } else {
        closeHistory();
      }
      return true;
    });
    return () => back.remove();
  }, [alertPrompt, hasOpenOrder, ringScreenOpen, ringingKeys, view.shiftSummaryOpen, view.historyOpen]);

  async function perform(
    action: MessageKey,
    run: () => Promise<unknown>,
    options: ErrorOptions = {},
  ) {
    if (activeAction.current) {
      return;
    }
    activeAction.current = action;
    setBusy(action);
    try {
      await run();
      if (alive.current) {
        setView(previous => ({ ...previous, error: null }));
      }
    } catch (error) {
      if (alive.current) {
        const key =
          options.fallback ??
          messageForCode(codeFrom(error), !latestState.current?.paired);
        if (key === 'msg.orderGone') {
          setView(previous => ({
            ...previous,
            openOrderId:
              previous.openOrderId === options.order?.id
                ? null
                : previous.openOrderId,
            error: previous.gone
              ? null
              : orderGone(options.order?.number ?? null),
          }));
        } else if (key) {
          const message = key === 'msg.alreadyReturned'
            ? returnMessage(key, options.order?.number ?? null)
            : { key };
          setView(previous => ({ ...previous, error: message }));
        }
      }
    } finally {
      activeAction.current = null;
      if (alive.current) {
        setBusy(null);
      }
    }
  }

  async function updateOrders(run: () => Promise<OrdersSnapshot>) {
    const session = orderSession.current;
    const request = ++nextRead.current;
    const snapshot = await run();
    if (alive.current && session === orderSession.current && request >= latestRead.current) {
      latestRead.current = request;
      const at = Date.now();
      setView(previous => updateSnapshot(previous, snapshot, at));
    }
  }

  function acceptOrders(orders: readonly DriverOrder[]) {
    const kind = orders.length === 1 ? 'alert.accept' : 'alert.acceptAll';
    return perform(kind, () => updateOrders(() => driverBridge.markAccepted(orders.map(order => order.id))));
  }

  function acceptOffers(offers: readonly DriverOffer[]) {
    return perform('alert.accept', () => updateOrders(() => driverBridge.acceptOffers(offers.map(offer => offer.id))));
  }

  function declineOffers(offers: readonly DriverOffer[]) {
    return perform('alert.cannot', () => updateOrders(() => driverBridge.declineOffers(offers.map(offer => offer.id))));
  }

  function pickUpOffers(offers: readonly DriverOffer[]) {
    return perform('offer.pickUp', () => updateOrders(() => driverBridge.pickUpOffers(offers.map(offer => offer.id))));
  }

  function dismissTakenBack(orderId: string) {
    return perform('action.ok', () => updateOrders(() => driverBridge.dismissTakenBack(orderId)));
  }

  async function startDuty() {
    await requestStartPermissions();
    await driverBridge.goOnDuty();
    // A claim that fails, or a native side without it, only skips that prompt.
    const claim = (ask: () => Promise<boolean>) => Promise.resolve().then(ask).catch(() => false);
    const prompts: AlertPrompt[] = [];
    if (await claim(() => driverBridge.claimFullScreenPrompt())) prompts.push('fullScreen');
    if (await claim(() => driverBridge.claimOverAppsPrompt())) prompts.push('overApps');
    if (prompts.length && alive.current) {
      setAlertPrompts(prompts);
    }
  }

  function openAlertSettings() {
    return perform('alert.openSettings', async () => {
      if (alertPrompt === 'overApps') {
        await driverBridge.openOverAppsSettings();
      } else {
        await driverBridge.openFullScreenSettings();
      }
      if (alive.current) nextAlertPrompt();
    });
  }

  function deliver(order: Pick<DriverOrder, 'id' | 'number'>) {
    return perform(
      'order.markDelivered',
      async () => {
        const session = orderSession.current;
        const request = ++nextRead.current;
        const snapshot = await driverBridge.markDelivered(order.id);
        if (alive.current && session === orderSession.current) {
          const shouldApply = request >= latestRead.current;
          if (shouldApply) {
            latestRead.current = request;
          }
          const observedAt = Date.now();
          setView(previous => {
            const updated = shouldApply
              ? updateSnapshot(previous, snapshot, observedAt)
              : previous;
            return updated.openOrderId === order.id
              ? { ...updated, openOrderId: null }
              : updated;
          });
        }
      },
      { order },
    );
  }

  /**
   * Marks the orders the driver ticked in the list (a long press starts the ticking, founder 06/12/2026).
   * One action for all of them: each order is marked in turn, the others still go through when one fails,
   * and the first failure is then shown as for a single order.
   */
  function deliverMany(orders: readonly Pick<DriverOrder, 'id' | 'number'>[]) {
    if (orders.length === 1) {
      return deliver(orders[0]);
    }
    const options: ErrorOptions = {};
    return perform(
      'orders.deliverTicked',
      async () => {
        const session = orderSession.current;
        let failure: { error: unknown } | null = null;
        for (const order of orders) {
          const request = ++nextRead.current;
          try {
            const snapshot = await driverBridge.markDelivered(order.id);
            if (alive.current && session === orderSession.current && request >= latestRead.current) {
              latestRead.current = request;
              const observedAt = Date.now();
              setView(previous => updateSnapshot(previous, snapshot, observedAt));
            }
          } catch (error) {
            if (!failure) {
              failure = { error };
              options.order = order;
            }
          }
        }
        if (failure) {
          throw failure.error;
        }
      },
      options,
    );
  }

  function markReturned(orderId: string, reason: ReturnReason) {
    const order = view.snapshot?.orders.find(item => item.id === orderId);
    if (!order) {
      return;
    }
    const pressedAt = Date.now();
    return perform('return.confirm', async () => {
      const session = orderSession.current;
      const request = ++nextRead.current;
      setView(previous => ({
        ...previous,
        openOrderId:
          previous.openOrderId === orderId ? null : previous.openOrderId,
        returnStartedAt: new Map(previous.returnStartedAt).set(orderId, pressedAt),
        returnNotices: previous.returnNotices.filter(
          notice => notice.orderId !== orderId,
        ),
      }));
      try {
        const snapshot = await driverBridge.markReturned(orderId, reason);
        if (
          alive.current &&
          session === orderSession.current &&
          request >= latestRead.current
        ) {
          latestRead.current = request;
          setView(previous => updateSnapshot(previous, snapshot, pressedAt));
        }
      } catch (error) {
        if (alive.current && session === orderSession.current) {
          const key = codeFrom(error) === 'ALREADY_RETURNED'
            ? 'msg.alreadyReturned'
            : 'msg.returnRefused';
          setView(previous => {
            const startedAt = new Map(previous.returnStartedAt);
            startedAt.delete(orderId);
            return {
              ...previous,
              returnStartedAt: startedAt,
              returnNotices: [
                ...previous.returnNotices.filter(notice => notice.orderId !== orderId),
                { orderId, ...returnMessage(key, order.number) },
              ],
            };
          });
        }
      }
    });
  }

  return {
    ...view,
    screen: view.state ? screenFor(view.state) : null,
    openOrder,
    busy,
    pendingCode,
    perform,
    deliver,
    deliverMany,
    markReturned,
    slowReturns,
    awaitingAcceptance,
    ringingOrders,
    ringingOffers,
    ringScreenOpen,
    acceptOrders,
    acceptOffers,
    declineOffers,
    pickUpOffers,
    dismissDispatchNotice: (id: string) => perform('action.ok', () => driverBridge.dismissDispatchNotice(id)),
    dismissTakenBack,
    alertPrompt,
    startDuty,
    openAlertSettings,
    dismissAlertPrompt: nextAlertPrompt,
    showShiftSummary: () =>
      setView(previous => ({ ...previous, shiftSummaryOpen: true })),
    closeShiftSummary,
    showHistory: () =>
      setView(previous => ({ ...previous, historyOpen: true })),
    closeHistory,
    dismissReturnNotice: (orderId: string) =>
      setView(previous => ({
        ...previous,
        returnNotices: previous.returnNotices.filter(notice => notice.orderId !== orderId),
      })),
    selectOrder: (id: string) => {
      setView(previous => {
        const order = findOrder(previous.snapshot, id);
        return order && ('stage' in order || !isReturning(order))
          ? { ...previous, openOrderId: id }
          : previous;
      });
    },
    closeOrder,
    dismissGone: () =>
      setView(previous => ({
        ...previous,
        error: previous.error?.key === 'msg.orderGone' ? null : previous.error,
        gone: null,
      })),
  };
}

function updateSnapshot(
  previous: DriverView,
  incoming: OrdersSnapshot,
  observedAt: number,
): DriverView {
  if (!canReadOrders(previous.state)) {
    return previous;
  }

  const { snapshot, notices, handledRefusal } = reconcileReturns(
    previous.snapshot,
    incoming,
    previous.returnRefusal,
  );
  const returning = snapshot.orders.filter(isReturning);
  const startedAt = new Map(previous.returnStartedAt);
  for (const order of returning) {
    if (!startedAt.has(order.id)) {
      startedAt.set(order.id, observedAt);
    }
  }
  for (const notice of notices) {
    if (!returning.some(order => order.id === notice.orderId)) {
      startedAt.delete(notice.orderId);
    }
  }

  const open = openOrderIn(previous);
  const openGone = open && !findOrder(snapshot, open.id);
  const takenBack = new Set(snapshot.taken_back?.map(order => order.id));
  const openLost = openGone && !('stage' in open) && !isReturning(open) && !takenBack.has(open.id);
  // An undelivered order that leaves the list was cancelled or given to someone
  // else: say so, whether or not it was open (phone trial 26/11/2026).
  const removed =
    !openLost &&
    previous.snapshot?.shift_open &&
    snapshot.shift_open &&
    snapshot.status === 'loaded'
      ? previous.snapshot.orders.filter(
          order =>
            !order.delivered_at &&
            !order.delivered_pending &&
            !isReturning(order) &&
            !takenBack.has(order.id) &&
            !snapshot.orders.some(current => current.id === order.id),
        )
      : [];
  const gone = openLost
    ? orderGone(open.number)
    : removed.length
    ? orderGone(removed.length === 1 ? removed[0].number : null)
    : previous.gone;
  let error =
    openLost && previous.error?.key === 'msg.orderGone' ? null : previous.error;

  if (!openGone && error?.key === 'msg.orderGone' && error.number === '—') {
    // The late refusal carries only a code. Use a number when the snapshot
    // identifies exactly one pending delivery that was removed or unmarked.
    const remaining = new Map(snapshot.orders.map(order => [order.id, order]));
    const unmarked = previous.snapshot?.orders.filter(order => {
      const current = remaining.get(order.id);
      return (
        order.delivered_pending &&
        !current?.delivered_pending &&
        !current?.delivered_at
      );
    });
    if (unmarked?.length === 1) {
      error = orderGone(unmarked[0].number);
    }
  }

  const stillPending = returning.some(order => order.return_pending);
  let returnRefusal =
    handledRefusal || !stillPending ? null : previous.returnRefusal;
  if (returnRefusal === 'ORDER_NOT_YOURS') {
    const refusedDelivery = previous.snapshot?.orders.find(
      order => order.delivered_pending && !snapshot.orders.some(
        current => current.id === order.id && (current.delivered_pending || current.delivered_at),
      ),
    );
    if (refusedDelivery) {
      error = orderGone(refusedDelivery.number);
      returnRefusal = null;
    }
  }

  return {
    ...previous,
    snapshot,
    openOrderId: openGone ? null : previous.openOrderId,
    error,
    gone,
    returnStartedAt: startedAt,
    returnNotices: notices.length
      ? [
          ...previous.returnNotices.filter(
            prior => !notices.some(notice => notice.orderId === prior.orderId),
          ),
          ...notices,
        ]
      : previous.returnNotices,
    returnRefusal,
  };
}
