import { useCallback, useEffect, useState } from 'react';
import { App as CapApp } from '@capacitor/app';
import { isNativeApp, deviceStatus, missingSetup, REQUIRED_SETUP } from '../services/driverDevice';

const CHANGED = 'ttms:setup-changed';
const CHECK_EVERY_MS = 10 * 1000;

/** Tells every part of the app to check the phone's settings again. */
export const setupChanged = () => window.dispatchEvent(new Event(CHANGED));

/**
 * The driver app's phone setup, kept current: checked when the app comes back to the
 * front, after each setup step, and every few seconds, so a permission that is turned
 * on or off shows straight away.
 *
 *   missing   setup steps still to do ('location', 'notifications', 'battery', 'autostart')
 *   blocking  the missing ones without which a trip can't be started
 *
 * On the website, or if the phone can't be checked, nothing is missing.
 */
const useDeviceSetup = (enabled = true) => {
  const native = enabled && isNativeApp();
  const [status, setStatus] = useState(null);

  const refresh = useCallback(async () => {
    const next = await deviceStatus();
    // Same answer as before: don't redraw
    if (next) setStatus((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
  }, []);

  useEffect(() => {
    if (!native) return undefined;
    refresh();
    const timer = setInterval(() => { if (document.visibilityState === 'visible') refresh(); }, CHECK_EVERY_MS);
    window.addEventListener(CHANGED, refresh);
    let handle = null;
    let gone = false;
    CapApp.addListener('resume', refresh)
      .then((h) => { if (gone) h.remove(); else handle = h; })
      .catch(() => {});
    return () => {
      gone = true;
      clearInterval(timer);
      window.removeEventListener(CHANGED, refresh);
      handle?.remove?.();
    };
  }, [native, refresh]);

  const missing = native ? missingSetup(status) : [];
  return { native, status, missing, blocking: missing.filter((s) => REQUIRED_SETUP.includes(s)), refresh };
};

export default useDeviceSetup;
