import React, { useCallback, useEffect, useState } from 'react';
import { ClipboardList, Fuel, Gauge, MessageSquare, Receipt } from 'lucide-react';
import { getDriverLog } from '../../utils/driverLog';
import { fetchTripLog } from '../../services/tripService';
import useAutoRefresh from '../../utils/useAutoRefresh';
import { onTripChanged } from '../../utils/tripEvents';
import { tripsKm } from '../../utils/tripBill';
import TripBills, { hasTripBills } from './TripBills';

const Item = ({ icon: Icon, label, children }) => (
  <div>
    <p className="text-sm text-gray-500 mb-1">{label}</p>
    <div className="flex items-center space-x-2">
      <Icon className="w-4 h-4 shrink-0 text-gray-400" />
      <p className="font-medium text-gray-900">{children}</p>
    </div>
  </div>
);

/**
 * What the driver recorded: meter, fuel and charges with receipts, and remarks. Fills in while
 * the trip runs, and renders nothing until there is something to show.
 */
const DriverLogCard = ({ request }) => {
  const status = request?.current_status;
  const started = ['in_progress', 'travel_completed', 'trip_disputed', 'completed'].includes(status);
  const [bills, setBills] = useState(null);
  const load = useCallback(() => {
    if (!started || !request?.id) return;
    fetchTripLog(request.id).then(setBills).catch(() => {}); // a failed refresh keeps what is shown
  }, [started, request?.id]);
  useEffect(() => { load(); }, [load, status]);
  useEffect(() => onTripChanged(load), [load]); // the Admin corrected the meter
  useAutoRefresh(load, status === 'in_progress', 60000); // the driver may add bills on the way

  const log = getDriverLog(request);
  // A planned car keeps its meter with the car, and the bill is always that meter's distance
  const cars = bills?.car_trips || [];
  const metered = cars.length === 1 ? cars[0] : request;
  const hasMeter = metered?.opening_meter != null && metered?.closing_meter != null;
  if (!started || (!log && !hasMeter && !hasTripBills(request, bills))) return null;

  const distance = tripsKm(cars) ?? request.total_distance ?? (hasMeter && !cars.length ? metered.closing_meter - metered.opening_meter : null);
  const finished = status !== 'in_progress';

  return (
    <div className="bg-white rounded-xl shadow-lg border border-gray-200 p-6 animate-slideUp" style={{ animationDelay: '300ms' }}>
      <div className="flex items-center space-x-2 mb-4">
        <ClipboardList className="w-6 h-6 text-blue-600" strokeWidth={1.5} />
        <h2 className="text-xl font-bold text-gray-900">Driver's Trip Log</h2>
      </div>
      <div className="space-y-4">
        {(finished || hasMeter) && (
          <div className="grid grid-cols-2 gap-4 pb-4 border-b border-gray-100 last:border-0 last:pb-0">
            {hasMeter && <Item icon={Gauge} label={cars.length ? 'Car Meter' : 'Meter Reading'}>{metered.opening_meter} → {metered.closing_meter} km{cars.length ? ` (${metered.closing_meter - metered.opening_meter} km)` : ''}</Item>}
            {distance != null && <Item icon={Gauge} label={cars.length ? 'Distance Billed' : 'Distance'}>{distance} km</Item>}
            <Item icon={Fuel} label="Fuel">{log?.fuel != null ? `${log.fuel} L` : 'Not reported'}</Item>
            <Item icon={Receipt} label="Tolls / Parking / Other">{log?.tolls != null ? `₹${log.tolls}` : 'Not reported'}</Item>
          </div>
        )}
        <TripBills request={request} log={bills} />
        {log?.remarks && (
          <div className="pt-4 border-t border-gray-100">
            <p className="text-sm text-gray-500 mb-1">Driver's Remarks</p>
            <div className="flex items-start space-x-2">
              <MessageSquare className="w-4 h-4 text-gray-400 mt-1 flex-shrink-0" />
              <p className="font-medium text-gray-900 whitespace-pre-line">{log.remarks}</p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default DriverLogCard;
