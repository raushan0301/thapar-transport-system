import React, { useState, useEffect, useRef } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import DashboardLayout from '../../components/layout/DashboardLayout';
import Button from '../../components/common/Button';
import { StatusBadge } from '../../components/common/Badge';
import { SkeletonDetail } from '../../components/common/Skeleton';
import { useAuth } from '../../context/AuthContext';
import { supabase } from '../../services/supabase';
import { formatDate, formatDateTime } from '../../utils/helpers';
import { ArrowLeft, User, MapPin, Calendar, Users, Car, Info, Clock, CheckCircle2, Edit, FileText,
  Search
} from 'lucide-react';
import toast from 'react-hot-toast';
import RequestActions from '../../components/requests/RequestActions';
import TripReview from '../../components/requests/TripReview';
import TripProblemCard from '../../components/requests/TripProblemCard';
import AssignVehicleCard from '../../components/requests/AssignVehicleCard';
import JourneyCard from '../../components/requests/JourneyCard';
import CancelRequest from '../../components/requests/CancelRequest';
import TripOtpCard from '../../components/requests/TripOtpCard';
import TripMapSection from '../../components/maps/TripMapSection';
import api from '../../services/api';
import DriverLogCard from '../../components/common/DriverLogCard';
import { canEditRequest, editableText } from '../../utils/constants';
import { getDriverLog, stripDriverLog } from '../../utils/driverLog';
import useAutoRefresh from '../../utils/useAutoRefresh';
import { BILL, withBill } from '../../utils/bill';

const RequestDetails = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user, profile } = useAuth();
  const [request, setRequest] = useState(null);
  const [approvals, setApprovals] = useState([]);
  const [approvalsLoading, setApprovalsLoading] = useState(true);
  const latestFetch = useRef(0);
  const [attachments, setAttachments] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (id && user?.id) fetchRequestDetails();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, user]);

  // `quiet` keeps the page as it is until the new details arrive
  const fetchRequestDetails = async ({ quiet = false } = {}) => {
    const fetchId = ++latestFetch.current;
    const isCurrent = () => latestFetch.current === fetchId;

    if (!quiet) {
      setLoading(true);
      setApprovalsLoading(true);
      setApprovals([]);
      setAttachments([]);
    }

    // These two go through our API (to bypass Row Level Security for Registrars), which is
    // slower than the database. Load them alongside the request and fill them in on arrival,
    // so the request itself is on screen as soon as it's ready.
    api.get(`/requests/${id}/approvals`)
      .then((response) => {
        if (isCurrent() && response.data?.success) setApprovals(response.data.data || []);
      })
      .catch((err) => console.error('Failed to fetch timeline via API', err))
      .finally(() => {
        if (isCurrent()) setApprovalsLoading(false);
      });

    api.get(`/upload/attachments/${id}`)
      .then((response) => {
        if (isCurrent() && response.data?.success) setAttachments(response.data.data || []);
      })
      .catch((err) => console.error('Failed to fetch attachments', err));

    try {
      const { data: requestData, error: requestError } = await supabase
        .from('transport_requests')
        .select(`*, user:users!transport_requests_user_id_fkey(full_name, email, department, phone, role), ${BILL}`)
        .eq('id', id)
        .maybeSingle();

      if (requestError) throw requestError;

      // Fetch vehicle separately if assigned
      if (requestData?.vehicle_id) {
        const { data: vehicleData } = await supabase
          .from('vehicles')
          .select('*')
          .eq('id', requestData.vehicle_id)
          .maybeSingle();

        if (vehicleData) {
          requestData.vehicle = vehicleData;
        }
      }

      if (isCurrent()) setRequest(requestData && withBill(requestData)); // the bill is empty for anyone but the Admin
    } catch (err) {
      if (isCurrent() && !quiet) toast.error('Failed to load request details');
    } finally {
      if (isCurrent()) setLoading(false);
    }
  };

  // Someone else may move the request on while this page is open (the driver finishes, the
  // requester confirms, the office plans a car): look for a change, and only then reload it
  useAutoRefresh(async () => {
    const { data: now } = await supabase.from('transport_requests')
      .select('current_status, updated_at').eq('id', id).maybeSingle();
    if (now && (now.current_status !== request.current_status || now.updated_at !== request.updated_at)) {
      fetchRequestDetails({ quiet: true });
    }
  }, Boolean(request) && !loading);

  const handleResubmit = () => {
    // Navigate to edit page for rejected request
    // The edit page sends it back to the first step for the requester's role
    navigate(`/edit-request/${request.id}?resubmit=true`);
  };

  if (loading) return <DashboardLayout><SkeletonDetail fields={8} /></DashboardLayout>;
  if (!request) return <DashboardLayout><div className="text-center py-12"><p className="text-gray-500">Request not found</p></div></DashboardLayout>;

  const purpose = stripDriverLog(request.purpose);

  // Check if current user is the request owner
  const isOwner = request.user_id === user.id;

  // Only the owner, and only until the first approval
  const canEdit = isOwner && canEditRequest(request, profile?.role);

  // Check if request can be resubmitted (only by owner, if rejected)
  const canResubmit = isOwner && request.current_status === 'rejected';

  return (
    <div className="min-h-screen bg-gradient-to-br from-gray-50 to-gray-100">
      <DashboardLayout>
        {/* Header */}
        <div className="mb-8 animate-slideDown">
          <Button variant="ghost" size="sm" icon={ArrowLeft} onClick={() => navigate(-1)} className="mb-4">Back</Button>
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="text-sm font-medium text-gray-600">Request number{isOwner && '. Quote it when you contact the Transport Office'}</p>
              <h1 className="text-4xl font-bold text-gray-900 mb-2">{request.request_number}</h1>
              <div className="flex items-center space-x-3">
                <StatusBadge status={request.current_status} />
                {/* Why it was cancelled, e.g. the passenger was absent */}
                {request.current_status === 'cancelled' && getDriverLog(request)?.remarks && (
                  <p className="text-sm font-medium text-gray-700">{getDriverLog(request).remarks}</p>
                )}
              </div>
            </div>
            <div className="flex flex-wrap gap-3">
              {profile?.role === 'admin' && (
                <Button variant="secondary" icon={Search} onClick={() => navigate(`/admin/find?number=${request.request_number}`)}>See everything</Button>
              )}
              <CancelRequest request={request} isOwner={isOwner} role={profile?.role} onDone={fetchRequestDetails} />
              {canEdit && (
                <Button
                  variant="primary"
                  icon={Edit}
                  onClick={() => navigate(`/edit-request/${request.id}`)}
                >
                  Edit Request
                </Button>
              )}
              {canResubmit && (
                <Button
                  variant="primary"
                  icon={Edit}
                  onClick={handleResubmit}
                  className="bg-green-600 hover:bg-green-700"
                >
                  Resubmit Request
                </Button>
              )}
            </div>
          </div>
        </div>

        {/* Dynamic Action Buttons for Assigned Reviewers */}
        <RequestActions request={request} onActionComplete={fetchRequestDetails} />

        {/* The requester confirms the trip once the driver has finished it */}
        <TripReview request={request} userId={user?.id} onDone={fetchRequestDetails} />

        {/* The Admin gives an approved request its vehicle */}
        <AssignVehicleCard request={request} role={profile?.role} />

        {/* The Admin settles a problem the requester reported */}
        <TripProblemCard request={request} role={profile?.role} onDone={fetchRequestDetails} />

        {/* One way or return, sharing, and the planned trips */}
        <JourneyCard request={request} userId={user?.id} />

        {/* The requester gives this OTP to the driver to start the trip */}
        <TripOtpCard request={request} userId={user?.id} />

        {/* Planned route, live tracking or replay, by stage */}
        <TripMapSection request={request} onStatusChange={fetchRequestDetails} />

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Main Details */}
          <div className="lg:col-span-2 space-y-6">
            {/* Request Information */}
            <div className="bg-white rounded-xl shadow-lg border border-gray-200 p-6 animate-slideUp" style={{ animationDelay: '100ms' }}>
              <div className="flex items-center space-x-2 mb-4">
                <Info className="w-6 h-6 text-blue-600" strokeWidth={1.5} />
                <h2 className="text-xl font-bold text-gray-900">Request Information</h2>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <p className="text-sm text-gray-500 mb-1">Date of Visit</p>
                  <div className="flex items-center space-x-2">
                    <Calendar className="w-4 h-4 text-gray-400" />
                    <p className="font-medium text-gray-900">{formatDate(request.date_of_visit)}</p>
                  </div>
                </div>
                <div>
                  <p className="text-sm text-gray-500 mb-1">Time</p>
                  <div className="flex items-center space-x-2">
                    <Clock className="w-4 h-4 text-gray-400" />
                    <p className="font-medium text-gray-900">{request.time_of_visit || 'Not specified'}</p>
                  </div>
                </div>
                <div>
                  <p className="text-sm text-gray-500 mb-1">Place of Visit</p>
                  <div className="flex items-center space-x-2">
                    <MapPin className="w-4 h-4 text-gray-400" />
                    <p className="font-medium text-gray-900">{request.place_of_visit}</p>
                  </div>
                </div>
                <div>
                  <p className="text-sm text-gray-500 mb-1">Number of Persons</p>
                  <div className="flex items-center space-x-2">
                    <Users className="w-4 h-4 text-gray-400" />
                    <p className="font-medium text-gray-900">{request.number_of_persons || 'Not specified'}</p>
                  </div>
                </div>
              </div>
              <div className="mt-4">
                <p className="text-sm text-gray-500 mb-1">Purpose</p>
                <p className="font-medium text-gray-900">{purpose?.split('\n\n[Guest Details]:')[0].split('\n\n[Special Requirements]:')[0]}</p>
              </div>

              {(request.special_requirements || purpose?.includes('[Special Requirements]:')) && (
                <div className="mt-4 p-3 bg-amber-50 border border-amber-200 rounded-lg">
                  <p className="text-sm text-amber-800 font-semibold mb-1">Special Requirements</p>
                  <p className="text-amber-900">
                    {request.special_requirements || purpose?.split('\n\n[Special Requirements]:\n')[1]}
                  </p>
                </div>
              )}
            </div>

            {/* User Details */}
            <div className="bg-white rounded-xl shadow-lg border border-gray-200 p-6 animate-slideUp" style={{ animationDelay: '150ms' }}>
              <div className="flex items-center space-x-2 mb-4">
                <User className="w-6 h-6 text-blue-600" strokeWidth={1.5} />
                <h2 className="text-xl font-bold text-gray-900">User Details</h2>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <p className="text-sm text-gray-500 mb-1">Name</p>
                  <p className="font-medium text-gray-900">{request.user?.full_name || 'N/A'}</p>
                </div>
                <div>
                  <p className="text-sm text-gray-500 mb-1">Email</p>
                  <p className="font-medium text-gray-900">{request.user?.email || 'N/A'}</p>
                </div>
                <div>
                  <p className="text-sm text-gray-500 mb-1">Department</p>
                  <p className="font-medium text-gray-900">{request.user?.department || request.department}</p>
                </div>
                <div>
                  <p className="text-sm text-gray-500 mb-1">Phone</p>
                  <p className="font-medium text-gray-900">{request.user?.phone || 'N/A'}</p>
                </div>
              </div>

              {purpose?.includes('[Guest Details]:') && (
                <div className="mt-6 pt-6 border-t border-gray-100">
                  <p className="text-xs font-bold text-blue-600 mb-3 uppercase tracking-wider flex items-center gap-2">
                    <User className="w-4 h-4" />
                    Guest Information
                  </p>
                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <p className="text-xs text-gray-500 mb-1">Guest Name</p>
                      <p className="font-medium text-gray-900">{purpose.split('\n\n[Guest Details]:\n')[1]?.split('\nContact: ')[0].replace('Name: ', '') || 'N/A'}</p>
                    </div>
                    <div>
                      <p className="text-xs text-gray-500 mb-1">Contact No.</p>
                      <p className="font-medium text-gray-900">{purpose.split('\nContact: ')[1]?.split('\n\n[Special Requirements]:')[0] || 'N/A'}</p>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Attachments Section */}
            {attachments.length > 0 && (
              <div className="bg-white rounded-xl shadow-lg border border-gray-200 p-6 animate-slideUp" style={{ animationDelay: '200ms' }}>
                <div className="flex items-center space-x-2 mb-4">
                  <FileText className="w-6 h-6 text-green-600" strokeWidth={1.5} />
                  <h2 className="text-xl font-bold text-gray-900">Attachments</h2>
                </div>
                <div className="flex flex-wrap gap-4">
                  {attachments.map((file, idx) => (
                    <a
                      key={file.id || idx}
                      href={file.file_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="group relative flex flex-col items-center justify-center p-4 border border-gray-200 rounded-lg w-32 bg-gray-50 hover:bg-gray-100 shadow-sm transition-colors"
                    >
                      {file.file_type && ['jpg', 'jpeg', 'png', 'gif', 'webp'].includes(file.file_type.toLowerCase()) ? (
                         <img 
                          src={file.file_url} 
                          alt={file.file_name}
                          className="w-20 h-20 object-cover rounded shadow-sm mb-2"
                         />
                      ) : (
                        <FileText className="w-12 h-12 text-gray-400 mb-2" strokeWidth={1.5} />
                      )}
                      
                      <span className="text-xs text-gray-700 text-center truncate w-full font-medium" title={file.file_name}>
                        {file.file_name}
                      </span>
                    </a>
                  ))}
                </div>
              </div>
            )}

            {/* Vehicle Details (if assigned) */}
            {request.vehicle && (
              <div className="bg-white rounded-xl shadow-lg border border-gray-200 p-6 animate-slideUp" style={{ animationDelay: '300ms' }}>
                <div className="flex items-center space-x-2 mb-4">
                  <Car className="w-6 h-6 text-blue-600" strokeWidth={1.5} />
                  <h2 className="text-xl font-bold text-gray-900">Vehicle Details</h2>
                </div>
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <p className="text-sm text-gray-500 mb-1">Vehicle Number</p>
                    <p className="font-medium text-gray-900">{request.vehicle.vehicle_number}</p>
                  </div>
                  <div>
                    <p className="text-sm text-gray-500 mb-1">Type</p>
                    <p className="font-medium text-gray-900">{request.vehicle.vehicle_type}</p>
                  </div>
                  <div>
                    <p className="text-sm text-gray-500 mb-1">Driver Name</p>
                    <p className="font-medium text-gray-900">{request.driver_name || 'Not assigned'}</p>
                  </div>
                  <div>
                    <p className="text-sm text-gray-500 mb-1">Driver Contact</p>
                    <p className="font-medium text-gray-900">{request.driver_contact || 'N/A'}</p>
                  </div>
                  {request.trip_type && (
                    <div>
                      <p className="text-sm text-gray-500 mb-1">Trip Type</p>
                      <p className="font-medium text-gray-900 capitalize">{request.trip_type}</p>
                    </div>
                  )}
                </div>
              </div>
            )}

            <DriverLogCard request={request} />
          </div>

          {/* Sidebar */}
          <div className="space-y-6">
            {/* Quick Info */}
            <div className="bg-white rounded-xl shadow-lg border border-gray-200 p-6 animate-slideUp" style={{ animationDelay: '100ms' }}>
              <h3 className="font-bold text-gray-900 mb-4">Quick Info</h3>
              <div className="space-y-3">
                <div>
                  <p className="text-sm text-gray-500">Submitted</p>
                  <p className="font-medium text-gray-900">{formatDateTime(request.submitted_at)}</p>
                </div>
                <div>
                  <p className="text-sm text-gray-500">Status</p>
                  <StatusBadge status={request.current_status} />
                </div>
                <div>
                  <p className="text-sm text-gray-500">Editable</p>
                  <p className="font-medium text-gray-900">{editableText(request, isOwner ? profile?.role : request.user?.role, isOwner)}</p>
                </div>
              </div>
            </div>

            {/* Approval Timeline */}
            <div className="bg-white rounded-xl shadow-lg border border-gray-200 p-6 animate-slideUp" style={{ animationDelay: '200ms' }}>
              <div className="flex items-center space-x-2 mb-4">
                <CheckCircle2 className="w-6 h-6 text-blue-600" strokeWidth={1.5} />
                <h3 className="font-bold text-gray-900">Approval Timeline</h3>
              </div>
              {approvalsLoading ? (
                <div className="skeleton-shimmer h-12 w-full rounded-md" />
              ) : approvals.length === 0 ? (
                <p className="text-sm text-gray-500">No approvals yet</p>
              ) : (
                <div className="space-y-4">
                  {approvals.map((approval, index) => (
                    <div key={approval.id} className="relative pl-6 pb-4 border-l-2 border-gray-200 last:border-0 last:pb-0">
                      <div className="absolute left-0 top-0 -translate-x-1/2 w-3 h-3 rounded-full bg-blue-600"></div>
                      <div>
                        <p className="font-medium text-gray-900 text-sm">{approval.approver?.full_name}</p>
                        <p className="text-xs text-gray-500">{approval.approver_role}</p>
                        <p className={`text-xs font-medium mt-1 ${approval.action === 'approved' ? 'text-green-600' : 'text-red-600'}`}>
                          {approval.action.toUpperCase()}
                        </p>
                        {approval.comment && (
                          <p className="text-xs text-gray-600 mt-1 italic">"{approval.comment}"</p>
                        )}
                        <p className="text-xs text-gray-400 mt-1">{formatDateTime(approval.approved_at)}</p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </DashboardLayout>

      <style>{`
        @keyframes slideUp { from { opacity: 0; transform: translateY(30px); } to { opacity: 1; transform: translateY(0); } }
        @keyframes slideDown { from { opacity: 0; transform: translateY(-20px); } to { opacity: 1; transform: translateY(0); } }
      `}</style>
    </div>
  );
};

export default RequestDetails;
