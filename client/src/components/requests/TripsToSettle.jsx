import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, Clock } from 'lucide-react';
import { supabase } from '../../services/supabase';
import { formatDate } from '../../utils/helpers';
import useAutoRefresh from '../../utils/useAutoRefresh';
import { BILL, withBill } from '../../utils/bill';
import Button from '../common/Button';
import ResolveTripModal from './ResolveTripModal';

/**
 * On the Admin's dashboard: finished trips that are not closed yet. First those whose
 * requester reported a problem, which only the Admin can settle; then those still waiting
 * for the requester to confirm. Shows nothing when there are none.
 * onSettled: called after one was completed here.
 */
const TripsToSettle = ({ onSettled }) => {
  const [trips, setTrips] = useState(null);
  const [failed, setFailed] = useState(false);
  const [resolving, setResolving] = useState(null);

  const load = useCallback(async () => {
    const { data, error } = await supabase
      .from('transport_requests')
      .select(`*, user:users!transport_requests_user_id_fkey(full_name, email), ${BILL}`)
      .in('current_status', ['trip_disputed', 'travel_completed'])
      .order('updated_at', { ascending: true }); // waiting longest first
    setFailed(!!error);
    if (error) return; // a failed refresh keeps what is shown
    // Requests have no link to vehicles in the database, so their numbers are asked for apart
    const ids = [...new Set(data.map((t) => t.vehicle_id).filter(Boolean))];
    const { data: vehicles } = ids.length ? await supabase.from('vehicles').select('id, vehicle_number').in('id', ids) : { data: [] };
    setTrips(data.map(withBill).map((t) => ({ ...t, vehicle: (vehicles || []).find((v) => v.id === t.vehicle_id) || null })));
  }, []);
  useEffect(() => { load(); }, [load]);
  useAutoRefresh(load);

  if (!trips) {
    return failed ? (
      <div className="mb-8 bg-red-50 border border-red-200 rounded-2xl p-5 text-sm text-red-800 flex flex-wrap items-center gap-3">
        <AlertTriangle className="w-5 h-5 shrink-0" />The trips with a reported problem could not be loaded.
        <Button variant="secondary" size="sm" onClick={load}>Try again</Button>
      </div>
    ) : null;
  }
  const problems = trips.filter((t) => t.current_status === 'trip_disputed');
  const waiting = trips.filter((t) => t.current_status === 'travel_completed');
  const name = (t) => (
    <>
      <Link to={`/request/${t.id}`} className="font-bold text-blue-600 hover:underline">{t.request_number}</Link>
      <span className="text-gray-700"> · {t.user?.full_name || 'Unknown requester'} · {t.place_of_visit} · {formatDate(t.date_of_visit)}</span>
    </>
  );

  return (
    <>
      {problems.length > 0 && (
        <section id="problems" className="mb-6 bg-white rounded-2xl shadow-lg border-2 border-red-300 p-6 scroll-mt-24">
          <h2 className="text-xl font-bold text-gray-900 flex items-center gap-2">
            <AlertTriangle className="w-6 h-6 text-red-600 shrink-0" />Problems reported on trips ({problems.length})
          </h2>
          <p className="text-sm text-gray-600 mt-1 mb-4">Check each one, correct it if needed and complete the trip.</p>
          <ul className="divide-y divide-gray-100">
            {problems.map((t) => (
              <li key={t.id} className="py-3 flex flex-wrap items-center gap-3">
                <div className="min-w-0 flex-1 basis-64 text-sm">
                  <p>{name(t)}</p>
                  {t.completion_issue && <p className="text-red-800 mt-1 break-words">"{t.completion_issue}"</p>}
                </div>
                <Button variant="danger" size="sm" onClick={() => setResolving(t)}>Resolve &amp; Complete</Button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {waiting.length > 0 && (
        <section id="waiting" className="mb-8 bg-white rounded-2xl shadow-sm border border-amber-200 p-6 scroll-mt-24">
          <h2 className="text-base font-bold text-gray-900 flex items-center gap-2">
            <Clock className="w-5 h-5 text-amber-600 shrink-0" />Waiting for the requester to confirm ({waiting.length})
          </h2>
          <ul className="mt-2 space-y-1.5 text-sm">
            {waiting.map((t) => <li key={t.id}>{name(t)}</li>)}
          </ul>
        </section>
      )}

      {resolving && (
        <ResolveTripModal request={resolving} onClose={() => setResolving(null)}
          onDone={() => { setResolving(null); load(); onSettled?.(); }} />
      )}
    </>
  );
};

export default TripsToSettle;
