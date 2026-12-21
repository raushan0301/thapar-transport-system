# TTMS driver app (Android)

The TTMS website inside an Android app, with background GPS so trips are tracked while
the phone is locked or the driver uses other apps. Only drivers install it; everyone
else uses the website.

The app opens the live website (`server.url` in `capacitor.config.json`), so website
changes reach drivers without a new APK. A new APK is only needed when something in
this folder changes.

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

## New version

1. Raise `versionCode` and `versionName` in `android/app/build.gradle`.
2. `npm run build:apk` (with `JAVA_HOME` set to Java 21, e.g. `/opt/homebrew/opt/openjdk@21`)
3. `npm run publish:web -- "What changed"` copies it to `client/public/downloads`
   and updates `driver-app.json`.
4. Commit and deploy the website. Drivers see "Update available" in the app, and
   the download page at `/driver-app` serves the new file.
