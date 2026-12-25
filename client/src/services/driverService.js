import { authFetch } from './session';
import { fetchMySharedTrips } from './sharedTripsApi';

let lastTrips = null; // { userId, data } — in memory only, gone when the tab closes

/** The trips shown last time, so moving between driver pages doesn't start from a blank screen. */
export const getCachedDriverTrips = (userId) =>
  (userId && lastTrips?.userId === userId ? lastTrips.data : null);

/**
 * The driver's record, every request assigned to them, and their cars' trips with a stop list
 * (planned, running, or finished in the last week): { driver, trips, carTrips, cancelledTrips }.
 * carTrips is null if they could not be loaded and none are known from before.
 */
export const fetchDriverTrips = async (userId) => {
  let apiBase = process.env.REACT_APP_API_BASE_URL || 'http://localhost:5001/api/v1';
  if (!apiBase.includes('/api/v1')) apiBase = `${apiBase.replace(/\/$/, '')}/api/v1`;

  const [response, mine] = await Promise.all([
    authFetch(`${apiBase}/driver/trips?user_id=${userId}`),
    fetchMySharedTrips().catch(() => null),
  ]);
  const result = await response.json();
  if (!result.success) throw new Error(result.message || 'Failed to fetch trips');

  const data = {
    driver: result.driver,
    trips: result.trips || [],
    carTrips: mine?.trips || getCachedDriverTrips(userId)?.carTrips || null,
    cancelledTrips: mine?.cancelled || getCachedDriverTrips(userId)?.cancelledTrips || [],
  };
  lastTrips = { userId, data };
  return data;
};
