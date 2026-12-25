import { useEffect, useState } from 'react';
import apiBase from './apiBase';

const KEY = 'ttms-home-stats';

const lastKnown = () => {
  try {
    return JSON.parse(localStorage.getItem(KEY));
  } catch {
    return null;
  }
};

/**
 * Real totals for the home page: { trips, km, departments, vehicles }, or null until known.
 * A returning visitor sees the last known numbers at once, then the current ones.
 */
export const useHomeStats = () => {
  const [stats, setStats] = useState(lastKnown);

  useEffect(() => {
    const request = new AbortController();
    fetch(`${apiBase}/public/stats`, { signal: request.signal })
      .then((response) => response.json())
      .then((result) => {
        if (!result.success) return;
        setStats(result.stats);
        try { localStorage.setItem(KEY, JSON.stringify(result.stats)); } catch { /* optional */ }
      })
      .catch(() => { /* offline or the server is waking up: keep what is shown */ });
    return () => request.abort();
  }, []);

  return stats;
};
