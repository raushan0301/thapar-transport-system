import React, { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import {
  X, KeyRound, Gauge, Camera, Fuel, Receipt, Trash2, Flag, CheckCircle2, Plus, ExternalLink,
} from 'lucide-react';
import {
  verifyTripOtp, startTrip, addTripExpense, removeTripExpense, finishTrip, fetchTripExpenses, EXPENSE_LABELS,
} from '../../services/tripService';
import useDeviceSetup from '../../utils/useDeviceSetup';
import { guestOf } from '../../utils/driverLog';
import CallLink from './CallLink';
import { SetupNeeded } from './SetupSteps';

const inputCls = 'w-full px-4 py-3 border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-500';
const labelCls = 'block text-xs font-bold text-gray-500 uppercase tracking-wider mb-1.5';
const money = (n) => `₹${(Number(n) || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

// Camera-friendly photo picker with a preview
const PhotoInput = ({ label, file, onChange, accept = 'image/*' }) => {
  const preview = file && file.type?.startsWith('image/') ? URL.createObjectURL(file) : null;
  useEffect(() => () => preview && URL.revokeObjectURL(preview), [preview]);
  return (
    <div>
      <span className={labelCls}>{label} <span className="text-red-500">*</span></span>
      <label className="flex items-center gap-3 p-3 border-2 border-dashed border-gray-200 rounded-xl cursor-pointer hover:border-blue-400 hover:bg-blue-50/40 transition-colors">
        {preview
          ? <img src={preview} alt="" className="w-16 h-16 shrink-0 rounded-lg object-cover" />
          : <div className="w-16 h-16 shrink-0 rounded-lg bg-gray-100 flex items-center justify-center"><Camera className="w-6 h-6 text-gray-400" /></div>}
        <span className={`text-sm min-w-0 ${file ? 'font-bold text-green-700' : 'text-gray-600'}`}>{file ? 'Photo added. Tap to change.' : 'Take or choose a photo'}</span>
        <input type="file" accept={accept} capture="environment" className="hidden"
          onChange={(e) => onChange(e.target.files?.[0] || null)} />
      </label>
    </div>
  );
};

// ── Step 1: OTP, then opening meter + photo ─────────────────────────────────
const StartTrip = ({ trip, onStarted }) => {
  const [otp, setOtp] = useState('');
  const [verified, setVerified] = useState(false);
  const { status, blocking } = useDeviceSetup();
  const [meter, setMeter] = useState('');
  const [photo, setPhoto] = useState(null);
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

  const start = async () => {
    if (meter === '' || Number(meter) < 0) return toast.error('Enter the opening meter reading');
    if (!photo) return toast.error('Upload a photo of the opening meter');
    setBusy(true);
    try {
      await startTrip(trip.id, { otp, openingMeter: meter, photo });
      toast.success('Trip started');
      onStarted();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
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
      <div>
        <label className={labelCls}>Opening meter reading (km) <span className="text-red-500">*</span></label>
        <input type="number" inputMode="numeric" value={meter} onChange={(e) => setMeter(e.target.value)}
          placeholder="e.g. 12000" className={inputCls} />
      </div>
      <PhotoInput label="Photo of the opening meter" file={photo} onChange={setPhoto} />
      <button onClick={start} disabled={busy}
        className="w-full py-3 bg-green-600 hover:bg-green-700 text-white rounded-xl font-bold disabled:opacity-50 flex items-center justify-center gap-2">
        <Gauge className="w-4 h-4" /> {busy ? 'Starting…' : 'Start Trip'}
      </button>
    </div>
  );
};

// ── Step 2: fuel and other charges ───────────────────────────────────────────
const AddExpense = ({ trip, onSaved, onCancel }) => {
  const [kind, setKind] = useState('fuel');
  const [litres, setLitres] = useState('');
  const [rate, setRate] = useState('');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [receipt, setReceipt] = useState(null);
  const [busy, setBusy] = useState(false);
  const isFuel = kind === 'fuel';
  const fuelAmount = (Number(litres) || 0) * (Number(rate) || 0);

  const save = async () => {
    if (isFuel && (!(Number(litres) > 0) || !(Number(rate) > 0))) return toast.error('Enter the litres and the rate per litre');
    if (!isFuel && !(Number(amount) > 0)) return toast.error('Enter the amount paid');
    if (kind === 'other' && !note.trim()) return toast.error('Say what the charge was for');
    if (!receipt) return toast.error(isFuel ? 'Upload the fuel receipt or a photo of the fuel meter' : 'Upload the receipt');
    setBusy(true);
    try {
      await addTripExpense(trip.id, isFuel
        ? { kind, litres, rate_per_litre: rate, note, receipt }
        : { kind, amount, note, receipt });
      toast.success(`${EXPENSE_LABELS[kind]} saved`);
      onSaved();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4 border border-gray-200 rounded-2xl p-4 bg-gray-50/60">
      <div className="grid grid-cols-4 gap-2">
        {Object.entries(EXPENSE_LABELS).map(([key, label]) => (
          <button key={key} type="button" onClick={() => setKind(key)}
            className={`py-2 rounded-lg text-xs font-bold border ${kind === key ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-gray-600 border-gray-200'}`}>
            {label}
          </button>
        ))}
      </div>
      {isFuel ? (
        <>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={labelCls}>Litres <span className="text-red-500">*</span></label>
              <input type="number" step="0.01" inputMode="decimal" value={litres} onChange={(e) => setLitres(e.target.value)} className={inputCls} />
            </div>
            <div>
              <label className={labelCls}>Rate per litre (₹) <span className="text-red-500">*</span></label>
              <input type="number" step="0.01" inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} className={inputCls} />
            </div>
          </div>
          <p className="text-sm font-bold text-gray-800">Amount: {money(fuelAmount)}</p>
        </>
      ) : (
        <div>
          <label className={labelCls}>Amount paid (₹) <span className="text-red-500">*</span></label>
          <input type="number" step="0.01" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} className={inputCls} />
        </div>
      )}
      <div>
        <label className={labelCls}>Details {kind === 'other' && <span className="text-red-500">*</span>}</label>
        <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500}
          placeholder={isFuel ? 'e.g. Petrol pump name' : 'e.g. Parking at the airport'} className={inputCls} />
      </div>
      <PhotoInput label={isFuel ? 'Fuel receipt or fuel meter photo' : 'Receipt'} file={receipt} onChange={setReceipt}
        accept="image/*,application/pdf" />
      <div className="flex gap-3">
        <button onClick={onCancel} disabled={busy} className="flex-1 py-3 border border-gray-200 rounded-xl font-bold text-gray-600">Cancel</button>
        <button onClick={save} disabled={busy} className="flex-1 py-3 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-bold disabled:opacity-50">
          {busy ? 'Saving…' : 'Save'}
        </button>
      </div>
    </div>
  );
};

// ── Step 3: closing meter + photo ────────────────────────────────────────────
const FinishTrip = ({ trip, onFinished, onCancel }) => {
  const [meter, setMeter] = useState('');
  const [photo, setPhoto] = useState(null);
  const [remarks, setRemarks] = useState('');
  const [busy, setBusy] = useState(false);
  const distance = meter !== '' ? Number(meter) - Number(trip.opening_meter) : null;

  const finish = async () => {
    if (meter === '') return toast.error('Enter the closing meter reading');
    if (Number(meter) <= Number(trip.opening_meter)) return toast.error(`Closing reading must be more than ${trip.opening_meter}`);
    if (!photo) return toast.error('Upload a photo of the closing meter');
    setBusy(true);
    try {
      await finishTrip(trip.id, { closingMeter: meter, photo, remarks });
      toast.success('Trip finished. Sent to the requester to confirm.');
      onFinished();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4 border border-gray-200 rounded-2xl p-4">
      <div>
        <label className={labelCls}>Closing meter reading (km) <span className="text-red-500">*</span></label>
        <input type="number" inputMode="numeric" value={meter} onChange={(e) => setMeter(e.target.value)}
          placeholder={`More than ${trip.opening_meter}`} className={inputCls} />
        {distance > 0 && <p className="text-sm font-bold text-gray-800 mt-2">Distance: {distance} km</p>}
      </div>
      <PhotoInput label="Photo of the closing meter" file={photo} onChange={setPhoto} />
      <div>
        <label className={labelCls}>Remarks</label>
        <textarea rows={2} value={remarks} onChange={(e) => setRemarks(e.target.value)} maxLength={1000} className={inputCls} />
      </div>
      <div className="flex gap-3">
        <button onClick={onCancel} disabled={busy} className="flex-1 py-3 border border-gray-200 rounded-xl font-bold text-gray-600">Back</button>
        <button onClick={finish} disabled={busy}
          className="flex-1 py-3 bg-green-600 hover:bg-green-700 text-white rounded-xl font-bold disabled:opacity-50 flex items-center justify-center gap-2">
          <Flag className="w-4 h-4" /> {busy ? 'Finishing…' : 'Finish Trip'}
        </button>
      </div>
    </div>
  );
};

const RunningTrip = ({ trip, onFinished }) => {
  const [expenses, setExpenses] = useState([]);
  const [view, setView] = useState('list'); // list | add | finish

  const load = useCallback(async () => {
    try { setExpenses(await fetchTripExpenses(trip.id)); }
    catch { toast.error('Could not load fuel and charges'); }
  }, [trip.id]);
  useEffect(() => { load(); }, [load]);

  const remove = async (id) => {
    try { await removeTripExpense(id); load(); }
    catch (err) { toast.error(err.message); }
  };

  const total = expenses.reduce((sum, e) => sum + (Number(e.amount) || 0), 0);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3">
        <div className="bg-gray-50 rounded-xl p-3">
          <p className="text-[10px] font-bold text-gray-400 uppercase">Opening meter</p>
          <p className="text-lg font-black text-gray-900">{trip.opening_meter} km</p>
          {trip.opening_meter_photo && (
            <a href={trip.opening_meter_photo} target="_blank" rel="noopener noreferrer" className="text-xs text-blue-600 font-bold inline-flex items-center gap-1">
              View photo <ExternalLink className="w-3 h-3" />
            </a>
          )}
        </div>
        <div className="bg-gray-50 rounded-xl p-3">
          <p className="text-[10px] font-bold text-gray-400 uppercase">Fuel & charges</p>
          <p className="text-lg font-black text-gray-900">{money(total)}</p>
          <p className="text-xs text-gray-500">{expenses.length} entr{expenses.length === 1 ? 'y' : 'ies'}</p>
        </div>
      </div>

      {expenses.length > 0 && (
        <ul className="divide-y divide-gray-100 border border-gray-100 rounded-xl">
          {expenses.map((e) => (
            <li key={e.id} className="flex items-center gap-3 p-3">
              {e.kind === 'fuel' ? <Fuel className="w-4 h-4 text-amber-500" /> : <Receipt className="w-4 h-4 text-indigo-500" />}
              <div className="flex-1 min-w-0">
                <p className="text-sm font-bold text-gray-900">
                  {EXPENSE_LABELS[e.kind]} · {money(e.amount)}
                  {e.kind === 'fuel' && <span className="font-normal text-gray-500"> ({e.litres} L × ₹{e.rate_per_litre})</span>}
                </p>
                {e.note && <p className="text-xs text-gray-500 truncate">{e.note}</p>}
              </div>
              <a href={e.receipt_url} target="_blank" rel="noopener noreferrer" className="text-xs text-blue-600 font-bold">Receipt</a>
              {view === 'list' && (
                <button onClick={() => remove(e.id)} className="p-1.5 text-gray-400 hover:text-red-600" title="Remove">
                  <Trash2 className="w-4 h-4" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      {view === 'add' && <AddExpense trip={trip} onSaved={() => { setView('list'); load(); }} onCancel={() => setView('list')} />}
      {view === 'finish' && <FinishTrip trip={trip} onFinished={onFinished} onCancel={() => setView('list')} />}
      {view === 'list' && (
        <div className="grid grid-cols-2 gap-3">
          <button onClick={() => setView('add')}
            className="py-3 border-2 border-blue-600 text-blue-700 rounded-xl font-bold flex items-center justify-center gap-2">
            <Plus className="w-4 h-4" /> Add Fuel / Charge
          </button>
          <button onClick={() => setView('finish')}
            className="py-3 bg-green-600 hover:bg-green-700 text-white rounded-xl font-bold flex items-center justify-center gap-2">
            <Flag className="w-4 h-4" /> Finish Trip
          </button>
        </div>
      )}
    </div>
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
            <p className="text-[11px] text-blue-100 font-bold">{trip.request_number} · {trip.place_of_visit}</p>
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
            ? <RunningTrip trip={trip} onFinished={done} />
            : <StartTrip trip={trip} onStarted={done} />}
        </div>
      </div>
    </div>
  );
};

export default DriverTripModal;
