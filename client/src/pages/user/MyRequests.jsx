import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import DashboardLayout from '../../components/layout/DashboardLayout';
import Button from '../../components/common/Button';
import { StatusBadge } from '../../components/common/Badge';
import { SkeletonTable } from '../../components/common/Skeleton';
import { useAuth } from '../../context/AuthContext';
import { supabase } from '../../services/supabase';
import { formatDate } from '../../utils/helpers';
import { FileText, Plus, Search, Filter } from 'lucide-react';
import { mainPurpose } from '../../utils/driverLog';
import Pagination from '../../components/common/Pagination';
import usePagedQuery, { useDebounced } from '../../utils/usePagedQuery';
import { filterValue, likePattern } from '../../utils/queries';

const MyRequests = () => {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [searchTerm, setSearchTerm] = useState('');
  const [filterStatus, setFilterStatus] = useState('all');
  const search = useDebounced(searchTerm.trim());

  const { rows: filteredRequests, total, page, setPage, pageSize, loading: pageLoading } = usePagedQuery(
    (options) => {
      let query = supabase
        .from('transport_requests')
        .select('*', options)
        .eq('user_id', user.id)
        .order('submitted_at', { ascending: false });
      if (filterStatus !== 'all') query = query.eq('current_status', filterStatus);
      if (search) {
        const pattern = filterValue(likePattern(search));
        query = query.or(`request_number.ilike.${pattern},purpose.ilike.${pattern}`);
      }
      return query;
    },
    [user?.id, filterStatus, search],
    { enabled: Boolean(user?.id) }
  );
  // Show the skeleton only for the first load, not while typing in the search box
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    if (!pageLoading) setLoaded(true);
  }, [pageLoading]);
  const loading = !loaded;

  if (loading) {
    return (
      <DashboardLayout>
        <div className="mb-8">
          <div className="skeleton-shimmer h-9 w-48 rounded-md mb-2" />
          <div className="skeleton-shimmer h-4 w-64 rounded-md" />
        </div>
        <SkeletonTable rows={6} cols={5} />
      </DashboardLayout>
    );
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-gray-50 to-gray-100">
      <DashboardLayout>
        <div className="mb-8 flex justify-between items-center animate-slideDown">
          <div>
            <div className="flex items-center space-x-3 mb-2">
              <FileText className="w-8 h-8 text-blue-600" strokeWidth={1.5} />
              <h1 className="text-4xl font-bold text-gray-900">My Requests</h1>
            </div>
            <p className="text-gray-600">View and manage all your transport requests</p>
          </div>
          <Button variant="primary" icon={Plus} onClick={() => navigate('/new-request')}>New Request</Button>
        </div>

        <div className="bg-white rounded-xl p-4 mb-6 shadow-sm border border-gray-200" style={{ animation: 'slideUp 0.6s ease-out', animationDelay: '100ms', opacity: 0, animationFillMode: 'forwards' }}>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 w-5 h-5 text-gray-400" strokeWidth={1.5} />
              <input type="text" placeholder="Search requests..." value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} className="w-full pl-10 pr-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500" />
            </div>
            <div className="relative">
              <Filter className="absolute left-3 top-1/2 transform -translate-y-1/2 w-5 h-5 text-gray-400" strokeWidth={1.5} />
              <select value={filterStatus} onChange={(e) => setFilterStatus(e.target.value)} className="w-full pl-10 pr-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 appearance-none">
                <option value="all">All Status</option>
                <option value="pending_head">Pending Head</option>
                <option value="pending_registrar">Pending Registrar</option>
                <option value="approved_awaiting_vehicle">Awaiting Vehicle</option>
                <option value="vehicle_assigned">Vehicle Assigned</option>
                <option value="in_progress">Trip Started</option>
                <option value="travel_completed">Waiting for My Confirmation</option>
                <option value="trip_disputed">Problem Reported</option>
                <option value="completed">Completed</option>
                <option value="closed">Closed</option>
                <option value="rejected">Rejected</option>
              </select>
            </div>
          </div>
        </div>

        {filteredRequests.length === 0 ? (
          <div className="bg-white rounded-xl shadow-lg border border-gray-200 p-12 text-center" style={{ animation: 'slideUp 0.6s ease-out', animationDelay: '200ms', opacity: 0, animationFillMode: 'forwards' }}>
            <FileText className="w-16 h-16 mx-auto mb-4 text-gray-300" strokeWidth={1.5} />
            <p className="text-gray-500 mb-4">No requests found</p>
            <Button variant="primary" icon={Plus} onClick={() => navigate('/new-request')}>Create Your First Request</Button>
          </div>
        ) : (
          <div className="bg-white rounded-xl shadow-lg border border-gray-200 overflow-hidden" style={{ animation: 'slideUp 0.6s ease-out', animationDelay: '200ms', opacity: 0, animationFillMode: 'forwards' }}>
            <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="bg-gray-50 border-b border-gray-200">
                <tr>
                  <th className="px-6 py-4 text-left text-sm font-semibold text-gray-900">Request #</th>
                  <th className="px-6 py-4 text-left text-sm font-semibold text-gray-900">Purpose</th>
                  <th className="px-6 py-4 text-left text-sm font-semibold text-gray-900">Journey Date</th>
                  <th className="px-6 py-4 text-left text-sm font-semibold text-gray-900">Status</th>
                  <th className="px-6 py-4 text-left text-sm font-semibold text-gray-900">Submitted</th>
                </tr>
              </thead>
              <tbody>
                {filteredRequests.map((req, i) => (
                  <tr key={req.id} className="border-b border-gray-100 hover:bg-gray-50 transition-colors cursor-pointer" onClick={() => navigate(`/request/${req.id}`)} style={{ animation: 'slideRight 0.4s ease-out', animationDelay: `${i * 50}ms`, opacity: 0, animationFillMode: 'forwards' }}>
                    <td className="px-6 py-4 font-semibold text-blue-600">{req.request_number}</td>
                    <td className="px-6 py-4 text-gray-900">{mainPurpose(req.purpose).substring(0, 50)}{mainPurpose(req.purpose).length > 50 ? '...' : ''}</td>
                    <td className="px-6 py-4 text-gray-600">{formatDate(req.date_of_visit)}</td>
                    <td className="px-6 py-4"><StatusBadge status={req.current_status} /></td>
                    <td className="px-6 py-4 text-gray-600 text-sm">{formatDate(req.submitted_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
            <div className="border-t border-gray-100">
              <Pagination page={page} pageSize={pageSize} total={total} onPageChange={setPage} label="requests" />
            </div>
          </div>
        )}
      </DashboardLayout>

      <style>{`
        @keyframes slideUp { from { opacity: 0; transform: translateY(30px); } to { opacity: 1; transform: translateY(0); } }
        @keyframes slideDown { from { opacity: 0; transform: translateY(-20px); } to { opacity: 1; transform: translateY(0); } }
        @keyframes slideRight { from { opacity: 0; transform: translateX(-20px); } to { opacity: 1; transform: translateX(0); } }
      `}</style>
    </div>
  );
};

export default MyRequests;