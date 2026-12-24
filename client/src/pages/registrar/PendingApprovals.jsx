import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import DashboardLayout from '../../components/layout/DashboardLayout';
import Card from '../../components/common/Card';
import Button from '../../components/common/Button';
import { SkeletonTable } from '../../components/common/Skeleton';
import { useAuth } from '../../context/AuthContext';
import { supabase } from '../../services/supabase';
import { formatDate, formatTime } from '../../utils/helpers';
import { Clock } from 'lucide-react';
import toast from 'react-hot-toast';
import { mainPurpose } from '../../utils/driverLog';

const PendingApprovals = () => {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [requests, setRequests] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (user?.id) {
      fetchPendingRequests();
    }
  }, [user]);

  const fetchPendingRequests = async () => {
    try {
      setLoading(true);

      // Fetch requests pending registrar approval
      const { data, error } = await supabase
        .from('transport_requests')
        .select(`
          *,
          user:users!transport_requests_user_id_fkey(full_name, email, department)
        `)
        .eq('current_status', 'pending_registrar')
        .order('submitted_at', { ascending: false });

      if (error) throw error;

      setRequests(data || []);
    } catch (err) {
      toast.error('Failed to load pending requests');
    } finally {
      setLoading(false);
    }
  };

  if (loading) {
    return (
      <DashboardLayout>
        <div className="skeleton-shimmer h-8 w-72 rounded-md mb-6" />
        <SkeletonTable rows={6} cols={6} />
      </DashboardLayout>
    );
  }

  return (
    <DashboardLayout>
      <h1 className="text-3xl font-bold text-gray-900 mb-6">Pending Final Approvals</h1>

      <Card>
        {requests.length === 0 ? (
          <div className="text-center py-12 text-gray-500">
            <Clock className="w-16 h-16 mx-auto mb-4 text-gray-400" />
            <p className="text-lg">No pending approvals</p>
            <p className="text-sm mt-2">Requests approved by a Head will appear here</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-gray-200">
              <thead className="bg-gray-50">
                <tr>
                  <th className="px-3 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                    Request ID
                  </th>
                  <th className="px-3 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                    Requester
                  </th>
                  <th className="px-3 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                    Department
                  </th>
                  <th className="px-3 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                    Purpose
                  </th>
                  <th className="px-3 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                    Place
                  </th>
                  <th className="px-3 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                    Journey Date
                  </th>
                  <th className="px-3 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                    Persons
                  </th>
                  <th className="px-3 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody className="bg-white divide-y divide-gray-200">
                {requests.map((request) => (
                  <tr key={request.id} className="hover:bg-gray-50">
                    <td className="px-3 py-4 whitespace-nowrap text-sm font-medium text-gray-900">
                      {request.request_number}
                    </td>
                    <td className="px-3 py-4 whitespace-nowrap text-sm text-gray-900">
                      <div>{request.user?.full_name || 'N/A'}</div>
                      <div className="text-xs text-gray-500">{request.user?.email}</div>
                    </td>
                    <td className="px-3 py-4 whitespace-nowrap text-sm text-gray-900">
                      {request.department?.toUpperCase() || '-'}
                    </td>
                    <td className="px-3 py-4 text-sm text-gray-900">
                      <div className="max-w-[14rem] truncate" title={mainPurpose(request.purpose)}>
                        {mainPurpose(request.purpose)}
                      </div>
                    </td>
                    <td className="px-3 py-4 text-sm text-gray-900">
                      {request.place_of_visit}
                    </td>
                    <td className="px-3 py-4 whitespace-nowrap text-sm text-gray-500">
                      <div>{formatDate(request.date_of_visit)}</div>
                      <div className="text-xs text-gray-400">{formatTime(request.time_of_visit)}</div>
                    </td>
                    <td className="px-3 py-4 whitespace-nowrap text-sm text-gray-900">
                      {request.number_of_persons}
                    </td>
                    <td className="px-3 py-4 whitespace-nowrap text-sm">
                      <Button
                        variant="primary"
                        size="sm"
                        onClick={() => navigate(`/request/${request.id}`)}
                      >
                        Review
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </DashboardLayout>
  );
};

export default PendingApprovals;