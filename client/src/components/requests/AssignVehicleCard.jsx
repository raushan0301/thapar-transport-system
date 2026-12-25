import React from 'react';
import { useNavigate } from 'react-router-dom';
import { Truck } from 'lucide-react';
import Button from '../common/Button';

/** For the Admin: an approved request that still needs a vehicle, with the button that opens its form. */
const AssignVehicleCard = ({ request, role }) => {
  const navigate = useNavigate();
  if (role !== 'admin' || !['pending_vehicle', 'approved_awaiting_vehicle'].includes(request?.current_status)) return null;

  return (
    <div className="mb-6 bg-green-50 border border-green-200 rounded-xl p-5 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
      <div>
        <h2 className="text-lg font-bold text-gray-900">This request needs a vehicle</h2>
        <p className="text-sm text-gray-700 mt-1">It is approved. Choose the vehicle and driver for the trip.</p>
      </div>
      <Button variant="success" icon={Truck} className="shrink-0"
        onClick={() => navigate(`/admin/vehicle-assignment?request=${request.id}`)}>
        {request.journey === 'return' ? 'Plan Trip' : 'Assign Vehicle'}
      </Button>
    </div>
  );
};

export default AssignVehicleCard;
