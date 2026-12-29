import React, { useState } from 'react';
import { Pencil } from 'lucide-react';
import toast from 'react-hot-toast';
import { correctTripMeter, IST_DATE_TIME } from '../../services/sharedTripsApi';
import { money } from '../../utils/tripBill';

const input = 'w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500';
const label = 'block text-sm font-medium text-gray-700 mb-1';

const readings = ({ opening_meter: from, closing_meter: to }) => (to == null ? `an opening meter of ${from} km` : `${from} → ${to} km`);

/** Says that the Admin has corrected a car's reading, and what the driver had entered. */
export const CorrectedNote = ({ correction }) => (correction ? (
  <div className="text-sm text-blue-900 bg-blue-50 border border-blue-200 rounded-lg p-3 space-y-1">
    <p>
      Meter reading corrected by {correction.by ? `${correction.by} (Transport Office)` : 'the Transport Office'} on {IST_DATE_TIME(correction.at)}.
      The driver had entered {readings(correction.from)}.
    </p>
    {correction.reason && <p>Reason: {correction.reason}</p>}
  </div>
) : null);

/**
 * Admin only: a button that opens a small form to fix the meter reading of a car trip.
 * rate: the ₹ per km the request was billed at, once it has a bill.
 */
const MeterCorrection = ({ car, rate }) => {
  const [open, setOpen] = useState(false);
  const [opening, setOpening] = useState('');
  const [closing, setClosing] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const finished = car.status === 'completed';
  const km = finished && opening !== '' && closing !== '' ? Number(closing) - Number(opening) : null;

  const show = () => {
    setOpening(String(car.opening_meter ?? ''));
    setClosing(String(car.closing_meter ?? ''));
    setReason('');
    setOpen(true);
  };
  const save = async () => {
    if (opening === '' || (finished && closing === '')) return toast.error('Enter the meter reading');
    if (km !== null && km <= 0) return toast.error('Closing reading must be more than the opening reading');
    if (!reason.trim()) return toast.error('Say why the reading is being corrected');
    setBusy(true);
    try {
      const res = await correctTripMeter(car.id, { openingMeter: opening, closingMeter: finished ? closing : undefined, reason: reason.trim() });
      toast.success(res.message);
      setOpen(false);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
    return undefined;
  };

  if (!open) {
    return (
      <button type="button" onClick={show} className="text-sm font-semibold text-blue-600 hover:text-blue-800 inline-flex items-center gap-1.5 py-1">
        <Pencil className="w-4 h-4" /> Correct the meter reading
      </button>
    );
  }
  return (
    <div className="border border-gray-200 bg-gray-50 rounded-lg p-4 space-y-3">
      <p className="text-sm font-semibold text-gray-900">Correct the meter reading of trip {car.trip_number}</p>
      <div className="grid grid-cols-2 gap-3">
        <label className="block">
          <span className={label}>Opening (km)</span>
          <input type="number" inputMode="numeric" min="0" value={opening} onChange={(e) => setOpening(e.target.value)} className={input} />
        </label>
        {finished && (
          <label className="block">
            <span className={label}>Closing (km)</span>
            <input type="number" inputMode="numeric" min="0" value={closing} onChange={(e) => setClosing(e.target.value)} className={input} />
          </label>
        )}
      </div>
      {km > 0 && (
        <p className="text-sm text-gray-900">
          This trip will be billed for <b>{km} km</b>{rate != null ? <> × ₹{rate} = <b>{money(km * rate)}</b></> : ''} (now {car.meter_km} km).
        </p>
      )}
      <label className="block">
        <span className={label}>Reason</span>
        <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} placeholder="e.g. The photo shows 10110, not 15000" className={input} />
      </label>
      <p className="text-xs text-gray-600">
        The old reading stays in the Audit Log.{finished ? ' The bill changes to the new distance. The requester is told the distance, not the amount.' : ''}
      </p>
      <div className="flex gap-2">
        <button type="button" onClick={() => setOpen(false)} disabled={busy} className="px-4 py-2 border border-gray-300 bg-white rounded-lg text-sm font-semibold text-gray-700">Cancel</button>
        <button type="button" onClick={save} disabled={busy} className="px-4 py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white rounded-lg text-sm font-semibold">
          {busy ? 'Saving…' : 'Save correction'}
        </button>
      </div>
    </div>
  );
};

export default MeterCorrection;
