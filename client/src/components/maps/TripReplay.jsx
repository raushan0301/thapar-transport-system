import React, { useEffect, useMemo, useRef, useState } from 'react';
import { MapContainer, TileLayer, Marker, Polyline, Popup, CircleMarker, useMap } from 'react-leaflet';
import { Play, Pause, RotateCcw, History, AlertTriangle, CheckCircle2 } from 'lucide-react';
import { TILE_URL, TILE_ATTRIBUTION, DEFAULT_CENTER, pickupIcon, destinationIcon } from './mapBasics';
import { metresBetween } from '../../utils/geo';
import AnimatedCar from './AnimatedCar';
import { fetchTripTracking } from '../../services/trackingApi';
import { onTripChanged } from '../../utils/tripEvents';

const GAP_MS = 2 * 60 * 1000;
const STOP_MS = 5 * 60 * 1000;
const STOP_RADIUS_M = 60;
const SPEEDS = [10, 60, 300];

const fmtTime = (ms) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const fmtDuration = (ms) => {
  const mins = Math.round(ms / 60000);
  return mins < 60 ? `${mins} min` : `${Math.floor(mins / 60)} h ${mins % 60} min`;
};

// Solid lines where points came in steadily; dashed lines across gaps with no signal
const splitSegments = (pts) => {
  const solid = [];
  const gaps = [];
  let current = [];
  pts.forEach((p, i) => {
    if (i > 0 && p.t - pts[i - 1].t > GAP_MS) {
      if (current.length > 1) solid.push(current);
      gaps.push([[pts[i - 1].lat, pts[i - 1].lng], [p.lat, p.lng]]);
      current = [];
    }
    current.push([p.lat, p.lng]);
  });
  if (current.length > 1) solid.push(current);
  return { solid, gaps };
};

// Places the car stayed within ~60 m for more than 5 minutes
const findStops = (pts) => {
  const stops = [];
  let i = 0;
  while (i < pts.length) {
    let j = i;
    while (j + 1 < pts.length && metresBetween(pts[i], pts[j + 1]) < STOP_RADIUS_M) j += 1;
    const span = pts[j].t - pts[i].t;
    if (span >= STOP_MS) {
      stops.push({ lat: pts[i].lat, lng: pts[i].lng, from: pts[i].t, to: pts[j].t });
      i = j + 1;
    } else {
      i += 1;
    }
  }
  return stops;
};

const FitAll = ({ bounds }) => {
  const map = useMap();
  useEffect(() => {
    if (bounds.length > 1) map.fitBounds(bounds, { padding: [40, 40], maxZoom: 16 });
    else if (bounds.length === 1) map.setView(bounds[0], 15);
  }, [map, bounds]);
  return null;
};

/** Replays a finished trip's route, with stops, signal gaps and the GPS vs meter check. */
const TripReplay = ({ requestId }) => {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(60);
  const [at, setAt] = useState(0); // replay time, ms since the first point
  const frame = useRef(null);

  useEffect(() => {
    fetchTripTracking(requestId).then(setData).catch((e) => setError(e.message || 'Could not load the route'));
    // The Admin corrected the meter: take the new figures, and keep the map if that fails
    return onTripChanged(() => {
      fetchTripTracking(requestId)
        .then((now) => setData((d) => (d ? { ...d, trip: { ...d.trip, gps: now.trip.gps, billed_km: now.trip.billed_km } } : now)))
        .catch(() => {});
    });
  }, [requestId]);

  // Only the trip itself (from the start), not the drive to the pickup
  const pts = useMemo(() => {
    if (!data) return [];
    const from = data.trip.trip_started_at;
    return data.points
      .filter((p) => !from || p.recorded_at >= from)
      .map((p) => ({ ...p, t: new Date(p.recorded_at).getTime() }));
  }, [data]);
  const start = pts[0]?.t || 0;
  const total = pts.length ? pts[pts.length - 1].t - start : 0;
  const { solid, gaps } = useMemo(() => splitSegments(pts), [pts]);
  const stops = useMemo(() => findStops(pts), [pts]);

  // Playback clock
  useEffect(() => {
    if (!playing) return undefined;
    let prev = performance.now();
    const step = (now) => {
      const dt = (now - prev) * speed;
      prev = now;
      setAt((a) => {
        const next = Math.min(total, a + dt);
        if (next >= total) setPlaying(false);
        return next;
      });
      frame.current = requestAnimationFrame(step);
    };
    frame.current = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame.current);
  }, [playing, speed, total]);

  // Where the car is at the replay time, between two recorded points
  const car = useMemo(() => {
    if (!pts.length) return null;
    const t = start + at;
    let i = pts.findIndex((p) => p.t >= t);
    if (i <= 0) return pts[i === -1 ? pts.length - 1 : 0];
    const a = pts[i - 1];
    const b = pts[i];
    const k = b.t === a.t ? 1 : (t - a.t) / (b.t - a.t);
    return { lat: a.lat + (b.lat - a.lat) * k, lng: a.lng + (b.lng - a.lng) * k };
  }, [pts, at, start]);
  const done = useMemo(() => pts.filter((p) => p.t <= start + at).map((p) => [p.lat, p.lng]), [pts, at, start]);

  const bounds = useMemo(() => {
    const b = pts.map((p) => [p.lat, p.lng]);
    if (data?.trip.pickup) b.push([data.trip.pickup.lat, data.trip.pickup.lng]);
    if (data?.trip.destination) b.push([data.trip.destination.lat, data.trip.destination.lng]);
    return b;
  }, [pts, data]);

  if (error) return null;
  if (!data) return <div className="bg-white rounded-xl border border-gray-200 h-72 animate-pulse" />;
  const { pickup, destination, gps, billed_km: billedKm } = data.trip;
  // One line for each car, with what its GPS and its meter measured
  const measured = (gps?.cars || [gps]).filter((c) => c?.distance_km != null);
  const mismatch = measured.some((c) => c.meter_mismatch && !c.meter_corrected);
  if (pts.length < 2 && !pickup && !destination) return null;

  return (
    <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
      <div className="p-4 flex items-center gap-3 border-b border-gray-100">
        <History className="w-5 h-5 text-blue-600" />
        <div>
          <h2 className="text-lg font-bold text-gray-900">Trip Route</h2>
          <p className="text-xs text-gray-500">
            {pts.length >= 2 ? `${fmtTime(start)} – ${fmtTime(start + total)} · ${stops.length} stop${stops.length === 1 ? '' : 's'} over 5 min` : 'No GPS route was recorded for this trip'}
          </p>
        </div>
      </div>

      <div className="relative h-72 md:h-96 z-0">
        <MapContainer center={DEFAULT_CENTER} zoom={13} className="h-full w-full">
          <TileLayer url={TILE_URL} attribution={TILE_ATTRIBUTION} />
          {solid.map((seg, i) => <Polyline key={`s${i}`} positions={seg} pathOptions={{ color: '#9ca3af', weight: 5 }} />)}
          {gaps.map((seg, i) => <Polyline key={`g${i}`} positions={seg} pathOptions={{ color: '#dc2626', weight: 3, dashArray: '6 8' }}><Popup>No signal here</Popup></Polyline>)}
          {done.length > 1 && <Polyline positions={done} pathOptions={{ color: '#111827', weight: 5 }} />}
          {stops.map((s) => (
            <CircleMarker key={s.from} center={[s.lat, s.lng]} radius={8} pathOptions={{ color: '#d97706', fillColor: '#fbbf24', fillOpacity: 0.9 }}>
              <Popup>Stopped {fmtDuration(s.to - s.from)}<br />{fmtTime(s.from)} – {fmtTime(s.to)}</Popup>
            </CircleMarker>
          ))}
          {pickup && <Marker position={[pickup.lat, pickup.lng]} icon={pickupIcon}><Popup><b>Pickup</b><br />{pickup.address}</Popup></Marker>}
          {destination && <Marker position={[destination.lat, destination.lng]} icon={destinationIcon}><Popup><b>Destination</b><br />{destination.address}</Popup></Marker>}
          {car && pts.length >= 2 && <AnimatedCar position={car} duration={0} />}
          <FitAll bounds={bounds} />
        </MapContainer>
      </div>

      {pts.length >= 2 && (
        <div className="p-4 space-y-3 border-t border-gray-100">
          <div className="flex items-center gap-3">
            <button type="button" onClick={() => { if (at >= total) setAt(0); setPlaying((p) => !p); }}
              aria-label={playing ? 'Pause replay' : 'Play replay'} title={playing ? 'Pause' : 'Play'}
              className="w-10 h-10 rounded-full bg-blue-600 text-white flex items-center justify-center shrink-0">
              {playing ? <Pause className="w-5 h-5" /> : <Play className="w-5 h-5 ml-0.5" />}
            </button>
            <input type="range" min={0} max={total} value={at} step={1000}
              onChange={(e) => { setPlaying(false); setAt(Number(e.target.value)); }} className="flex-1 accent-blue-600" />
            <span className="text-xs font-mono text-gray-600 w-12 text-right">{fmtTime(start + at)}</span>
            <button type="button" onClick={() => { setPlaying(false); setAt(0); }} className="p-2 text-gray-500" title="Back to start" aria-label="Back to start">
              <RotateCcw className="w-4 h-4" />
            </button>
          </div>
          <div className="flex gap-2 text-xs">
            {SPEEDS.map((s) => (
              <button key={s} type="button" onClick={() => setSpeed(s)}
                className={`px-3 py-1 rounded-full font-bold border ${speed === s ? 'bg-gray-900 text-white border-gray-900' : 'border-gray-300 text-gray-600'}`}>
                {s}×
              </button>
            ))}
          </div>
        </div>
      )}

      {(measured.length > 0 || billedKm != null) && (
        <div className={`px-4 py-3 border-t text-sm flex items-start gap-2 ${mismatch ? 'bg-amber-50 border-amber-200 text-amber-900' : 'bg-gray-50 border-gray-100 text-gray-700'}`}>
          {mismatch ? <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" /> : <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0 text-green-600" />}
          <div className="space-y-1">
            {measured.map((c) => (
              <p key={c.trip_number || 'trip'}>
                {measured.length > 1 && <b>Trip {c.trip_number}: </b>}
                GPS distance <b>{Number(c.distance_km).toFixed(1)} km</b> · car meter <b>{c.meter_km ?? '—'} km</b>
                {c.gap_minutes ? ` · ${c.gap_minutes} min with no signal` : ''}
                {c.meter_mismatch === true && (c.meter_corrected
                  ? '. These do not match, but the Transport Office has checked the meter.'
                  : '. These do not match: please check the meter photos.')}
                {c.meter_mismatch === false && '. They match.'}
              </p>
            ))}
            {billedKm != null && <p>Distance billed: <b>{billedKm} km</b>, by the car meter.</p>}
          </div>
        </div>
      )}
    </div>
  );
};

export default TripReplay;
