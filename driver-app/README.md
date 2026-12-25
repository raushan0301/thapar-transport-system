# TTMS driver app (Android)

The TTMS website inside an Android app, with background GPS so trips are tracked while
the phone is locked or the driver uses other apps. Only drivers install it; everyone
else uses the website.

The app opens the live website (`server.url` in `capacitor.config.json`), so website
changes reach drivers without a new APK. A new APK is only needed when something in
this folder changes.

## How location sharing works

A minute after the phone is locked Android freezes the web page, and a closed app has no
page at all. So from version 1.1 the page only hands over the driver's trips and a key
(`TtmsDevice.shareTrips`), and Android does the rest (`android/app/src/main/java/com/ttms/driver`):

- `TripLocationService` reads the GPS, saves each point on the phone and sends them every
  15 seconds. It asks the server for the trips every 2 minutes and stops when the trip ends.
- `TripSharing` and `TripAlarmReceiver` start it: at the time a trip's sharing opens, after
  the phone restarts, after an update, and when a phone has closed the app.
- `SharingStore` keeps the trips, the key and the waiting points on the phone.

The key (`server/src/services/phoneKey.js`) can only send locations and read that driver's
own schedule. It lasts 14 days and is renewed by itself.

Version 1.0 shares from the page (`client/src/components/driver/DriverLocationSharing.jsx`).
Android can't start sharing again by itself after "Force stop" in the phone's settings:
the driver has to open the app.

## Build tools (once)

- Node 20+
- Java 21 (`brew install --cask temurin@21`)
- Android SDK command-line tools with platform 35 and build-tools 35

## Build the APK

```bash
cd driver-app
npm install
npm run build:apk
```

The signed APK is written to `android/app/build/outputs/apk/release/app-release.apk`.

## Signing key

The APK is signed with the key in `android/keystore.properties` (kept out of git).
**Back up the .jks file and its passwords.** Without them, a new version can't be
installed over the old one; drivers would have to uninstall and reinstall.

The first key was lost, so version 1.1 (`versionCode` 2) and later use a second one, made on
25 December 2026. `SIGNED_FROM` in `scripts/publish-apk.js` tells the website which installed
versions must be uninstalled first.

## New version

1. Raise `versionCode` and `versionName` in `android/app/build.gradle`.
2. `npm run build:apk` (with `JAVA_HOME` set to Java 21, e.g. `/opt/homebrew/opt/openjdk@21`)
3. `npm run publish:web -- "What changed"` copies it to `client/public/downloads`
   and updates `driver-app.json`.
4. Commit and deploy the website. Drivers see "Update available" in the app, and
   the download page at `/driver-app` serves the new file.
