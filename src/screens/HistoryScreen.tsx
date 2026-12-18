import React from 'react';
import { StyleSheet } from 'react-native';
import type { OrdersSnapshot } from '../driver/types';
import type { useDriver } from '../driver/useDriver';
import type { Language, Translator } from '../i18n';
import { Button, ScreenFrame } from '../ui/controls';
import { OrdersList } from './OrdersList';

const noSnapshot: OrdersSnapshot = {
  status: 'never_loaded',
  loaded_at_ms: null,
  revision: null,
  shift_open: true,
  hidden_platform_orders: 0,
  orders: [],
};

// The orders he has delivered on this shift, apart from those still to deliver
// (founder, 17/12/2026). A row opens the order; Back returns here.
export function HistoryScreen({
  driver,
  language,
  t,
}: {
  driver: ReturnType<typeof useDriver>;
  language: Language;
  t: Translator;
}) {
  const snapshot = driver.snapshot ?? noSnapshot;
  return (
    <ScreenFrame order>
      <Button
        label={t('action.history')}
        variant="back"
        icon="back"
        style={historyStyles.back}
        onPress={driver.closeHistory}
      />
      <OrdersList
        snapshot={snapshot}
        language={language}
        t={t}
        onOpen={driver.selectOrder}
        history
      />
    </ScreenFrame>
  );
}

const historyStyles = StyleSheet.create({
  back: { alignSelf: 'flex-start' },
});
