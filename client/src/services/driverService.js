import { supabase } from './supabase';

let lastTrips = null; // { userId, data } — in memory only, gone when the tab closes

/** The trips shown last time, so moving between driver pages doesn't start from a blank screen. */
export const getCachedDriverTrips = (userId) =>
  (userId && lastTrips?.userId === userId ? lastTrips.data : null);

/** The driver's record and every trip assigned to them: { driver, trips }. */
export const fetchDriverTrips = async (userId) => {
  let apiBase = process.env.REACT_APP_API_BASE_URL || 'http://localhost:5001/api/v1';
  if (!apiBase.includes('/api/v1')) apiBase = `${apiBase.replace(/\/$/, '')}/api/v1`;

  const { data: { session } } = await supabase.auth.getSession();
  const headers = session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {};

  const response = await fetch(`${apiBase}/driver/trips?user_id=${userId}`, { headers });
  const result = await response.json();
  if (!result.success) throw new Error(result.message || 'Failed to fetch trips');

  const data = { driver: result.driver, trips: result.trips || [] };
  lastTrips = { userId, data };
  return data;
};
