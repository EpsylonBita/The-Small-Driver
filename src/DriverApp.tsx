import React from 'react';
import { useDriver } from './driver/useDriver';
import { useLanguage } from './i18n/LanguageProvider';
import { DutyScreen } from './screens/DutyScreen';
import { OrderScreen } from './screens/OrderScreen';
import { FullScreenPrompt } from './screens/FullScreenPrompt';
import { HistoryScreen } from './screens/HistoryScreen';
import { RingScreen } from './screens/RingScreen';
import { PairingScreen } from './screens/PairingScreen';
import { ShiftScreen } from './screens/ShiftScreen';
import { Notice, PressFeedbackProvider, ScreenFrame } from './ui/controls';

export function DriverApp() {
  const driver = useDriver();
  const { language, t } = useLanguage();
  const { state, screen, openOrder } = driver;

  return (
    <PressFeedbackProvider>
      {state && screen ? (
        screen === 'pairing' ? (
          <PairingScreen driver={driver} t={t} />
        ) : driver.ringScreenOpen ? (
          <RingScreen
            key={driver.ringingOffers.length ? 'offer' : 'assigned'}
            driver={driver}
            state={state}
            language={language}
            t={t}
          />
        ) : driver.alertPrompt ? (
          <FullScreenPrompt driver={driver} kind={driver.alertPrompt} t={t} />
        ) : openOrder ? (
          <OrderScreen
            key={openOrder.id}
            driver={driver}
            order={openOrder}
            language={language}
            t={t}
          />
        ) : driver.shiftSummaryOpen ? (
          <ShiftScreen driver={driver} language={language} t={t} />
        ) : driver.historyOpen ? (
          <HistoryScreen driver={driver} language={language} t={t} />
        ) : (
          <DutyScreen
            driver={driver}
            state={state}
            screen={screen}
            language={language}
            t={t}
          />
        )
      ) : (
        <ScreenFrame>
          {driver.error && <Notice>{t(driver.error.key)}</Notice>}
        </ScreenFrame>
      )}
    </PressFeedbackProvider>
  );
}
