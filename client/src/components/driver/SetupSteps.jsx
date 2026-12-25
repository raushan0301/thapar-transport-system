import React from 'react';
import { CheckCircle2, MapPin, Navigation, Bell, BatteryCharging, Rocket, AlertTriangle } from 'lucide-react';
import { TtmsDevice, needsAutostart, markAutostartDone } from '../../services/driverDevice';
import { setupChanged } from '../../utils/useDeviceSetup';

const STEPS = {
  gps: {
    icon: Navigation,
    title: 'GPS',
    help: () => 'Turn on "Location", then come back',
    run: () => TtmsDevice.openLocationSettings(),
  },
  location: {
    icon: MapPin,
    title: 'Location',
    // Android asks in two parts: first "allow", then "all the time" on its settings screen
    help: (s) => (s.location === 'granted' ? 'Tap Permissions → Location → "Allow all the time"' : 'Tap "While using the app"'),
    run: (s) => (s.location === 'granted' ? TtmsDevice.requestBackgroundLocation() : TtmsDevice.requestLocation()),
  },
  notifications: {
    icon: Bell,
    title: 'Notifications',
    help: () => 'Tap "Allow"',
    run: () => TtmsDevice.requestNotifications(),
  },
  battery: {
    icon: BatteryCharging,
    title: 'Battery',
    help: () => 'Tap "Allow"',
    run: () => TtmsDevice.requestIgnoreBatteryOptimizations(),
  },
  autostart: {
    icon: Rocket,
    title: 'Auto start',
    help: () => 'Turn on TTMS in the list, then come back',
    // Android can't tell us whether it is on, so opening the screen counts as done
    run: async () => { await TtmsDevice.openAutostartSettings(); markAutostartDone(); },
  },
};

/** One row per setup step, with a big "Turn on" button for the ones still off. */
const SetupSteps = ({ status, missing, only }) => {
  if (!status) return null;
  const keys = (only || Object.keys(STEPS))
    .filter((k) => k !== 'autostart' || needsAutostart(status))
    .filter((k) => k !== 'gps' || status.locationEnabled !== undefined);
  const turnOn = async (key) => {
    try { await STEPS[key].run(status); } catch { /* the settings screen may not exist on this phone */ }
    setupChanged();
    setTimeout(setupChanged, 800);
  };
  return (
    <ul className="space-y-3">
      {keys.map((key) => {
        const { icon: Icon, title, help } = STEPS[key];
        const done = !missing.includes(key);
        return (
          <li key={key} className={`p-4 rounded-2xl border-2 ${done ? 'bg-green-50 border-green-200' : 'bg-white border-amber-300'}`}>
            <div className="flex items-center gap-4">
              <Icon className={`w-8 h-8 shrink-0 ${done ? 'text-green-600' : 'text-amber-500'}`} />
              <div className="flex-1 min-w-0">
                <p className="text-lg font-bold text-gray-900">{title}</p>
                {!done && <p className="text-sm text-gray-600">{help(status)}</p>}
              </div>
              {done && <span className="flex items-center gap-1 font-bold text-green-700"><CheckCircle2 className="w-6 h-6" /> ON</span>}
            </div>
            {!done && (
              <button type="button" onClick={() => turnOn(key)}
                className="mt-3 w-full py-3.5 bg-blue-600 active:bg-blue-800 text-white rounded-xl text-lg font-bold">
                Turn on
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
};

/** Shown in place of the OTP or start form until location and notifications are on. */
export const SetupNeeded = ({ status, blocking }) => (
  <div className="space-y-3">
    <p className="flex items-center gap-2 text-lg font-bold text-amber-800">
      <AlertTriangle className="w-6 h-6 shrink-0" /> Turn this on to continue
    </p>
    <SetupSteps status={status} missing={blocking} only={blocking} />
  </div>
);

export default SetupSteps;
