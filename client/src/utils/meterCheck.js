import { metresBetween } from './geo';

// Checks a car's meter reading against what GPS recorded and against the planned route.

/**
 * True when GPS and the meter differ by more than 20% (and more than 2 km: the meter is read
 * in whole km). A GPS distance of 0 counts: the car did not move. Null when either is missing.
 * The same rule as meterMismatch on the server.
 */
export const meterMismatch = (gpsKm, meterKm) => {
  if (gpsKm == null || meterKm == null || !(Number(meterKm) > 0)) return null;
  const off = Math.abs(Number(gpsKm) - Number(meterKm));
  return off > 2 && off / Number(meterKm) > 0.2;
};

const ROAD = 1.3; // roads are longer than the straight line between two places

/**
 * Whether the km a driver is about to finish with can be right for the places on the trip
 * (in driving order). Returns null when it can, or when the places are not known; otherwise
 * { off: 'high' | 'low', routeKm } with the usual km for going round them and back.
 * Wide on purpose: waiting, detours and local driving are normal, a wrong digit is not.
 */
export const checkMeterKm = (km, places) => {
  const at = (places || []).filter((p) => p?.lat != null && p?.lng != null);
  if (!(km > 0) || at.length < 2) return null;
  const straight = at.slice(1).reduce((sum, p, i) => sum + metresBetween(at[i], p), 0) / 1000;
  const routeKm = Math.round((straight + metresBetween(at[at.length - 1], at[0]) / 1000) * ROAD);
  if (km > routeKm * 3 + 50) return { off: 'high', routeKm };
  if (km < straight * 0.8 - 2) return { off: 'low', routeKm };
  return null;
};
