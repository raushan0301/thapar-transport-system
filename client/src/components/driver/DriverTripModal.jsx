import React, { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { X, KeyRound, CheckCircle2 } from 'lucide-react';
import {
  verifyTripOtp, startTrip, addTripExpense, removeTripExpense, finishTrip, fetchTripExpenses,
} from '../../services/tripService';
import useDeviceSetup from '../../utils/useDeviceSetup';
import { guestOf } from '../../utils/driverLog';
import CallLink from './CallLink';
import { SetupNeeded } from './SetupSteps';
import { RunningTrip, StartMeter, inputCls, labelCls } from './TripForms';

// ── Step 1: OTP, then opening meter + photo ─────────────────────────────────
const StartTrip = ({ trip, onStarted }) => {
  const [otp, setOtp] = useState('');
  const [verified, setVerified] = useState(false);
  const { status, blocking } = useDeviceSetup();
  const [busy, setBusy] = useState(false);

  const verify = async () => {
    if (!/^\d{4}$/.test(otp)) return toast.error('Enter the 4-digit OTP from the requester');
    setBusy(true);
    try {
      await verifyTripOtp(trip.id, otp);
      setVerified(true);
      toast.success('OTP verified');
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const start = async ({ openingMeter, photo }) => {
    await startTrip(trip.id, { otp, openingMeter, photo });
    toast.success('Trip started');
    onStarted();
  };

  // No OTP until the phone can share the trip
  if (blocking.length) return <SetupNeeded status={status} blocking={blocking} />;

  if (!verified) {
    return (
      <div className="space-y-4">
        <div className="flex items-start gap-3 bg-blue-50 border border-blue-100 rounded-xl p-4">
          <KeyRound className="w-5 h-5 text-blue-600 mt-0.5" />
          <p className="text-sm text-blue-900">Ask the requester for the trip OTP. It is shown on their request page.</p>
        </div>
        <div>
          <label className={labelCls}>Trip OTP</label>
          <input value={otp} onChange={(e) => setOtp(e.target.value.replace(/\D/g, '').slice(0, 4))}
            inputMode="numeric" autoComplete="one-time-code" placeholder="••••"
            className={`${inputCls} text-center text-2xl font-black tracking-[0.6em]`} />
        </div>
        <button onClick={verify} disabled={busy || otp.length !== 4}
          className="w-full py-3 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-bold disabled:opacity-50">
          {busy ? 'Checking…' : 'Verify OTP'}
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2 text-green-700 bg-green-50 border border-green-100 rounded-xl p-3 text-sm font-bold">
        <CheckCircle2 className="w-4 h-4" /> OTP verified
      </div>
      <StartMeter onStart={start} />
    </div>
  );
};

// ── Steps 2 and 3: fuel and other charges, then the closing meter ───────────
const Running = ({ trip, onFinished }) => {
  const [expenses, setExpenses] = useState([]);
  const places = [
    { lat: trip.pickup_lat, lng: trip.pickup_lng },
    { lat: trip.destination_lat, lng: trip.destination_lng },
  ];

  const load = useCallback(async () => {
    try { setExpenses(await fetchTripExpenses(trip.id)); }
    catch { toast.error('Could not load fuel and charges'); }
  }, [trip.id]);
  useEffect(() => { load(); }, [load]);

  return (
    <RunningTrip trip={trip} expenses={expenses} places={places}
      onAdd={async (expense) => { await addTripExpense(trip.id, expense); await load(); }}
      onRemove={async (id) => { await removeTripExpense(id); await load(); }}
      onFinish={async (closing) => {
        await finishTrip(trip.id, closing);
        toast.success('Trip finished. Sent to the requester to confirm.');
        onFinished();
      }} />
  );
};

/** Everything a driver does on a trip: start with the OTP, record fuel and charges, finish. */
const DriverTripModal = ({ trip, onClose, onChanged }) => {
  const started = trip.current_status === 'in_progress';
  const done = () => { onChanged?.(); onClose(); };
  const guest = guestOf(trip.purpose);
  return (
    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-4 pb-24">
      <div className="bg-white rounded-3xl shadow-2xl max-w-xl w-full max-h-full flex flex-col">
        <div className="p-5 flex items-center justify-between bg-gradient-to-r from-blue-600 to-indigo-700 rounded-t-3xl">
          <div>
            <h2 className="text-lg font-bold text-white">{started ? 'Trip in Progress' : 'Start Trip'}</h2>
            <p className="text-[11px] text-blue-100 font-bold">Request {trip.request_number} · {trip.place_of_visit}</p>
            {guest && <p className="text-sm text-white font-bold mt-0.5">Guest: {guest.name}</p>}
          </div>
          <button onClick={onClose} className="p-2 bg-white/10 hover:bg-white/20 rounded-xl text-white"><X className="w-5 h-5" /></button>
        </div>
        <div className="flex-1 overflow-y-auto p-5">
          <div className="flex flex-wrap gap-x-4 mb-3">
            <CallLink label={trip.user?.full_name || 'requester'} phone={trip.user?.phone} />
            {guest && <CallLink label="guest" phone={guest.phone} />}
          </div>
          {started
            ? <Running trip={trip} onFinished={done} />
            : <StartTrip trip={trip} onStarted={done} />}
        </div>
      </div>
    </div>
  );
};

export default DriverTripModal;
