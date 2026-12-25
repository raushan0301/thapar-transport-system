import apiBase from './apiBase';

/**
 * The API host sleeps when idle and takes a while to wake. Ping it as soon as the app
 * opens so it is waking up while the user signs in, not when they first need it.
 */
const warmUpApi = () => {
  fetch(`${apiBase}/health`).catch(() => {});
};

export default warmUpApi;
