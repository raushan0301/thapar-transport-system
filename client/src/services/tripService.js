import { supabase } from './supabase';

let apiBase = process.env.REACT_APP_API_BASE_URL || 'http://localhost:5001/api/v1';
if (!apiBase.includes('/api/v1')) apiBase = `${apiBase.replace(/\/$/, '')}/api/v1`;

// Phone photos are often larger than the server's 5 MB limit: shrink them first.
const MAX_SIDE = 1600;
export const shrinkPhoto = (file) => new Promise((resolve) => {
  if (!file?.type?.startsWith('image/')) return resolve(file);
  const img = new Image();
  const url = URL.createObjectURL(file);
  img.onload = () => {
    const scale = Math.min(1, MAX_SIDE / Math.max(img.width, img.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.width * scale);
    canvas.height = Math.round(img.height * scale);
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    URL.revokeObjectURL(url);
    canvas.toBlob(
      (blob) => resolve(blob ? new File([blob], file.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' }) : file),
      'image/jpeg',
      0.8
    );
  };
  img.onerror = () => { URL.revokeObjectURL(url); resolve(file); };
  img.src = url;
});

// Calls a driver route on the server. `fields` may include File values (sent as a form).
export const send = async (method, path, fields) => {
  const { data: { session } } = await supabase.auth.getSession();
  const headers = session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {};
  let body;
  if (fields) {
    const hasFile = Object.values(fields).some((v) => v instanceof File);
    if (hasFile) {
      body = new FormData();
      for (const [key, value] of Object.entries(fields)) {
        if (value === undefined || value === null || value === '') continue;
        body.append(key, value instanceof File ? await shrinkPhoto(value) : String(value));
      }
    } else {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(fields);
    }
  }
  const response = await fetch(`${apiBase}${path}`, { method, headers, body });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.success === false) {
    throw new Error(data.message || data.error?.message || `Server error ${response.status}`);
  }
  return data;
};

export const verifyTripOtp = (requestId, otp) => send('POST', '/driver/verify-otp', { request_id: requestId, otp });

export const startTrip = (requestId, { otp, openingMeter, photo }) =>
  send('POST', '/driver/start-trip', { request_id: requestId, otp, opening_meter: openingMeter, photo });

export const addTripExpense = (requestId, expense) =>
  send('POST', '/driver/trip-expense', { request_id: requestId, ...expense });

export const removeTripExpense = (expenseId) => send('DELETE', `/driver/trip-expense/${expenseId}`);

export const finishTrip = (requestId, { closingMeter, photo, remarks, tripType }) =>
  send('POST', '/driver/complete-trip', {
    request_id: requestId, closing_meter: closingMeter, photo, remarks, trip_type: tripType,
  });

export const fetchTripExpenses = async (requestId) => {
  const { data, error } = await supabase
    .from('trip_expenses')
    .select('*')
    .eq('request_id', requestId)
    .order('created_at', { ascending: true });
  if (error) throw error;
  return data || [];
};

export const EXPENSE_LABELS = { fuel: 'Fuel', parking: 'Parking', toll: 'Toll', other: 'Other charge' };
