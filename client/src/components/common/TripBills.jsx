import React from 'react';
import { AlertTriangle, Fuel, Receipt, Trash2, MessageSquare } from 'lucide-react';
import { EXPENSE_LABELS } from '../../services/tripService';
import { meterMismatch } from '../../utils/meterCheck';
import { useAuth } from '../../context/AuthContext';
import MeterCorrection, { CorrectedNote } from './MeterCorrection';

// The driver's fuel, charges and meter photos, shown the same way to everyone: the driver
// while the trip runs, and the requester, head, Registrar and Admin on the request.

export const money = (n) => `₹${(Number(n) || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
export const billTotal = (expenses) => (expenses || []).reduce((sum, e) => sum + (Number(e.amount) || 0), 0);

/** Each fuel fill and charge with its receipt. `onRemove(id)` adds a delete button. */
export const BillList = ({ expenses, onRemove }) => (expenses?.length ? (
  <ul className="divide-y divide-gray-100 border border-gray-100 rounded-xl">
    {expenses.map((e) => (
      <li key={e.id} className="flex items-center gap-3 p-3">
        {e.kind === 'fuel' ? <Fuel className="w-4 h-4 text-amber-500 shrink-0" /> : <Receipt className="w-4 h-4 text-indigo-500 shrink-0" />}
        <div className="flex-1 min-w-0">
          <p className="text-sm font-bold text-gray-900">
            {EXPENSE_LABELS[e.kind]} · {money(e.amount)}
            {e.kind === 'fuel' && <span className="font-normal text-gray-500"> ({e.litres} L × ₹{e.rate_per_litre})</span>}
          </p>
          {e.note && <p className="text-xs text-gray-500 truncate">{e.note}</p>}
        </div>
        {e.receipt_url && (
          <a href={e.receipt_url} target="_blank" rel="noopener noreferrer" className="text-xs text-blue-600 font-bold shrink-0 py-1">Receipt</a>
        )}
        {onRemove && (
          <button type="button" onClick={() => onRemove(e.id)} className="p-1.5 text-gray-400 hover:text-red-600" title="Remove">
            <Trash2 className="w-4 h-4" />
          </button>
        )}
      </li>
    ))}
  </ul>
) : null);

const MeterPhoto = ({ url, label, reading }) => (url ? (
  <a href={url} target="_blank" rel="noopener noreferrer" className="block">
    <img src={url} alt={label} className="w-full h-24 object-cover rounded-lg border border-gray-200 hover:opacity-90" />
    <p className="text-xs text-gray-500 mt-1">{label}{reading != null ? `: ${reading} km` : ''}</p>
  </a>
) : null);

/** The opening and closing meter photos of a request or a car trip. */
export const MeterPhotos = ({ of }) => (of?.opening_meter_photo || of?.closing_meter_photo ? (
  <div className="grid grid-cols-2 gap-4">
    <MeterPhoto url={of.opening_meter_photo} label="Opening meter" reading={of.opening_meter} />
    <MeterPhoto url={of.closing_meter_photo} label="Closing meter" reading={of.closing_meter} />
  </div>
) : null);

/** Says when the meter and GPS disagree, so that someone looks at the photos above it. */
const MeterWarning = ({ meterKm, gpsKm, gapMinutes, children }) => (meterMismatch(gpsKm, meterKm) ? (
  <p className="text-sm text-amber-900 bg-amber-50 border border-amber-200 rounded-lg p-3 flex items-start gap-2">
    <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
    <span>
      The meter readings say {meterKm} km, but GPS recorded {Number(gpsKm).toFixed(1)} km{gapMinutes ? ` (with ${gapMinutes} min of no signal)` : ''}. Please check the meter photos.{children}
    </span>
  </p>
) : null);

const Bills = ({ expenses }) => (expenses?.length ? (
  <div>
    <p className="text-sm text-gray-500 mb-2">Fuel &amp; charges · <span className="font-bold text-gray-900">{money(billTotal(expenses))}</span></p>
    <BillList expenses={expenses} />
  </div>
) : null);

const LEGS = { out: 'Outward', return: 'Return' };

// One car trip: its photos and bills belong to the whole car
const CarLog = ({ car }) => {
  const { profile } = useAuth();
  // Once the Admin has gone over both readings, there is nothing left to warn about
  const checked = car.correction?.from.closing_meter != null;
  return (
    <div className="space-y-3">
      <p className="text-sm font-bold text-gray-900">
        {car.trip_number} <span className="font-normal text-gray-500">· {car.legs.map((l) => LEGS[l]).join(' and ')}</span>
      </p>
      <MeterPhotos of={car} />
      {!checked && (
        <MeterWarning meterKm={car.meter_km} gpsKm={car.gps_distance_km} gapMinutes={car.gps_gap_minutes}>
          {Number(car.meter_km) > Number(car.gps_distance_km) && ' The bill does not use the meter: it counts only the km with the passenger in the car.'}
        </MeterWarning>
      )}
      <CorrectedNote correction={car.correction} />
      {profile?.role === 'admin' && car.opening_meter != null && <MeterCorrection car={car} />}
      <Bills expenses={car.expenses} />
      {car.shared_with > 0 && car.expenses.length > 0 && (
        <p className="text-xs text-gray-500">
          These bills are for the whole car, which also carried {car.shared_with} other {car.shared_with === 1 ? 'person' : 'people'}. This request counts only its own share of them.
        </p>
      )}
      {car.driver_remarks && (
        <p className="text-sm text-gray-900 flex items-start gap-2 whitespace-pre-line">
          <MessageSquare className="w-4 h-4 text-gray-400 mt-0.5 shrink-0" />{car.driver_remarks}
        </p>
      )}
    </div>
  );
};

// Whether the driver has recorded anything that TripBills can show
export const hasTripBills = (request, log) => !!(request?.opening_meter_photo || request?.closing_meter_photo
  || log?.expenses?.length || log?.car_trips?.some((c) => c.expenses.length || c.opening_meter_photo || c.closing_meter_photo || c.driver_remarks));

/** Everything with a photo or receipt for a request. `log` comes from fetchTripLog. */
const TripBills = ({ request, log }) => (hasTripBills(request, log) ? (
  <div className="space-y-4">
    <MeterPhotos of={request} />
    {request.closing_meter != null && (
      <MeterWarning meterKm={request.total_distance} gpsKm={request.gps_distance_km} gapMinutes={request.gps_gap_minutes}> The bill uses the meter readings.</MeterWarning>
    )}
    <Bills expenses={log?.expenses} />
    {log?.car_trips?.map((car) => <CarLog key={car.id} car={car} />)}
  </div>
) : null);

export default TripBills;
