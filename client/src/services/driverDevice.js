import { Capacitor, CapacitorHttp, registerPlugin } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import { accessToken, renewAccess } from './session';
import { sendPoints, pointsBody } from './trackingApi';

/**
 * Where the driver's location comes from, and how points are uploaded:
 *  - in the TTMS Android app: background GPS with a permanent notification, uploads
 *    through native HTTP (Android slows down web requests from apps in the background)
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
  const token = await accessToken();
  let res = await post(token);
  if (res.status === 401 && token) {
    const renewed = await renewAccess(token);
    if (renewed) res = await post(renewed);
  }
  if (res.status >= 400) {
    const error = new Error(res.data?.message || `Upload failed (${res.status})`);
    error.response = { status: res.status, data: res.data };
    throw error;
  }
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
 * (30 minutes before). Tapping it opens the app, which starts sharing. Old reminders
 * for trips no longer upcoming are cancelled.
 */
export const scheduleTripReminders = async (trips) => {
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
        title: 'Trip in 30 minutes: share your location',
        body: `${t.request_number} to ${t.place_of_visit}. Tap to open TTMS and start sharing your location.`,
        channelId: CHANNEL_ID,
        schedule: { at: new Date(t.opens_at), allowWhileIdle: true },
        extra: { request_id: t.request_id, channel: CHANNEL_ID },
      }));
    const { notifications: pending } = await LocalNotifications.getPending();
    const keep = new Set(wanted.map((n) => n.id));
    const stale = pending.filter((n) => n.extra?.request_id && !keep.has(n.id));
    if (stale.length) await LocalNotifications.cancel({ notifications: stale.map((n) => ({ id: n.id })) });
    const already = new Set(pending.map((n) => n.id));
    // Reminders set by an earlier version used the other category: set those again
    const fresh = wanted.filter((n) => !already.has(n.id)
      || pending.some((p) => p.id === n.id && p.extra?.channel !== CHANNEL_ID));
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
export const REQUIRED_SETUP = ['location', 'notifications'];

/** The setup steps still to do on this phone, from `deviceStatus`. */
export const missingSetup = (status) => (status ? [
  (status.location !== 'granted' || !status.backgroundLocation) && 'location',
  !status.notifications && 'notifications',
  !status.ignoringBatteryOptimizations && 'battery',
  needsAutostart(status) && !status.autostartDone && 'autostart',
].filter(Boolean) : []);
