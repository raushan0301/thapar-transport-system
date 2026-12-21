import React, { useEffect, useRef, useState } from 'react';
import { MapContainer, TileLayer, Marker, Polyline, useMap, useMapEvents } from 'react-leaflet';
import { Search, MapPin, Flag, Loader2, Route, Crosshair } from 'lucide-react';
import { TILE_URL, TILE_ATTRIBUTION, DEFAULT_CENTER, pickupIcon, destinationIcon } from './mapBasics';
import { searchPlaces, placeAt, roadRoute, formatEta, formatKm } from '../../services/trackingApi';

const FIELDS = {
  pickup: { label: 'Pickup point', icon: MapPin, color: 'text-green-600', ring: 'ring-green-500', marker: pickupIcon },
  destination: { label: 'Destination', icon: Flag, color: 'text-red-600', ring: 'ring-red-500', marker: destinationIcon },
};

// Search box with suggestions for one of the two points
const PlaceSearch = ({ field, value, active, onActivate, onPick, error }) => {
  const [text, setText] = useState(value?.address || '');
  const [results, setResults] = useState([]);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const timer = useRef(null);
  const meta = FIELDS[field];
  const Icon = meta.icon;

  useEffect(() => { setText(value?.address || ''); }, [value?.address]);

  const onType = (e) => {
    const q = e.target.value;
    setText(q);
    clearTimeout(timer.current);
    if (q.trim().length < 3) { setResults([]); return; }
    timer.current = setTimeout(async () => {
      setBusy(true);
      try {
        setResults(await searchPlaces(q.trim()));
        setOpen(true);
      } catch {
        setResults([]);
      } finally {
        setBusy(false);
      }
    }, 450);
  };

  return (
    <div className="relative">
      <label className="block text-sm font-medium text-gray-700 mb-1">
        {meta.label} <span className="text-red-500">*</span>
      </label>
      <div className={`flex items-center gap-2 px-3 py-2.5 border rounded-lg bg-white ${active ? `ring-2 ${meta.ring} border-transparent` : 'border-gray-300'} ${error ? 'border-red-400' : ''}`}>
        <Icon className={`w-4 h-4 shrink-0 ${meta.color}`} />
        <input
          value={text}
          onChange={onType}
          onFocus={() => { onActivate(); if (results.length) setOpen(true); }}
          onBlur={() => setTimeout(() => setOpen(false), 200)}
          placeholder="Search a place, or tap the map"
          className="flex-1 text-sm outline-none bg-transparent"
        />
        {busy ? <Loader2 className="w-4 h-4 animate-spin text-gray-400" /> : <Search className="w-4 h-4 text-gray-400" />}
      </div>
      {error && <p className="text-xs text-red-600 mt-1">{error}</p>}
      {open && results.length > 0 && (
        <ul className="absolute z-[1100] mt-1 w-full bg-white border border-gray-200 rounded-lg shadow-lg max-h-64 overflow-y-auto">
          {results.map((p) => (
            <li key={`${p.lat},${p.lng}`}>
              <button type="button" className="w-full text-left px-3 py-2 hover:bg-gray-50"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => { onPick(p); setOpen(false); }}>
                <p className="text-sm font-medium text-gray-900 truncate">{p.name}</p>
                <p className="text-xs text-gray-500 truncate">{p.address}</p>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};

// Tapping the map sets the point being edited
const TapToPlace = ({ onTap }) => {
  useMapEvents({ click: (e) => onTap(e.latlng) });
  return null;
};

// Keeps both pins in view
const FitPins = ({ pickup, destination, route }) => {
  const map = useMap();
  useEffect(() => {
    const pts = route?.coordinates?.length ? route.coordinates : [pickup, destination].filter(Boolean).map((p) => [p.lat, p.lng]);
    if (pts.length === 1) map.setView(pts[0], Math.max(map.getZoom(), 14));
    else if (pts.length > 1) map.fitBounds(pts, { padding: [40, 40], maxZoom: 15 });
  }, [map, pickup?.lat, pickup?.lng, destination?.lat, destination?.lng, route]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
};

/**
 * Pickup and destination pins for a trip request.
 * value: { pickup: {address, lat, lng} | null, destination: {...} | null }
 */
const TripLocationPicker = ({ value, onChange, errors = {} }) => {
  const [active, setActive] = useState(value?.pickup ? 'destination' : 'pickup');
  const [route, setRoute] = useState(null);
  const [locating, setLocating] = useState(false);
  const { pickup, destination } = value || {};

  // Road route between the two pins
  useEffect(() => {
    let alive = true;
    if (pickup && destination) roadRoute(pickup, destination).then((r) => alive && setRoute(r));
    else setRoute(null);
    return () => { alive = false; };
  }, [pickup?.lat, pickup?.lng, destination?.lat, destination?.lng]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = (field, point) => {
    const next = { ...value, [field]: point };
    onChange(next);
    // After the pickup, go on to the destination
    if (field === 'pickup' && !next.destination) setActive('destination');
  };

  // A dropped pin gets its address looked up; until then it shows the coordinates
  const dropAt = async (field, { lat, lng }) => {
    const rounded = { lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)) };
    set(field, { ...rounded, address: `${rounded.lat}, ${rounded.lng}` });
    try {
      const place = await placeAt(rounded.lat, rounded.lng);
      if (place?.address) onChange((prev) => ({ ...prev, [field]: { ...rounded, address: place.address } }));
    } catch { /* coordinates stay as the address */ }
  };

  const useMyLocation = () => {
    if (!navigator.geolocation) return;
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => { setLocating(false); dropAt('pickup', { lat: pos.coords.latitude, lng: pos.coords.longitude }); },
      () => setLocating(false),
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <PlaceSearch field="pickup" value={pickup} active={active === 'pickup'} onActivate={() => setActive('pickup')}
          onPick={(p) => set('pickup', { address: p.address, lat: p.lat, lng: p.lng })} error={errors.pickup} />
        <PlaceSearch field="destination" value={destination} active={active === 'destination'} onActivate={() => setActive('destination')}
          onPick={(p) => set('destination', { address: p.address, lat: p.lat, lng: p.lng })} error={errors.destination} />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex gap-2">
          {Object.entries(FIELDS).map(([key, meta]) => (
            <button key={key} type="button" onClick={() => setActive(key)}
              className={`px-3 py-1.5 rounded-full font-semibold border ${active === key ? 'bg-gray-900 text-white border-gray-900' : 'bg-white text-gray-600 border-gray-300'}`}>
              Tap map to set {meta.label.toLowerCase()}
            </button>
          ))}
        </div>
        <button type="button" onClick={useMyLocation} disabled={locating}
          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full border border-gray-300 text-gray-700 font-semibold">
          <Crosshair className="w-3.5 h-3.5" /> {locating ? 'Finding you…' : 'Pickup at my location'}
        </button>
      </div>

      <div className="h-72 md:h-80 rounded-xl overflow-hidden border border-gray-200 relative z-0">
        <MapContainer center={DEFAULT_CENTER} zoom={13} className="h-full w-full" scrollWheelZoom>
          <TileLayer url={TILE_URL} attribution={TILE_ATTRIBUTION} />
          <TapToPlace onTap={(ll) => dropAt(active, ll)} />
          {route?.coordinates && <Polyline positions={route.coordinates} pathOptions={{ color: '#2563eb', weight: 5, opacity: 0.8 }} />}
          {pickup && (
            <Marker position={[pickup.lat, pickup.lng]} icon={pickupIcon} draggable
              eventHandlers={{ dragend: (e) => dropAt('pickup', e.target.getLatLng()) }} />
          )}
          {destination && (
            <Marker position={[destination.lat, destination.lng]} icon={destinationIcon} draggable
              eventHandlers={{ dragend: (e) => dropAt('destination', e.target.getLatLng()) }} />
          )}
          <FitPins pickup={pickup} destination={destination} route={route} />
        </MapContainer>
      </div>

      {route && (
        <p className="flex items-center gap-2 text-sm text-gray-700">
          <Route className="w-4 h-4 text-blue-600" />
          By road: <b>{formatKm(route.distance_m)}</b>, about <b>{formatEta(route.duration_s)}</b> one way. Drag a pin to adjust it.
        </p>
      )}
    </div>
  );
};

export default TripLocationPicker;
