import React, { useState } from 'react';
import {
  MapPin, Flag, Navigation, KeyRound, UserX, CheckCircle2, Camera, Loader2, Fuel, Trash2, Plus, Route, Users, User,
} from 'lucide-react';
import toast from 'react-hot-toast';
import {
  startSharedTrip, pickUpAtStop, markNoShow, dropAtStop, addSharedTripExpense, removeSharedTripExpense, finishSharedTrip,
  IST_TIME, IST_DATE_TIME, LEG_LABEL, TRIP_STATUS, LEG_STATUS,
} from '../../services/sharedTripsApi';
import { EXPENSE_LABELS } from '../../services/tripService';
import useDeviceSetup from '../../utils/useDeviceSetup';
import { guestOf } from '../../utils/driverLog';
import CallLink from './CallLink';
import { SetupNeeded } from './SetupSteps';

/**
 * A trip with a stop list, for the driver: start with the opening meter, then at each
 * stop pick up (the passenger's OTP), mark absent, or drop; fuel and charges; finish
 * with the closing meter. Used for shared trips and for trips with a return.
 */
const input = 'w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-500';
const mapsLink = (s) => `https://www.google.com/maps/dir/?api=1&destination=${s.lat},${s.lng}`;

const PhotoField = ({ label, file, onChange }) => (
  <label className={`flex items-center gap-2 px-3 py-2.5 border rounded-xl text-sm cursor-pointer ${file ? 'border-green-400 bg-green-50 text-green-800' : 'border-dashed border-gray-300 text-gray-600'}`}>
    <Camera className="w-4 h-4 shrink-0" />
    {file ? 'Photo added. Tap to change.' : label}
    <input type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => onChange(e.target.files?.[0] || null)} />
  </label>
);

const StartForm = ({ trip, onChanged }) => {
  const [meter, setMeter] = useState('');
  const [photo, setPhoto] = useState(null);
  const [busy, setBusy] = useState(false);
  const go = async () => {
    if (!meter) return toast.error('Enter the opening meter reading');
    if (!photo) return toast.error('Take a photo of the meter');
    setBusy(true);
    try {
      await startSharedTrip(trip.id, { openingMeter: meter, photo });
      toast.success('Trip started. Go to the first pickup.');
      onChanged();
    } catch (err) { toast.error(err.message); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-2 p-4 bg-blue-50 rounded-xl">
      <p className="text-sm font-bold text-blue-900">Start the trip when you leave campus</p>
      <input type="number" inputMode="numeric" placeholder="Opening meter (km)" value={meter} onChange={(e) => setMeter(e.target.value)} className={input} />
      <PhotoField label="Photo of the opening meter" file={photo} onChange={setPhoto} />
      <button onClick={go} disabled={busy} className="w-full py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-sm font-bold flex items-center justify-center gap-2">
        {busy && <Loader2 className="w-4 h-4 animate-spin" />}Start trip
      </button>
    </div>
  );
};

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
            <span className="text-xs font-normal text-gray-500">{leg.request_number} · {LEG_LABEL[leg.leg]} · {leg.persons} person{leg.persons === 1 ? '' : 's'}</span>
            {stop.kind === 'pickup' && <span className={`px-1.5 py-0.5 rounded text-[11px] font-medium ${ls.cls}`}>{ls.label}</span>}
          </p>
          {guest && <p className="text-sm font-semibold text-indigo-700 mt-0.5 flex items-center gap-1.5"><User className="w-4 h-4 shrink-0" />Guest: {guest.name}</p>}
          <p className="text-xs text-gray-600 mt-0.5">{stop.address || `${stop.lat.toFixed(5)}, ${stop.lng.toFixed(5)}`}</p>
          <p className="text-xs text-gray-500 mt-0.5">{done ? `Done ${IST_TIME(stop.done_at)}` : `Planned ${otherDay(stop.planned_at, trip.trip_date) ? IST_DATE_TIME(stop.planned_at) : IST_TIME(stop.planned_at)}`}</p>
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
            const note = window.prompt(`Mark ${leg.requester} as not there? The Transport Office is told. Note (optional):`, '');
            if (note !== null) act(() => markNoShow(trip.id, stop.id, note), 'Marked absent');
          }} className="px-3 py-2.5 border border-red-300 text-red-700 rounded-xl text-sm font-bold flex items-center gap-1.5">
            <UserX className="w-4 h-4" />Not there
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

const Expenses = ({ trip, onChanged }) => {
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ kind: 'fuel', litres: '', rate_per_litre: '', amount: '', note: '', receipt: null });
  const [busy, setBusy] = useState(false);
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const save = async () => {
    setBusy(true);
    try {
      const fields = form.kind === 'fuel'
        ? { kind: 'fuel', litres: form.litres, rate_per_litre: form.rate_per_litre, note: form.note, receipt: form.receipt }
        : { kind: form.kind, amount: form.amount, note: form.note, receipt: form.receipt };
      await addSharedTripExpense(trip.id, fields);
      toast.success('Saved');
      setForm({ kind: 'fuel', litres: '', rate_per_litre: '', amount: '', note: '', receipt: null });
      setOpen(false);
      onChanged();
    } catch (err) { toast.error(err.message); } finally { setBusy(false); }
  };
  const remove = async (id) => {
    try { await removeSharedTripExpense(id); onChanged(); } catch (err) { toast.error(err.message); }
  };
  return (
    <div className="border-t border-gray-100 pt-3">
      <div className="flex items-center justify-between">
        <p className="text-sm font-bold text-gray-900 flex items-center gap-1.5"><Fuel className="w-4 h-4" />Fuel and charges</p>
        {!open && <button onClick={() => setOpen(true)} className="text-xs font-bold text-blue-600 flex items-center gap-1"><Plus className="w-3.5 h-3.5" />Add</button>}
      </div>
      <ul className="mt-2 space-y-1 text-sm">
        {(trip.expenses || []).map((e) => (
          <li key={e.id} className="flex items-center gap-2">
            <span className="font-medium">{EXPENSE_LABELS[e.kind]}</span>
            <span className="text-gray-600">{e.kind === 'fuel' ? `${e.litres} L · ` : ''}₹{e.amount}</span>
            {e.note && <span className="text-gray-500 truncate">{e.note}</span>}
            {trip.status === 'in_progress' && <button onClick={() => remove(e.id)} className="ml-auto text-gray-400 hover:text-red-600"><Trash2 className="w-3.5 h-3.5" /></button>}
          </li>
        ))}
      </ul>
      {open && (
        <div className="mt-2 space-y-2 p-3 bg-gray-50 rounded-xl">
          <select value={form.kind} onChange={(e) => set({ kind: e.target.value })} className={input}>
            {Object.entries(EXPENSE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
          {form.kind === 'fuel' ? (
            <div className="grid grid-cols-2 gap-2">
              <input type="number" inputMode="decimal" placeholder="Litres" value={form.litres} onChange={(e) => set({ litres: e.target.value })} className={input} />
              <input type="number" inputMode="decimal" placeholder="Rate per litre" value={form.rate_per_litre} onChange={(e) => set({ rate_per_litre: e.target.value })} className={input} />
            </div>
          ) : (
            <input type="number" inputMode="decimal" placeholder="Amount paid (₹)" value={form.amount} onChange={(e) => set({ amount: e.target.value })} className={input} />
          )}
          <input placeholder={form.kind === 'other' ? 'What was it for?' : 'Note (optional)'} value={form.note} onChange={(e) => set({ note: e.target.value })} className={input} />
          <PhotoField label={form.kind === 'fuel' ? 'Receipt or fuel meter photo' : 'Receipt photo'} file={form.receipt} onChange={(f) => set({ receipt: f })} />
          <div className="flex gap-2">
            <button onClick={() => setOpen(false)} className="flex-1 py-2 border border-gray-300 rounded-xl text-sm font-bold">Cancel</button>
            <button onClick={save} disabled={busy} className="flex-1 py-2 bg-blue-600 text-white rounded-xl text-sm font-bold flex items-center justify-center gap-1.5">
              {busy && <Loader2 className="w-4 h-4 animate-spin" />}Save
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

const FinishForm = ({ trip, onChanged }) => {
  const [meter, setMeter] = useState('');
  const [photo, setPhoto] = useState(null);
  const [remarks, setRemarks] = useState('');
  const [busy, setBusy] = useState(false);
  const go = async () => {
    if (!meter) return toast.error('Enter the closing meter reading');
    if (!photo) return toast.error('Take a photo of the meter');
    setBusy(true);
    try {
      const res = await finishSharedTrip(trip.id, { closingMeter: meter, photo, remarks });
      toast.success(res.message || 'Trip finished');
      onChanged();
    } catch (err) { toast.error(err.message); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-2 p-4 bg-green-50 rounded-xl">
      <p className="text-sm font-bold text-green-900">Back on campus: finish the trip</p>
      <input type="number" inputMode="numeric" placeholder={`Closing meter (more than ${trip.opening_meter})`} value={meter} onChange={(e) => setMeter(e.target.value)} className={input} />
      <PhotoField label="Photo of the closing meter" file={photo} onChange={setPhoto} />
      <textarea placeholder="Remarks (optional)" value={remarks} onChange={(e) => setRemarks(e.target.value)} rows={2} className={input} />
      <button onClick={go} disabled={busy} className="w-full py-2.5 bg-green-600 hover:bg-green-700 text-white rounded-xl text-sm font-bold flex items-center justify-center gap-2">
        {busy && <Loader2 className="w-4 h-4 animate-spin" />}Finish trip
      </button>
    </div>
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
        {trip.status === 'planned' && !blocking.length && <StartForm trip={trip} onChanged={onChanged} />}

        <ol className="space-y-2">
          {stops.map((s, i) => (
            <Stop key={s.id} trip={trip} stop={s} leg={legById[s.leg_id]} index={i} isNext={next?.id === s.id} locked={blocking.length > 0} onChanged={onChanged} />
          ))}
        </ol>

        {trip.status === 'in_progress' && <Expenses trip={trip} onChanged={onChanged} />}
        {trip.status === 'in_progress' && allDone && <FinishForm trip={trip} onChanged={onChanged} />}
        {trip.status === 'completed' && (
          <p className="text-sm text-gray-600">Finished: {trip.meter_km} km on the meter, {trip.loaded_km} km with passengers. Sent to the passengers to confirm.</p>
        )}
      </div>
    </div>
  );
};

export default SharedTripCard;
