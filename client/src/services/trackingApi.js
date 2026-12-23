import { io } from 'socket.io-client';
import api from './api';
import { supabase } from './supabase';

// Live tracking and map helpers. Everything goes through our own server, so the
// website doesn't depend on Supabase or a map provider for this.

let apiBase = process.env.REACT_APP_API_BASE_URL || 'http://localhost:5001/api/v1';
if (!apiBase.includes('/api/v1')) apiBase = `${apiBase.replace(/\/$/, '')}/api/v1`;
const serverOrigin = new URL(apiBase).origin;

const data = (promise) => promise.then((res) => res.data);

// ── Maps ───────────────────────────────────────────────────────────────────
export const searchPlaces = (q) => data(api.get('/maps/search', { params: { q } })).then((d) => d.places || []);
export const placeAt = (lat, lng) => data(api.get('/maps/reverse', { params: { lat, lng } })).then((d) => d.place);
export const roadRoute = (from, to) =>
  data(api.get('/maps/route', { params: { from: `${from.lat},${from.lng}`, to: `${to.lat},${to.lng}` } }))
    .then((d) => d.route)
    .catch(() => null); // a missing route never breaks a page

// ── Tracking ───────────────────────────────────────────────────────────────
export const fetchTripTracking = (requestId, after) =>
  data(api.get(`/tracking/trips/${requestId}`, { params: after ? { after } : {} }));
export const fetchFleet = () => data(api.get('/tracking/fleet'));
export const fetchMySchedule = () => data(api.get('/tracking/my-schedule'));
// `key` is a request id, or "trip:<id>" for a shared trip
export const pointsBody = (key, points) => (String(key).startsWith('trip:')
  ? { trip_id: String(key).slice(5), points }
  : { request_id: key, points });
export const sendPoints = (key, points) => data(api.post('/tracking/points', pointsBody(key, points)));
export const deleteGpsHistory = (before) => data(api.delete('/tracking/history', { params: { before } }));

// ── Live updates (one shared connection for the whole tab) ─────────────────
let socket = null;
let users = 0;

export const connectLive = () => {
  users += 1;
  if (!socket) {
    socket = io(serverOrigin, {
      path: '/socket.io',
      transports: ['websocket', 'polling'],
      // Sends the current sign-in on every (re)connect, so an expired token is refreshed
      auth: async (cb) => {
        const { data: { session } } = await supabase.auth.getSession();
        cb({ token: session?.access_token });
      },
      reconnectionDelay: 2000,
      reconnectionDelayMax: 15000,
    });
  }
  return socket;
};

export const releaseLive = () => {
  users = Math.max(0, users - 1);
  if (users === 0 && socket) {
    socket.close();
    socket = null;
  }
};

/** Live state labels and colours, used by every map. */
export const STATE_INFO = {
  waiting: { label: 'Waiting to start', color: '#6b7280', bg: 'bg-gray-100 text-gray-700' },
  on_the_way: { label: 'Driver on the way', color: '#2563eb', bg: 'bg-blue-100 text-blue-800' },
  on_trip: { label: 'On trip', color: '#16a34a', bg: 'bg-green-100 text-green-800' },
  not_sharing: { label: 'Not sharing location', color: '#d97706', bg: 'bg-amber-100 text-amber-800' },
  signal_lost: { label: 'Signal lost', color: '#dc2626', bg: 'bg-red-100 text-red-800' },
  expired: { label: 'Trip time passed', color: '#6b7280', bg: 'bg-gray-100 text-gray-700' },
  ended: { label: 'Trip ended', color: '#6b7280', bg: 'bg-gray-100 text-gray-700' },
};

export const formatEta = (seconds) => {
  if (seconds == null) return '—';
  const mins = Math.max(1, Math.round(seconds / 60));
  if (mins < 60) return `${mins} min`;
  return `${Math.floor(mins / 60)} h ${mins % 60} min`;
};

export const formatKm = (metres) => (metres == null ? '—' : `${(metres / 1000).toFixed(metres < 10000 ? 1 : 0)} km`);

export const timeAgo = (iso) => {
  if (!iso) return 'never';
  const secs = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (secs < 60) return `${secs} s ago`;
  if (secs < 3600) return `${Math.round(secs / 60)} min ago`;
  return `${Math.round(secs / 3600)} h ago`;
};
