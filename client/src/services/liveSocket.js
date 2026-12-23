import { io } from 'socket.io-client';
import { supabase } from './supabase';

// The live-updates connection, in its own file so the socket library is downloaded
// only by the pages that show live maps.

let apiBase = process.env.REACT_APP_API_BASE_URL || 'http://localhost:5001/api/v1';
if (!apiBase.includes('/api/v1')) apiBase = `${apiBase.replace(/\/$/, '')}/api/v1`;
const serverOrigin = new URL(apiBase).origin;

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
