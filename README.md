# The Small Driver

The phone app for a store's own delivery drivers, part of **Smart Delivery Dispatch** in The Small POS.

Η εφαρμογή για τους διανομείς του καταστήματος, μέρος του **Smart Delivery Dispatch** του The Small POS.

## Download / Λήψη

Download the latest APK from [Releases](../../releases/latest) and open it on your Android phone.

Κατεβάστε το πιο πρόσφατο APK από τα [Releases](../../releases/latest) και ανοίξτε το στο κινητό σας Android.

The app works only with a store that uses Smart Delivery Dispatch. To connect it, scan the pairing code shown on the **Driver phones** screen of the store's till.

Η εφαρμογή λειτουργεί μόνο με κατάστημα που χρησιμοποιεί το Smart Delivery Dispatch. Για να συνδεθεί, σκανάρετε τον κωδικό σύνδεσης της οθόνης **Κινητά διανομέων** στο ταμείο του καταστήματος.

## What it does / Τι κάνει

- **Duty:** on duty, on a break and off duty.
- **Orders:** the orders assigned to you, with a map and a call button.
- **New orders:** the phone rings for each new order until you accept it.
- **Returns:** returning an order you could not deliver.
- **Shift:** your shift, with the cash to hand in.
- **Languages and look:** six languages (Greek, English, German, French, Italian, Albanian) and a dark theme.

Your location is sent to your store only while you are on duty.

Η θέση σας στέλνεται στο κατάστημα μόνο όσο είστε σε υπηρεσία.

## Build from source

You need Node.js 22.11 or newer, JDK 17 and the Android SDK.

```sh
npm ci
npm test
cd android && ./gradlew testDebugUnitTest
```

A release build needs the HTTPS address of the store server and a release signing key of your own. This repository contains no signing key.

```sh
cd android && ./gradlew assembleRelease -PDISPATCH_BASE_URL=https://your-server.example
```
