// Lets parts of the app that show trips know that one was started, finished or confirmed
// here, so they don't wait for their next regular check.
const CHANGED = 'ttms:trip-changed';

export const tripChanged = () => window.dispatchEvent(new Event(CHANGED));

export const onTripChanged = (callback) => {
  window.addEventListener(CHANGED, callback);
  return () => window.removeEventListener(CHANGED, callback);
};
