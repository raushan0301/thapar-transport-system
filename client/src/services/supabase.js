import { createClient } from '@supabase/supabase-js';

const supabaseUrl = process.env.REACT_APP_SUPABASE_URL;
const supabaseAnonKey = process.env.REACT_APP_SUPABASE_ANON_KEY;

if (!supabaseUrl || !supabaseAnonKey) {
  throw new Error('Missing Supabase environment variables. Please check your .env file.');
}

/**
 * Supabase signs a person out when renewing their sign-in fails, unless the reply is 502, 503
 * or 504. A busy server (429), a server error or a network's own error page doesn't mean the
 * sign-in has ended, so those replies are passed on as 503: it stays saved and is tried again.
 */
const patientFetch = async (input, init) => {
  const response = await fetch(input, init);
  if (response.ok || !String(input?.url || input).includes('grant_type=refresh_token')) return response;
  const refused = [400, 401, 403].includes(response.status)
    && (response.headers.get('content-type') || '').includes('json');
  return refused ? response : new Response(null, { status: 503, statusText: 'Try again later' });
};

// Why the link in an email didn't work, if it didn't. Read first: Supabase clears the address.
export const linkProblem = new URLSearchParams(window.location.hash.slice(1)).get('error_code');

export const supabase = createClient(supabaseUrl, supabaseAnonKey, { global: { fetch: patientFetch } });

/**
 * Someone who opened the link in the "Forgot password" email is signed in, but still has to
 * choose a new password. Kept for this tab, so that reloading the page doesn't skip that.
 */
const RESET = 'ttms-new-password';
export const mustSetPassword = () => sessionStorage.getItem(RESET) === 'yes';
export const passwordDone = () => sessionStorage.removeItem(RESET);
supabase.auth.onAuthStateChange((event) => {
  if (event === 'PASSWORD_RECOVERY') sessionStorage.setItem(RESET, 'yes');
  if (event === 'SIGNED_OUT') passwordDone();
});
