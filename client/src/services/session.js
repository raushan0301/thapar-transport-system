import { supabase } from './supabase';

/**
 * Requests to our server carry the person's sign-in. If the server refuses it (401), it is
 * renewed once and the request is sent again. If the sign-in has really ended, Supabase
 * clears it and AuthContext takes the person to the login page. With no internet nothing is cleared.
 */

const RENEW_EVERY_MS = 30 * 1000;
let renewing = null; // shared by requests that are refused at the same time
let renewedAt = 0;

export const accessToken = async () => (await supabase.auth.getSession()).data.session?.access_token || null;

/**
 * The person whose sign-in is saved on this device, even while it can't be renewed (slow or no
 * internet). Supabase removes it when the sign-in really ends.
 */
export const savedUser = () => {
  try {
    const saved = JSON.parse(localStorage.getItem(supabase.auth.storageKey));
    return (saved?.refresh_token && saved.user?.id && saved.user) || null;
  } catch {
    return null;
  }
};

/**
 * The saved sign-in itself, read at once. For the driver app while the phone is locked: Android
 * then freezes the page, and `accessToken` would not answer until the app is opened again.
 */
export const savedToken = () => {
  try {
    const saved = JSON.parse(localStorage.getItem(supabase.auth.storageKey));
    return (saved?.expires_at * 1000 > Date.now() + 30 * 1000 && saved.access_token) || null;
  } catch {
    return null;
  }
};

/** A working sign-in to replace the one the server refused, or null. */
export const renewAccess = async (refused) => {
  const current = await accessToken();
  if (!current || current !== refused) return current; // ended, or already renewed by another request
  if (!renewing) {
    if (Date.now() - renewedAt < RENEW_EVERY_MS) return null; // just renewed and still refused
    renewing = supabase.auth.refreshSession()
      .then(({ data, error }) => {
        if (error) return null;
        renewedAt = Date.now();
        return data.session?.access_token || null;
      })
      .catch(() => null)
      .finally(() => { renewing = null; });
  }
  return renewing;
};

/** fetch() with the person's sign-in, renewed once if the server refuses it. */
export const authFetch = async (url, { headers, ...options } = {}) => {
  const call = (token) => fetch(url, {
    ...options, headers: { ...headers, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  });
  const token = await accessToken();
  const response = await call(token);
  if (response.status !== 401 || !token) return response;
  const renewed = await renewAccess(token);
  return renewed ? call(renewed) : response;
};
