import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Navigation, AlertTriangle, MapPinOff } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { fetchMySchedule, sendPoints } from '../../services/trackingApi';

/**
 * Shares the driver's location from the website while a trip's tracking window is open
 * (30 minutes before the trip until it is finished).
 *
 * A website only gets GPS while this page is open and the screen is on, so the screen is
 * kept awake and the driver is asked to keep it open. The Android driver app does this
 * in the background instead and skips this component.
 */

const SCHEDULE_EVERY_MS = 2 * 60 * 1000;
const SEND_EVERY_MS = 15 * 1000;
const MIN_GAP_MS = 5 * 1000;   // at most one point every 5 seconds
const MIN_MOVE_M = 10;          // ...unless the car moved at least this far
const QUEUE_KEY = 'ttms.gpsQueue';
const MAX_QUEUE = 2000;

const inNativeApp = () => !!window.Capacitor?.isNativePlatform?.();

const metres = (a, b) => {
  const R = 6371000;
  const rad = (d) => (d * Math.PI) / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2
    + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
};

// Unsent points survive a page reload or a lost connection
const loadQueue = () => {
  try { return JSON.parse(localStorage.getItem(QUEUE_KEY)) || {}; } catch { return {}; }
};
const saveQueue = (q) => {
  try { localStorage.setItem(QUEUE_KEY, JSON.stringify(q)); } catch { /* storage full: keep in memory */ }
};

const DriverLocationSharing = () => {
  const { profile } = useAuth();
  const isDriver = profile?.role === 'driver' && !inNativeApp();
  const [trip, setTrip] = useState(null);       // the trip being shared
  const [problem, setProblem] = useState(null); // permission or GPS problem
  const queue = useRef(loadQueue());           // request id -> points
  const lastPoint = useRef(null);
  const watchId = useRef(null);
  const wakeLock = useRef(null);
  const sending = useRef(false);

  // Which trip to share: a started trip first, else the next open one
  const refreshSchedule = useCallback(async () => {
    try {
      const res = await fetchMySchedule();
      const open = (res.trips || []).filter((t) => t.tracking_open);
      const next = open.find((t) => t.current_status === 'in_progress') || open[0] || null;
      setTrip((prev) => (prev?.request_id === next?.request_id ? prev : next));
    } catch { /* keep the current state; try again next time */ }
  }, []);

  useEffect(() => {
    if (!isDriver) return undefined;
    refreshSchedule();
    const timer = setInterval(refreshSchedule, SCHEDULE_EVERY_MS);
    return () => clearInterval(timer);
  }, [isDriver, refreshSchedule]);

  // Upload queued points; drops a trip's queue if the server says sharing has ended
  const flush = useCallback(async () => {
    if (sending.current || !navigator.onLine) return;
    sending.current = true;
    try {
      for (const [requestId, points] of Object.entries(queue.current)) {
        if (!points.length) continue;
        const batch = points.slice(0, 500);
        try {
          await sendPoints(requestId, batch);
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

  // Watch GPS while a trip is open
  useEffect(() => {
    if (!isDriver || !trip) return undefined;
    if (!navigator.geolocation) { setProblem('This browser cannot share location.'); return undefined; }

    const requestId = trip.request_id;
    watchId.current = navigator.geolocation.watchPosition(
      (pos) => {
        setProblem(null);
        const p = {
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: pos.coords.accuracy,
          speed: pos.coords.speed,
          heading: pos.coords.heading,
          recorded_at: new Date(pos.timestamp || Date.now()).toISOString(),
        };
        const prev = lastPoint.current;
        const t = new Date(p.recorded_at).getTime();
        if (prev && t - prev.t < MIN_GAP_MS && metres(prev, p) < MIN_MOVE_M) return;
        lastPoint.current = { ...p, t };
        const list = queue.current[requestId] || [];
        list.push(p);
        queue.current[requestId] = list.slice(-MAX_QUEUE);
        saveQueue(queue.current);
      },
      (err) => setProblem(err.code === 1
        ? 'Location permission is off. Allow location for this site so the requester can see you coming.'
        : 'Waiting for GPS signal…'),
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 30000 }
    );

    const sender = setInterval(flush, SEND_EVERY_MS);
    const online = () => flush();
    window.addEventListener('online', online);

    // Keep the screen on: GPS stops when it turns off
    const lock = async () => {
      try {
        if ('wakeLock' in navigator && document.visibilityState === 'visible') {
          wakeLock.current = await navigator.wakeLock.request('screen');
        }
      } catch { /* not supported or refused */ }
    };
    const onVisible = () => { if (document.visibilityState === 'visible') { lock(); flush(); } };
    lock();
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      navigator.geolocation.clearWatch(watchId.current);
      clearInterval(sender);
      window.removeEventListener('online', online);
      document.removeEventListener('visibilitychange', onVisible);
      wakeLock.current?.release?.().catch(() => {});
      wakeLock.current = null;
      flush();
    };
  }, [isDriver, trip, flush]);

  if (!isDriver || !trip) return null;

  return (
    <div className="fixed bottom-0 inset-x-0 z-[1500] px-3 pb-3 pointer-events-none">
      <div className={`max-w-xl mx-auto rounded-2xl shadow-2xl px-4 py-3 flex items-start gap-3 pointer-events-auto ${problem ? 'bg-amber-500 text-white' : 'bg-gray-900 text-white'}`}>
        {problem
          ? (problem.startsWith('Location permission') ? <MapPinOff className="w-5 h-5 mt-0.5 shrink-0" /> : <AlertTriangle className="w-5 h-5 mt-0.5 shrink-0" />)
          : <Navigation className="w-5 h-5 mt-0.5 shrink-0 animate-pulse text-green-400" />}
        <div className="text-sm">
          <p className="font-bold">
            {problem || `Sharing your location · ${trip.request_number}`}
          </p>
          <p className="text-xs opacity-80">
            Keep this screen open and switched on during the trip. Location stops if you lock the phone or switch apps.
          </p>
        </div>
      </div>
    </div>
  );
};

export default DriverLocationSharing;
