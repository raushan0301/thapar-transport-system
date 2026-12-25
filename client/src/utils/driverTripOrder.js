// The order of the driver's My Assignments page: what they have to drive now or next on top,
// everything that is over below.

const ACTIVE = ['vehicle_assigned', 'in_progress'];
const REVIEW = ['travel_completed', 'trip_disputed'];

const when = (date, time, fallback) => (date ? `${date}T${time || '00:00'}` : fallback || '');
const text = (...parts) => parts.flat().filter(Boolean).join(' ').toLowerCase();

/**
 * data: from useDriverTrips. Returns { current, earlier }, each a list of
 * { key, kind, trip, group, at, text }:
 * - kind 'car': a planned trip with its stop list; 'request': a single request, with the
 *   finished planned trips it rode on in `cars`; 'cancelled': a planned trip that was cancelled
 * - group: active, review (the requester or the office still has to close it), done, or off
 *   (cancelled, rejected, or given to someone else)
 * Current: on the road first, then the next to leave. Earlier: the newest first.
 */
export const orderDriverTrips = ({ driver, trips = [], carTrips, cancelledTrips = [] }) => {
  const cars = carTrips || [];
  const carItem = (t, group) => ({
    key: t.id, kind: 'car', trip: t, group, going: t.status === 'in_progress',
    at: when(t.trip_date, t.start_time),
    text: text(t.trip_number, t.legs.map((l) => [l.request_number, l.requester, l.place_of_visit])),
  });
  const finishedCars = cars.filter((t) => t.status === 'completed');

  const requests = trips.map((t) => {
    const mine = !driver || !t.driver_id || t.driver_id === driver.id;
    const active = ACTIVE.includes(t.current_status);
    if (active && t.in_shared_trip) return null; // driven from its trip's stop list
    const rodeOn = finishedCars.filter((c) => c.legs.some((l) => l.request_id === t.id));
    return {
      key: t.id, kind: 'request', trip: t, cars: rodeOn, going: t.current_status === 'in_progress',
      group: active && mine ? 'active' : REVIEW.includes(t.current_status) ? 'review' : t.current_status === 'completed' ? 'done' : 'off',
      at: when(t.date_of_visit, t.time_of_visit, t.submitted_at),
      text: text(t.place_of_visit, t.request_number, t.user?.full_name, rodeOn.map((c) => c.trip_number)),
    };
  }).filter(Boolean);

  // A finished car whose requests are not listed yet (one still waits for its return) stands alone
  const shown = new Set(requests.flatMap((r) => r.cars.map((c) => c.id)));
  const current = [
    ...cars.filter((t) => t.status !== 'completed').map((t) => carItem(t, 'active')),
    ...requests.filter((r) => r.group === 'active'),
  ].sort((a, b) => Number(b.going) - Number(a.going) || a.at.localeCompare(b.at));
  const earlier = [
    ...finishedCars.filter((t) => !shown.has(t.id)).map((t) => carItem(t, 'done')),
    ...requests.filter((r) => r.group !== 'active'),
    ...cancelledTrips.map((t) => ({
      key: t.id, kind: 'cancelled', trip: t, group: 'off', at: when(t.trip_date, t.start_time), text: text(t.trip_number),
    })),
  ].sort((a, b) => b.at.localeCompare(a.at));
  return { current, earlier };
};
