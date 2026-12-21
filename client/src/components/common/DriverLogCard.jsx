import React, { useEffect, useState } from 'react';
import { ClipboardList, Fuel, Gauge, MessageSquare, Receipt } from 'lucide-react';
import { getDriverLog } from '../../utils/driverLog';
import { fetchTripExpenses, EXPENSE_LABELS } from '../../services/tripService';

const Item = ({ icon: Icon, label, children }) => (
  <div>
    <p className="text-sm text-gray-500 mb-1">{label}</p>
    <div className="flex items-center space-x-2">
      <Icon className="w-4 h-4 text-gray-400" />
      <p className="font-medium text-gray-900">{children}</p>
    </div>
  </div>
);

/** The driver's report for a finished trip. Renders nothing until there is one. */
const money = (n) => `₹${(Number(n) || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

const PhotoLink = ({ url, label }) => url ? (
  <a href={url} target="_blank" rel="noopener noreferrer" className="block">
    <img src={url} alt={label} className="w-full h-24 object-cover rounded-lg border border-gray-200 hover:opacity-90" />
    <p className="text-xs text-gray-500 mt-1">{label}</p>
  </a>
) : null;

const DriverLogCard = ({ request }) => {
  const started = ['in_progress', 'travel_completed', 'trip_disputed', 'completed'].includes(request?.current_status);
  const [expenses, setExpenses] = useState([]);
  useEffect(() => {
    if (!started || !request?.id) return;
    fetchTripExpenses(request.id).then(setExpenses).catch(() => setExpenses([]));
  }, [started, request?.id, request?.current_status]);

  const log = getDriverLog(request);
  const hasMeter = request?.opening_meter != null && request?.closing_meter != null;
  const hasPhotos = request?.opening_meter_photo || request?.closing_meter_photo;
  if (!started || (!log && !hasMeter && !hasPhotos && expenses.length === 0)) return null;
  const expenseTotal = expenses.reduce((sum, e) => sum + (Number(e.amount) || 0), 0);

  const distance = request.total_distance ?? request.closing_meter - request.opening_meter;

  return (
    <div className="bg-white rounded-xl shadow-lg border border-gray-200 p-6 animate-slideUp" style={{ animationDelay: '300ms' }}>
      <div className="flex items-center space-x-2 mb-4">
        <ClipboardList className="w-6 h-6 text-blue-600" strokeWidth={1.5} />
        <h2 className="text-xl font-bold text-gray-900">Driver's Trip Log</h2>
      </div>
      <div className="grid grid-cols-2 gap-4">
        {hasMeter && (
          <>
            <Item icon={Gauge} label="Meter Reading">{request.opening_meter} → {request.closing_meter} km</Item>
            <Item icon={Gauge} label="Distance">{distance} km</Item>
          </>
        )}
        <Item icon={Fuel} label="Fuel">{log?.fuel != null ? `${log.fuel} L` : 'Not reported'}</Item>
        <Item icon={Receipt} label="Tolls / Parking">{log?.tolls != null ? `₹${log.tolls}` : 'Not reported'}</Item>
      </div>
      {hasPhotos && (
        <div className="grid grid-cols-2 gap-4 mt-4 pt-4 border-t border-gray-100">
          <PhotoLink url={request.opening_meter_photo} label={`Opening meter${request.opening_meter != null ? `: ${request.opening_meter} km` : ''}`} />
          <PhotoLink url={request.closing_meter_photo} label={`Closing meter${request.closing_meter != null ? `: ${request.closing_meter} km` : ''}`} />
        </div>
      )}
      {expenses.length > 0 && (
        <div className="mt-4 pt-4 border-t border-gray-100">
          <p className="text-sm text-gray-500 mb-2">Fuel & Charges · {money(expenseTotal)}</p>
          <ul className="divide-y divide-gray-100 border border-gray-100 rounded-lg">
            {expenses.map((e) => (
              <li key={e.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                <div className="min-w-0">
                  <span className="font-medium text-gray-900">{EXPENSE_LABELS[e.kind]} · {money(e.amount)}</span>
                  {e.kind === 'fuel' && <span className="text-gray-500"> ({e.litres} L × ₹{e.rate_per_litre})</span>}
                  {e.note && <p className="text-xs text-gray-500 truncate">{e.note}</p>}
                </div>
                <a href={e.receipt_url} target="_blank" rel="noopener noreferrer" className="text-blue-600 font-medium shrink-0">Receipt</a>
              </li>
            ))}
          </ul>
        </div>
      )}
      {log?.remarks && (
        <div className="mt-4 pt-4 border-t border-gray-100">
          <p className="text-sm text-gray-500 mb-1">Driver's Remarks</p>
          <div className="flex items-start space-x-2">
            <MessageSquare className="w-4 h-4 text-gray-400 mt-1 flex-shrink-0" />
            <p className="font-medium text-gray-900 whitespace-pre-line">{log.remarks}</p>
          </div>
        </div>
      )}
    </div>
  );
};

export default DriverLogCard;
