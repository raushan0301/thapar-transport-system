import React, { useEffect, useState } from 'react';
import { CarFront, Clock, Users, MapPin, Loader2 } from 'lucide-react';
import { fetchJoinableCars, IST_TIME } from '../../services/sharedTripsApi';

/**
 * New Request: planned shared cars already going this way at about this time.
 * Picking one is only a wish; the Transport Office adds the request to that car
 * once it is approved, or assigns a vehicle as usual if the car is gone or full.
 * Shows no names or pickup points of the others.
 */
const JoinCarPicker = ({ date, time, pickup, destination, persons, shareOk, value, onChange }) => {
  const [cars, setCars] = useState([]);
  const [loading, setLoading] = useState(false);
  const ready = shareOk && date && time && pickup && destination;

  useEffect(() => {
    if (!ready) { setCars([]); return undefined; }
    let alive = true;
    const t = setTimeout(async () => {
      setLoading(true);
      try {
        const found = await fetchJoinableCars({ date, time, pickup, destination, persons });
        if (!alive) return;
        setCars(found);
        if (value && !found.some((c) => c.trip_id === value)) onChange(null);
      } catch {
        if (alive) setCars([]);
      } finally {
        if (alive) setLoading(false);
      }
    }, 600);
    return () => { alive = false; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, date, time, pickup?.lat, pickup?.lng, destination?.lat, destination?.lng, persons]);

  if (!ready) return null;
  if (loading && !cars.length) {
    return (
      <p className="text-sm text-gray-500 flex items-center gap-2">
        <Loader2 className="w-4 h-4 animate-spin" />Looking for cars already going your way…
      </p>
    );
  }
  if (!cars.length) return null;

  return (
    <div className="rounded-xl border border-blue-200 bg-blue-50/40 p-4">
      <div className="flex items-center gap-2 mb-1">
        <CarFront className="w-5 h-5 text-blue-600" />
        <h3 className="font-semibold text-gray-900">A car is already going your way</h3>
      </div>
      <p className="text-sm text-gray-600 mb-3">
        You can ask to join it. Your request still needs the usual approvals; then the Transport Office adds you.
        If the car has left or is full by then, you get a vehicle as usual.
      </p>
      <div className="space-y-2">
        <label className={`flex items-start gap-3 rounded-lg border p-3 cursor-pointer ${!value ? 'border-blue-500 bg-white' : 'border-gray-200 bg-white/60'}`}>
          <input type="radio" name="join_trip" className="mt-1" checked={!value} onChange={() => onChange(null)} />
          <span className="text-sm text-gray-800">No, arrange a vehicle for me</span>
        </label>
        {cars.map((c) => (
          <label key={c.trip_id} className={`flex items-start gap-3 rounded-lg border p-3 cursor-pointer ${value === c.trip_id ? 'border-blue-500 bg-white' : 'border-gray-200 bg-white/60'}`}>
            <input type="radio" name="join_trip" className="mt-1" checked={value === c.trip_id} onChange={() => onChange(c.trip_id)} />
            <span className="text-sm">
              <span className="font-semibold text-gray-900">Join trip {c.trip_number}</span>
              {c.vehicle_type && <span className="text-gray-500"> · {c.vehicle_type}</span>}
              <span className="flex flex-wrap gap-x-4 gap-y-1 mt-1 text-gray-600">
                <span className="flex items-center gap-1"><Clock className="w-3.5 h-3.5" />Leaves {c.start_time}, you are picked up around {IST_TIME(c.your_pickup_at)}</span>
                <span className="flex items-center gap-1"><Users className="w-3.5 h-3.5" />{c.seats_left} seat{c.seats_left === 1 ? '' : 's'} left after you</span>
                {c.going_to && <span className="flex items-center gap-1"><MapPin className="w-3.5 h-3.5" />Going towards {c.going_to}</span>}
              </span>
              <span className="block mt-1 text-xs text-gray-500">
                {c.your_extra_minutes > 0 || c.your_extra_km > 0
                  ? `About ${c.your_extra_minutes} min and ${c.your_extra_km} km more than going alone.`
                  : 'No detour for you.'}
              </span>
            </span>
          </label>
        ))}
      </div>
    </div>
  );
};

export default JoinCarPicker;
