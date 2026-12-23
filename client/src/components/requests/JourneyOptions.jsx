import React, { useEffect, useRef, useState } from 'react';
import { ArrowRight, ArrowLeftRight, Calendar, Clock, Users, MapPin, Search, Loader2, X } from 'lucide-react';
import { searchPlaces } from '../../services/trackingApi';

/**
 * Sharing and return journey choices on a request:
 *   - OK to share the vehicle (on by default)
 *   - One way, or Return needed with the return date, time and pickup point
 * The return pickup is the outward destination unless the requester picks another place.
 * The return drops them back at the outward pickup.
 */

export const emptyJourney = { share_ok: true, journey: 'one_way', return_date: '', return_time: '', return_pickup: null };

export const journeyToFields = (j) => ({
  share_ok: j.share_ok !== false,
  journey: j.journey === 'return' ? 'return' : 'one_way',
  return_date: j.journey === 'return' ? j.return_date || null : null,
  return_time: j.journey === 'return' ? j.return_time || null : null,
  return_pickup_address: j.journey === 'return' ? j.return_pickup?.address || null : null,
  return_pickup_lat: j.journey === 'return' ? j.return_pickup?.lat ?? null : null,
  return_pickup_lng: j.journey === 'return' ? j.return_pickup?.lng ?? null : null,
});

export const fieldsToJourney = (r) => ({
  share_ok: r?.share_ok !== false,
  journey: r?.journey === 'return' ? 'return' : 'one_way',
  return_date: r?.return_date || '',
  return_time: (r?.return_time || '').slice(0, 5),
  return_pickup: r?.return_pickup_lat != null
    ? { address: r.return_pickup_address, lat: r.return_pickup_lat, lng: r.return_pickup_lng } : null,
});

/** Errors for the return fields, given the outward date and time. */
export const validateJourney = (j, outDate, outTime) => {
  const errors = {};
  if (j.journey !== 'return') return errors;
  if (!j.return_date) errors.return_date = 'Choose the return date';
  if (!j.return_time) errors.return_time = 'Choose the return time';
  if (j.return_date && outDate) {
    const back = `${j.return_date}T${j.return_time || '23:59'}`;
    const out = `${outDate}T${outTime || '00:00'}`;
    if (back <= out) errors.return_time = 'The return must be after the outward trip';
  }
  return errors;
};

const ReturnPickup = ({ value, fallback, onChange }) => {
  const [text, setText] = useState('');
  const [results, setResults] = useState([]);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);

  const onType = (e) => {
    const q = e.target.value;
    setText(q);
    clearTimeout(timer.current);
    if (q.trim().length < 3) { setResults([]); return; }
    timer.current = setTimeout(async () => {
      setBusy(true);
      try { setResults(await searchPlaces(q.trim())); } catch { setResults([]); } finally { setBusy(false); }
    }, 500);
  };

  const shown = value || fallback;
  return (
    <div className="md:col-span-2">
      <p className="block text-sm font-medium text-gray-700 mb-1">Return pickup point</p>
      {!editing ? (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <MapPin className="w-4 h-4 text-green-600 shrink-0" />
          <span className="text-gray-800">{shown?.address || 'Your destination (set it on the map above)'}</span>
          <span className="text-xs text-gray-500">{value ? '(another place)' : '(same as your destination)'}</span>
          <button type="button" onClick={() => setEditing(true)} className="text-blue-600 font-semibold text-xs hover:underline">Change</button>
          {value && <button type="button" onClick={() => onChange(null)} className="text-gray-500 text-xs hover:underline">Use my destination</button>}
        </div>
      ) : (
        <div className="relative">
          <Search className="w-4 h-4 text-gray-400 absolute left-3 top-3" />
          <input
            autoFocus value={text} onChange={onType}
            placeholder="Search for the place to be picked up from"
            className="w-full pl-9 pr-9 py-2.5 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
          />
          {busy ? <Loader2 className="w-4 h-4 animate-spin text-gray-400 absolute right-3 top-3" />
            : <button type="button" onClick={() => { setEditing(false); setResults([]); setText(''); }} className="absolute right-3 top-2.5 text-gray-400"><X className="w-4 h-4" /></button>}
          {results.length > 0 && (
            <ul className="absolute z-[1100] mt-1 w-full bg-white border border-gray-200 rounded-lg shadow-lg max-h-60 overflow-auto">
              {results.map((p) => (
                <li key={`${p.lat},${p.lng}`}>
                  <button type="button" className="w-full text-left px-3 py-2 text-sm hover:bg-blue-50"
                    onClick={() => { onChange({ address: p.address, lat: p.lat, lng: p.lng }); setEditing(false); setResults([]); setText(''); }}>
                    <span className="font-medium">{p.name}</span>
                    <span className="block text-xs text-gray-500 truncate">{p.address}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
};

const choice = (active) => `flex-1 flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg border text-sm font-semibold transition ${
  active ? 'bg-blue-600 border-blue-600 text-white' : 'bg-white border-gray-300 text-gray-700 hover:border-blue-400'}`;

const JourneyOptions = ({ value, onChange, errors = {}, outDate, destination }) => {
  const set = (patch) => onChange({ ...value, ...patch });
  return (
    <div className="space-y-5">
      <div>
        <p className="block text-sm font-medium text-gray-700 mb-2">Journey</p>
        <div className="flex gap-3">
          <button type="button" className={choice(value.journey !== 'return')} onClick={() => set({ journey: 'one_way' })}>
            <ArrowRight className="w-4 h-4" /> One way
          </button>
          <button type="button" className={choice(value.journey === 'return')}
            onClick={() => set({ journey: 'return', return_date: value.return_date || outDate || '' })}>
            <ArrowLeftRight className="w-4 h-4" /> Return needed
          </button>
        </div>
      </div>

      {value.journey === 'return' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 p-4 rounded-lg bg-blue-50/60 border border-blue-100">
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Return date <span className="text-red-500">*</span></label>
            <div className="relative">
              <Calendar className="w-4 h-4 text-gray-400 absolute left-3 top-3" />
              <input type="date" value={value.return_date} min={outDate || undefined}
                onChange={(e) => set({ return_date: e.target.value })}
                className={`w-full pl-9 pr-3 py-2.5 border rounded-lg text-sm ${errors.return_date ? 'border-red-400' : 'border-gray-300'}`} />
            </div>
            {errors.return_date && <p className="text-xs text-red-600 mt-1">{errors.return_date}</p>}
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Return time (pickup) <span className="text-red-500">*</span></label>
            <div className="relative">
              <Clock className="w-4 h-4 text-gray-400 absolute left-3 top-3" />
              <input type="time" value={value.return_time} onChange={(e) => set({ return_time: e.target.value })}
                className={`w-full pl-9 pr-3 py-2.5 border rounded-lg text-sm ${errors.return_time ? 'border-red-400' : 'border-gray-300'}`} />
            </div>
            {errors.return_time && <p className="text-xs text-red-600 mt-1">{errors.return_time}</p>}
          </div>
          <ReturnPickup value={value.return_pickup} fallback={destination} onChange={(p) => set({ return_pickup: p })} />
          <p className="md:col-span-2 text-xs text-gray-600">
            The return drops you back at your pickup point. Use the same OTP when the driver collects you.
            The car may wait for you or come back for you; the Transport Office decides.
          </p>
        </div>
      )}

      <label className="flex items-start gap-3 cursor-pointer select-none">
        <input type="checkbox" checked={value.share_ok !== false} onChange={(e) => set({ share_ok: e.target.checked })}
          className="mt-1 w-4 h-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500" />
        <span className="text-sm">
          <span className="font-semibold text-gray-900 flex items-center gap-1.5"><Users className="w-4 h-4 text-blue-600" /> OK to share the vehicle</span>
          <span className="text-gray-600">Others going the same way at about the same time may ride with you. You pay only for your own share of the distance.</span>
        </span>
      </label>
    </div>
  );
};

export default JourneyOptions;
