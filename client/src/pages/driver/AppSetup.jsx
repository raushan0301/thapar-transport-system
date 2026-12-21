import React, { useCallback, useEffect, useState } from 'react';
import { App as CapApp } from '@capacitor/app';
import { CheckCircle2, Circle, MapPin, Bell, BatteryCharging, Rocket, Smartphone, ShieldCheck } from 'lucide-react';
import DashboardLayout from '../../components/layout/DashboardLayout';
import { isNativeApp, TtmsDevice, deviceStatus } from '../../services/driverDevice';

// Phone brands whose battery savers stop apps unless "Autostart" is allowed
const AUTOSTART_BRANDS = ['xiaomi', 'redmi', 'poco', 'vivo', 'iqoo', 'oppo', 'realme', 'oneplus', 'huawei', 'honor', 'asus', 'letv', 'meizu'];
const AUTOSTART_KEY = 'ttms.autostartDone';

const Step = ({ done, icon: Icon, title, text, action, onAction, optional }) => (
  <li className={`p-4 rounded-2xl border ${done ? 'bg-green-50 border-green-200' : 'bg-white border-gray-200'}`}>
    <div className="flex items-start gap-3">
      {done ? <CheckCircle2 className="w-6 h-6 text-green-600 shrink-0" /> : <Circle className="w-6 h-6 text-gray-300 shrink-0" />}
      <div className="flex-1">
        <p className="font-bold text-gray-900 flex items-center gap-2">
          <Icon className="w-4 h-4 text-gray-500" /> {title}
          {optional && <span className="text-[10px] font-bold text-gray-400 uppercase">Recommended</span>}
        </p>
        <p className="text-sm text-gray-600 mt-1">{text}</p>
        {!done && action && (
          <button type="button" onClick={onAction} className="mt-3 px-4 py-2 bg-blue-600 text-white rounded-xl text-sm font-bold">
            {action}
          </button>
        )}
      </div>
    </div>
  </li>
);

/**
 * TTMS driver app: one-time phone setup so trips are tracked reliably in the background.
 */
const AppSetup = () => {
  const [status, setStatus] = useState(null);
  const [autostartDone, setAutostartDone] = useState(() => localStorage.getItem(AUTOSTART_KEY) === 'yes');
  const native = isNativeApp();

  const refresh = useCallback(async () => setStatus(await deviceStatus()), []);

  useEffect(() => {
    if (!native) return undefined;
    refresh();
    // Coming back from a settings screen: check again
    let handle = null;
    CapApp.addListener('resume', refresh).then((h) => { handle = h; }).catch(() => {});
    return () => handle?.remove?.();
  }, [native, refresh]);

  const run = (fn) => async () => {
    try { await fn(); } catch { /* the settings screen may not exist on this phone */ }
    setTimeout(refresh, 800);
  };

  if (!native) {
    return (
      <DashboardLayout>
        <div className="max-w-xl mx-auto bg-white rounded-2xl border border-gray-200 p-6 text-center space-y-3">
          <Smartphone className="w-10 h-10 text-blue-600 mx-auto" />
          <h1 className="text-xl font-bold text-gray-900">App setup is for the TTMS driver app</h1>
          <p className="text-sm text-gray-600">Open this page inside the TTMS app on your Android phone.</p>
        </div>
      </DashboardLayout>
    );
  }

  const brand = (status?.manufacturer || '').toLowerCase();
  const needsAutostart = AUTOSTART_BRANDS.some((b) => brand.includes(b));
  const steps = status ? [
    status.location === 'granted',
    status.backgroundLocation,
    status.notifications,
    status.ignoringBatteryOptimizations,
    !needsAutostart || autostartDone,
  ] : [];
  const left = steps.filter((d) => !d).length;

  return (
    <DashboardLayout>
      <div className="max-w-xl mx-auto space-y-4">
        <div className="flex items-center gap-3">
          <ShieldCheck className="w-8 h-8 text-blue-600" />
          <div>
            <h1 className="text-2xl font-bold text-gray-900">App Setup</h1>
            <p className="text-sm text-gray-600">
              {status ? (left ? `${left} step${left === 1 ? '' : 's'} left` : 'All done. Your trips will be tracked reliably.') : 'Checking your phone…'}
            </p>
          </div>
        </div>
        <p className="text-sm text-gray-600">
          Do this once. It lets TTMS share your location during trips even when the phone is locked or
          you are using another app. Location is only shared from 30 minutes before a trip until you finish it.
        </p>

        {status && (
          <ul className="space-y-3">
            <Step done={status.location === 'granted'} icon={MapPin} title="Allow location"
              text="Needed to share where you are during a trip."
              action="Allow location" onAction={run(() => TtmsDevice.requestLocation())} />
            <Step done={status.backgroundLocation} icon={MapPin} title={'Location: "Allow all the time"'}
              text={'Lets sharing start by itself before a trip. In the next screen choose Permissions → Location → "Allow all the time".'}
              action="Open settings" onAction={run(() => TtmsDevice.requestBackgroundLocation())} />
            <Step done={status.notifications} icon={Bell} title="Allow notifications"
              text="Shows the 'Sharing trip location' notice and trip reminders. Android needs this to keep sharing in the background."
              action="Allow notifications" onAction={run(() => TtmsDevice.requestNotifications())} />
            <Step done={status.ignoringBatteryOptimizations} icon={BatteryCharging} title="Battery: no restrictions"
              text={'Stops the phone from closing TTMS to save battery. Choose "Allow" (or "Unrestricted" / "Don\'t optimise").'}
              action="Change battery setting" onAction={run(() => TtmsDevice.requestIgnoreBatteryOptimizations())} />
            {needsAutostart && (
              <Step done={autostartDone} icon={Rocket} title="Allow Autostart" optional
                text={`${status.manufacturer} phones close apps in the background unless Autostart is on. Turn it on for TTMS, then come back and tap "I've done this".`}
                action="Open Autostart settings"
                onAction={run(async () => {
                  await TtmsDevice.openAutostartSettings();
                })} />
            )}
          </ul>
        )}

        {needsAutostart && !autostartDone && status && (
          <button type="button" onClick={() => { localStorage.setItem(AUTOSTART_KEY, 'yes'); setAutostartDone(true); }}
            className="w-full py-3 border-2 border-gray-300 rounded-xl text-sm font-bold text-gray-700">
            I've turned on Autostart
          </button>
        )}

        <div className="text-xs text-gray-500 space-y-1 pt-2">
          <p>Tip: keep a car charger connected on long trips. GPS uses battery.</p>
          {status && <p>{status.manufacturer} {status.model} · Android {status.androidVersion} · TTMS {status.appVersion}</p>}
        </div>
      </div>
    </DashboardLayout>
  );
};

export default AppSetup;
