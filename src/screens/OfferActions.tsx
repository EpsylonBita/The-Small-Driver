import React, { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { orderAddress } from '../driver/orders';
import type { DriverOffer } from '../driver/types';
import type { useDriver } from '../driver/useDriver';
import type { Translator } from '../i18n';
import { Button } from '../ui/controls';
import { useTheme } from '../ui/ThemeProvider';

export function OfferActions({
  driver,
  offers,
  counter = false,
  canAct = true,
  t,
}: {
  driver: ReturnType<typeof useDriver>;
  offers: DriverOffer[];
  counter?: boolean;
  canAct?: boolean;
  t: Translator;
}) {
  const { styles } = useTheme();
  const [choosing, setChoosing] = useState(false);
  const choose = canAct && choosing && offers.length > 1;
  const action = counter ? 'offer.pickUp' : 'alert.accept';
  const { busy } = driver;
  const disabled = !canAct || busy !== null;

  function decline(selected: DriverOffer[]) {
    setChoosing(false);
    driver.declineOffers(selected);
  }

  return (
    <>
      {counter && (
        <Text accessibilityRole="header" style={styles.subhead}>
          {offers.length === 1 ? t('offer.counterOne') : t('offer.counterMany', { n: offers.length })}
        </Text>
      )}
      {choose && <Text style={styles.subhead}>{t('offer.choose')}</Text>}
      <View style={[styles.panel, offerStyles.rows]}>
        {offers.map(offer => {
          const address = orderAddress(offer, t);
          const number = '#' + (offer.number ?? '—');
          const pieces = offer.items.reduce((sum, item) => sum + item.quantity, 0);
          const detail = counter
            ? pieces === 1 ? t('alert.onePiece') : t('order.pieces', { n: pieces })
            : offer.address.floor && t('order.floor', { floor: offer.address.floor });
          return choose ? (
            <Button
              key={offer.id}
              label={`${number} · ${address}`}
              disabled={disabled}
              onPress={() => decline([offer])}
            />
          ) : (
            <View key={offer.id}>
              <Text style={[styles.body, styles.strong]}>{address}</Text>
              <Text style={styles.meta}>{detail ? `${number} · ${detail}` : number}</Text>
            </View>
          );
        })}
      </View>
      {counter && !choose && <Text style={styles.meta}>{t('offer.counterHint')}</Text>}
      {!counter && <View style={styles.grow} />}
      {choose ? (
        <>
          <Button label={t('offer.none')} disabled={disabled} onPress={() => decline(offers)} />
          <Button label={t('return.cancel')} onPress={() => setChoosing(false)} />
        </>
      ) : (
        <>
          <Button
            label={t(action)}
            variant={counter ? 'primary' : 'primaryHuge'}
            busy={busy === action}
            disabled={disabled}
            onPress={() => counter ? driver.pickUpOffers(offers) : driver.acceptOffers(offers)}
          />
          <Button
            label={t('alert.cannot')}
            disabled={disabled}
            onPress={() => offers.length > 1 ? setChoosing(true) : decline(offers)}
          />
        </>
      )}
    </>
  );
}

const offerStyles = StyleSheet.create({
  rows: { padding: 14, gap: 12 },
});
