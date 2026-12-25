import { isNativeApp, TtmsDevice } from './driverDevice';

// Details of the latest driver app, published next to the APK by driver-app/scripts/publish-apk.js
export const fetchLatestApp = async () => {
  const res = await fetch('/downloads/driver-app.json', { cache: 'no-store' });
  if (!res.ok) throw new Error('Driver app details are not available');
  return res.json();
};

// The app installed on this phone, or null on the website
export const installedApp = async () => {
  if (!isNativeApp()) return null;
  try {
    const s = await TtmsDevice.status();
    return { versionName: s.appVersion, versionCode: Number(s.appBuild) || 0 };
  } catch {
    return null;
  }
};

/** The installed app was signed with an earlier key: Android won't update it, it must be uninstalled first. */
export const mustReinstall = (installed, latest) =>
  !!installed && !!latest && installed.versionCode < (latest.signedFrom || 0);

export const apkUrl = (latest) => `${window.location.origin}${latest.file}?v=${latest.versionCode}`;

/** Starts the APK download. Inside the app it opens the phone's browser, which can install it. */
export const downloadApk = async (latest) => {
  const url = apkUrl(latest);
  if (isNativeApp()) {
    try { await TtmsDevice.openInBrowser({ url }); return; } catch { /* fall through */ }
  }
  window.location.href = url;
};

export const formatSize = (bytes) => `${(bytes / 1048576).toFixed(1)} MB`;
