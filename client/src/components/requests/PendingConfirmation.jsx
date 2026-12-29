import React, { useCallback, useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { ClipboardCheck } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { supabase } from '../../services/supabase';
import { needsDepartment } from '../../services/departmentService';
import useAutoRefresh from '../../utils/useAutoRefresh';
import { onTripChanged } from '../../utils/tripEvents';
import { formatDate } from '../../utils/helpers';
import BottomBar from '../common/BottomBar';

/**
 * Tells the person who requested a trip that the driver has finished it and it waits for
 * their confirmation. A popup first; "Later" shrinks it to a bar at the bottom, which
 * stays on every page until the trip is confirmed or a problem is reported. The request
 * page itself has the full confirm box (TripReview), so nothing is shown over it.
 */
const PendingConfirmation = () => {
  const { user, profile, settingPassword } = useAuth();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [trips, setTrips] = useState([]);
  const [later, setLater] = useState([]); // ids the person put off for now
  const enabled = Boolean(user?.id && profile && !settingPassword && profile.role !== 'driver' && !needsDepartment(profile));

  const load = useCallback(async () => {
    if (!enabled) { setTrips([]); return; }
    const { data, error } = await supabase
      .from('transport_requests')
      .select('id, request_number, place_of_visit, date_of_visit')
      .eq('user_id', user.id)
      .eq('current_status', 'travel_completed')
      .order('date_of_visit', { ascending: true });
    if (!error) setTrips(data || []);
  }, [enabled, user?.id]);

  useEffect(() => { load(); }, [load, pathname]);
  useEffect(() => onTripChanged(load), [load]);
  useAutoRefresh(load, enabled);

  const waiting = trips.filter((t) => pathname !== `/request/${t.id}`);
  if (!enabled || !waiting.length) return null;

  const open = (trip) => navigate(`/request/${trip.id}`);
  const fresh = waiting.find((t) => !later.includes(t.id));

  if (!fresh) {
    return (
      <BottomBar>
        <button type="button" onClick={() => open(waiting[0])}
          className="w-full max-w-xl mx-auto rounded-2xl shadow-2xl px-4 py-3 flex items-center gap-3 pointer-events-auto bg-amber-500 text-white text-left">
          <ClipboardCheck className="w-5 h-5 shrink-0" />
          <span className="flex-1 min-w-0 text-sm font-bold">
            {waiting.length === 1 ? `Request ${waiting[0].request_number} is waiting for your confirmation` : `${waiting.length} trips are waiting for your confirmation`}
          </span>
          <span className="px-3 py-1.5 bg-white text-amber-700 rounded-lg text-sm font-bold">Review</span>
        </button>
      </BottomBar>
    );
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-labelledby="pending-confirmation-title">
      <div className="bg-white rounded-2xl shadow-2xl max-w-md w-full p-6 text-center">
        <ClipboardCheck className="w-12 h-12 mx-auto text-amber-500" strokeWidth={1.5} />
        <h2 id="pending-confirmation-title" className="mt-3 text-xl font-bold text-gray-900">Your confirmation is pending</h2>
        <p className="mt-2 text-gray-600">
          The driver has finished the trip of request <b>{fresh.request_number}</b> to {fresh.place_of_visit} ({formatDate(fresh.date_of_visit)}).
          Please check the trip and confirm it. The vehicle and driver stay booked until you do.
        </p>
        <div className="mt-6 flex gap-3">
          <button type="button" onClick={() => setLater((ids) => [...ids, ...waiting.map((t) => t.id)])}
            className="flex-1 py-2.5 border border-gray-300 rounded-xl font-semibold text-gray-700 hover:bg-gray-50">Later</button>
          <button type="button" onClick={() => open(fresh)}
            className="flex-1 py-2.5 bg-green-600 hover:bg-green-700 text-white rounded-xl font-semibold">Review &amp; confirm</button>
        </div>
      </div>
    </div>
  );
};

export default PendingConfirmation;
