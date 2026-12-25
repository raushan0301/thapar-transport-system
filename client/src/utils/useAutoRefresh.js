import { useEffect, useRef } from 'react';

// How often open pages check for news while they are visible
export const REFRESH_EVERY_MS = 30000;

/**
 * Calls `refresh` every 30 seconds (or `every` ms) while the tab is visible, and right
 * away when the person comes back to the tab. Hidden tabs don't check, so they cost nothing.
 *
 * This keeps badges and notifications current even where the database does not
 * send live changes. Where it does, the live change arrives first and this is a
 * backstop.
 */
const useAutoRefresh = (refresh, enabled = true, every = REFRESH_EVERY_MS) => {
  const latest = useRef(refresh);
  latest.current = refresh;

  useEffect(() => {
    if (!enabled) return undefined;
    const run = () => {
      if (document.visibilityState === 'visible') latest.current();
    };
    const timer = setInterval(run, every);
    document.addEventListener('visibilitychange', run);
    window.addEventListener('focus', run);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', run);
      window.removeEventListener('focus', run);
    };
  }, [enabled, every]);
};

export default useAutoRefresh;
