import React, { useEffect, useState } from 'react';
import { CheckCircle2, Search, X, Calculator, DollarSign, Truck, FileText } from 'lucide-react';
import toast from 'react-hot-toast';
import Loader from '../common/Loader';
import { supabase } from '../../services/supabase';
import { createNotification } from '../../services/requestService';
import { useAuth } from '../../context/AuthContext';
import { getDriverLog } from '../../utils/driverLog';
import { fetchTripLog } from '../../services/tripService';
import TripBills, { hasTripBills } from '../common/TripBills';
import { onTripChanged } from '../../utils/tripEvents';
import { tripsKm } from '../../utils/tripBill';

/**
 * The Admin settles a trip whose requester reported a problem: checks the reading and
 * rate, then completes it, which frees the vehicle and driver.
 * Used on the Admin's dashboard and on the request page a notification opens.
 * request: the request row, with user {full_name} and vehicle {vehicle_number}
 */
const ResolveTripModal = ({ request, onClose, onDone }) => {
  const { user } = useAuth();
  const [completing, setCompleting] = useState(false);
  const [ready, setReady] = useState(false);
  const [requestAttachments, setRequestAttachments] = useState([]);
  const [bills, setBills] = useState(null); // the driver's receipts and meter photos
  // Set when the request rode on a planned trip: its distance is the car's meter, which is
  // corrected with the car's readings and not typed in here
  const [sharedLegs, setSharedLegs] = useState(null);
  const [formData, setFormData] = useState({
    opening_meter: String(request.opening_meter ?? ''),
    closing_meter: String(request.closing_meter ?? ''),
    rate_per_km: request.rate_per_km || '',
    trip_type: request.trip_type || 'official',
  });

  // The car trips this request rode on, with their meters
  const loadLegs = () => supabase.from('trip_legs')
    .select('leg, status, trip:trips(trip_number, opening_meter, closing_meter, meter_km)')
    .eq('request_id', request.id).neq('status', 'cancelled');

  // After a meter correction made here: the new readings, leaving the form as it is
  useEffect(() => onTripChanged(() => {
    fetchTripLog(request.id).then(setBills).catch(() => {});
    loadLegs().then(({ data }) => { if (data?.length) setSharedLegs(data); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [request.id]);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      const [settings, legs, files] = await Promise.all([
        request.rate_per_km ? null : supabase.from('rate_settings').select('per_km_rate').limit(1).maybeSingle(),
        loadLegs(),
        supabase.from('attachments').select('*').eq('request_id', request.id),
      ]);
      if (!alive) return;
      if (legs.error) {
        // Without this a shared trip would be billed by the wrong distance
        toast.error('Could not load the trip details. Please close this and try again.');
        return;
      }
      const onTrip = legs.data?.length ? legs.data : null;
      setSharedLegs(onTrip);
      setRequestAttachments(files.data || []);
      setFormData((prev) => ({
        ...prev,
        rate_per_km: prev.rate_per_km || (settings?.data?.per_km_rate ?? ''),
      }));
      setReady(true);
    };
    load();
    fetchTripLog(request.id).then((log) => alive && setBills(log))
      .catch(() => alive && toast.error('Could not load the receipts and meter photos'));
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request.id]);

  const handleInputChange = (e) => {
    const { name, value } = e.target;
    setFormData(prev => ({
      ...prev,
      [name]: value
    }));
  };

  // The planned trips, each once, with this request's journeys on it
  const carTrips = [...new Map((sharedLegs || []).map((l) => [l.trip?.trip_number, l.trip])).values()].map((trip) => ({
    ...trip, legs: sharedLegs.filter((l) => l.trip?.trip_number === trip?.trip_number),
  }));
  const calculateDistance = () => {
    if (sharedLegs) return tripsKm(carTrips.filter((t) => t.legs.some((l) => l.status === 'dropped'))) || 0;
    const opening = parseFloat(formData.opening_meter) || 0;
    const closing = parseFloat(formData.closing_meter) || 0;
    return Math.max(0, closing - opening);
  };

  const calculateAmount = () => {
    const distance = calculateDistance();
    const rate = parseFloat(formData.rate_per_km) || 0;
    return distance * rate;
  };

  const validateForm = () => {
    if (sharedLegs) {
      if (!calculateDistance()) {
        toast.error('This trip has no meter distance yet');
        return false;
      }
      if (formData.rate_per_km === '' || !(parseFloat(formData.rate_per_km) >= 0)) {
        toast.error('Enter the rate per km');
        return false;
      }
      return true;
    }
    if (!formData.opening_meter || !formData.closing_meter || !formData.rate_per_km) {
      toast.error('Please fill in all required fields');
      return false;
    }

    const opening = parseFloat(formData.opening_meter);
    const closing = parseFloat(formData.closing_meter);
    const rate = parseFloat(formData.rate_per_km);

    if (closing < opening) {
      toast.error('Closing meter cannot be less than opening meter');
      return false;
    }

    if (rate < 0) {
      toast.error('Rate per KM cannot be negative');
      return false;
    }

    return true;
  };

  const handleCompleteTrip = async () => {
    if (!validateForm()) return;

    setCompleting(true);
    try {
      const distance = calculateDistance();
      const amount = calculateAmount();

      // Update request with completion details
      const { data: updated, error: updateError } = await supabase
        .from('transport_requests')
        .update({
          ...(sharedLegs ? {} : {
            opening_meter: parseInt(formData.opening_meter),
            closing_meter: parseInt(formData.closing_meter),
          }),
          total_distance: distance,
          rate_per_km: parseFloat(formData.rate_per_km),
          total_amount: amount,
          trip_type: formData.trip_type,
          current_status: 'completed',
          completed_at: new Date().toISOString(),
          updated_at: new Date().toISOString()
        })
        .eq('id', request.id)
        .eq('current_status', 'trip_disputed')
        .select('id');

      if (updateError) throw updateError;
      if (!updated?.length) {
        // Someone else resolved it while this was open
        toast.error('This trip has already been completed.');
        onDone();
        return;
      }

      // Create approval record for travel completion
      const { error: approvalError } = await supabase
        .from('approvals')
        .insert([{
          request_id: request.id,
          approver_id: user.id,
          approver_role: 'admin',
          action: 'travel_completed',
          comment: `Distance: ${distance} km, Total Amount: ₹${amount}`,
          approved_at: new Date().toISOString(),
        }]);

      if (approvalError) console.error('Error recording completion:', approvalError);

      // Notify the requester
      await createNotification({
        user_id: request.user_id,
        title: 'Trip Completed',
        message: `The Transport Office has resolved the problem you reported and completed the trip of request ${request.request_number}. Distance: ${distance} km.`,
        type: 'info',
        related_request_id: request.id
      });

      // A planned trip freed its car and driver when it ended; they may be on another trip by now
      if (!sharedLegs) {
        // They may be out on another trip by now
        const { data: out } = await supabase.from('trips').select('vehicle_id, driver_id').eq('status', 'in_progress');
        const isOut = (column, id) => (out || []).some((t) => t[column] === id);

        // Mark vehicle as available
        const { error: vehicleError } = isOut('vehicle_id', request.vehicle_id) ? {} : await supabase
          .from('vehicles')
          .update({
            is_available: true,
            updated_at: new Date().toISOString()
          })
          .eq('id', request.vehicle_id);

        if (vehicleError) throw vehicleError;

        // Mark driver as available if registered
        if (request.driver_id && !isOut('driver_id', request.driver_id)) {
          const { error: driverError } = await supabase
            .from('drivers')
            .update({
              is_available: true,
              assigned_vehicle_id: null,
              updated_at: new Date().toISOString()
            })
            .eq('id', request.driver_id);

          if (driverError) throw driverError;
        }
      }

      toast.success(`Trip completed.${sharedLegs ? '' : ' The vehicle and driver are available again.'}`);

      // Notify the driver that the trip is completed
      try {
        let targetDriverUid = null;

        if (request.driver_id) {
          // Route 1: driver_id exists — lookup from drivers table
          const { data: dData } = await supabase.from('drivers').select('id, full_name, phone, user_id').eq('id', request.driver_id).maybeSingle();
          if (dData) {
            targetDriverUid = dData.user_id;
            if (!targetDriverUid) {
              const { data: ud } = await supabase.from('users').select('id').eq('role', 'driver')
                .or(`phone.eq.${dData.phone || ''},full_name.ilike.%${dData.full_name || ''}%`).maybeSingle();
              targetDriverUid = ud?.id;
            }
          }
        }

        // Route 2: No driver_id — search by driver_name/driver_contact on the request
        if (!targetDriverUid && (request.driver_name || request.driver_contact)) {
          const filters = [];
          if (request.driver_contact) filters.push(`phone.eq.${request.driver_contact}`);
          if (request.driver_name) filters.push(`full_name.ilike.%${request.driver_name}%`);

          if (filters.length > 0) {
            const { data: ud } = await supabase.from('users').select('id').eq('role', 'driver')
              .or(filters.join(',')).maybeSingle();
            targetDriverUid = ud?.id;
          }
        }

        if (targetDriverUid) {
          await supabase.from('notifications').insert([{
            user_id: targetDriverUid,
            title: 'Trip Completed',
            message: `Your trip to ${request.place_of_visit} on ${request.date_of_visit} has been marked as completed by admin.`,
            type: 'info',
            related_request_id: request.id,
          }]);
        }
      } catch (notifyErr) {
      }

      onDone();
    } catch (err) {
      toast.error(`Failed to complete trip: ${err.message}`);
    } finally {
      setCompleting(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-xl shadow-2xl max-w-2xl w-full max-h-[90vh] overflow-y-auto animate-slideUp">
        <div className="p-6 border-b border-gray-200">
          <div className="flex items-center justify-between">
            <h2 className="text-2xl font-bold text-gray-900">Resolve &amp; Complete Trip</h2>
            <button onClick={onClose} className="text-gray-400 hover:text-gray-600">
              <X className="w-6 h-6" />
            </button>
          </div>
          <p className="text-gray-600 mt-2">Request: {request.request_number}</p>
        </div>

        <div className="p-6 space-y-6">
          {request.completion_issue && (
            <div className="bg-red-50 border border-red-200 rounded-lg p-4">
              <p className="text-xs uppercase font-bold text-red-500 mb-1">Problem reported by the requester</p>
              <p className="text-sm text-red-900">"{request.completion_issue}"</p>
            </div>
          )}
          {/* Trip Details */}
          <div className="bg-gray-50 rounded-lg p-4 grid grid-cols-2 gap-4">
            <div className="space-y-4">
              <h3 className="font-bold text-gray-900 border-b pb-2">Trip Info</h3>
              <div className="grid grid-cols-1 gap-2 text-sm">
                <div><span className="text-gray-500">User:</span> <p className="font-medium">{request.user?.full_name}</p></div>
                <div><span className="text-gray-500">Vehicle:</span> <p className="font-medium">{request.vehicle?.vehicle_number}</p></div>
                <div><span className="text-gray-500">Destination:</span> <p className="font-medium">{request.place_of_visit}</p></div>
              </div>
            </div>
            <div className="space-y-4 border-l pl-4">
              <h3 className="font-bold text-blue-900 border-b border-blue-100 pb-2 flex items-center gap-2">
                <Truck className="w-4 h-4" /> Driver's Log
              </h3>
              <div className="grid grid-cols-1 gap-2 text-sm">
                {(() => {
                  const log = getDriverLog(request);
                  if (!log) {
                    return <p className="text-xs text-gray-400 italic">No extra logs provided by driver</p>;
                  }

                  return (
                    <>
                      {log.fuel != null && (
                        <div><span className="text-gray-500">Fuel:</span> <p className="font-bold text-blue-700">{log.fuel} L</p></div>
                      )}
                      {log.tolls != null && (
                        <div><span className="text-gray-500">Tolls/Parking:</span> <p className="font-bold text-blue-700">₹{log.tolls}</p></div>
                      )}
                      {log.remarks && (
                        <div className="col-span-full bg-blue-50 p-2 rounded-lg border border-blue-100 mt-1">
                          <span className="text-[10px] uppercase font-black text-blue-400">Driver Remarks:</span>
                          <p className="text-xs italic text-blue-900 mt-1">"{log.remarks}"</p>
                        </div>
                      )}
                    </>
                  );
                })()}

                {/* Completion Attachments (Receipts) */}
                {requestAttachments.length > 0 && (
                  <div className="mt-4 pt-4 border-t border-blue-100">
                    <p className="text-[10px] uppercase font-black text-blue-400 mb-2">Attachments & Proofs:</p>
                    <div className="flex flex-wrap gap-2">
                      {requestAttachments.map((file) => (
                        <a
                          key={file.id}
                          href={file.file_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="group relative w-16 h-16 rounded-lg border border-gray-200 overflow-hidden hover:border-blue-500 transition-all"
                        >
                          {['jpg', 'jpeg', 'png', 'gif', 'webp'].includes(file.file_type?.toLowerCase()) ? (
                            <img src={file.file_url} alt="Receipt" className="w-full h-full object-cover group-hover:scale-110 transition-transform" />
                          ) : (
                            <div className="w-full h-full bg-gray-50 flex items-center justify-center">
                              <FileText className="w-6 h-6 text-gray-400" />
                            </div>
                          )}
                          <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity text-white">
                            <Search className="w-4 h-4" />
                          </div>
                        </a>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>

          {hasTripBills(request, bills) && (
            <div>
              <h3 className="font-bold text-gray-900 mb-3">Receipts and meter photos</h3>
              <TripBills request={request} log={bills} />
            </div>
          )}

          {/* Completion Form */}
          <div className="space-y-4">
            {sharedLegs && (
              <div className="bg-blue-50 border border-blue-200 rounded-lg p-4 text-sm text-blue-900 space-y-1">
                <p className="font-semibold">The bill is the car meter's distance for the whole trip.</p>
                {carTrips.map((t) => (
                  <p key={t.trip_number}>
                    Trip {t.trip_number} ({t.legs.map((l) => `${l.leg === 'return' ? 'Return' : 'Outward'}${l.status === 'no_show' ? ', passenger absent' : ''}`).join(' and ')}):
                    {' '}car meter {t.opening_meter ?? '—'} → {t.closing_meter ?? '—'} ({t.meter_km ?? '—'} km)
                  </p>
                ))}
                <p>If a reading is wrong, use "Correct the meter reading" above. The bill follows it.</p>
              </div>
            )}
            <div className={sharedLegs ? 'hidden' : ''}>
              <label className="block text-sm font-medium text-gray-700 mb-2">
                Opening Meter Reading (km) <span className="text-red-500">*</span>
              </label>
              <input
                type="number"
                name="opening_meter"
                autoComplete="off"
                autoCorrect="off"
                spellCheck="false"
                value={formData.opening_meter}
                onChange={handleInputChange}
                placeholder="e.g., 12000"
                className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>

            <div className={sharedLegs ? 'hidden' : ''}>
              <label className="block text-sm font-medium text-gray-700 mb-2">
                Closing Meter Reading (km) <span className="text-red-500">*</span>
              </label>
              <input
                type="number"
                name="closing_meter"
                autoComplete="off"
                autoCorrect="off"
                spellCheck="false"
                value={formData.closing_meter}
                onChange={handleInputChange}
                placeholder="e.g., 12250"
                className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>

            {/* Distance Display */}
            {(sharedLegs || (formData.opening_meter && formData.closing_meter)) && (
              <div className="bg-blue-50 border border-blue-200 rounded-lg p-4">
                <div className="flex items-center space-x-2">
                  <Calculator className="w-5 h-5 text-blue-600" />
                  <span className="font-semibold text-blue-900">
                    Total Distance: {calculateDistance()} km
                  </span>
                </div>
              </div>
            )}

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">
                Rate per KM (₹) <span className="text-red-500">*</span>
              </label>
              <input
                type="number"
                step="0.01"
                name="rate_per_km"
                autoComplete="off"
                autoCorrect="off"
                spellCheck="false"
                value={formData.rate_per_km}
                onChange={handleInputChange}
                placeholder="e.g., 12.50"
                className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>

            {/* Amount Display */}
            {(sharedLegs || (formData.opening_meter && formData.closing_meter)) && formData.rate_per_km && (
              <div className="bg-green-50 border border-green-200 rounded-lg p-4">
                <div className="flex items-center space-x-2">
                  <DollarSign className="w-5 h-5 text-green-600" />
                  <span className="font-semibold text-green-900">
                    Total Amount: ₹{calculateAmount().toFixed(2)}
                  </span>
                </div>
              </div>
            )}

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">
                Trip Type <span className="text-red-500">*</span>
              </label>
              <select
                name="trip_type"
                value={formData.trip_type}
                onChange={handleInputChange}
                autoComplete="off"
                className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                <option value="official">Official</option>
                <option value="private">Private</option>
              </select>
            </div>
          </div>
        </div>

        <div className="p-6 border-t border-gray-200 flex justify-end space-x-3">
          <button
            onClick={onClose}
            className="px-6 py-2 border border-gray-300 text-gray-700 rounded-lg hover:bg-gray-50 transition-colors"
            disabled={completing}
          >
            Cancel
          </button>
          <button
            onClick={handleCompleteTrip}
            disabled={completing || !ready}
            className="px-6 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:bg-gray-300 disabled:cursor-not-allowed transition-colors flex items-center space-x-2"
          >
            {completing ? (
              <>
                <Loader size="sm" />
                <span>Saving...</span>
              </>
            ) : (
              <>
                <CheckCircle2 className="w-5 h-5" />
                <span>Complete Trip</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};

export default ResolveTripModal;
