import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Navigation, AlertTriangle, MapPinOff, Settings2 } from 'lucide-react';
import { App as CapApp } from '@capacitor/app';
import { useAuth } from '../../context/AuthContext';
import { fetchMySchedule } from '../../services/trackingApi';
import {
  isNativeApp, startWatching, uploadPoints, scheduleTripReminders, deviceStatus,
} from '../../services/driverDevice';

/**
 * Shares the driver's location while a trip's tracking window is open
 * (30 minutes before the trip until it is finished).
 *
 *  - TTMS Android app: background GPS with a permanent notification, so the driver can
 *    lock the phone, take calls or use Google Maps. Phone reminders fire when sharing
 *    should start, in case the app was closed.
 *  - Website: only while this page is open and the screen is on, so the screen is kept
 *    awake and the driver is asked to keep it open.
 *
 * Points wait in a queue on the phone when there is no internet and are sent later.
 */

const SCHEDULE_EVERY_MS = 2 * 60 * 1000;
const SEND_EVERY_MS = 15 * 1000;
const MIN_GAP_MS = 5 * 1000;   // at most one point every 5 seconds
const MIN_MOVE_M = 10;          // ...unless the car moved at least this far
const QUEUE_KEY = 'ttms.gpsQueue';
const MAX_QUEUE = 5000;

const metres = (a, b) => {
  const R = 6371000;
  const rad = (d) => (d * Math.PI) / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2
    + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
};

const loadQueue = () => {
  try { return JSON.parse(localStorage.getItem(QUEUE_KEY)) || {}; } catch { return {}; }
};
const saveQueue = (q) => {
  try { localStorage.setItem(QUEUE_KEY, JSON.stringify(q)); } catch { /* storage full: keep in memory */ }
};

const DriverLocationSharing = () => {
  const { profile } = useAuth();
  const isDriver = profile?.role === 'driver';
  const native = isNativeApp();
  const [trip, setTrip] = useState(null);       // the trip being shared
  const [problem, setProblem] = useState(null); // { message, kind }
  const [setupMissing, setSetupMissing] = useState(0);
  const queue = useRef(loadQueue());           // request id -> points
  const lastPoint = useRef(null);
  const wakeLock = useRef(null);
  const sending = useRef(false);
  const nextCheck = useRef(null);

  // Which trip to share: a started trip first, else the next open one
  const refreshSchedule = useCallback(async () => {
    try {
      const res = await fetchMySchedule();
      // A shared trip is tracked once for the whole car: its queue key is "trip:<id>"
      const trips = (res.trips || []).map((t) => (t.trip_id ? { ...t, request_id: `trip:${t.trip_id}` } : t));
      const open = trips.filter((t) => t.tracking_open);
      const next = open.find((t) => t.current_status === 'in_progress') || open[0] || null;
      setTrip((prev) => (prev?.request_id === next?.request_id ? prev : next));

      if (native) {
        scheduleTripReminders(trips);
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
  }, [native]);

  // Upload queued points; drops a trip's queue if the server says sharing has ended
  const flush = useCallback(async () => {
    if (sending.current || !navigator.onLine) return;
    sending.current = true;
    try {
      for (const [requestId, points] of Object.entries(queue.current)) {
        if (!points.length) { delete queue.current[requestId]; continue; }
        const batch = points.slice(0, 500);
        try {
          await uploadPoints(requestId, batch);
          queue.current[requestId] = points.slice(batch.length);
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
      sending.current = false;
    }
  }, [refreshSchedule]);

  // Schedule checks; in the app also when it comes back to the front
  useEffect(() => {
    if (!isDriver) return undefined;
    refreshSchedule();
    const timer = setInterval(refreshSchedule, SCHEDULE_EVERY_MS);
    let resumeHandle = null;
    if (native) {
      CapApp.addListener('resume', () => { refreshSchedule(); flush(); })
        .then((h) => { resumeHandle = h; })
        .catch(() => {});
      deviceStatus().then((s) => setSetupMissing(s?.missing?.length || 0));
    }
    return () => {
      clearInterval(timer);
      clearTimeout(nextCheck.current);
      resumeHandle?.remove?.();
    };
  }, [isDriver, native, refreshSchedule, flush]);

  // Watch GPS while a trip is open
  useEffect(() => {
    if (!isDriver || !trip) return undefined;
    const requestId = trip.request_id;

    const stopWatching = startWatching({
      onPoint: (p) => {
        setProblem(null);
        const t = new Date(p.recorded_at).getTime();
        const prev = lastPoint.current;
        if (prev && t - prev.t < MIN_GAP_MS && metres(prev, p) < MIN_MOVE_M) return;
        lastPoint.current = { ...p, t };
        const list = queue.current[requestId] || [];
        list.push(p);
        queue.current[requestId] = list.slice(-MAX_QUEUE);
        saveQueue(queue.current);
      },
      onError: (message, kind) => setProblem({ message, kind }),
    });

    const sender = setInterval(flush, SEND_EVERY_MS);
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
      window.removeEventListener('online', online);
      document.removeEventListener('visibilitychange', onVisible);
      wakeLock.current?.release?.().catch(() => {});
      wakeLock.current = null;
      flush();
    };
  }, [isDriver, trip, native, flush]);

  if (!isDriver) return null;

  // In the app, before any trip: remind the driver to finish setup
  if (!trip) {
    if (!native || !setupMissing) return null;
    return (
      <div className="fixed bottom-0 inset-x-0 z-[1500] px-3 pb-3 pointer-events-none">
        <Link to="/driver/app-setup" className="max-w-xl mx-auto rounded-2xl shadow-2xl px-4 py-3 flex items-center gap-3 pointer-events-auto bg-amber-500 text-white">
          <Settings2 className="w-5 h-5 shrink-0" />
          <p className="text-sm font-bold">Finish app setup: {setupMissing} step{setupMissing === 1 ? '' : 's'} left, so trips are tracked reliably</p>
        </Link>
      </div>
    );
  }

  const Icon = problem ? (problem.kind === 'permission' ? MapPinOff : AlertTriangle) : Navigation;
  return (
    <div className="fixed bottom-0 inset-x-0 z-[1500] px-3 pb-3 pointer-events-none">
      <div className={`max-w-xl mx-auto rounded-2xl shadow-2xl px-4 py-3 flex items-start gap-3 pointer-events-auto ${problem ? 'bg-amber-500 text-white' : 'bg-gray-900 text-white'}`}>
        <Icon className={`w-5 h-5 mt-0.5 shrink-0 ${problem ? '' : 'animate-pulse text-green-400'}`} />
        <div className="text-sm">
          <p className="font-bold">{problem?.message || `Sharing your location · ${trip.request_number}`}</p>
          <p className="text-xs opacity-80">
            {native
              ? 'You can lock the phone, take calls or use Google Maps. Sharing stops by itself when you finish the trip.'
              : 'Keep this screen open and switched on during the trip. Location stops if you lock the phone or switch apps.'}
          </p>
          {native && problem?.kind === 'permission' && (
            <Link to="/driver/app-setup" className="text-xs font-bold underline">Open app setup</Link>
          )}
        </div>
      </div>
    </div>
  );
};

export default DriverLocationSharing;
