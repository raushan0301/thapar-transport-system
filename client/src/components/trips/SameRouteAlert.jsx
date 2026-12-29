import React, { useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import toast from 'react-hot-toast';
import Button from '../common/Button';
import { addRequestToTrip, cancelSharedTrip, IST_TIME } from '../../services/sharedTripsApi';

const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

const long = (minutes) => (minutes < 60 ? count(minutes, 'minute')
  : `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} min` : ''}`);

// Why the request cannot simply be added to the trip
const why = (problem, persons) => ({
  seats: () => `It has no room for ${persons} more ${persons === 1 ? 'person' : 'people'}. Plan everyone together in a bigger vehicle.`,
  late: () => `The times do not fit: ${problem.who} would be picked up ${long(problem.minutes)} late.`,
  longer: () => `The times do not fit: ${problem.who} would be on the way ${long(problem.minutes)} longer.`,
  detour: () => `${problem.who} would travel ${problem.km} km more than alone.`,
}[problem.kind] || (() => 'The times are too far apart to ride together.'))();

const howFar = (gap) => (gap === 0 ? 'at the same time'
  : `${long(Math.abs(gap))} ${gap < 0 ? 'before' : 'after'} this request`);

/**
 * In "Assign Vehicle": planned cars that already go the same way at about the same time.
 * With room in it, the request is added to that car. Otherwise that trip can be cancelled
 * and everyone planned together again, for example in a bigger vehicle.
 * trips: `same_route` of the request's outward journey (see /trips/open).
 */
const SameRouteAlert = ({ trips, request, hasReturn, tripType, onAdded, onReplan }) => {
  const [busy, setBusy] = useState(null);

  const add = async (t) => {
    setBusy(t.trip_id);
    try {
      const res = await addRequestToTrip(t.trip_id, request.request_id, tripType, !t.fits);
      toast.success(res.moved ? `${res.message}. ${count(res.moved, 'other passenger')} told the new pickup time.` : res.message);
      onAdded();
    } catch (err) {
      toast.error(err.message);
      setBusy(null);
    }
  };
  const replan = async (t) => {
    const who = t.passengers.map((p) => p.requester || p.request_number).join(', ');
    if (!window.confirm(`Cancel trip ${t.trip_number} and plan it again together with request ${request.request_number}?\n\n${who} will wait for a vehicle until you finish the next window. They and the driver are told.`)) return;
    setBusy(t.trip_id);
    try {
      await cancelSharedTrip(t.trip_id, 'to share one vehicle with another request');
      toast.success(`Trip ${t.trip_number} cancelled. Choose a vehicle for everyone.`);
      onReplan(t);
    } catch (err) {
      toast.error(err.message);
      setBusy(null);
    }
  };

  return (
    <div role="alert" className="rounded-lg border-2 border-red-300 bg-red-50 p-4 space-y-4">
      <p className="font-semibold text-red-800 flex items-center gap-2">
        <AlertTriangle className="w-5 h-5 shrink-0" />
        {trips.length === 1 ? 'A trip is already planned on this route' : `${trips.length} trips are already planned on this route`}
      </p>
      {trips.map((t) => {
        const free = t.seats - t.seats_taken;
        const refused = [...(request.share_ok ? [] : [request.request_number]), ...t.passengers.filter((p) => !p.share_ok).map((p) => p.request_number)];
        return (
          <div key={t.trip_id} className="text-sm text-gray-800 space-y-2">
            <p>
              <b>Trip {t.trip_number}</b> leaves at <b>{IST_TIME(`${t.trip_date}T${t.start_time}:00+05:30`)}</b>, {howFar(t.gap_minutes)}
              {t.vehicle ? `. ${t.vehicle.vehicle_number} (${t.vehicle.vehicle_type})` : ''}{t.driver ? `, driver ${t.driver}` : ''}.
              {' '}{count(t.seats_taken, 'seat')} taken, {free} free. With {t.passengers.map((p) => `${p.requester || ''} (${p.request_number})`.trim()).join(', ')}.
            </p>
            {t.fits ? (
              <p className="text-green-800 font-medium">{count(request.persons, 'person')} can join it: pickup around {IST_TIME(t.pickup_at)}. No second car is needed.</p>
            ) : (
              <p className="text-red-800 font-medium">
                {why(t.problem, request.persons)}{t.can_add ? ` Request ${request.request_number} would be picked up around ${IST_TIME(t.pickup_at)}. Add it only if they agree.` : ''}
              </p>
            )}
            {refused.length > 0 && <p className="text-amber-800">{refused.join(', ')} did not agree to share the vehicle.</p>}
            {t.can_add && hasReturn && <p className="text-gray-600">Only the outward journey joins this trip. The return is arranged after that, on this page.</p>}
            <div className="flex flex-wrap gap-2">
              {t.can_add && <Button variant="primary" size="sm" loading={busy === t.trip_id} disabled={!!busy} onClick={() => add(t)}>Add to trip {t.trip_number}{t.fits ? '' : ' anyway'}</Button>}
              <Button variant={t.can_add ? 'secondary' : 'primary'} size="sm" disabled={!!busy} onClick={() => replan(t)}>Cancel it and plan both together</Button>
            </div>
          </div>
        );
      })}
      <p className="text-xs text-gray-600">You can also ignore this and send a separate car below.</p>
    </div>
  );
};

export default SameRouteAlert;
