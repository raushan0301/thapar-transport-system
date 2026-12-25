import { Capacitor, CapacitorHttp, registerPlugin } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import { accessToken, renewAccess, savedToken } from './session';
import { sendPoints, pointsBody, fetchPhoneKey } from './trackingApi';

/**
 * Where the driver's location comes from, and how points are uploaded:
 *  - in the TTMS Android app from version 1.1: Android does all of it by itself
 *    (shareFromPhone), also when the app is closed or the phone has restarted
 *  - in version 1.0: background GPS with a permanent notification, uploads through native
 *    HTTP (Android slows down web requests from apps in the background)
 *  - on the website: the browser's GPS, only while the page is open
 */

export const isNativeApp = () => Capacitor.isNativePlatform();

const AUTOSTART_KEY = 'ttms.autostartDone';
const BackgroundGeolocation = registerPlugin('BackgroundGeolocation');
// Our own small Android helper: permissions, battery and autostart settings, app version
export const TtmsDevice = registerPlugin('TtmsDevice');

let apiBase = process.env.REACT_APP_API_BASE_URL || 'http://localhost:5001/api/v1';
if (!apiBase.includes('/api/v1')) apiBase = `${apiBase.replace(/\/$/, '')}/api/v1`;

/**
 * Starts watching the location. Calls onPoint({ lat, lng, accuracy, speed, heading, recorded_at })
 * and onError(message, kind). Returns a function that stops watching.
 */
export const startWatching = ({ onPoint, onError }) => {
  if (isNativeApp()) {
    let watcherId = null;
    let stopped = false;
    BackgroundGeolocation.addWatcher(
      {
        backgroundTitle: 'TTMS: Sharing trip location',
        backgroundMessage: 'Stops by itself when the trip ends.',
        requestPermissions: true,
        stale: false,
        distanceFilter: 0, // also while parked, so the car doesn't show as "Signal lost"
      },
      (loc, err) => {
        if (err) {
          onError(err.code === 'NOT_AUTHORIZED'
            ? 'Location is off. Turn on GPS and allow location.'
            : 'Waiting for GPS signal…', err.code === 'NOT_AUTHORIZED' ? 'permission' : 'signal');
          return;
        }
        if (!loc) return;
        onPoint({
          lat: loc.latitude,
          lng: loc.longitude,
          accuracy: loc.accuracy,
          speed: loc.speed,
          heading: loc.bearing,
          recorded_at: new Date(loc.time || Date.now()).toISOString(),
        });
      }
    ).then((id) => {
      if (stopped) BackgroundGeolocation.removeWatcher({ id });
      else watcherId = id;
    }).catch(() => onError('Could not start location sharing.', 'signal'));
    return () => {
      stopped = true;
      if (watcherId) BackgroundGeolocation.removeWatcher({ id: watcherId }).catch(() => {});
    };
  }

  if (!navigator.geolocation) {
    onError('This browser cannot share location.', 'permission');
    return () => {};
  }
  const id = navigator.geolocation.watchPosition(
    (pos) => onPoint({
      lat: pos.coords.latitude,
      lng: pos.coords.longitude,
      accuracy: pos.coords.accuracy,
      speed: pos.coords.speed,
      heading: pos.coords.heading,
      recorded_at: new Date(pos.timestamp || Date.now()).toISOString(),
    }),
    (err) => onError(err.code === 1
      ? 'Location permission is off. Allow location for this site so the requester can see you coming.'
      : 'Waiting for GPS signal…', err.code === 1 ? 'permission' : 'signal'),
    { enableHighAccuracy: true, maximumAge: 5000, timeout: 30000 }
  );
  return () => navigator.geolocation.clearWatch(id);
};

// ── The phone's own key ──────────────────────────────────────────────────────
// A minute after the phone is locked Android freezes the page: positions still arrive, but
// looking up or renewing the sign-in doesn't answer any more. Locations are sent with a key
// of their own, which is ready at hand and lasts two weeks.
const PHONE_KEY = 'ttms.phoneKey'; // { user, key, at }
const KEY_EVERY_MS = 24 * 60 * 60 * 1000;

const savedKey = () => {
  try { return JSON.parse(localStorage.getItem(PHONE_KEY)) || {}; } catch { return {}; }
};
const forgetKey = () => localStorage.removeItem(PHONE_KEY);

/** Gets the phone's key, a new one each day. Undefined if there is none (yet). */
export const keepPhoneKey = async (userId) => {
  if (!isNativeApp() || !userId) return undefined;
  const had = savedKey();
  const mine = had.user === userId ? had.key : undefined;
  if (mine && Date.now() - had.at < KEY_EVERY_MS) return mine;
  try {
    const { key } = await fetchPhoneKey();
    localStorage.setItem(PHONE_KEY, JSON.stringify({ user: userId, key, at: Date.now() }));
    return key;
  } catch { return mine; }
};

/**
 * Hands the driver's trips to the phone, which then shares the location by itself.
 * Returns false if this app version can't, or the phone has no key yet: the page shares then.
 */
export const shareFromPhone = async (userId, trips) => {
  if (!isNativeApp() || !userId) return false;
  try {
    const { refused } = await TtmsDevice.sharingState(); // fails in version 1.0
    if (refused) forgetKey();
    const phoneKey = await keepPhoneKey(userId);
    if (!phoneKey) return false;
    await TtmsDevice.shareTrips({ user: userId, trips, phoneKey, apiBase });
    return true;
  } catch { return false; }
};

/** How the phone's own sharing is going, or null. */
export const phoneSharingState = async () => {
  try { return await TtmsDevice.sharingState(); } catch { return null; }
};

/** The driver signed out: the phone stops sharing and forgets their trips. */
export const forgetPhoneSharing = async () => {
  forgetKey();
  try { await TtmsDevice.stopSharing(); } catch { /* version 1.0 */ }
};

/** Uploads points. Throws an error with response.status on failure, like the website's API calls. */
export const uploadPoints = async (requestId, points) => {
  if (!isNativeApp()) return sendPoints(requestId, points);
  const post = (token) => CapacitorHttp.post({
    url: `${apiBase}/tracking/points`,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token || ''}` },
    data: pointsBody(requestId, points),
    connectTimeout: 15000,
    readTimeout: 15000,
  });
  const { key } = savedKey();
  let res = key ? await post(key) : null;
  if (res?.status === 401) { forgetKey(); res = null; }
  if (!res) {
    const token = savedToken() || await accessToken();
    res = await post(token);
    if (res.status === 401 && token) {
      const renewed = await renewAccess(token);
      if (renewed) res = await post(renewed);
    }
  }
  if (res.status >= 400) {
    const error = new Error(res.data?.message || `Upload failed (${res.status})`);
    error.response = { status: res.status, data: res.data };
    throw error;
  }
  return res.data;
};

/** The driver's trips, asked for by the phone itself: works while the page is frozen. */
export const fetchScheduleFromPhone = async () => {
  const token = savedKey().key || savedToken();
  const res = await CapacitorHttp.get({
    url: `${apiBase}/tracking/my-schedule`,
    headers: { Authorization: `Bearer ${token || ''}` },
    connectTimeout: 15000,
    readTimeout: 15000,
  });
  if (res.status !== 200 || !res.data?.success) throw new Error(`No schedule (${res.status})`);
  return res.data;
};

// A stable number for each trip, used as its reminder's id
const reminderId = (requestId) => {
  let h = 0;
  for (const c of requestId) h = (h * 31 + c.charCodeAt(0)) | 0;
  return Math.abs(h) % 2000000000;
};

// The app keeps one notification category on the phone: the one location sharing uses
// (created by the background location plugin). The reminders plugin adds its own
// "Default" category each time the app starts, so that one is removed again.
const CHANNEL_ID = 'com.equimaps.capacitor_background_geolocation';
export const keepOneNotificationChannel = async () => {
  if (!isNativeApp()) return;
  try { await LocalNotifications.deleteChannel({ id: 'default' }); } catch { /* older Android has no categories */ }
};

/**
 * In the app: a phone reminder at the moment each trip's location sharing starts
 * (30 minutes before). `byItself`: the phone starts sharing without help; otherwise tapping
 * the reminder opens the app, which starts it. Old reminders for trips no longer upcoming
 * are cancelled.
 */
export const scheduleTripReminders = async (trips, byItself = false) => {
  if (!isNativeApp()) return;
  try {
    const perm = await LocalNotifications.checkPermissions();
    if (perm.display !== 'granted') {
      const asked = await LocalNotifications.requestPermissions();
      if (asked.display !== 'granted') return;
    }
    const now = Date.now();
    const wanted = trips
      .filter((t) => t.current_status === 'vehicle_assigned' && t.opens_at && new Date(t.opens_at).getTime() > now + 15000)
      .map((t) => ({
        id: reminderId(t.request_id),
        title: byItself ? 'Trip in 30 minutes' : 'Trip in 30 minutes: share your location',
        body: byItself
          ? `${t.request_number} to ${t.place_of_visit}. Your location is now shared by itself.`
          : `${t.request_number} to ${t.place_of_visit}. Tap to open TTMS and start sharing your location.`,
        channelId: CHANNEL_ID,
        schedule: { at: new Date(t.opens_at), allowWhileIdle: true },
        extra: { request_id: t.request_id, channel: CHANNEL_ID, byItself },
      }));
    const { notifications: pending } = await LocalNotifications.getPending();
    const keep = new Set(wanted.map((n) => n.id));
    const stale = pending.filter((n) => n.extra?.request_id && !keep.has(n.id));
    if (stale.length) await LocalNotifications.cancel({ notifications: stale.map((n) => ({ id: n.id })) });
    const already = new Set(pending.map((n) => n.id));
    // Reminders set by an earlier version had another category or text: set those again
    const fresh = wanted.filter((n) => !already.has(n.id)
      || pending.some((p) => p.id === n.id && (p.extra?.channel !== CHANNEL_ID || !!p.extra?.byItself !== byItself)));
    if (fresh.length) await LocalNotifications.schedule({ notifications: fresh });
  } catch { /* reminders are a backup: never block sharing */ }
};

/** The app's setup state (permissions, battery, autostart). Null on the website. */
export const deviceStatus = async () => {
  if (!isNativeApp()) return null;
  try {
    return { ...(await TtmsDevice.status()), autostartDone: localStorage.getItem(AUTOSTART_KEY) === 'yes' };
  } catch { return null; }
};

// Phone brands whose battery savers stop apps unless "Autostart" is allowed
const AUTOSTART_BRANDS = ['xiaomi', 'redmi', 'poco', 'vivo', 'iqoo', 'oppo', 'realme', 'oneplus', 'huawei', 'honor', 'asus', 'letv', 'meizu'];
export const needsAutostart = (status) => AUTOSTART_BRANDS.some((b) => (status?.manufacturer || '').toLowerCase().includes(b));
export const markAutostartDone = () => localStorage.setItem(AUTOSTART_KEY, 'yes');

// Without these a trip can't be started: the requester couldn't see the car
export const REQUIRED_SETUP = ['gps', 'location', 'notifications'];

/** The setup steps still to do on this phone, from `deviceStatus`. */
export const missingSetup = (status) => (status ? [
  status.locationEnabled === false && 'gps', // the phone's own Location switch (version 1.1 tells us)
  (status.location !== 'granted' || !status.backgroundLocation) && 'location',
  !status.notifications && 'notifications',
  !status.ignoringBatteryOptimizations && 'battery',
  needsAutostart(status) && !status.autostartDone && 'autostart',
].filter(Boolean) : []);
