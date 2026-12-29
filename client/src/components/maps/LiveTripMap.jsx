import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MapContainer, TileLayer, Marker, Polyline, Popup, useMap } from 'react-leaflet';
import { Navigation, LocateFixed, Clock, Route as RouteIcon, Wifi, WifiOff } from 'lucide-react';
import { TILE_URL, TILE_ATTRIBUTION, DEFAULT_CENTER, pickupIcon, destinationIcon, metresDriven } from './mapBasics';
import { metresBetween } from '../../utils/geo';
import AnimatedCar from './AnimatedCar';
import {
  fetchTripTracking, roadRoute, STATE_INFO, formatEta, formatKm, timeAgo,
} from '../../services/trackingApi';
import { connectLive, releaseLive } from '../../services/liveSocket';
import { tripChanged } from '../../utils/tripEvents';

const ROUTE_REFRESH_MS = 60 * 1000;
const ROUTE_REFRESH_METRES = 300;
const POLL_MS = 20 * 1000;
const ROUTE_RETRY_MS = 20 * 1000;

// When the road service gives no answer: roads run about 1.3 times the straight line,
// driven at about 35 km/h. Always shown with "about".
const estimateRoute = (from, to) => {
  const distance = metresBetween(from, to) * 1.3;
  return { distance_m: distance, duration_s: distance / (35 / 3.6) };
};

// Fits the map to the trip once, then leaves it to the user (or the follow mode)
const FitOnce = ({ points }) => {
  const map = useMap();
  const done = useRef(false);
  useEffect(() => {
    if (done.current || !points.length) return;
    done.current = true;
    if (points.length === 1) map.setView(points[0], 15);
    else map.fitBounds(points, { padding: [50, 50], maxZoom: 16 });
  }, [map, points]);
  return null;
};

const Recenter = ({ target, trigger }) => {
  const map = useMap();
  useEffect(() => { if (trigger && target) map.setView(target, Math.max(map.getZoom(), 15)); }, [trigger]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
};

/**
 * The live map on a request page: the driver's car moving towards the pickup point,
 * then towards the destination, with the road driven so far, ETA and distance left.
 */
const LiveTripMap = ({ requestId, onStatusChange }) => {
  const [trip, setTrip] = useState(null);
  const [state, setState] = useState(null);
  const [points, setPoints] = useState([]);
  const [route, setRoute] = useState(null);
  const [routeFailed, setRouteFailed] = useState(false);
  const [follow, setFollow] = useState(true);
  const [recenter, setRecenter] = useState(0);
  const [live, setLive] = useState(false);
  const [error, setError] = useState(null);
  const [shared, setShared] = useState(null); // set when this request rides on a shared trip
  const [clockTick, tick] = useState(0);
  const sharedRef = useRef(null);
  const routeFor = useRef({ at: 0, from: null, to: null });
  const lastAt = useRef(null);
  const statusRef = useRef(null);
  const stopsRef = useRef(null); // this passenger's stops done so far
  const stateRef = useRef(null);
  stateRef.current = state;
  // Kept in a ref so a new function from the page doesn't restart the live connection
  const onStatusChangeRef = useRef(onStatusChange);
  onStatusChangeRef.current = onStatusChange;

  const last = points[points.length - 1] || null;

  const load = useCallback(async (after) => {
    try {
      const res = await fetchTripTracking(requestId, after);
      setTrip(res.trip);
      setState(res.state);
      setShared(res.shared || null);
      sharedRef.current = res.shared || null;
      // Picked up or dropped: the rest of the page shows it too
      const stopsDone = res.shared ? (res.shared.my_stops || []).filter((s) => s.done_at).map((s) => s.id).join() : null;
      if (stopsRef.current !== null && stopsDone !== null && stopsRef.current !== stopsDone) tripChanged();
      stopsRef.current = stopsDone;
      // Before their own pickup a passenger sees only where the car is now
      if (res.shared && !res.points?.length) setPoints(res.last_point ? [res.last_point] : []);
      if (statusRef.current && statusRef.current !== res.trip.current_status) onStatusChangeRef.current?.();
      statusRef.current = res.trip.current_status;
      if (res.points?.length) {
        setPoints((prev) => {
          const seen = new Set(prev.map((p) => p.recorded_at));
          const merged = after ? [...prev, ...res.points.filter((p) => !seen.has(p.recorded_at))] : res.points;
          lastAt.current = merged[merged.length - 1]?.recorded_at || lastAt.current;
          return merged;
        });
      }
      setError(null);
    } catch (err) {
      setError(err.message || 'Could not load the live map');
    }
  }, [requestId]);

  // First load, then live updates over WebSockets (polling when the connection is down)
  useEffect(() => {
    load();
    const socket = connectLive();
    const watch = () => socket.emit('watch-trip', requestId, (r) => setLive(!!r?.ok));
    const onLocation = (p) => {
      if (p.request_id !== requestId) return;
      // The return's car may be out already while this map follows the outward one
      if (p.trip_id && sharedRef.current && p.trip_id !== sharedRef.current.trip_id) return;
      const waitingForPickup = sharedRef.current && sharedRef.current.my_leg?.status === 'planned';
      setPoints((prev) => {
        if (waitingForPickup) return [p];
        return prev.some((x) => x.recorded_at === p.recorded_at) ? prev : [...prev, p];
      });
      lastAt.current = p.recorded_at;
      // A new point means the phone is sharing: don't wait for the next status update
      if (p.state) setState(p.state);
      else if (['not_sharing', 'signal_lost'].includes(stateRef.current)) load();
    };
    const onState = (s) => {
      if (s.request_id !== requestId) return;
      if (s.trip_id) { load(); return; } // shared trip: the server works out this passenger's state
      setState(s.state);
      if (s.current_status !== statusRef.current) load(lastAt.current); // started or finished
    };
    const onStops = (s) => { if (s.request_id === requestId) load(); }; // picked up, dropped, re-planned
    const onConnect = () => { watch(); load(lastAt.current); }; // catch up on missed points
    const onDisconnect = () => setLive(false);

    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);
    socket.on('location', onLocation);
    socket.on('trip-state', onState);
    socket.on('trip-stops', onStops);
    if (socket.connected) watch();

    // Shared trips: refresh now and then for the ETA through the other stops
    const poll = setInterval(() => {
      if (!socket.connected) load(sharedRef.current ? undefined : lastAt.current);
      else if (sharedRef.current) load();
    }, POLL_MS * 3);
    const clock = setInterval(() => tick((n) => n + 1), 10000);
    return () => {
      socket.emit('unwatch-trip', requestId);
      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
      socket.off('location', onLocation);
      socket.off('trip-state', onState);
      socket.off('trip-stops', onStops);
      releaseLive();
      clearInterval(poll);
      clearInterval(clock);
    };
  }, [requestId, load]);

  const pickup = trip?.pickup;
  const destination = trip?.destination;
  // Dropped, while the car still has other stops or the drive back: nothing left to wait for
  const arrived = shared?.my_leg?.status === 'dropped';
  const absent = shared?.my_leg?.status === 'no_show'; // never got in: the car drives on without them
  const started = shared ? arrived || shared.my_leg?.status === 'aboard' : trip?.current_status === 'in_progress';
  const target = arrived || absent ? null : started ? destination : pickup;

  // Road route from the car to where it is going (or pickup to destination before any GPS)
  useEffect(() => {
    const from = last;
    const start = from || pickup;
    const end = from ? target : destination;
    if (!start || !end) {
      routeFor.current = { at: 0, from: null, to: null }; // an answer still on its way is out of date
      setRoute(null);
      setRouteFailed(false);
      return;
    }
    const r = routeFor.current;
    const fresh = Date.now() - r.at < ROUTE_REFRESH_MS
      && r.from && metresBetween(r.from, start) < ROUTE_REFRESH_METRES
      && r.to && r.to.lat === end.lat && r.to.lng === end.lng;
    if (fresh) return;
    routeFor.current = { at: Date.now(), from: start, to: end };
    const asked = routeFor.current;
    roadRoute(start, end).then((res) => {
      if (routeFor.current !== asked) return; // a newer question is already on its way
      setRoute(res ? { ...res, fromCar: !!from } : null);
      setRouteFailed(!res);
      if (!res) asked.at = Date.now() - ROUTE_REFRESH_MS + ROUTE_RETRY_MS; // ask again soon
    });
  }, [last?.lat, last?.lng, started, pickup, destination, target, clockTick]); // eslint-disable-line react-hooks/exhaustive-deps

  const trail = useMemo(() => {
    const from = started && trip?.trip_started_at ? trip.trip_started_at : null;
    return points.filter((p) => !from || p.recorded_at >= from).map((p) => [p.lat, p.lng]);
  }, [points, started, trip?.trip_started_at]);
  const drivenMetres = useMemo(() => {
    const from = started && trip?.trip_started_at ? trip.trip_started_at : null;
    return metresDriven(points.filter((p) => !from || p.recorded_at >= from));
  }, [points, started, trip?.trip_started_at]);
  const approach = useMemo(() => {
    if (!started || !trip?.trip_started_at) return [];
    return points.filter((p) => p.recorded_at < trip.trip_started_at).map((p) => [p.lat, p.lng]);
  }, [points, started, trip?.trip_started_at]);

  const fitPoints = useMemo(() => [
    ...(last ? [[last.lat, last.lng]] : []),
    ...(pickup ? [[pickup.lat, pickup.lng]] : []),
    ...(destination ? [[destination.lat, destination.lng]] : []),
  ], [last, pickup, destination]);

  if (error && !trip) return <div className="bg-white rounded-xl border border-gray-200 p-6 text-sm text-gray-500">{error}</div>;
  if (!trip) return <div className="bg-white rounded-xl border border-gray-200 h-80 animate-pulse" />;

  const info = STATE_INFO[state] || STATE_INFO.waiting;
  // Dropped by this car, which stays for the return: it is not on its way from anywhere
  const carWaits = state === 'on_the_way' && !shared?.stops_before && shared?.my_leg?.leg === 'return' && shared.my_leg.status === 'planned'
    && shared.my_stops?.some((s) => s.leg === 'out' && s.kind === 'drop' && s.done_at);
  const heading = state === 'waiting'
    ? `Live tracking starts at ${trip.opens_at ? new Date(trip.opens_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'trip time'}`
    : state === 'expired' ? 'The driver did not start this trip'
    : absent ? 'The passenger was absent at the pickup' : arrived ? 'Journey finished' : carWaits ? 'The car is waiting for your return' : started ? 'Heading to destination' : 'Driver heading to pickup';
  const sharedLine = shared && `Trip ${shared.trip_number} · ${shared.vehicle?.vehicle_number || ''} · ${shared.driver?.full_name || ''}${shared.others ? ` · shared with ${shared.others} other${shared.others === 1 ? '' : 's'}` : ''}`;
  // From the car to its next point: by road, or a rough estimate if the road service is down
  const toGo = route?.fromCar ? route : (routeFailed && last && target ? estimateRoute(last, target) : null);
  const about = toGo && toGo !== route ? 'about ' : '';
  const direct = !shared || !shared.stops_before; // no other stop comes first
  const etaSeconds = shared?.eta?.seconds ?? (direct ? toGo?.duration_s : null);
  const etaAbout = shared?.eta ? (shared.eta.estimated ? 'about ' : '') : about;

  // Until the car sends its location, the tiles show the planned trip instead of blanks
  const planned = !last && !shared && route ? route : null;
  // Requests made before pins were required have nothing to measure or draw
  const noPins = !pickup && !destination;
  // The car is moving but there is no point to measure to: show what has been driven instead
  const nowhereToMeasure = !!last && !target && !shared;
  const secondsOnTrip = trip.trip_started_at ? Math.max(0, (Date.now() - new Date(trip.trip_started_at)) / 1000) : null;

  return (
    <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
      <div className="p-4 flex flex-wrap items-center justify-between gap-3 border-b border-gray-100">
        <div className="flex items-center gap-3">
          <Navigation className="w-5 h-5 text-blue-600" />
          <div>
            <h2 className="text-lg font-bold text-gray-900">Live Trip</h2>
            <p className="text-xs text-gray-500">{heading}</p>
            {sharedLine && <p className="text-xs text-blue-700 font-semibold">{sharedLine}</p>}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <span className={`px-3 py-1 rounded-full text-xs font-bold ${info.bg}`}>{carWaits ? 'Waiting for you' : info.label}</span>
          <span title={live ? 'Live' : 'Reconnecting'} className={live ? 'text-green-600' : 'text-gray-400'}>
            {live ? <Wifi className="w-4 h-4" /> : <WifiOff className="w-4 h-4" />}
          </span>
        </div>
      </div>

      {noPins && !last ? (
        <p className="p-6 text-sm text-gray-600">
          This request was made without pickup and destination points on the map, so the route, arrival time and
          distance can't be shown. The car appears here once the driver's location is on.
        </p>
      ) : (<>
      <div className="relative h-80 md:h-[28rem] z-0">
        <MapContainer center={DEFAULT_CENTER} zoom={13} className="h-full w-full"
          whenReady={(e) => e.target.on('dragstart', () => setFollow(false))}>
          <TileLayer url={TILE_URL} attribution={TILE_ATTRIBUTION} />
          {route?.coordinates && (
            <Polyline positions={route.coordinates}
              pathOptions={{ color: '#2563eb', weight: 5, opacity: route.fromCar ? 0.75 : 0.35, dashArray: route.fromCar ? null : '8 10' }} />
          )}
          {approach.length > 1 && <Polyline positions={approach} pathOptions={{ color: '#9ca3af', weight: 4 }} />}
          {trail.length > 1 && <Polyline positions={trail} pathOptions={{ color: '#111827', weight: 5 }} />}
          {pickup && <Marker position={[pickup.lat, pickup.lng]} icon={pickupIcon}><Popup><b>Pickup</b><br />{pickup.address}</Popup></Marker>}
          {destination && <Marker position={[destination.lat, destination.lng]} icon={destinationIcon}><Popup><b>Destination</b><br />{destination.address}</Popup></Marker>}
          {last && <AnimatedCar position={last} color={info.color === '#6b7280' ? '#111827' : info.color} follow={follow} duration={2500} />}
          <FitOnce points={fitPoints} />
          <Recenter target={last ? [last.lat, last.lng] : null} trigger={recenter} />
        </MapContainer>
        {last && (
          <button type="button" onClick={() => { setFollow(true); setRecenter((n) => n + 1); }}
            className={`absolute bottom-4 right-4 z-[1000] px-3 py-2 rounded-full shadow-lg text-xs font-bold flex items-center gap-1 ${follow ? 'bg-blue-600 text-white' : 'bg-white text-gray-800'}`}>
            <LocateFixed className="w-4 h-4" /> {follow ? 'Following car' : 'Re-centre'}
          </button>
        )}
      </div>

      <div className={`grid divide-x divide-gray-100 text-center ${nowhereToMeasure && !started ? 'grid-cols-1' : 'grid-cols-3'}`}>
        {nowhereToMeasure ? started && (
          <>
            <div className="p-3">
              <p className="text-[10px] font-bold text-gray-400 uppercase">Time on trip</p>
              <p className="text-lg font-black text-gray-900">{formatEta(secondsOnTrip)}</p>
            </div>
            <div className="p-3">
              <p className="text-[10px] font-bold text-gray-400 uppercase flex items-center justify-center gap-1"><RouteIcon className="w-3 h-3" /> Driven so far</p>
              <p className="text-lg font-black text-gray-900">{formatKm(drivenMetres)}</p>
            </div>
          </>
        ) : (<>
        <div className="p-3">
          <p className="text-[10px] font-bold text-gray-400 uppercase">{planned ? 'Trip time by road' : started ? 'ETA to destination' : 'ETA to pickup'}</p>
          <p className="text-lg font-black text-gray-900">{planned ? formatEta(planned.duration_s) : etaSeconds != null ? `${etaAbout}${formatEta(etaSeconds)}` : '—'}</p>
        </div>
        <div className="p-3">
          {shared && shared.stops_before > 0 ? (
            <>
              <p className="text-[10px] font-bold text-gray-400 uppercase flex items-center justify-center gap-1"><RouteIcon className="w-3 h-3" /> Stops before yours</p>
              <p className="text-lg font-black text-gray-900">{shared.stops_before}</p>
            </>
          ) : (
            <>
              <p className="text-[10px] font-bold text-gray-400 uppercase flex items-center justify-center gap-1"><RouteIcon className="w-3 h-3" /> {planned ? 'Trip distance' : 'Distance left'}</p>
              <p className="text-lg font-black text-gray-900">{planned ? formatKm(planned.distance_m) : toGo ? `${about}${formatKm(toGo.distance_m)}` : '—'}</p>
            </>
          )}
        </div>
        </>)}
        <div className="p-3">
          <p className="text-[10px] font-bold text-gray-400 uppercase flex items-center justify-center gap-1"><Clock className="w-3 h-3" /> Last update</p>
          <p className={`text-lg font-black ${state === 'signal_lost' ? 'text-red-600' : 'text-gray-900'}`}>{last ? timeAgo(last.recorded_at) : state === 'expired' ? '—' : 'No GPS yet'}</p>
        </div>
      </div>
      {nowhereToMeasure && (
        <p className="px-4 pb-4 text-xs text-gray-500">This is an older request without a {started ? 'destination' : 'pickup'} point on the map, so an arrival time can't be worked out. New requests always have both points.</p>
      )}
      </>)}
    </div>
  );
};

export default LiveTripMap;
