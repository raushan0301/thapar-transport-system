import { useCallback, useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { useAuth } from '../context/AuthContext';
import { useNotifications } from '../context/NotificationContext';
import { fetchDriverTrips, getCachedDriverTrips } from '../services/driverService';
import useAutoRefresh from './useAutoRefresh';

const EVERY_MS = 60000;

/**
 * The signed-in driver's trips, kept current by themselves: every minute, when the driver
 * comes back to the app, and as soon as a new notification arrives (a trip was assigned,
 * the requester confirmed, the office changed something).
 * Returns { data, loading, refresh, reload }. `refresh` keeps the page on screen;
 * `reload` shows the loading screen, for the Refresh button.
 */
const useDriverTrips = () => {
  const { profile } = useAuth();
  const { notifications } = useNotifications();
  const userId = profile?.id;
  const [data, setData] = useState(() => getCachedDriverTrips(userId));
  const [loading, setLoading] = useState(!data);
  const latest = useRef(0);
  const running = useRef(false);

  const load = useCallback(async (quiet) => {
    if (!userId || (quiet && running.current)) return;
    const turn = ++latest.current;
    running.current = true;
    try {
      const fresh = await fetchDriverTrips(userId);
      if (turn === latest.current) setData(fresh);
    } catch (err) {
      // With nothing to show, the page itself says so (TripsNotLoaded). A check in the
      // background says nothing: the next one is a minute away.
      if (!quiet && getCachedDriverTrips(userId)) toast.error('Could not refresh. Showing the trips from before.', { id: 'driver-trips' });
    } finally {
      if (turn === latest.current) { running.current = false; setLoading(false); }
    }
  }, [userId]);

  useEffect(() => { load(); }, [load]);
  useAutoRefresh(() => load(true), Boolean(userId), EVERY_MS);

  const newest = notifications[0]?.id;
  const seen = useRef(newest);
  useEffect(() => {
    if (newest && seen.current && newest !== seen.current) load(true);
    if (newest) seen.current = newest;
  }, [newest, load]);

  const refresh = useCallback(() => load(), [load]);
  const reload = useCallback(() => { setLoading(true); load(); }, [load]);
  return { data, loading, refresh, reload };
};

export default useDriverTrips;
