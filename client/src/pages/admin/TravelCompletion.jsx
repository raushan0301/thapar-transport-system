import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import DashboardLayout from '../../components/layout/DashboardLayout';
import Button from '../../components/common/Button';
import Loader from '../../components/common/Loader';
import { supabase } from '../../services/supabase';
import { formatDate } from '../../utils/helpers';
import { CheckCircle2, Search } from 'lucide-react';
import toast from 'react-hot-toast';
import ResolveTripModal from '../../components/requests/ResolveTripModal';
import useAutoRefresh from '../../utils/useAutoRefresh';

const TravelCompletion = () => {
  const [requests, setRequests] = useState([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedRequest, setSelectedRequest] = useState(null);

  useEffect(() => {
    fetchRequests();
  }, []);

  // `quiet` refreshes the list without the loading screen
  const fetchRequests = async (quiet = false) => {
    try {
      if (!quiet) setLoading(true);
      const { data, error } = await supabase
        .from('transport_requests')
        .select('*, user:users!transport_requests_user_id_fkey(full_name, email)')
        .in('current_status', ['vehicle_assigned', 'in_progress', 'travel_completed', 'trip_disputed'])
        .order('date_of_visit', { ascending: true });

      if (error) throw error;

      // Fetch vehicle details separately for each request
      const requestsWithVehicles = await Promise.all(
        (data || []).map(async (request) => {
          if (request.vehicle_id) {
            const { data: vehicleData } = await supabase
              .from('vehicles')
              .select('vehicle_number, id')
              .eq('id', request.vehicle_id)
              .single();

            return { ...request, vehicle: vehicleData };
          }
          return { ...request, vehicle: null };
        })
      );

      setRequests(requestsWithVehicles);
    } catch (err) {
      if (!quiet) toast.error('Failed to fetch requests');
    } finally {
      setLoading(false);
    }
  };

  useAutoRefresh(() => fetchRequests(true), !loading);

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
            <CheckCircle2 className="w-8 h-8 text-blue-600" strokeWidth={1.5} />
            <h1 className="text-4xl font-bold text-gray-900">Travel Completion</h1>
          </div>
          <p className="text-gray-600">Trips waiting to start, on the road and finished. The driver runs each trip in the app; the requester confirms it, which makes the vehicle and driver available again.</p>
        </div>

        <div className="bg-white rounded-xl p-4 mb-6 shadow-sm border border-gray-200" style={{ animation: 'slideUp 0.6s ease-out', animationDelay: '100ms', opacity: 0, animationFillMode: 'forwards' }}>
          <div className="relative">
            <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 w-5 h-5 text-gray-400" strokeWidth={1.5} />
            <input type="text" placeholder="Search requests..." value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} className="w-full pl-10 pr-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500" />
          </div>
        </div>

        {filteredRequests.length === 0 ? (
          <div className="bg-white rounded-xl shadow-lg border border-gray-200 p-12 text-center" style={{ animation: 'slideUp 0.6s ease-out', animationDelay: '200ms', opacity: 0, animationFillMode: 'forwards' }}>
            <CheckCircle2 className="w-16 h-16 mx-auto mb-4 text-gray-300" strokeWidth={1.5} />
            <p className="text-gray-500">No trips awaiting completion</p>
          </div>
        ) : (
          <div className="bg-white rounded-xl shadow-lg border border-gray-200 overflow-hidden" style={{ animation: 'slideUp 0.6s ease-out', animationDelay: '200ms', opacity: 0, animationFillMode: 'forwards' }}>
            <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="bg-gray-50 border-b border-gray-200">
                <tr>
                  <th className="px-6 py-4 text-left text-sm font-semibold text-gray-900">Request #</th>
                  <th className="px-6 py-4 text-left text-sm font-semibold text-gray-900">User</th>
                  <th className="px-6 py-4 text-left text-sm font-semibold text-gray-900">Vehicle</th>
                  <th className="px-6 py-4 text-left text-sm font-semibold text-gray-900">Journey Date</th>
                  <th className="px-6 py-4 text-left text-sm font-semibold text-gray-900">Destination</th>
                  <th className="px-6 py-4 text-left text-sm font-semibold text-gray-900">Status</th>
                  <th className="px-6 py-4 text-left text-sm font-semibold text-gray-900">Action</th>
                </tr>
              </thead>
              <tbody>
                {filteredRequests.map((req, i) => (
                  <tr key={req.id} className="border-b border-gray-100 hover:bg-blue-50 transition-colors" style={{ animation: 'slideRight 0.4s ease-out', animationDelay: `${i * 50}ms`, opacity: 0, animationFillMode: 'forwards' }}>
                    <td className="px-6 py-4 font-semibold"><Link to={`/request/${req.id}`} title="Open the request with the driver's trip log" className="text-blue-600 hover:underline">{req.request_number}</Link></td>
                    <td className="px-6 py-4 text-gray-900">{req.user?.full_name}</td>
                    <td className="px-6 py-4 text-gray-600">{req.vehicle?.vehicle_number || 'N/A'}</td>
                    <td className="px-6 py-4 text-gray-600">{formatDate(req.date_of_visit)}</td>
                    <td className="px-6 py-4 text-gray-900">{req.place_of_visit}</td>
                    <td className="px-6 py-4">
                      {req.current_status === 'travel_completed' ? (
                        <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-amber-100 text-amber-800 border border-amber-200">
                          Waiting for Requester
                        </span>
                      ) : req.current_status === 'trip_disputed' ? (
                        <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-red-100 text-red-800 border border-red-200" title={req.completion_issue || ''}>
                          Problem Reported
                        </span>
                      ) : req.current_status === 'in_progress' ? (
                        <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-indigo-100 text-indigo-800 border border-indigo-200">
                          On Trip
                        </span>
                      ) : (
                        <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-blue-100 text-blue-800 border border-blue-200">
                          Waiting to Start
                        </span>
                      )}
                    </td>
                    <td className="px-6 py-4">
                      {req.current_status === 'travel_completed' ? (
                        <span className="text-xs text-gray-500">The requester confirms it</span>
                      ) : req.current_status === 'trip_disputed' ? (
                        <Button variant="danger" size="sm" onClick={() => setSelectedRequest(req)}>Resolve &amp; Complete</Button>
                      ) : (
                        <span className="text-xs text-gray-500">The driver runs it in the app</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          </div>
        )}
      </DashboardLayout>

      {selectedRequest && (
        <ResolveTripModal request={selectedRequest} onClose={() => setSelectedRequest(null)}
          onDone={() => { setSelectedRequest(null); fetchRequests(); }} />
      )}

      <style>{`
        @keyframes slideUp { from { opacity: 0; transform: translateY(30px); } to { opacity: 1; transform: translateY(0); } }
        @keyframes slideDown { from { opacity: 0; transform: translateY(-20px); } to { opacity: 1; transform: translateY(0); } }
        @keyframes slideRight { from { opacity: 0; transform: translateX(-20px); } to { opacity: 1; transform: translateX(0); } }
      `}</style>
    </div>
  );
};

export default TravelCompletion;