import React from 'react';
import { noticeText } from '../driver/messages';
import type { useDriver } from '../driver/useDriver';
import type { Translator } from '../i18n';
import { Notice } from '../ui/controls';

export function ReturnNotices({
  driver,
  t,
}: {
  driver: ReturnType<typeof useDriver>;
  t: Translator;
}) {
  const { returnNotices, slowReturns, dismissReturnNotice } = driver;
  return (
    <>
      {returnNotices.map(notice => {
        const taken = notice.key === 'msg.returnTaken';
        return (
          <Notice
            key={notice.orderId}
            neutral={taken}
            action={{
              label: t('action.ok'),
              onPress: () => dismissReturnNotice(notice.orderId),
            }}
          >
            {noticeText(t, notice)}
          </Notice>
        );
      })}
      {slowReturns.map(notice => (
        <Notice key={notice.orderId}>{noticeText(t, notice)}</Notice>
      ))}
    </>
  );
}
