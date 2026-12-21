import React from 'react';
import { ClipboardList, Fuel, Gauge, MessageSquare, Receipt } from 'lucide-react';
import { getDriverLog } from '../../utils/driverLog';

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
const DriverLogCard = ({ request }) => {
  const finished = ['travel_completed', 'trip_disputed', 'completed'].includes(request?.current_status);
  const log = getDriverLog(request);
  const hasMeter = request?.opening_meter != null && request?.closing_meter != null;
  if (!finished || (!log && !hasMeter)) return null;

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
