/* eslint-disable */
import React, { useState, useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import DashboardLayout from '../../components/layout/DashboardLayout';
import Button from '../../components/common/Button';

import Loader from '../../components/common/Loader';
import { supabase } from '../../services/supabase';
import { formatDate } from '../../utils/helpers';
import { createNotification } from '../../services/requestService';
import { AlertTriangle, Truck, Search, X, Check } from 'lucide-react';
import toast from 'react-hot-toast';
import { useAuth } from '../../context/AuthContext';
import SharedTripsPanel from '../../components/trips/SharedTripsPanel';
import SelectBox from '../../components/common/SelectBox';
import TripTypeChoice from '../../components/requests/TripTypeChoice';
import DriverSelect from '../../components/trips/DriverSelect';
import TripPlanModal from '../../components/trips/TripPlanModal';
import ReturnChoiceModal from '../../components/trips/ReturnChoiceModal';
import { fetchOpenJourneys } from '../../services/sharedTripsApi';

const VehicleAssignment = () => {
  
  const { user } = useAuth();
  const [requests, setRequests] = useState([]);
  const [vehicles, setVehicles] = useState([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [showModal, setShowModal] = useState(false);
  const [selectedRequest, setSelectedRequest] = useState(null);
  const [selectedVehicle, setSelectedVehicle] = useState('');
  const [drivers, setDrivers] = useState([]);
  const [selectedDriver, setSelectedDriver] = useState('');
  const [tripType, setTripType] = useState('official');
  const [assigning, setAssigning] = useState(false);
  const [rejectTarget, setRejectTarget] = useState(null);
  const [rejectReason, setRejectReason] = useState('');
  const [rejecting, setRejecting] = useState(false);
  const [openData, setOpenData] = useState(null);
  const [planKeys, setPlanKeys] = useState(null);
  const [returnChoice, setReturnChoice] = useState(null); // { outward, back, advice } while asking
  const [opening, setOpening] = useState(null); // the request whose window is about to open
  const journeys = useRef(null); // the open journeys as last asked for (a promise)
  const [loaded, setLoaded] = useState(false);
  const [searchParams, setSearchParams] = useSearchParams();
  const wantedId = searchParams.get('request');

  // Admin can still turn a request down here, e.g. when no vehicle is free
  const handleReject = async () => {
    if (!rejectReason.trim()) {
      toast.error('Please provide a reason for rejection');
      return;
    }
    setRejecting(true);
    try {
      const { error: approvalError } = await supabase.from('approvals').insert([{
        request_id: rejectTarget.id,
        approver_id: user.id,
        approver_role: 'admin',
        action: 'rejected',
        comment: rejectReason.trim(),
        approved_at: new Date().toISOString(),
      }]);
      if (approvalError) throw approvalError;

      const { error: updateError } = await supabase
        .from('transport_requests')
        .update({ current_status: 'rejected', updated_at: new Date().toISOString() })
        .eq('id', rejectTarget.id);
      if (updateError) throw updateError;

      await createNotification({
        user_id: rejectTarget.user_id,
        title: 'Request Rejected by Admin',
        message: `Your transport request ${rejectTarget.request_number} has been rejected. Reason: ${rejectReason.trim()}`,
        type: 'rejection',
        related_request_id: rejectTarget.id,
      });

      toast.success('Request rejected');
      setRejectTarget(null);
      fetchData();
    } catch (err) {
      toast.error(`Failed to reject request: ${err.message}`);
    } finally {
      setRejecting(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, []);

  const fetchData = async () => {
    try {
      setLoading(true);

      // Fetch requests awaiting vehicle assignment
      // Note: Both 'pending_vehicle' and 'approved_awaiting_vehicle' indicate awaiting vehicle
      const { data: requestsData, error: requestsError } = await supabase
        .from('transport_requests')
        .select('*, user:users!transport_requests_user_id_fkey(full_name, email, department, phone)')
        .in('current_status', ['pending_vehicle', 'approved_awaiting_vehicle'])
        .order('submitted_at', { ascending: false });

      if (requestsError) throw requestsError;

      // Fetch approvals for these requests to determine who approved
      if (requestsData && requestsData.length > 0) {
        const requestIds = requestsData.map(r => r.id);
        const { data: approvalsData } = await supabase
          .from('approvals')
          .select('request_id, approver_role, action, comment')
          .in('request_id', requestIds)
          .eq('action', 'approved')
          .order('approved_at', { ascending: false }); // the latest approval counts

        // Add approval info to requests
        requestsData.forEach(request => {
          const approval = approvalsData?.find(a => a.request_id === request.id && a.action === 'approved');
          if (approval) {
            request.approved_by = approval.approver_role;
            // Check if it was routed to authority from comment
            if (approval.comment && approval.comment.includes('Routed to')) {
              const match = approval.comment.match(/Routed to (\w+)/);
              if (match) {
                request.approved_by = match[1];
              }
            }
          }
        });
      }

      // Fetch available drivers
      const { data: driversData, error: driversError } = await supabase
        .from('drivers')
        .select('*')
        .eq('is_available', true)
        .not('user_id', 'is', null) // only drivers with an app account: they start trips with the OTP
        .order('full_name', { ascending: true });

      if (driversError && driversError.code !== '42P01' && driversError.code !== 'PGRST205') {
        // Ignore table missing errors
        throw driversError;
      }

      // Fetch available vehicles
      const { data: vehiclesData, error: vehiclesError } = await supabase
        .from('vehicles')
        .select('*')
        .eq('is_available', true)
        .order('vehicle_number', { ascending: true });

      if (vehiclesError && vehiclesError.code !== '42P01' && vehiclesError.code !== 'PGRST205') {
        throw vehiclesError;
      }

      setRequests(requestsData || []);
      setVehicles(vehiclesData || []);
      setDrivers(driversData || []);
      setLoaded(true);
      // Shared trips and returns (never blocks the page)
      loadJourneys().catch((err) => {
        setOpenData(null);
        toast.error(`Shared trips could not load: ${err.message}`);
      });
    } catch (err) {
      toast.error('Failed to fetch data');
    } finally {
      setLoading(false);
    }
  };

  const loadJourneys = () => {
    journeys.current = fetchOpenJourneys().then((data) => { setOpenData(data); return data; });
    return journeys.current;
  };

  // The car and driver only, without stops
  const askCarOnly = (request) => {
    setSelectedRequest(request);
    setSelectedVehicle('');
    setSelectedDriver('');
    setTripType(request.trip_type || 'official');
    setShowModal(true);
  };

  const hasPlaces = (request) => request?.pickup_lat != null && request?.destination_lat != null;
  // One seat of a vehicle's capacity is the driver's
  const fits = (request) => vehicles.some((v) => v.capacity - 1 >= (request?.number_of_persons || 1));

  // "Assign Vehicle", the one way to give a request its car: the window with its stops, vehicle
  // and driver, where others can be added to the car. With a return, first whether the car waits
  const handleAssignClick = async (request) => {
    // Stops need places on the map, and the planner refuses a car with too few seats. Such a
    // request can still be given a car
    if (!hasPlaces(request) || (request.journey !== 'return' && !fits(request))) return askCarOnly(request);
    setOpening(request.id);
    try {
      const find = (data, leg) => data?.open.find((l) => l.key === `${request.id}:${leg}`);
      let data = await journeys.current?.catch(() => null);
      if (!find(data, 'out')) data = await loadJourneys();
      const outward = find(data, 'out');
      const back = find(data, 'return');
      if (!outward) {
        toast.error('This request is no longer waiting for a vehicle');
        fetchData();
      } else if (back) setReturnChoice({ outward, back, advice: data.wait_advice?.[request.id] });
      else setPlanKeys([outward.key]);
    } catch (err) {
      toast.error(`Could not open the request: ${err.message}. Please try again.`);
    } finally {
      setOpening(null);
    }
  };

  // After a trip on the same route was cancelled: everyone on it, planned again with the new request
  const replanTogether = async (keys) => {
    setPlanKeys(null);
    await fetchData(); // its vehicle and driver are free again
    const data = await journeys.current?.catch(() => null);
    const waiting = keys.filter((k) => data?.open.some((l) => l.key === k));
    if (waiting.length === keys.length) setPlanKeys(keys);
    else toast.error('Could not open everyone together. Use "Assign Vehicle" on one request and add the others.');
  };

  // "Assign Vehicle" on a request page (also from a notification) lands here with ?request=<id>:
  // open the same window
  useEffect(() => {
    if (!wantedId || !loaded) return;
    const request = requests.find((req) => req.id === wantedId);
    setSearchParams({}, { replace: true }); // once only, so a refresh doesn't open it again
    if (!request) toast.error('This request is no longer waiting for a vehicle');
    else handleAssignClick(request);
  }, [wantedId, loaded, requests]);

  const handleAssignVehicle = async () => {
    if (!selectedVehicle) {
      toast.error('Please select a vehicle');
      return;
    }
    
    setAssigning(true);
    try {
      // Get driver details
      let finalDriverId = null;
      let finalDriverName = '';
      let finalDriverPhone = '';

      // Every trip needs a driver with an app account: they start it with the requester's OTP
      const d = drivers.find(drv => drv.id === selectedDriver);
      if (!d) {
          toast.error('Please select a driver');
          return;
      }
      finalDriverId = d.id;
      finalDriverName = d.full_name;
      finalDriverPhone = d.phone;


      // Update request with vehicle and driver details
      const updatePayload = {
        vehicle_id: selectedVehicle,
        driver_id: finalDriverId,
        driver_name: finalDriverName,
        driver_contact: finalDriverPhone,
        trip_type: tripType,
        current_status: 'vehicle_assigned',
        updated_at: new Date().toISOString(),
      };

      const { error: updateError } = await supabase
        .from('transport_requests')
        .update(updatePayload)
        .eq('id', selectedRequest.id);

      if (updateError) throw updateError;

      // Create approval record for vehicle assignment
      const { error: approvalError } = await supabase
        .from('approvals')
        .insert([{
          request_id: selectedRequest.id,
          approver_id: user.id,
          approver_role: 'admin',
          action: 'vehicle_assigned',
          comment: `Vehicle: ${vehicles.find(v => v.id === selectedVehicle)?.vehicle_number || 'unknown'}, Driver: ${finalDriverName}`,
          approved_at: new Date().toISOString(),
        }]);

      if (approvalError) console.error('Error recording assignment:', approvalError);

      // Update vehicle to mark as unavailable
      const { error: vehicleError } = await supabase
        .from('vehicles')
        .update({
          is_available: false,
          updated_at: new Date().toISOString(),
        })
        .eq('id', selectedVehicle);

      if (vehicleError) throw vehicleError;
      
      // Update driver to mark as unavailable in DB if it's a registered driver
      if (finalDriverId) {
          const { error: driverError } = await supabase
            .from('drivers')
            .update({
              is_available: false,
              assigned_vehicle_id: selectedVehicle,
              updated_at: new Date().toISOString()
            })
            .eq('id', finalDriverId);
            
          if (driverError) throw driverError;
      }

      // Notify the requester
      await createNotification({
          user_id: selectedRequest.user_id,
          title: 'Vehicle Assigned',
          message: `A vehicle (${vehicles.find(v => v.id === selectedVehicle)?.vehicle_number}) has been assigned to your request. Driver: ${finalDriverName} (${finalDriverPhone}). Your trip OTP is on the request page: give it to the driver when the trip starts.`,
          type: 'info',
          related_request_id: selectedRequest.id
      });

      // Notify the driver (if they have a user account)
      if (finalDriverId) {
          // Find the user account for this driver to send notification
          const { data: driverUser } = await supabase
            .from('users')
            .select('id')
            .eq('role', 'driver')
            .or(`phone.eq.${finalDriverPhone},full_name.ilike.${finalDriverName}`)
            .maybeSingle();

          if (driverUser) {
              const requesterInfo = `${selectedRequest.user?.full_name || 'N/A'} from ${selectedRequest.user?.department || 'N/A'} (Contact: ${selectedRequest.user?.phone || 'N/A'})`;
              
              await createNotification({
                  user_id: driverUser.id,
                  title: 'New Trip Assigned',
                  message: `You have been assigned a new trip to ${selectedRequest.place_of_visit} on ${formatDate(selectedRequest.date_of_visit)}. Requester: ${requesterInfo}`,
                  type: 'vehicle_assigned',
                  related_request_id: selectedRequest.id
              });
          }
      }

      toast.success('Vehicle assigned successfully!');
      setShowModal(false);
      fetchData(); // Refresh data
    } catch (err) {
      toast.error(`Failed to assign vehicle: ${err.message}`);
    } finally {
      setAssigning(false);
    }
  };

  const filteredRequests = requests.filter(req =>
    req.request_number?.toLowerCase().includes(searchTerm.toLowerCase()) ||
    req.user?.full_name?.toLowerCase().includes(searchTerm.toLowerCase())
  );

  if (loading) return <DashboardLayout><div className="flex justify-center items-center h-64"><Loader size="lg" /></div></DashboardLayout>;

  return (
    <div className="min-h-screen bg-gradient-to-br from-gray-50 to-gray-100">
      <DashboardLayout>
        <div className="mb-8 animate-slideDown">
          <div className="flex items-center space-x-3 mb-2">
            <Truck className="w-8 h-8 text-green-600" strokeWidth={1.5} />
            <h1 className="text-4xl font-bold text-gray-900">Vehicle Assignment</h1>
          </div>
          <p className="text-gray-600">Assign vehicles to approved transport requests</p>
        </div>

        <SharedTripsPanel data={openData} onPlan={setPlanKeys} onChanged={fetchData} />

        <div className="bg-white rounded-xl p-4 mb-6 shadow-sm border border-gray-200" style={{ animation: 'slideUp 0.6s ease-out', animationDelay: '100ms', opacity: 0, animationFillMode: 'forwards' }}>
          <div className="relative">
            <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 w-5 h-5 text-gray-400" strokeWidth={1.5} />
            <input type="text" placeholder="Search requests..." value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} className="w-full pl-10 pr-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-green-500" />
          </div>
        </div>

        {filteredRequests.length === 0 ? (
          <div className="bg-white rounded-xl shadow-lg border border-gray-200 p-12 text-center" style={{ animation: 'slideUp 0.6s ease-out', animationDelay: '200ms', opacity: 0, animationFillMode: 'forwards' }}>
            <Truck className="w-16 h-16 mx-auto mb-4 text-gray-300" strokeWidth={1.5} />
            <p className="text-gray-500">No requests awaiting vehicle assignment</p>
          </div>
        ) : (
          <div className="bg-white rounded-xl shadow-lg border border-gray-200 overflow-hidden" style={{ animation: 'slideUp 0.6s ease-out', animationDelay: '200ms', opacity: 0, animationFillMode: 'forwards' }}>
            <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="bg-gray-50 border-b border-gray-200">
                <tr>
                  <th className="px-4 py-4 text-left text-sm font-semibold text-gray-900">Request #</th>
                  <th className="px-4 py-4 text-left text-sm font-semibold text-gray-900">User</th>
                  <th className="px-4 py-4 text-left text-sm font-semibold text-gray-900">Journey Date</th>
                  <th className="px-4 py-4 text-left text-sm font-semibold text-gray-900">Destination</th>
                  <th className="px-4 py-4 text-left text-sm font-semibold text-gray-900">Persons</th>
                  <th className="px-4 py-4 text-left text-sm font-semibold text-gray-900">Approved By</th>
                  <th className="px-4 py-4 text-left text-sm font-semibold text-gray-900">Action</th>
                </tr>
              </thead>
              <tbody>
                {filteredRequests.map((req, i) => (
                  <tr key={req.id} className="border-b border-gray-100 hover:bg-green-50 transition-colors" style={{ animation: 'slideRight 0.4s ease-out', animationDelay: `${i * 50}ms`, opacity: 0, animationFillMode: 'forwards' }}>
                    <td className="px-4 py-4">
                      <span className="font-semibold text-green-600">{req.request_number}</span>
                      <div className="flex flex-wrap gap-1 mt-1">
                        {req.journey === 'return' && <span className="px-1.5 py-0.5 rounded text-[11px] font-medium bg-blue-100 text-blue-800">Return {formatDate(req.return_date)} {req.return_time?.slice(0, 5)}</span>}
                        {req.share_ok === false && <span className="px-1.5 py-0.5 rounded text-[11px] font-medium bg-amber-100 text-amber-800">No sharing</span>}
                        {openData?.same_route?.[`${req.id}:out`]?.map((t) => (
                          <span key={t.trip_id} className="px-1.5 py-0.5 rounded text-[11px] font-semibold bg-red-100 text-red-800 inline-flex items-center gap-1 whitespace-nowrap">
                            <AlertTriangle className="w-3 h-3 shrink-0" />Same route as trip {t.trip_number}
                          </span>
                        ))}
                      </div>
                    </td>
                    <td className="px-4 py-4 text-gray-900">{req.user?.full_name}</td>
                    <td className="px-4 py-4 text-gray-600">{formatDate(req.date_of_visit)}</td>
                    <td className="px-4 py-4 text-gray-900">{req.place_of_visit}</td>
                    <td className="px-4 py-4 text-gray-600">{req.number_of_persons}</td>
                    <td className="px-4 py-4">
                      <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-purple-100 text-purple-800">
                        {req.approved_by ? req.approved_by.toUpperCase() : 'N/A'}
                      </span>
                    </td>
                    <td className="px-4 py-4">
                      <div className="flex flex-wrap items-center gap-2 min-w-[9rem]">
                        <Button variant="primary" size="sm" loading={opening === req.id} disabled={!!opening} onClick={() => handleAssignClick(req)}>Assign Vehicle</Button>
                        <Button variant="ghost" size="sm" className="text-red-600 hover:bg-red-50" onClick={() => { setRejectTarget(req); setRejectReason(''); }}>Reject</Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          </div>
        )}
      </DashboardLayout>

      {returnChoice && (
        <ReturnChoiceModal
          {...returnChoice}
          onClose={() => setReturnChoice(null)}
          onChoose={(keys) => { setReturnChoice(null); setPlanKeys(keys); }}
        />
      )}

      {planKeys && (
        <TripPlanModal
          key={planKeys.join()}
          initialKeys={planKeys}
          open={openData?.open || []}
          sameRoute={openData?.same_route}
          initialTypes={Object.fromEntries(requests.filter((r) => r.trip_type).map((r) => [r.id, r.trip_type]))}
          vehicles={vehicles}
          drivers={drivers}
          onClose={() => setPlanKeys(null)}
          onCreated={() => { setPlanKeys(null); fetchData(); }}
          onReplan={replanTogether}
        />
      )}

      {/* Assignment Modal */}
      {showModal && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl shadow-2xl max-w-2xl w-full max-h-[90vh] overflow-y-auto animate-slideUp">
            <div className="p-6 border-b border-gray-200">
              <div className="flex items-center justify-between">
                <h2 className="text-2xl font-bold text-gray-900">Assign Vehicle</h2>
                <button onClick={() => setShowModal(false)} className="text-gray-400 hover:text-gray-600">
                  <X className="w-6 h-6" />
                </button>
              </div>
              <p className="text-gray-600 mt-2">Request: {selectedRequest?.request_number}</p>
            </div>

            <div className="p-6 space-y-6">
              {/* Request Details */}
              <div className="bg-gray-50 rounded-lg p-4">
                <h3 className="font-semibold text-gray-900 mb-2">Request Details</h3>
                <div className="grid grid-cols-2 gap-3 text-sm">
                  <div>
                    <span className="text-gray-500">User:</span>
                    <span className="ml-2 font-medium">{selectedRequest?.user?.full_name}</span>
                  </div>
                  <div>
                    <span className="text-gray-500">Date:</span>
                    <span className="ml-2 font-medium">{formatDate(selectedRequest?.date_of_visit)}</span>
                  </div>
                  <div>
                    <span className="text-gray-500">Destination:</span>
                    <span className="ml-2 font-medium">{selectedRequest?.place_of_visit}</span>
                  </div>
                  <div>
                    <span className="text-gray-500">Persons:</span>
                    <span className="ml-2 font-medium">{selectedRequest?.number_of_persons}</span>
                  </div>
                </div>
              </div>

              {vehicles.length > 0 && !fits(selectedRequest) && (
                <p className="text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-3">
                  No free vehicle has enough seats for {selectedRequest?.number_of_persons} people. One seat of each vehicle is the driver's.
                </p>
              )}

              {/* Vehicle Selection */}
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  Select Vehicle <span className="text-red-500">*</span>
                </label>
                {vehicles.length === 0 ? (
                  <p className="text-red-500 text-sm">No available vehicles</p>
                ) : (
                  <SelectBox
                    aria-label="Vehicle"
                    value={selectedVehicle}
                    onChange={(e) => setSelectedVehicle(e.target.value)}
                  >
                    <option value="">-- Select a vehicle --</option>
                    {vehicles.map((vehicle) => (
                      <option key={vehicle.id} value={vehicle.id}>
                        {vehicle.vehicle_number} - {vehicle.vehicle_type} (Capacity: {vehicle.capacity})
                      </option>
                    ))}
                  </SelectBox>
                )}
              </div>

              {/* Driver Selection */}
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  Driver Assignment <span className="text-red-500">*</span>
                </label>
                
                {drivers.length > 0 ? (
                  <>
                    <DriverSelect
                      drivers={drivers}
                      value={selectedDriver}
                      onChange={setSelectedDriver}
                      tripDate={selectedRequest?.date_of_visit}
                    />
                    <p className="text-xs text-gray-500 mt-2">The driver starts the trip in the app with the requester's OTP.</p>
                  </>
                ) : (
                  <p className="text-sm text-amber-700 bg-amber-50 border border-amber-200 rounded-lg p-3">
                    No drivers with an app account are free right now. A driver shows here once they have a driver account in User Management and are linked to their driver record.
                  </p>
                )}
              </div>

              {/* Trip type */}
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  Trip Type <span className="text-red-500">*</span>
                </label>
                <TripTypeChoice value={tripType} onChange={setTripType} />
              </div>
            </div>

            <div className="p-6 border-t border-gray-200 flex justify-end space-x-3">
              <button
                onClick={() => setShowModal(false)}
                className="px-6 py-2 border border-gray-300 text-gray-700 rounded-lg hover:bg-gray-50 transition-colors"
                disabled={assigning}
              >
                Cancel
              </button>
              <button
                onClick={handleAssignVehicle}
                disabled={assigning || !selectedVehicle || !selectedDriver}
                className="px-6 py-2 bg-green-600 text-white rounded-lg hover:bg-green-700 disabled:bg-gray-300 disabled:cursor-not-allowed transition-colors flex items-center space-x-2"
              >
                {assigning ? (
                  <>
                    <Loader size="sm" />
                    <span>Assigning...</span>
                  </>
                ) : (
                  <>
                    <Check className="w-5 h-5" />
                    <span>Assign Vehicle</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Reject Modal */}
      {rejectTarget && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl shadow-2xl max-w-lg w-full animate-slideUp">
            <div className="p-6 border-b border-gray-200 flex items-center justify-between">
              <h2 className="text-2xl font-bold text-gray-900">Reject Request</h2>
              <button onClick={() => setRejectTarget(null)} className="text-gray-400 hover:text-gray-600">
                <X className="w-6 h-6" />
              </button>
            </div>
            <div className="p-6 space-y-4">
              <p className="text-gray-600">
                Request <span className="font-semibold text-gray-900">{rejectTarget.request_number}</span> by {rejectTarget.user?.full_name || 'N/A'}. The requester will be notified with your reason.
              </p>
              <label className="block text-sm font-medium text-gray-700">Reason for Rejection (Required)</label>
              <textarea
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                rows={4}
                placeholder="e.g. No vehicle is available on this date"
                className="w-full px-4 py-3 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-red-500"
              />
              <div className="flex justify-end gap-3">
                <Button variant="ghost" onClick={() => setRejectTarget(null)} disabled={rejecting}>Cancel</Button>
                <Button variant="danger" onClick={handleReject} loading={rejecting} disabled={rejecting}>Confirm Rejection</Button>
              </div>
            </div>
          </div>
        </div>
      )}

      <style>{`
        @keyframes slideUp { from { opacity: 0; transform: translateY(30px); } to { opacity: 1; transform: translateY(0); } }
        @keyframes slideDown { from { opacity: 0; transform: translateY(-20px); } to { opacity: 1; transform: translateY(0); } }
        @keyframes slideRight { from { opacity: 0; transform: translateX(-20px); } to { opacity: 1; transform: translateX(0); } }
      `}</style>
    </div>
  );
};

export default VehicleAssignment;