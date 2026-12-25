import { authFetch } from './session';
import compressImage from '../utils/compressImage';
import { tripChanged } from '../utils/tripEvents';

let apiBase = process.env.REACT_APP_API_BASE_URL || 'http://localhost:5001/api/v1';
if (!apiBase.includes('/api/v1')) apiBase = `${apiBase.replace(/\/$/, '')}/api/v1`;

// Calls a driver route on the server. `fields` may include File values (sent as a form).
export const send = async (method, path, fields) => {
  const headers = {};
  let body;
  if (fields) {
    const hasFile = Object.values(fields).some((v) => v instanceof File);
    if (hasFile) {
      body = new FormData();
      for (const [key, value] of Object.entries(fields)) {
        if (value === undefined || value === null || value === '') continue;
        body.append(key, value instanceof File ? await compressImage(value) : String(value));
      }
    } else {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(fields);
    }
  }
  const response = await authFetch(`${apiBase}${path}`, { method, headers, body });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.success === false) {
    throw new Error(data.message || data.error?.message || `Server error ${response.status}`);
  }
  return data;
};

export const verifyTripOtp = (requestId, otp) => send('POST', '/driver/verify-otp', { request_id: requestId, otp });

export const startTrip = (requestId, { otp, openingMeter, photo }) =>
  send('POST', '/driver/start-trip', { request_id: requestId, otp, opening_meter: openingMeter, photo })
    .then((d) => { tripChanged(); return d; });

export const addTripExpense = (requestId, expense) =>
  send('POST', '/driver/trip-expense', { request_id: requestId, ...expense });

export const removeTripExpense = (expenseId) => send('DELETE', `/driver/trip-expense/${expenseId}`);

export const finishTrip = (requestId, { closingMeter, photo, remarks }) =>
  send('POST', '/driver/complete-trip', {
    request_id: requestId, closing_meter: closingMeter, photo, remarks,
  }).then((d) => { tripChanged(); return d; });

// What the driver recorded for a request, through our server, which lets everyone involved in
// the trip see it: { expenses, car_trips }. The office plans cars, so the fuel, charges and
// meter photos are usually with the car trip(s) the request rode on.
export const fetchTripLog = (requestId) => send('GET', `/requests/${requestId}/expenses`)
  .then((d) => ({ expenses: d.expenses || [], car_trips: d.car_trips || [] }));
export const fetchTripExpenses = (requestId) => fetchTripLog(requestId).then((log) => log.expenses);

export const EXPENSE_LABELS = { fuel: 'Fuel', parking: 'Parking', toll: 'Toll', other: 'Other charge' };
