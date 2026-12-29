import React, { useState } from 'react';
import {
  MapPin, Flag, Navigation, KeyRound, UserX, CheckCircle2, Loader2, Route, Users, User,
} from 'lucide-react';
import toast from 'react-hot-toast';
import {
  startSharedTrip, pickUpAtStop, markNoShow, dropAtStop, addSharedTripExpense, removeSharedTripExpense, finishSharedTrip,
  IST_TIME, IST_DATE_TIME, LEG_LABEL, TRIP_STATUS, LEG_STATUS,
} from '../../services/sharedTripsApi';
import useDeviceSetup from '../../utils/useDeviceSetup';
import { guestOf } from '../../utils/driverLog';
import CallLink from './CallLink';
import { SetupNeeded } from './SetupSteps';
import { RunningTrip, StartMeter } from './TripForms';
import { BillList, billTotal } from '../common/TripBills';
import { money } from '../../utils/tripBill';

/**
 * A trip with a stop list, for the driver: start with the opening meter, then at each
 * stop pick up (the passenger's OTP), mark absent, or drop; fuel and charges; finish
 * with the closing meter. Used for shared trips and for trips with a return.
 */
const input = 'w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-500';
const mapsLink = (s) => `https://www.google.com/maps/dir/?api=1&destination=${s.lat},${s.lng}`;

// A stop on a later day than the trip's (an overnight return) shows its date too
const otherDay = (iso, tripDate) => !!iso && !!tripDate
  && new Date(iso).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }) !== tripDate;

const Stop = ({ trip, stop, leg, index, isNext, locked, onChanged }) => {
  const [otp, setOtp] = useState('');
  const [busy, setBusy] = useState(false);
  const running = trip.status === 'in_progress';
  const done = !!stop.done_at;
  const Icon = stop.kind === 'pickup' ? MapPin : Flag;
  const ls = LEG_STATUS[leg.status] || LEG_STATUS.planned;
  const guest = guestOf(leg.purpose);

  const act = async (fn, message) => {
    setBusy(true);
    try { await fn(); toast.success(message); setOtp(''); onChanged(); } catch (err) { toast.error(err.message); } finally { setBusy(false); }
  };
  const doneText = leg.status !== 'no_show' ? `Done ${IST_TIME(stop.done_at)}`
    : stop.kind === 'pickup' ? `Marked absent at ${IST_TIME(stop.done_at)}` : 'Not needed, the passenger was absent';
  const canPick = running && !locked && stop.kind === 'pickup' && leg.status === 'planned';
  const canDrop = running && stop.kind === 'drop' && leg.status === 'aboard';

  return (
    <li className={`rounded-xl border p-3 ${isNext ? 'border-blue-400 bg-blue-50/40' : done ? 'border-gray-100 bg-gray-50 opacity-70' : 'border-gray-200'}`}>
      <div className="flex items-start gap-3">
        <span className={`w-6 h-6 shrink-0 rounded-full text-xs font-bold flex items-center justify-center ${done ? 'bg-gray-300 text-white' : 'bg-gray-800 text-white'}`}>{index + 1}</span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-bold text-gray-900 flex items-center gap-1.5 flex-wrap">
            <Icon className={`w-4 h-4 ${stop.kind === 'pickup' ? 'text-green-600' : 'text-red-600'}`} />
            {stop.kind === 'pickup' ? 'Pick up' : 'Drop'} {leg.requester}
            <span className="text-xs font-normal text-gray-500">Request {leg.request_number} · {LEG_LABEL[leg.leg]} · {leg.persons} person{leg.persons === 1 ? '' : 's'}</span>
            {stop.kind === 'pickup' && <span className={`px-1.5 py-0.5 rounded text-[11px] font-medium ${ls.cls}`}>{ls.label}</span>}
          </p>
          {guest && <p className="text-sm font-semibold text-indigo-700 mt-0.5 flex items-center gap-1.5"><User className="w-4 h-4 shrink-0" />Guest: {guest.name}</p>}
          <p className="text-xs text-gray-600 mt-0.5">{stop.address || `${stop.lat.toFixed(5)}, ${stop.lng.toFixed(5)}`}</p>
          <p className="text-xs text-gray-500 mt-0.5">{done ? doneText : `Planned ${otherDay(stop.planned_at, trip.trip_date) ? IST_DATE_TIME(stop.planned_at) : IST_TIME(stop.planned_at)}`}</p>
          {!done && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mt-1.5 text-xs font-semibold">
              <a href={mapsLink(stop)} target="_blank" rel="noreferrer" className="text-blue-600 flex items-center gap-1 py-1"><Navigation className="w-3.5 h-3.5" />Navigate</a>
              <CallLink label={leg.requester || 'requester'} phone={leg.phone} />
              {guest && <CallLink label="guest" phone={guest.phone} />}
            </div>
          )}
        </div>
      </div>
      {canPick && (
        <div className="mt-3 flex flex-wrap gap-2">
          <div className="relative flex-1 min-w-[8rem]">
            <KeyRound className="w-4 h-4 text-gray-400 absolute left-3 top-3" />
            <input value={otp} onChange={(e) => setOtp(e.target.value.replace(/\D/g, '').slice(0, 4))} inputMode="numeric" placeholder="Passenger's OTP" className={`${input} pl-9`} />
          </div>
          <button disabled={busy || otp.length !== 4} onClick={() => act(() => pickUpAtStop(trip.id, stop.id, otp), 'Picked up')}
            className="px-4 py-2.5 bg-green-600 hover:bg-green-700 disabled:opacity-50 text-white rounded-xl text-sm font-bold flex items-center gap-1.5">
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}Picked up
          </button>
          <button disabled={busy} onClick={() => {
            const result = leg.leg === 'out' ? 'Their request will be cancelled.' : 'They will not travel back in this car.';
            const note = window.prompt(`Mark ${leg.requester} absent? Do this only if you waited and they did not come. ${result} They and the Transport Office are told.\n\nNote (optional):`, '');
            if (note !== null) act(() => markNoShow(trip.id, stop.id, note), 'Passenger marked absent');
          }} className="px-3 py-2.5 border border-red-300 text-red-700 rounded-xl text-sm font-bold flex items-center gap-1.5">
            <UserX className="w-4 h-4" />Passenger absent
          </button>
        </div>
      )}
      {canDrop && (
        <button disabled={busy} onClick={() => act(() => dropAtStop(trip.id, stop.id), 'Dropped')}
          className="mt-3 w-full py-2.5 bg-gray-900 hover:bg-black text-white rounded-xl text-sm font-bold flex items-center justify-center gap-1.5">
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Flag className="w-4 h-4" />}Dropped here
        </button>
      )}
    </li>
  );
};

const SharedTripCard = ({ trip, onChanged }) => {
  const { status, blocking } = useDeviceSetup(trip.status !== 'completed');
  const legById = Object.fromEntries(trip.legs.map((l) => [l.id, l]));
  const stops = trip.stops.filter((s) => legById[s.leg_id]);
  const next = trip.status === 'in_progress' ? stops.find((s) => !s.done_at) : null;
  const st = TRIP_STATUS[trip.status] || TRIP_STATUS.planned;
  // People, not journeys: someone going and coming back counts once
  const people = Object.values(trip.legs.reduce((by, l) => ({ ...by, [l.request_id]: Math.max(by[l.request_id] || 0, l.persons) }), {}))
    .reduce((n, p) => n + p, 0);
  const allDone = stops.every((s) => s.done_at);

  const start = async (opening) => {
    await startSharedTrip(trip.id, opening);
    toast.success('Trip started. Go to the first pickup.');
    onChanged();
  };
  const finish = async (closing) => {
    const res = await finishSharedTrip(trip.id, closing);
    toast.success(res.message || 'Trip finished');
    onChanged();
  };

  return (
    <div className="bg-white rounded-2xl border border-blue-200 shadow-sm overflow-hidden">
      <div className="h-0.5 bg-blue-500" />
      <div className="p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <Route className="w-4 h-4 text-blue-600" />
            <div>
              <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest">{trip.legs.length > 1 ? 'Shared trip' : 'Trip'}</p>
              <p className="font-mono font-black text-gray-900 text-sm">{trip.trip_number}</p>
              <p className="text-xs text-gray-600">Quote this number when you call the office</p>
            </div>
          </div>
          <span className={`px-2.5 py-1 rounded-full text-xs font-bold ${st.cls}`}>{st.label}</span>
        </div>
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-gray-700">
          <span>{trip.trip_date?.split('-').reverse().join('/')} · first pickup {trip.start_time?.slice(0, 5)}</span>
          <span>{trip.vehicle?.vehicle_number}</span>
          <span className="flex items-center gap-1"><Users className="w-3.5 h-3.5" />{people} passenger{people === 1 ? '' : 's'}, {stops.length} stops</span>
          {trip.waits && <span className="text-amber-700 font-medium">Wait for the return</span>}
        </div>

        {/* No start and no OTP until the phone can share the trip */}
        {['planned', 'in_progress'].includes(trip.status) && blocking.length > 0 && <SetupNeeded status={status} blocking={blocking} />}
        {trip.status === 'planned' && !blocking.length && (
          <div className="space-y-4 border border-blue-100 bg-blue-50/60 rounded-2xl p-4">
            <p className="text-sm font-bold text-blue-900">Start the trip when you leave campus</p>
            <StartMeter onStart={start} />
          </div>
        )}

        <ol className="space-y-2">
          {stops.map((s, i) => (
            <Stop key={s.id} trip={trip} stop={s} leg={legById[s.leg_id]} index={i} isNext={next?.id === s.id} locked={blocking.length > 0} onChanged={onChanged} />
          ))}
        </ol>

        {trip.status === 'in_progress' && (
          <div className="border-t border-gray-100 pt-4">
            {allDone && <p className="text-sm font-bold text-green-800 mb-3">Every stop is done. Finish the trip when you are back on campus.</p>}
            <RunningTrip trip={trip} expenses={trip.expenses || []}
              onAdd={async (expense) => { await addSharedTripExpense(trip.id, expense); onChanged(); }}
              onRemove={async (id) => { await removeSharedTripExpense(id); onChanged(); }}
              places={stops.filter((s) => legById[s.leg_id].status !== 'no_show')}
              onFinish={finish}
              notYet={allDone ? null : 'You can finish the trip after the last stop.'} />
          </div>
        )}
        {trip.status === 'completed' && (
          <div className="space-y-3">
            <p className="text-sm text-gray-600">Finished: {trip.meter_km} km on the meter.</p>
            {trip.expenses?.length > 0 && (
              <>
                <p className="text-sm font-bold text-gray-900">Fuel &amp; charges: {money(billTotal(trip.expenses))}</p>
                <BillList expenses={trip.expenses} />
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

export default SharedTripCard;
