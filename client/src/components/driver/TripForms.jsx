import React, { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { Camera, ExternalLink, Flag, Gauge, Plus } from 'lucide-react';
import { EXPENSE_LABELS } from '../../services/tripService';
import { BillList, billTotal } from '../common/TripBills';
import { money } from '../../utils/tripBill';
import { checkMeterKm } from '../../utils/meterCheck';

// The forms a driver fills in on a trip: opening meter, fuel and charges, closing meter.
// The same for a trip with a stop list (SharedTripCard) and one without (DriverTripModal);
// each passes its own functions for saving.

export const inputCls = 'w-full px-4 py-3 border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-500';
export const labelCls = 'block text-xs font-bold text-gray-500 uppercase tracking-wider mb-1.5';
const Required = () => <span className="text-red-500">*</span>;

// Runs one save at a time and shows what went wrong
const useSave = () => {
  const [busy, setBusy] = useState(false);
  const save = async (work) => {
    if (busy) return;
    setBusy(true);
    try { await work(); } catch (err) { toast.error(err.message); } finally { setBusy(false); }
  };
  return [busy, save];
};

// Camera-friendly photo picker with a preview
const PhotoInput = ({ label, file, onChange, accept = 'image/*' }) => {
  const [preview, setPreview] = useState(null);
  useEffect(() => {
    if (!file?.type?.startsWith('image/')) { setPreview(null); return undefined; }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  return (
    <div>
      <span className={labelCls}>{label} <Required /></span>
      <label className="flex items-center gap-3 p-3 bg-white border-2 border-dashed border-gray-200 rounded-xl cursor-pointer hover:border-blue-400 hover:bg-blue-50/40 transition-colors">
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

/** Opening meter with its photo. `onStart({ openingMeter, photo })` starts the trip. */
export const StartMeter = ({ onStart }) => {
  const [meter, setMeter] = useState('');
  const [photo, setPhoto] = useState(null);
  const [busy, save] = useSave();

  const start = () => {
    if (meter === '' || Number(meter) < 0) return toast.error('Enter the opening meter reading');
    if (!photo) return toast.error('Upload a photo of the opening meter');
    return save(() => onStart({ openingMeter: meter, photo }));
  };

  return (
    <div className="space-y-4">
      <div>
        <label className={labelCls}>Opening meter reading (km) <Required /></label>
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

const AddExpense = ({ onAdd, onDone }) => {
  const [kind, setKind] = useState('fuel');
  const [litres, setLitres] = useState('');
  const [rate, setRate] = useState('');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [receipt, setReceipt] = useState(null);
  const [busy, run] = useSave();
  const isFuel = kind === 'fuel';

  const save = () => {
    if (isFuel && (!(Number(litres) > 0) || !(Number(rate) > 0))) return toast.error('Enter the litres and the rate per litre');
    if (!isFuel && !(Number(amount) > 0)) return toast.error('Enter the amount paid');
    if (kind === 'other' && !note.trim()) return toast.error('Say what the charge was for');
    if (!receipt) return toast.error(isFuel ? 'Upload the fuel receipt or a photo of the fuel meter' : 'Upload the receipt');
    return run(async () => {
      await onAdd(isFuel
        ? { kind, litres, rate_per_litre: rate, note, receipt }
        : { kind, amount, note, receipt });
      toast.success(`${EXPENSE_LABELS[kind]} saved`);
      onDone();
    });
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
          <div className="grid grid-cols-2 gap-3 items-end">
            <div>
              <label className={labelCls}>Litres <Required /></label>
              <input type="number" step="0.01" inputMode="decimal" value={litres} onChange={(e) => setLitres(e.target.value)} className={inputCls} />
            </div>
            <div>
              <label className={labelCls}>Rate per litre (₹) <Required /></label>
              <input type="number" step="0.01" inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} className={inputCls} />
            </div>
          </div>
          <p className="text-sm font-bold text-gray-800">Amount: {money((Number(litres) || 0) * (Number(rate) || 0))}</p>
        </>
      ) : (
        <div>
          <label className={labelCls}>Amount paid (₹) <Required /></label>
          <input type="number" step="0.01" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} className={inputCls} />
        </div>
      )}
      <div>
        <label className={labelCls}>Details {kind === 'other' && <Required />}</label>
        <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500}
          placeholder={isFuel ? 'e.g. Petrol pump name' : 'e.g. Parking at the airport'} className={inputCls} />
      </div>
      <PhotoInput label={isFuel ? 'Fuel receipt or fuel meter photo' : 'Receipt'} file={receipt} onChange={setReceipt}
        accept="image/*,application/pdf" />
      <div className="flex gap-3">
        <button onClick={onDone} disabled={busy} className="flex-1 py-3 bg-white border border-gray-200 rounded-xl font-bold text-gray-600">Cancel</button>
        <button onClick={save} disabled={busy} className="flex-1 py-3 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-bold disabled:opacity-50">
          {busy ? 'Saving…' : 'Save'}
        </button>
      </div>
    </div>
  );
};

const FinishMeter = ({ openingMeter, places, onFinish, onCancel }) => {
  const [meter, setMeter] = useState('');
  const [photo, setPhoto] = useState(null);
  const [remarks, setRemarks] = useState('');
  const [sure, setSure] = useState(''); // the unusual reading the driver has said is right
  const [busy, save] = useSave();
  const distance = meter !== '' ? Number(meter) - Number(openingMeter) : null;
  const odd = checkMeterKm(distance, places);

  const finish = () => {
    if (meter === '') return toast.error('Enter the closing meter reading');
    if (Number(meter) <= Number(openingMeter)) return toast.error(`Closing reading must be more than ${openingMeter}`);
    if (odd && sure !== meter) return toast.error('Check the closing meter reading again');
    if (!photo) return toast.error('Upload a photo of the closing meter');
    return save(() => onFinish({ closingMeter: meter, photo, remarks }));
  };

  return (
    <div className="space-y-4 border border-gray-200 rounded-2xl p-4 bg-gray-50/60">
      <div>
        <label className={labelCls}>Closing meter reading (km) <Required /></label>
        <input type="number" inputMode="numeric" value={meter} onChange={(e) => setMeter(e.target.value)}
          placeholder={`More than ${openingMeter}`} className={inputCls} />
        {distance > 0 && <p className="text-sm font-bold text-gray-800 mt-2">Distance: {distance} km</p>}
        {odd && (
          <div className="mt-2 bg-amber-50 border border-amber-200 rounded-xl p-3 text-sm text-amber-900 space-y-2">
            <p>{distance} km looks too {odd.off} for this trip. Going and coming back is usually about {odd.routeKm} km. Read the meter again.</p>
            <label className="flex items-center gap-2 font-bold py-1">
              <input type="checkbox" checked={sure === meter} onChange={(e) => setSure(e.target.checked ? meter : '')} className="w-5 h-5 accent-amber-600" />
              The reading is correct
            </label>
          </div>
        )}
      </div>
      <PhotoInput label="Photo of the closing meter" file={photo} onChange={setPhoto} />
      <div>
        <label className={labelCls}>Remarks</label>
        <textarea rows={2} value={remarks} onChange={(e) => setRemarks(e.target.value)} maxLength={1000} className={inputCls} />
      </div>
      <div className="flex gap-3">
        <button onClick={onCancel} disabled={busy} className="flex-1 py-3 bg-white border border-gray-200 rounded-xl font-bold text-gray-600">Back</button>
        <button onClick={finish} disabled={busy}
          className="flex-1 py-3 bg-green-600 hover:bg-green-700 text-white rounded-xl font-bold disabled:opacity-50 flex items-center justify-center gap-2">
          <Flag className="w-4 h-4" /> {busy ? 'Finishing…' : 'Finish Trip'}
        </button>
      </div>
    </div>
  );
};

/**
 * A running trip: the opening meter, fuel and charges so far, and the buttons to add one or
 * finish. trip: { opening_meter, opening_meter_photo }. The functions save to the server and
 * throw with a message when they can't. `notYet` says why the trip can't be finished.
 * `places` are the trip's stops in order, to notice a wrong closing reading.
 */
export const RunningTrip = ({ trip, expenses, places, onAdd, onRemove, onFinish, notYet }) => {
  const [view, setView] = useState('list'); // list | add | finish
  const [, run] = useSave();
  const back = () => setView('list');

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
          <p className="text-[10px] font-bold text-gray-400 uppercase">Fuel &amp; charges</p>
          <p className="text-lg font-black text-gray-900">{money(billTotal(expenses))}</p>
          <p className="text-xs text-gray-500">{expenses.length} entr{expenses.length === 1 ? 'y' : 'ies'}</p>
        </div>
      </div>

      <BillList expenses={expenses} onRemove={view === 'list' ? (id) => run(() => onRemove(id)) : undefined} />

      {view === 'add' && <AddExpense onAdd={onAdd} onDone={back} />}
      {view === 'finish' && <FinishMeter openingMeter={trip.opening_meter} places={places} onFinish={onFinish} onCancel={back} />}
      {view === 'list' && (
        <>
          <div className="grid grid-cols-2 gap-3">
            <button onClick={() => setView('add')}
              className="py-3 border-2 border-blue-600 text-blue-700 rounded-xl font-bold flex items-center justify-center gap-2">
              <Plus className="w-4 h-4" /> Add Fuel / Charge
            </button>
            <button onClick={() => setView('finish')} disabled={!!notYet}
              className="py-3 bg-green-600 hover:bg-green-700 text-white rounded-xl font-bold flex items-center justify-center gap-2 disabled:bg-gray-200 disabled:text-gray-500">
              <Flag className="w-4 h-4" /> Finish Trip
            </button>
          </div>
          {notYet && <p className="text-xs text-gray-500 text-center">{notYet}</p>}
        </>
      )}
    </div>
  );
};
