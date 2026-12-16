let apiBase = process.env.REACT_APP_API_BASE_URL || 'http://localhost:5001/api/v1';
if (!apiBase.includes('/api/v1')) apiBase = `${apiBase.replace(/\/$/, '')}/api/v1`;

/**
 * The API host sleeps when idle and takes a while to wake. Ping it as soon as the app
 * opens so it is waking up while the user signs in, not when they first need it.
 */
const warmUpApi = () => {
  fetch(`${apiBase}/health`).catch(() => {});
};

export default warmUpApi;
