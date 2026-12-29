import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Navigation, AlertTriangle, MapPinOff, Settings2 } from 'lucide-react';
import { App as CapApp } from '@capacitor/app';
import { useAuth } from '../../context/AuthContext';
import { fetchMySchedule } from '../../services/trackingApi';
import {
  isNativeApp, startWatching, uploadPoints, scheduleTripReminders, keepOneNotificationChannel,
  shareFromPhone, phoneSharingState, keepPhoneKey, fetchScheduleFromPhone,
} from '../../services/driverDevice';
import useDeviceSetup from '../../utils/useDeviceSetup';
import { onTripChanged } from '../../utils/tripEvents';
import { namedNumber } from '../../utils/helpers';

/**
 * Shares the driver's location while a trip's tracking window is open
 * (30 minutes before the trip until it is finished).
 *
 *  - TTMS Android app from version 1.1: the phone does it by itself, also when the app is
 *    closed. This page only hands it the trips and shows how it is going.
 *  - Version 1.0: background GPS with a permanent notification, so the driver can lock the
 *    phone, take calls or use Google Maps. Phone reminders fire when sharing should start,
 *    in case the app was closed. A minute after the phone is locked Android freezes this page:
 *    timers, web requests and redraws stop until the app is opened. It still hands over each
 *    position and answers native calls, so while the page is hidden only those are used.
 *  - Website: only while this page is open and the screen is on, so the screen is kept
 *    awake and the driver is asked to keep it open.
 *
 * Points wait in a queue on the phone when there is no internet and are sent later.
 */

const SCHEDULE_EVERY_MS = 2 * 60 * 1000;
const SEND_EVERY_MS = 15 * 1000;
const SEND_STUCK_MS = 60 * 1000;  // a send that never came back doesn't hold up the next ones
const NO_GPS_AFTER_MS = 60 * 1000; // no position for this long: tell the driver
const LOOK_EVERY_MS = 10 * 1000;
const MIN_MOVE_M = 10;            // save a point each time the car has moved this far
const STILL_EVERY_MS = 30 * 1000; // ...and now and then while it stands still, so it stays "live"
const QUEUE_KEY = 'ttms.gpsQueue';
const MAX_QUEUE = 5000;

const metres = (a, b) => {
  const R = 6371000;
  const rad = (d) => (d * Math.PI) / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2
    + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
};

const SETUP_NAMES = { gps: 'GPS', location: 'Location', notifications: 'Notifications', battery: 'Battery setting', autostart: 'Auto start' };

const loadQueue = () => {
  try { return JSON.parse(localStorage.getItem(QUEUE_KEY)) || {}; } catch { return {}; }
};
const saveQueue = (q) => {
  try { localStorage.setItem(QUEUE_KEY, JSON.stringify(q)); } catch { /* storage full: keep in memory */ }
};

const DriverLocationSharing = () => {
  const { profile } = useAuth();
  const isDriver = profile?.role === 'driver';
  const userId = profile?.id;
  const native = isNativeApp();
  const { pathname } = useLocation();
  const [trip, setTrip] = useState(null);       // the trip being shared
  const [problem, setProblem] = useState(null); // { message, kind }
  const [attempt, setAttempt] = useState(0);    // goes up to start the GPS again
  const [byPhone, setByPhone] = useState(false); // the phone shares by itself
  const { status: device, missing, blocking } = useDeviceSetup(isDriver);
  const locationAllowed = device?.location;
  const problemKind = useRef(null);
  problemKind.current = problem?.kind;
  const queue = useRef(loadQueue());           // request id -> points
  const lastPoint = useRef(null);
  const wakeLock = useRef(null);
  const sending = useRef(0);                    // when the send in progress began, else 0
  const sharing = useRef(null);                 // the trip whose points are saved now
  const stopGps = useRef(null);
  const lastSend = useRef(0);
  const lastCheck = useRef(0);
  const lastFix = useRef(0);
  const nextCheck = useRef(null);

  // Which trip to share: a started trip first, else the next open one
  const refreshSchedule = useCallback(async () => {
    lastCheck.current = Date.now();
    try {
      const frozen = native && document.visibilityState === 'hidden';
      const res = await (frozen ? fetchScheduleFromPhone() : fetchMySchedule());
      if (native && !frozen) await keepPhoneKey(userId);
      const phone = await shareFromPhone(userId, res.trips || []);
      setByPhone(phone);
      // A shared trip is tracked once for the whole car: its queue key is "trip:<id>"
      const trips = (res.trips || []).map((t) => (t.trip_id ? { ...t, request_id: `trip:${t.trip_id}` } : t));
      const open = trips.filter((t) => t.tracking_open);
      const next = open.find((t) => t.current_status === 'in_progress') || open[0] || null;
      setTrip((prev) => (prev?.request_id === next?.request_id ? prev : next));
      // At once, as a frozen page isn't redrawn: the next points are for this trip, or none are
      sharing.current = next?.request_id || null;
      if (!next) stopGps.current?.();

      if (native) {
        scheduleTripReminders(trips, phone);
        // Check again right when the next trip's sharing should start
        clearTimeout(nextCheck.current);
        const soonest = trips
          .map((t) => (t.opens_at ? new Date(t.opens_at).getTime() : Infinity))
          .filter((at) => at > Date.now())
          .sort((a, b) => a - b)[0];
        if (soonest && soonest - Date.now() < SCHEDULE_EVERY_MS) {
          nextCheck.current = setTimeout(refreshSchedule, soonest - Date.now() + 1000);
        }
      }
    } catch { /* keep the current state; try again next time */ }
  }, [native, userId]);

  // Upload queued points; drops a trip's queue if the server says sharing has ended
  const flush = useCallback(async () => {
    const now = Date.now();
    if (now - sending.current < SEND_STUCK_MS) return;
    // In the app this can be out of date while the phone is locked, so just try
    if (!native && !navigator.onLine) return;
    sending.current = now;
    lastSend.current = now;
    try {
      for (const [requestId, points] of Object.entries(queue.current)) {
        if (!points.length) { delete queue.current[requestId]; continue; }
        const batch = points.slice(0, 500);
        try {
          await uploadPoints(requestId, batch);
          // Only what was sent: more points may have been saved meanwhile
          const sent = new Set(batch.map((p) => p.recorded_at));
          queue.current[requestId] = (queue.current[requestId] || []).filter((p) => !sent.has(p.recorded_at));
        } catch (err) {
          const status = err.response?.status;
          if ([403, 404, 409].includes(status)) {
            delete queue.current[requestId]; // not this driver's trip any more, or sharing closed
            if (status === 409) refreshSchedule();
          }
          break; // network trouble: try again later
        }
        if (!queue.current[requestId]?.length) delete queue.current[requestId];
      }
      saveQueue(queue.current);
    } finally {
      if (sending.current === now) sending.current = 0;
    }
  }, [refreshSchedule, native]);

  // Schedule checks; in the app also when it comes back to the front
  useEffect(() => {
    if (!isDriver) return undefined;
    refreshSchedule();
    const timer = setInterval(refreshSchedule, SCHEDULE_EVERY_MS);
    const stopListening = onTripChanged(refreshSchedule); // started or finished: share or stop right away
    let resumeHandle = null;
    if (native) {
      keepOneNotificationChannel();
      CapApp.addListener('resume', () => {
        refreshSchedule();
        flush();
        // Back from the phone's settings, perhaps with location now on
        if (['permission', 'silent'].includes(problemKind.current)) setAttempt((n) => n + 1);
      })
        .then((h) => { resumeHandle = h; })
        .catch(() => {});
    }
    return () => {
      clearInterval(timer);
      stopListening();
      clearTimeout(nextCheck.current);
      resumeHandle?.remove?.();
    };
  }, [isDriver, native, refreshSchedule, flush]);

  // Watch GPS while a trip is open, unless the phone does it by itself
  useEffect(() => {
    if (!isDriver || !trip || byPhone) return undefined;
    sharing.current = trip.request_id;
    lastPoint.current = null;
    lastFix.current = Date.now(); // counted from now

    const stopWatching = startWatching({
      onPoint: (p) => {
        setProblem(null);
        const now = Date.now();
        lastFix.current = now;
        const t = new Date(p.recorded_at).getTime();
        const requestId = sharing.current;
        if (!requestId) return;
        const prev = lastPoint.current?.requestId === requestId ? lastPoint.current : null;
        if (!prev || t - prev.t >= STILL_EVERY_MS || metres(prev, p) >= MIN_MOVE_M) {
          lastPoint.current = { ...p, t, requestId };
          const list = queue.current[requestId] || [];
          list.push(p);
          queue.current[requestId] = list.slice(-MAX_QUEUE);
          saveQueue(queue.current);
        }
        // Not left to the timers: those stop when the phone is locked
        if (!prev || now - lastSend.current >= SEND_EVERY_MS) flush();
        if (now - lastCheck.current >= SCHEDULE_EVERY_MS) refreshSchedule();
      },
      onError: (message, kind) => setProblem({ message, kind }),
    });

    stopGps.current = stopWatching;

    const sender = setInterval(flush, SEND_EVERY_MS);
    const watcher = setInterval(() => {
      if (document.visibilityState !== 'visible' || problemKind.current || Date.now() - lastFix.current < NO_GPS_AFTER_MS) return;
      setProblem({ message: 'No GPS signal. Check that Location is on.', kind: 'silent' });
    }, LOOK_EVERY_MS);
    const online = () => flush();
    window.addEventListener('online', online);

    // Website only: keep the screen on, because GPS stops when it turns off
    const lock = async () => {
      try {
        if (!native && 'wakeLock' in navigator && document.visibilityState === 'visible') {
          wakeLock.current = await navigator.wakeLock.request('screen');
        }
      } catch { /* not supported or refused */ }
    };
    const onVisible = () => { if (document.visibilityState === 'visible') { lock(); flush(); } };
    lock();
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      stopWatching();
      clearInterval(sender);
      clearInterval(watcher);
      window.removeEventListener('online', online);
      document.removeEventListener('visibilitychange', onVisible);
      wakeLock.current?.release?.().catch(() => {});
      wakeLock.current = null;
      flush();
    };
  }, [isDriver, trip, byPhone, native, flush, refreshSchedule, attempt, locationAllowed]);

  // The phone shares by itself: show how that is going
  useEffect(() => {
    if (!isDriver || !trip || !byPhone) return undefined;
    flush(); // points saved by the app's earlier version
    const since = Date.now();
    const look = async () => {
      if (document.visibilityState !== 'visible') return;
      const s = await phoneSharingState();
      if (!s) return;
      if (s.refused || !s.running) refreshSchedule(); // a new key, or start it again
      const quiet = (at) => Date.now() - Math.max(at, since) > NO_GPS_AFTER_MS;
      if (!s.gpsOn) setProblem({ message: 'GPS is off. Turn on Location.', kind: 'silent' });
      else if (quiet(s.fixAt)) setProblem({ message: 'Waiting for GPS signal…', kind: 'signal' });
      else if (s.waiting && quiet(s.sentAt)) setProblem({ message: 'No internet. Your location is saved and sent later.', kind: 'internet' });
      else setProblem(null);
    };
    look();
    const timer = setInterval(look, LOOK_EVERY_MS);
    return () => { clearInterval(timer); setProblem(null); };
  }, [isDriver, trip, byPhone, flush, refreshSchedule]);

  if (!isDriver) return null;

  // In the app: a permission is off. During a trip only the ones that stop sharing matter.
  const toDo = trip ? blocking : missing;
  if (toDo.length) {
    if (pathname === '/driver/app-setup') return null; // already there
    return (
      <div className="fixed bottom-0 inset-x-0 z-[1500] px-3 pb-3 pointer-events-none">
        <Link to="/driver/app-setup" className="max-w-xl mx-auto rounded-2xl shadow-2xl px-4 py-3 flex items-center gap-3 pointer-events-auto bg-amber-500 text-white">
          <Settings2 className="w-6 h-6 shrink-0" />
          <p className="flex-1 font-bold text-white">{toDo.map((k) => SETUP_NAMES[k]).join(', ')} {toDo.length === 1 ? 'is' : 'are'} off</p>
          <span className="px-3 py-1.5 bg-white text-amber-700 rounded-lg text-sm font-bold">Turn on</span>
        </Link>
      </div>
    );
  }
  if (!trip) return null;

  const Icon = problem ? (problem.kind === 'permission' ? MapPinOff : AlertTriangle) : Navigation;
  return (
    <div className="fixed bottom-0 inset-x-0 z-[1500] px-3 pb-3 pointer-events-none">
      <div className={`max-w-xl mx-auto rounded-2xl shadow-2xl px-4 py-3 flex items-center gap-3 pointer-events-auto ${problem ? 'bg-amber-500 text-white' : 'bg-gray-900 text-white'}`}>
        <Icon className={`w-5 h-5 shrink-0 ${problem ? '' : 'animate-pulse text-green-400'}`} />
        <div className="text-sm min-w-0">
          <p className="font-bold text-white">{problem?.message || `Location is ON · ${namedNumber(trip.request_number)}`}</p>
          {!native && <p className="text-xs opacity-80">Keep this page open and the screen on during the trip.</p>}
        </div>
      </div>
    </div>
  );
};

export default DriverLocationSharing;
