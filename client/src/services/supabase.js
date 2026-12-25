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

export const supabase = createClient(supabaseUrl, supabaseAnonKey, { global: { fetch: patientFetch } });
