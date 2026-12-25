import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { RefreshCw, X } from 'lucide-react';
import { fetchLatestApp, installedApp, mustReinstall } from '../../services/driverAppInfo';

const DISMISS_KEY = 'ttms.updateDismissed';

/** In the driver app: a small notice when a newer APK is on the website. */
const AppUpdateNotice = () => {
  const [latest, setLatest] = useState(null);
  const [reinstall, setReinstall] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const mine = await installedApp();
      if (!mine) return; // website: nothing to update
      try {
        const newest = await fetchLatestApp();
        const dismissed = Number(localStorage.getItem(DISMISS_KEY)) || 0;
        if (!cancelled && newest.versionCode > mine.versionCode && newest.versionCode > dismissed) {
          setReinstall(mustReinstall(mine, newest));
          setLatest(newest);
        }
      } catch { /* offline: check next launch */ }
    })();
    return () => { cancelled = true; };
  }, []);

  if (!latest) return null;
  return (
    <div className="fixed top-3 inset-x-0 z-[1600] px-3 pointer-events-none">
      <div className="max-w-md mx-auto bg-blue-900 text-white rounded-2xl shadow-2xl px-4 py-3 flex items-center gap-3 pointer-events-auto">
        <RefreshCw className="w-5 h-5 shrink-0" />
        <Link to="/driver-app" onClick={() => setLatest(null)} className="flex-1 text-sm">
          <span className="font-bold">Update available: TTMS {latest.versionName}</span>
          <span className="block text-xs opacity-80">{reinstall ? 'Tap to see how. Not during a trip.' : 'Tap to download and install it'}</span>
        </Link>
        <button type="button" aria-label="Later"
          onClick={() => { localStorage.setItem(DISMISS_KEY, String(latest.versionCode)); setLatest(null); }}
          className="p-1 opacity-80 hover:opacity-100">
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
};

export default AppUpdateNotice;
