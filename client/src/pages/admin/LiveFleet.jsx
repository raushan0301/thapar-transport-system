import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { MapContainer, TileLayer, Marker, Popup, useMap } from 'react-leaflet';
import toast from 'react-hot-toast';
import { Radar, Phone, Car, Clock, Trash2, X, RefreshCw, ExternalLink } from 'lucide-react';
import DashboardLayout from '../../components/layout/DashboardLayout';
import AnimatedCar from '../../components/maps/AnimatedCar';
import { TILE_URL, TILE_ATTRIBUTION, DEFAULT_CENTER, pickupIcon, destinationIcon } from '../../components/maps/mapBasics';
import {
  fetchFleet, deleteGpsHistory, STATE_INFO, timeAgo,
} from '../../services/trackingApi';
import { connectLive, releaseLive } from '../../services/liveSocket';
import { namedNumber } from '../../utils/helpers';

const FILTERS = [
  { key: 'all', label: 'All' },
  { key: 'on_the_way', label: 'On the way' },
  { key: 'on_trip', label: 'On trip' },
  { key: 'problem', label: 'Not sharing / Signal lost' },
  { key: 'waiting', label: 'Waiting' },
];
const matches = (filter, state) => filter === 'all'
  || (filter === 'problem' ? ['not_sharing', 'signal_lost'].includes(state) : filter === 'waiting' ? ['waiting', 'expired'].includes(state) : state === filter);

const FlyTo = ({ target }) => {
  const map = useMap();
  useEffect(() => { if (target) map.flyTo(target, Math.max(map.getZoom(), 15), { duration: 0.8 }); }, [target]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
};

const FitFleet = ({ points }) => {
  const map = useMap();
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (done || !points.length) return;
    setDone(true);
    if (points.length === 1) map.setView(points[0], 14);
    else map.fitBounds(points, { padding: [50, 50], maxZoom: 14 });
  }, [map, points, done]);
  return null;
};

// Admin: delete GPS points older than a date (trips still running keep theirs)
const HistoryCleanup = ({ onClose }) => {
  const [before, setBefore] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const today = new Date().toISOString().slice(0, 10);

  const run = async () => {
    setBusy(true);
    try {
      const res = await deleteGpsHistory(before);
      toast.success(res.message);
      onClose();
    } catch (err) {
      toast.error(err.message || 'Could not delete the history');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/50 z-[2000] flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-xl max-w-md w-full p-6 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold text-gray-900">Delete old GPS history</h2>
          <button type="button" onClick={onClose} className="p-1 text-gray-400"><X className="w-5 h-5" /></button>
        </div>
        <p className="text-sm text-gray-600">
          Deletes the recorded GPS route of every trip before the date you choose. Trip details, meter readings,
          photos, receipts and the GPS distance already worked out are kept. Trips still running keep their route.
        </p>
        <label className="block text-sm font-medium text-gray-700">
          Delete GPS points recorded before
          <input type="date" max={today} value={before} onChange={(e) => { setBefore(e.target.value); setConfirming(false); }}
            className="mt-1 w-full px-3 py-2 border border-gray-300 rounded-lg" />
        </label>
        {confirming && (
          <p className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg p-3">
            This permanently deletes the GPS routes from before {before}. Those trips can no longer be replayed. It can't be undone.
          </p>
        )}
        <div className="flex gap-3">
          <button type="button" onClick={onClose} className="flex-1 py-2.5 border border-gray-300 rounded-lg font-semibold text-gray-700">Cancel</button>
          {confirming ? (
            <button type="button" onClick={run} disabled={busy} className="flex-1 py-2.5 bg-red-600 text-white rounded-lg font-semibold disabled:opacity-50">
              {busy ? 'Deleting…' : 'Yes, delete permanently'}
            </button>
          ) : (
            <button type="button" onClick={() => setConfirming(true)} disabled={!before} className="flex-1 py-2.5 bg-red-600 text-white rounded-lg font-semibold disabled:opacity-50">
              Delete
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

/** Admin: every assigned and running trip on one live map. */
const LiveFleet = () => {
  const [trips, setTrips] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState('all');
  const [selected, setSelected] = useState(null);
  const [focus, setFocus] = useState(null);
  const [cleanup, setCleanup] = useState(false);
  const [, tick] = useState(0);

  const load = useCallback(async () => {
    try {
      const res = await fetchFleet();
      // A shared trip is one car with several passengers: keyed "trip:<id>"
      setTrips((res.trips || []).map((t) => (t.trip_id ? { ...t, request_id: `trip:${t.trip_id}` } : t)));
    } catch (err) {
      toast.error(err.message || 'Could not load the fleet');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    const socket = connectLive();
    const watch = () => socket.emit('watch-fleet');
    const keyOf = (m) => (m.trip_id ? `trip:${m.trip_id}` : m.request_id);
    const onLocation = (raw) => setTrips((prev) => {
      const p = { ...raw, request_id: keyOf(raw) };
      if (!prev.some((t) => t.request_id === p.request_id)) { load(); return prev; } // a new trip appeared
      return prev.map((t) => (t.request_id === p.request_id ? { ...t, last_point: p, state: p.state || t.state } : t));
    });
    const onState = (raw) => {
      const s = { ...raw, request_id: keyOf(raw), current_status: raw.trip_id ? (raw.trip_status === 'in_progress' ? 'in_progress' : raw.trip_status ? 'vehicle_assigned' : null) : raw.current_status };
      setTrips((prev) => prev.map((t) => (t.request_id === s.request_id ? { ...t, state: s.state, current_status: s.current_status || t.current_status } : t)));
      if (s.state === 'ended' || !s.current_status) load(); // finished or cancelled: refresh the list
    };
    const onConnect = () => { watch(); load(); };
    socket.on('connect', onConnect);
    socket.on('location', onLocation);
    socket.on('trip-state', onState);
    if (socket.connected) watch();
    const poll = setInterval(() => { if (!socket.connected) load(); }, 30000);
    const clock = setInterval(() => tick((n) => n + 1), 15000);
    return () => {
      socket.off('connect', onConnect);
      socket.off('location', onLocation);
      socket.off('trip-state', onState);
      releaseLive();
      clearInterval(poll);
      clearInterval(clock);
    };
  }, [load]);

  const shown = useMemo(() => trips.filter((t) => matches(filter, t.state)), [trips, filter]);
  const counts = useMemo(() => Object.fromEntries(FILTERS.map((f) => [f.key, trips.filter((t) => matches(f.key, t.state)).length])), [trips]);
  const withPosition = shown.filter((t) => t.last_point);
  const fitPoints = useMemo(() => trips.filter((t) => t.last_point).map((t) => [t.last_point.lat, t.last_point.lng]), [trips]);
  const sel = trips.find((t) => t.request_id === selected);

  const choose = (t) => {
    setSelected(t.request_id);
    if (t.last_point) setFocus([t.last_point.lat, t.last_point.lng]);
    else if (t.pickup) setFocus([t.pickup.lat, t.pickup.lng]);
  };

  return (
    <DashboardLayout>
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Radar className="w-8 h-8 text-blue-600" strokeWidth={1.5} />
            <div>
              <h1 className="text-3xl font-bold text-gray-900">Live Fleet</h1>
              <p className="text-gray-600 text-sm">Every assigned and running trip, live</p>
            </div>
          </div>
          <div className="flex gap-2">
            <button type="button" onClick={load} className="px-3 py-2 border border-gray-300 rounded-lg text-sm font-semibold text-gray-700 flex items-center gap-1">
              <RefreshCw className="w-4 h-4" /> Refresh
            </button>
            <button type="button" onClick={() => setCleanup(true)} className="px-3 py-2 border border-red-200 text-red-700 rounded-lg text-sm font-semibold flex items-center gap-1">
              <Trash2 className="w-4 h-4" /> GPS history
            </button>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          {FILTERS.map((f) => (
            <button key={f.key} type="button" onClick={() => setFilter(f.key)}
              className={`px-3 py-1.5 rounded-full text-xs font-bold border ${filter === f.key ? 'bg-gray-900 text-white border-gray-900' : 'bg-white text-gray-600 border-gray-300'}`}>
              {f.label} ({counts[f.key] || 0})
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="lg:col-span-2 h-[32rem] rounded-xl overflow-hidden border border-gray-200 relative z-0">
            <MapContainer center={DEFAULT_CENTER} zoom={12} className="h-full w-full">
              <TileLayer url={TILE_URL} attribution={TILE_ATTRIBUTION} />
              {withPosition.map((t) => (
                <AnimatedCar key={t.request_id} position={t.last_point}
                  color={(STATE_INFO[t.state] || STATE_INFO.waiting).color} onClick={() => choose(t)} />
              ))}
              {sel?.pickup && <Marker position={[sel.pickup.lat, sel.pickup.lng]} icon={pickupIcon}><Popup>Pickup: {sel.pickup.address}</Popup></Marker>}
              {sel?.destination && <Marker position={[sel.destination.lat, sel.destination.lng]} icon={destinationIcon}><Popup>Destination: {sel.destination.address}</Popup></Marker>}
              <FitFleet points={fitPoints} />
              <FlyTo target={focus} />
            </MapContainer>
          </div>

          <div className="bg-white rounded-xl border border-gray-200 h-[32rem] overflow-y-auto">
            {loading ? (
              <p className="p-6 text-sm text-gray-500">Loading…</p>
            ) : shown.length === 0 ? (
              <p className="p-6 text-sm text-gray-500">No trips here right now.</p>
            ) : (
              <ul className="divide-y divide-gray-100">
                {shown.map((t) => {
                  const info = STATE_INFO[t.state] || STATE_INFO.waiting;
                  return (
                    <li key={t.request_id}>
                      <button type="button" onClick={() => choose(t)}
                        className={`w-full text-left p-4 hover:bg-gray-50 ${selected === t.request_id ? 'bg-blue-50' : ''}`}>
                        <div className="flex items-center justify-between gap-2">
                          <p className="font-bold text-gray-900 text-sm">{namedNumber(t.request_number)}</p>
                          <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${info.bg}`}>{info.label}</span>
                        </div>
                        <p className="text-sm text-gray-700 truncate mt-1">{t.place_of_visit}</p>
                        <div className="mt-2 grid grid-cols-2 gap-1 text-xs text-gray-500">
                          <span className="flex items-center gap-1 truncate"><Car className="w-3 h-3" /> {t.vehicle?.vehicle_number || '—'}</span>
                          <span className="flex items-center gap-1 truncate"><Clock className="w-3 h-3" /> {t.last_point ? timeAgo(t.last_point.recorded_at) : 'No GPS yet'}</span>
                          <span className="flex items-center gap-1 truncate col-span-2"><Phone className="w-3 h-3" /> {t.driver?.name || '—'} {t.driver?.phone ? `· ${t.driver.phone}` : ''}</span>
                        </div>
                        {t.last_point?.speed != null && (
                          <p className="text-xs text-gray-500 mt-1">{Math.round(t.last_point.speed * 3.6)} km/h</p>
                        )}
                        {selected === t.request_id && (
                          <div className="mt-3 text-xs text-gray-600 space-y-1">
                            {t.shared ? (
                              <ul className="space-y-0.5">
                                {t.passengers.map((p, i) => (
                                  <li key={i}><b>{p.name || '—'}</b> · request {p.request_number} · {p.leg === 'return' ? 'return' : 'outward'} · {p.status.replace('_', ' ')}</li>
                                ))}
                              </ul>
                            ) : (
                              <p>Requester: <b>{t.requester?.full_name || '—'}</b>{t.requester?.phone ? ` · ${t.requester.phone}` : ''}</p>
                            )}
                            <p>Trip time: {t.date_of_visit} {String(t.time_of_visit || '').slice(0, 5)}</p>
                            {!t.shared && (
                              <Link to={`/request/${t.request_id}`} className="inline-flex items-center gap-1 text-blue-600 font-bold">
                                Open trip <ExternalLink className="w-3 h-3" />
                              </Link>
                            )}
                          </div>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      </div>
      {cleanup && <HistoryCleanup onClose={() => setCleanup(false)} />}
    </DashboardLayout>
  );
};

export default LiveFleet;
