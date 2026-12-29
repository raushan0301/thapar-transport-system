import { send } from './tripService';
import { tripChanged } from '../utils/tripEvents';

// Shared trips and return journeys, all through our server (see server/src/routes/tripRoutes.js)

// ── Transport Office ───────────────────────────────────────────────────────
export const fetchOpenJourneys = () => send('GET', '/trips/open');
export const planSharedTrip = (legs, { order, vehicleId } = {}) =>
  send('POST', '/trips/plan', { legs, order, vehicle_id: vehicleId }).then((d) => d);
// Vehicles and drivers that can't be used at the time of a request: { vehicles: { id: why }, drivers: { id: why } }
export const fetchTaken = (requestId) => send('GET', `/trips/taken?request_id=${requestId}`).then((d) => d.taken);
export const createSharedTrip = ({ legs, order, vehicleId, driverId, tripTypes }) =>
  send('POST', '/trips', { legs, order, vehicle_id: vehicleId, driver_id: driverId, trip_types: tripTypes });
export const removeTripLeg = (tripId, legId, reason) => send('POST', `/trips/${tripId}/remove-leg`, { leg_id: legId, reason });
export const cancelSharedTrip = (tripId, reason) => send('POST', `/trips/${tripId}/cancel`, { reason });
// Fixes a wrong meter reading of a running or finished trip (Admin only)
export const correctTripMeter = (tripId, { openingMeter, closingMeter, reason }) =>
  send('POST', `/trips/${tripId}/correct-meter`, { opening_meter: openingMeter, closing_meter: closingMeter, reason })
    .then((d) => { tripChanged(); return d; });
// anyway: also when someone would wait or travel longer than the limits allow
export const addRequestToTrip = (tripId, requestId, tripType, anyway = false) =>
  send('POST', `/trips/${tripId}/add-request`, { request_id: requestId, trip_type: tripType, anyway });
export const fetchSharedTrip = (tripId) => send('GET', `/trips/${tripId}`).then((d) => d.trip);

// ── Driver ─────────────────────────────────────────────────────────────────
// { trips, cancelled }
export const fetchMySharedTrips = () => send('GET', '/trips/mine');
export const startSharedTrip = (tripId, { openingMeter, photo }) =>
  send('POST', `/trips/${tripId}/start`, { opening_meter: openingMeter, photo })
    .then((d) => { tripChanged(); return d; });
export const pickUpAtStop = (tripId, stopId, otp) => send('POST', `/trips/${tripId}/stops/${stopId}/pickup`, { otp });
export const markNoShow = (tripId, stopId, note) => send('POST', `/trips/${tripId}/stops/${stopId}/no-show`, { note });
export const dropAtStop = (tripId, stopId) => send('POST', `/trips/${tripId}/stops/${stopId}/drop`, {});
export const addSharedTripExpense = (tripId, expense) => send('POST', `/trips/${tripId}/expense`, expense);
export const removeSharedTripExpense = (expenseId) => send('DELETE', `/trips/expense/${expenseId}`);
export const finishSharedTrip = (tripId, { closingMeter, photo, remarks }) =>
  send('POST', `/trips/${tripId}/finish`, { closing_meter: closingMeter, photo, remarks })
    .then((d) => { tripChanged(); return d; });

// ── Requester ──────────────────────────────────────────────────────────────
// Until the car sets off; also for the Admin
export const cancelRequest = (requestId, reason) => send('POST', `/trips/cancel-request/${requestId}`, { reason });
// Planned shared cars a new journey could join (no names of others)
export const fetchJoinableCars = ({ date, time, pickup, destination, persons }) => {
  const q = new URLSearchParams({
    date, time, persons: String(persons || 1),
    pickup_lat: pickup.lat, pickup_lng: pickup.lng, dest_lat: destination.lat, dest_lng: destination.lng,
  });
  return send('GET', `/trips/joinable?${q}`).then((d) => d.cars || []);
};
// The planned car this request asked to join, if any
export const fetchJoinWish = (requestId) => send('GET', `/trips/join-wish/${requestId}`).then((d) => d.wish || null);
export const sendPickupStatus = (requestId, leg, status, minutes) =>
  send('POST', '/trips/pickup-status', { request_id: requestId, leg, status, minutes });
// What the requester has told the driver, newest first: [{ leg, status, minutes, count, at }]
export const fetchPickupHistory = (requestId) => send('GET', `/trips/pickup-status/${requestId}`).then((d) => d.history || []);

// ── Display helpers ────────────────────────────────────────────────────────
export const IST_TIME = (iso) => (iso
  ? new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' })
  : '—');
export const IST_DATE_TIME = (iso) => (iso
  ? new Date(iso).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' })
  : '—');
export const LEG_LABEL = { out: 'Outward', return: 'Return' };
export const TRIP_STATUS = {
  planned: { label: 'Planned', cls: 'bg-blue-100 text-blue-800' },
  in_progress: { label: 'On the road', cls: 'bg-green-100 text-green-800' },
  completed: { label: 'Finished', cls: 'bg-gray-100 text-gray-700' },
  cancelled: { label: 'Cancelled', cls: 'bg-red-100 text-red-700' },
};
export const LEG_STATUS = {
  planned: { label: 'Waiting', cls: 'bg-gray-100 text-gray-700' },
  aboard: { label: 'On board', cls: 'bg-green-100 text-green-800' },
  dropped: { label: 'Dropped', cls: 'bg-blue-100 text-blue-800' },
  no_show: { label: 'Passenger Absent', cls: 'bg-red-100 text-red-700' },
  cancelled: { label: 'Removed', cls: 'bg-gray-100 text-gray-500' },
};
