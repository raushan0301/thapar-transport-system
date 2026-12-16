const KEY = 'ttms-profile';

// Last known profile, so a returning user sees their dashboard straight away while
// the fresh copy loads. Display only: the database still enforces all permissions.
export const getCachedProfile = (userId) => {
  try {
    const profile = JSON.parse(localStorage.getItem(KEY));
    return profile?.id === userId ? profile : null;
  } catch {
    return null;
  }
};

export const setCachedProfile = (profile) => {
  try {
    if (profile) localStorage.setItem(KEY, JSON.stringify(profile));
    else localStorage.removeItem(KEY);
  } catch {
    // Storage can be unavailable (e.g. private mode); the cache is optional.
  }
};

// Role of whoever used this browser last, to start downloading their pages early
export const getCachedRole = () => {
  try {
    return JSON.parse(localStorage.getItem(KEY))?.role || null;
  } catch {
    return null;
  }
};
