import React from 'react';
import type { useDriver } from '../driver/useDriver';
import { dispatchNoticeText } from '../driver/messages';
import type { Translator } from '../i18n';
import { Notice } from '../ui/controls';

export function OrderAlertNotices({
  driver,
  t,
}: {
  driver: ReturnType<typeof useDriver>;
  t: Translator;
}) {
  return (
    <>
      <DispatchNotices driver={driver} t={t} />
      {driver.snapshot?.taken_back?.map(order => (
        <Notice
          key={order.id}
          neutral
          action={{ label: t('action.ok'), onPress: () => driver.dismissTakenBack(order.id) }}
        >
          {t('msg.returnTaken', { number: order.number ?? '—' })}
        </Notice>
      ))}
      {driver.state?.accepts_waiting && (
        <>
          {driver.snapshot?.orders.filter(order => order.accept_pending).map(order => (
            <Notice key={order.id}>
              {t('alert.pending', { number: order.number ?? '—' })}
            </Notice>
          ))}
          {driver.snapshot?.offers?.filter(offer => offer.accept_pending).map(offer => (
            <Notice key={offer.id}>
              {t('alert.pending', { number: offer.number ?? '—' })}
            </Notice>
          ))}
          {driver.snapshot?.pending_declines?.map(offer => (
            <Notice key={offer.id}>
              {t('offer.declinePending', { number: offer.number ?? '—' })}
            </Notice>
          ))}
        </>
      )}
    </>
  );
}

export function DispatchNotices({ driver, t }: { driver: ReturnType<typeof useDriver>; t: Translator }) {
  return (
    <>
      {driver.state?.dispatch_notices?.map(notice => (
        <Notice
          key={notice.id}
          neutral={notice.kind === 'offer_gone'}
          action={{ label: t('action.ok'), onPress: () => driver.dismissDispatchNotice(notice.id) }}
        >
          {dispatchNoticeText(t, notice)}
        </Notice>
      ))}
    </>
  );
}
