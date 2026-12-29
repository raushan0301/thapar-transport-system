import React, { useCallback, useEffect, useState } from 'react';
import { ArrowLeftRight, ArrowRight, Users, MapPin, Flag, CheckCircle2, Timer, Loader2, CarFront, UserX } from 'lucide-react';
import toast from 'react-hot-toast';
import { supabase } from '../../services/supabase';
import { formatDate } from '../../utils/helpers';
import { onTripChanged } from '../../utils/tripEvents';
import { sendPickupStatus, fetchPickupHistory, fetchSharedTrip, fetchJoinWish, IST_DATE_TIME, LEG_LABEL, LEG_STATUS, TRIP_STATUS } from '../../services/sharedTripsApi';

/**
 * On a request page: the journey (one way or return, sharing), and once the Transport
 * Office has planned it, each journey's trip with this passenger's own pickup and drop.
 * Until they are picked up, for the first journey and then the return, the requester can say
 * "Ready" or "Running late" at any time, since trips often run off the plan. Everything they
 * told the driver is listed under it.
 * After a trip, a short note on how the km were shared (no other names).
 * If the requester asked to join a car already going, where that stands.
 */
const WAITING_APPROVAL = ['draft', 'pending_head', 'pending_registrar', 'pending_authority', 'pending_admin'];
const WAITING_CAR = ['pending_vehicle', 'approved_awaiting_vehicle'];

const joinNote = (wish, status) => {
  if (!wish.still_open) {
    return { tone: 'amber', title: `The car you asked to join (trip ${wish.trip_number}) is no longer available`, text: 'It has left or was cancelled. You will get a vehicle as usual.' };
  }
  const when = `${formatDate(wish.trip_date)} at ${wish.start_time}`;
  if (WAITING_APPROVAL.includes(status)) {
    return { tone: 'blue', title: `You asked to join trip ${wish.trip_number}, leaving ${when}`, text: 'Once your request is approved, the Transport Office adds you to this car. If it has left or is full by then, you get a vehicle as usual.' };
  }
  return { tone: 'blue', title: `You asked to join trip ${wish.trip_number}, leaving ${when}`, text: 'Your request is approved. The Transport Office will add you to this car and tell you your pickup time. If it is full by then, you get a vehicle as usual.' };
};
// "TP-2026-0004 is billed 88 km, the distance on the car's meter. …"
const splitNote = (leg, others) => {
  const t = leg.trip;
  const bill = `Trip ${t.trip_number} is billed ${t.meter_km} km, the distance on the car's meter.`;
  return others ? `${bill} It is one bill for the whole trip, which other requests shared.` : bill;
};

const JourneyCard = ({ request, userId }) => {
  const [legs, setLegs] = useState([]);
  const [sharedWith, setSharedWith] = useState({}); // trip id → other people in the car
  const [late, setLate] = useState('');
  const [busy, setBusy] = useState(null);
  const [wish, setWish] = useState(null);
  const [told, setTold] = useState([]); // what the driver has been told about the pickups

  const mine = request.user_id === userId;

  const load = useCallback(async () => {
    const { data, error } = await supabase.from('trip_legs')
      .select('id, trip_id, leg, status, persons, picked_up_at, dropped_at, trip:trips(trip_number, status, trip_date, start_time, waits, meter_km), stops:trip_stops(kind, address, planned_at, done_at)')
      .eq('request_id', request.id).neq('status', 'cancelled').order('created_at');
    if (!error) setLegs(data || []); // a failed refresh keeps what is shown
    // A car asked for on New Request, while the request still waits for one
    if (request.join_trip_id && [...WAITING_APPROVAL, ...WAITING_CAR].includes(request.current_status)) {
      fetchJoinWish(request.id).then(setWish).catch(() => setWish(null));
    } else {
      setWish(null);
    }
    if (mine && ((data || []).length || request.vehicle_id)) fetchPickupHistory(request.id).then(setTold).catch(() => {});
    // How many others were in the car on each finished run
    const done = [...new Set((data || []).filter((l) => l.trip?.status === 'completed').map((l) => l.trip_id))];
    const counts = await Promise.all(done.map((id) => fetchSharedTrip(id).then((t) => [id, t.shared_with]).catch(() => [id, null])));
    setSharedWith(Object.fromEntries(counts));
  }, [request.id, request.join_trip_id, request.current_status, request.vehicle_id, mine]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => onTripChanged(load), [load]); // picked up or dropped, from the live map below

  const isReturn = request.journey === 'return';
  // The pickup this passenger is waiting for: the first one until they are picked up, then the
  // return. A one-way request may have its car without a planned trip.
  const outward = legs.find((l) => l.leg === 'out');
  // Going and coming back in the same car is one trip with one bill, written under the last journey
  const lastOnTrip = (tripId) => legs.filter((l) => l.trip_id === tripId && l.status === 'dropped').pop();
  const waiting = (l) => l?.status === 'planned' && ['planned', 'in_progress'].includes(l.trip?.status);
  const nextPickup = waiting(outward) || (!outward && request.current_status === 'vehicle_assigned') ? 'out'
    : waiting(legs.find((l) => l.leg === 'return')) ? 'return' : null;

  if (!isReturn && request.share_ok !== false && !legs.length && !wish && !(mine && (nextPickup || told.length))) return null;

  const tell = async (status) => {
    const minutes = status === 'late' ? Number(late) : undefined;
    if (status === 'late' && !(minutes >= 5)) return toast.error('Say how many minutes late (5 or more)');
    setBusy(status);
    try {
      const res = await sendPickupStatus(request.id, nextPickup, status, minutes);
      toast.success(res.message);
      if (res.history) setTold(res.history);
      setLate('');
    } catch (err) {
      toast.error(err.message);
      load(); // the pickup may just have happened
    } finally { setBusy(null); }
  };

  return (
    <div className="mb-6 bg-white rounded-xl shadow-sm border border-gray-200 p-5">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 mb-3">
        <h2 className="text-lg font-bold text-gray-900 flex items-center gap-2">
          {isReturn ? <ArrowLeftRight className="w-5 h-5 text-blue-600" /> : <ArrowRight className="w-5 h-5 text-blue-600" />}
          {isReturn ? 'Return journey' : 'One way'}
        </h2>
        {isReturn && (
          <span className="text-sm text-gray-700">
            Back on {formatDate(request.return_date)} at {request.return_time?.slice(0, 5)}
            {' '}from {request.return_pickup_address || request.destination_address || request.place_of_visit}
          </span>
        )}
        <span className={`text-xs font-semibold px-2 py-0.5 rounded-full flex items-center gap-1 ${request.share_ok === false ? 'bg-amber-100 text-amber-800' : 'bg-green-100 text-green-800'}`}>
          <Users className="w-3.5 h-3.5" />{request.share_ok === false ? 'Not sharing the vehicle' : 'OK to share the vehicle'}
        </span>
      </div>

      {wish && !legs.some((l) => l.leg === 'out') && (() => {
        const n = joinNote(wish, request.current_status);
        const cls = n.tone === 'amber' ? 'bg-amber-50 border-amber-200 text-amber-900' : 'bg-blue-50 border-blue-200 text-blue-900';
        return (
          <div className={`mb-3 rounded-lg border px-4 py-3 text-sm ${cls}`}>
            <p className="font-semibold flex items-center gap-2"><CarFront className="w-4 h-4" />{n.title}</p>
            <p className="mt-0.5 opacity-90">{n.text}</p>
          </div>
        );
      })()}

      {legs.length > 0 && (
        <div className="space-y-2">
          {legs.map((l) => {
            const ts = TRIP_STATUS[l.trip?.status] || TRIP_STATUS.planned;
            const ls = LEG_STATUS[l.status] || LEG_STATUS.planned;
            const pickup = l.stops?.find((s) => s.kind === 'pickup');
            const drop = l.stops?.find((s) => s.kind === 'drop');
            // Never got in: the car's times and status say nothing about this passenger
            const absent = l.status === 'no_show';
            return (
              <div key={l.id} className="rounded-lg bg-gray-50 px-4 py-3 text-sm">
                <div className="flex flex-wrap items-center gap-2 mb-1">
                  <span className="font-semibold text-gray-900">{LEG_LABEL[l.leg]}</span>
                  <span className="text-gray-600">on trip <b className="text-gray-900">{l.trip?.trip_number}</b></span>
                  {!absent && <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${ts.cls}`}>{ts.label}</span>}
                  <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${ls.cls}`}>{ls.label}</span>
                </div>
                {absent && (
                  <div className="space-y-1">
                    <p className="text-red-700 font-medium flex items-start gap-1.5"><UserX className="w-4 h-4 mt-0.5 shrink-0" />
                      The driver marked the passenger absent at the pickup{pickup?.done_at ? ` on ${IST_DATE_TIME(pickup.done_at)}` : ''}.
                    </p>
                    <p className="text-gray-700">
                      The passenger did not travel in this car{l.leg === 'out' ? ', so the request was cancelled' : ''}.
                      {mine && ' Contact the Transport Office if this is wrong.'}
                    </p>
                    {pickup?.address && <p className="text-gray-500">Pickup point: {pickup.address.split(',').slice(0, 2).join(',')}</p>}
                  </div>
                )}
                {!absent && pickup && (
                  <p className="text-gray-700 flex items-center gap-1.5"><MapPin className="w-3.5 h-3.5 text-green-600" />
                    Pickup {pickup.done_at ? `at ${IST_DATE_TIME(pickup.done_at)}` : `around ${IST_DATE_TIME(pickup.planned_at)}`}
                    <span className="text-gray-500 truncate">· {pickup.address?.split(',').slice(0, 2).join(',')}</span>
                  </p>
                )}
                {!absent && drop && (
                  <p className="text-gray-700 flex items-center gap-1.5"><Flag className="w-3.5 h-3.5 text-red-600" />
                    Drop {drop.done_at ? `at ${IST_DATE_TIME(drop.done_at)}` : `around ${IST_DATE_TIME(drop.planned_at)}`}
                    <span className="text-gray-500 truncate">· {drop.address?.split(',').slice(0, 2).join(',')}</span>
                  </p>
                )}
                {!absent && l.leg === 'out' && l.trip?.waits && l.trip?.status !== 'completed' && <p className="text-xs text-amber-700 mt-1">The car waits for you for the return.</p>}
                {l.trip?.status === 'completed' && l.trip.meter_km != null && l === lastOnTrip(l.trip_id) && (
                  <p className="text-xs text-gray-600 mt-1.5 border-t border-gray-200 pt-1.5">{splitNote(l, sharedWith[l.trip_id])}</p>
                )}
              </div>
            );
          })}
        </div>
      )}
      {isReturn && !legs.some((l) => l.leg === 'return') && ['vehicle_assigned', 'in_progress'].includes(request.current_status) && (
        <p className="text-sm text-gray-600">The Transport Office will arrange your return and tell you the pickup time.</p>
      )}

      {/* The two numbers look alike, and one trip may carry several requests */}
      {legs.length > 0 && (
        <p className="mt-3 text-xs text-gray-600">
          <b>{request.request_number}</b> is the number of this request. A number with TP, like <b>{legs[0].trip?.trip_number}</b>, is a trip of the car, which can carry more than one request.
        </p>
      )}

      {mine && nextPickup && (
        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-gray-100 pt-3">
          <span className="text-sm font-semibold text-gray-800 mr-1">{nextPickup === 'out' ? 'Pickup:' : 'Return pickup:'}</span>
          <button onClick={() => tell('ready')} disabled={!!busy}
            className="px-3 py-2 rounded-lg bg-green-600 hover:bg-green-700 text-white text-sm font-bold flex items-center gap-1.5">
            {busy === 'ready' ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}I'm ready
          </button>
          <input type="number" min="5" max="600" value={late} onChange={(e) => setLate(e.target.value)} placeholder="Minutes"
            className="w-24 px-3 py-2 border border-gray-300 rounded-lg text-sm" />
          <button onClick={() => tell('late')} disabled={!!busy}
            className="px-3 py-2 rounded-lg border border-amber-400 text-amber-800 text-sm font-bold flex items-center gap-1.5">
            {busy === 'late' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Timer className="w-4 h-4" />}Running late
          </button>
        </div>
      )}
      {mine && told.length > 0 && (
        <div className="mt-3">
          <p className="text-xs font-semibold text-gray-500 mb-1.5">You told the driver</p>
          <ul className="space-y-1.5 text-sm">
            {told.map((t) => (
              <li key={t.at} className="flex flex-wrap items-center gap-x-2 gap-y-1">
                {t.status === 'ready' ? <CheckCircle2 className="w-4 h-4 text-green-600" /> : <Timer className="w-4 h-4 text-amber-600" />}
                <span className="font-medium text-gray-900">{t.status === 'ready' ? "I'm ready" : `Running late by ${t.minutes} minutes`}</span>
                <span className="text-gray-500">{isReturn && `${t.leg === 'out' ? 'pickup' : 'return pickup'} · `}{IST_DATE_TIME(t.at)}</span>
                {t.count > 1 && <span className="px-2 py-0.5 rounded-full bg-gray-100 text-gray-700 text-xs font-medium">Tapped {t.count} times</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
};

export default JourneyCard;
