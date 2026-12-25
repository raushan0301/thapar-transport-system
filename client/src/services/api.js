/* eslint-disable */
import axios from 'axios';
import { supabase } from './supabase';
import { renewAccess } from './session';

// Use environment variable from Create React App (defaults to local dev port if not set)
let apiBase = process.env.REACT_APP_API_BASE_URL || 'http://localhost:5001/api/v1';
if (apiBase && !apiBase.includes('/api/v1')) apiBase = `${apiBase.replace(/\/$/, '')}/api/v1`;

const api = axios.create({
  baseURL: apiBase,
  headers: {
    'Content-Type': 'application/json'
  }
});

// Add a request interceptor to inject the Supabase session token
api.interceptors.request.use(async (config) => {
  try {
    const { data: { session }, error } = await supabase.auth.getSession();
    
    if (error) {
      console.error('Error fetching Supabase session:', error);
      return config;
    }

    if (session?.access_token) {
      config.headers.Authorization = `Bearer ${session.access_token}`;
    }
  } catch (err) {
    console.error('API Interceptor Error:', err);
  }
  
  return config;
}, (error) => {
  return Promise.reject(error);
});

// Add a response interceptor for unified error handling
api.interceptors.response.use(
  (response) => response,
  async (error) => {
    // Sign-in refused: renew it once and send the request again
    const { config } = error;
    const refused = String(config?.headers?.Authorization || '').replace('Bearer ', '');
    if (error.response?.status === 401 && refused && !config.renewed && await renewAccess(refused)) {
      return api.request({ ...config, renewed: true });
    }

    const message = error.response?.data?.message || error.message || 'An unexpected error occurred';
    return Promise.reject({ ...error, message });
  }
);

export default api;
