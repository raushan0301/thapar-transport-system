import React, { useCallback, useEffect, useState } from 'react';
import SharedTripCard from './SharedTripCard';
import { fetchMySharedTrips } from '../../services/sharedTripsApi';

/**
 * The driver's trips with a stop list (shared trips and returns), newest work first.
 * `showDone` also lists trips finished in the last week.
 */
const SharedTripList = ({ showDone = false, onChanged }) => {
  const [trips, setTrips] = useState([]);
  const load = useCallback(async () => {
    try { setTrips(await fetchMySharedTrips()); } catch { /* not a driver, or offline: show nothing */ }
  }, []);
  useEffect(() => {
    load();
    const timer = setInterval(load, 60000);
    return () => clearInterval(timer);
  }, [load]);

  const shown = trips.filter((t) => showDone || t.status !== 'completed');
  if (!shown.length) return null;
  const changed = () => { load(); onChanged?.(); };
  return (
    <div className="space-y-3 mb-6">
      {shown.map((t) => <SharedTripCard key={t.id} trip={t} onChanged={changed} />)}
    </div>
  );
};

export default SharedTripList;
