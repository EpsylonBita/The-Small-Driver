import React from 'react';
import type { useDriver } from '../driver/useDriver';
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
      {driver.snapshot?.taken_back?.map(order => (
        <Notice
          key={order.id}
          neutral
          action={{ label: t('action.ok'), onPress: () => driver.dismissTakenBack(order.id) }}
        >
          {t('msg.returnTaken', { number: order.number ?? '—' })}
        </Notice>
      ))}
      {driver.state?.accepts_waiting &&
        driver.snapshot?.orders.filter(order => order.accept_pending).map(order => (
          <Notice key={order.id}>
            {t('alert.pending', { number: order.number ?? '—' })}
          </Notice>
        ))}
    </>
  );
}
