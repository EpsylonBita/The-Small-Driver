import { useEffect, useState } from 'react';
import { returnMessage, type NoticeMessage } from './messages';
import { isReturning } from './orders';
import type { OrdersSnapshot } from './types';

export interface ReturnNotice extends NoticeMessage {
  orderId: string;
}

export type ReturnRefusal =
  | 'ORDER_NOT_YOURS'
  | 'ALREADY_DELIVERED'
  | 'ALREADY_RETURNED';

export function isReturnRefusal(code: string | null): code is ReturnRefusal {
  return (
    code === 'ORDER_NOT_YOURS' ||
    code === 'ALREADY_DELIVERED' ||
    code === 'ALREADY_RETURNED'
  );
}

export function reconcileReturns(
  previous: OrdersSnapshot | null,
  incoming: OrdersSnapshot,
  refusal: ReturnRefusal | null,
) {
  const notices: ReturnNotice[] = [];
  if (!previous?.shift_open || !incoming.shift_open) {
    return { snapshot: incoming, notices, handledRefusal: false };
  }

  const prior = new Map(previous.orders.map(order => [order.id, order]));
  const current = new Map(incoming.orders.map(order => [order.id, order]));
  const loaded = incoming.status === 'loaded';
  const reloaded =
    loaded &&
    (incoming.revision !== previous.revision ||
      incoming.loaded_at_ms !== previous.loaded_at_ms);
  const unmarked = previous.orders.filter(order => {
    const updated = current.get(order.id);
    return (
      order.return_pending &&
      !updated?.return_pending &&
      (updated?.return_state !== 'returning' || refusal === 'ALREADY_RETURNED')
    );
  });
  // The native refusal contains only a code. Use it for a return when exactly
  // one pending return has lost its mark.
  const rejectedId = refusal && unmarked.length === 1 ? unmarked[0].id : null;
  const orders = incoming.orders.map(order => {
    const before = prior.get(order.id);
    if (
      before?.return_pending &&
      !isReturning(order) &&
      !(order.return_state === 'refused' && before.return_state !== 'refused') &&
      order.id !== rejectedId &&
      !reloaded
    ) {
      // The queue can clear before the revised server list arrives.
      return { ...order, return_pending: true };
    }
    return order;
  });

  const next = new Map(orders.map(order => [order.id, order]));
  for (const order of previous.orders) {
    const updated = next.get(order.id);
    const wasReturning = isReturning(order);
    const rejected = order.id === rejectedId;
    const refused =
      updated &&
      !isReturning(updated) &&
      (wasReturning ||
        (updated.return_state === 'refused' && order.return_state !== 'refused'));

    if (rejected || refused) {
      notices.push({
        orderId: order.id,
        ...returnMessage(
          rejected && refusal === 'ALREADY_RETURNED'
            ? 'msg.alreadyReturned'
            : 'msg.returnRefused',
          order.number,
        ),
      });
    } else if (wasReturning && !updated && loaded) {
      notices.push({
        orderId: order.id,
        ...returnMessage('msg.returnTaken', order.number),
      });
    }
  }

  return {
    snapshot: { ...incoming, orders },
    notices,
    handledRefusal: rejectedId !== null,
  };
}

const TWO_MINUTES_MS = 120_000;

export function useSlowReturns(
  snapshot: OrdersSnapshot | null,
  startedAt: ReadonlyMap<string, number>,
) {
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    function tick() {
      const current = Date.now();
      setNow(current);
      let next = Infinity;
      for (const order of snapshot?.orders ?? []) {
        const due = returnDueAt(order, startedAt);
        if (due > current) {
          next = Math.min(next, due);
        }
      }
      if (Number.isFinite(next)) {
        timer = setTimeout(tick, Math.min(next - current, 2_147_483_647));
      }
    }
    tick();
    return () => clearTimeout(timer);
  }, [snapshot, startedAt]);

  return (snapshot?.orders ?? [])
    .filter(order => returnDueAt(order, startedAt) <= now)
    .map(order => ({
      orderId: order.id,
      ...returnMessage('msg.returnSlow', order.number),
    }));
}

function returnDueAt(
  order: OrdersSnapshot['orders'][number],
  startedAt: ReadonlyMap<string, number>,
): number {
  if (!isReturning(order)) {
    return Infinity;
  }
  // A new pending attempt can still carry the timestamp of a previous refusal.
  const returnedAt = order.return_state === 'refused'
    ? NaN
    : Date.parse(order.returned_at ?? '');
  const start = Number.isFinite(returnedAt)
    ? returnedAt
    : startedAt.get(order.id) ?? Infinity;
  return start + TWO_MINUTES_MS;
}
