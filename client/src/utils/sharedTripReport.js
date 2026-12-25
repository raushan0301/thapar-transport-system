// Shared trips in Export Data.
//
// A shared trip is one run of the car (campus to campus, meter to meter) carrying
// several requests. Each request is billed only its own share of the km driven with
// passengers; the Transport Office pays for the empty km. These helpers add that
// picture to the request reports and build the per-run "Shared Trips" report.

import { supabase } from '../services/supabase';
import { LEG_LABEL } from '../services/sharedTripsApi';
import { meterMismatch } from './meterCheck';

const fmtDate = (d) => (d
  ? new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' })
  : '—');
const round2 = (n) => Math.round(Number(n) * 100) / 100;
const RODE = ['dropped', 'aboard'];

// Ask for at most this many ids at a time, so the address stays short
const CHUNK = 100;
const inChunks = async (ids, fetchChunk) => {
  const out = [];
  for (let i = 0; i < ids.length; i += CHUNK) {
    // eslint-disable-next-line no-await-in-loop
    const { data, error } = await fetchChunk(ids.slice(i, i + CHUNK));
    if (error) throw error;
    out.push(...(data || []));
  }
  return out;
};

/**
 * Adds `shared` to each request that rode on a shared trip:
 * { trips: ['TP-2026-0004', …], run_km, shared_with }. Others get `shared: null`.
 * run_km is the meter km of the whole car run(s); shared_with counts the other
 * people who were in the car (no-shows and cancelled journeys left out).
 */
export const attachSharedInfo = async (requests) => {
  if (!requests.length) return requests;
  const legs = await inChunks(requests.map((r) => r.id), (ids) => supabase.from('trip_legs')
    .select('request_id, trip_id, status, billed_km, trip:trips(trip_number, status, meter_km)')
    .in('request_id', ids).neq('status', 'cancelled'));
  if (!legs.length) return requests.map((r) => ({ ...r, shared: null }));

  const tripIds = [...new Set(legs.map((l) => l.trip_id))];
  const allLegs = await inChunks(tripIds, (ids) => supabase.from('trip_legs')
    .select('trip_id, request_id, persons, status').in('trip_id', ids));

  return requests.map((r) => {
    const mine = legs.filter((l) => l.request_id === r.id);
    if (!mine.length) return { ...r, shared: null };
    const trips = [...new Set(mine.map((l) => l.trip_id))];
    // The most others in the car on any one of this request's runs
    const sharedWith = Math.max(0, ...trips.map((t) => allLegs
      .filter((l) => l.trip_id === t && l.request_id !== r.id && !['cancelled', 'no_show'].includes(l.status))
      .reduce((n, l) => n + l.persons, 0)));
    const runKm = trips.reduce((n, t) => n + (Number(mine.find((l) => l.trip_id === t)?.trip?.meter_km) || 0), 0);
    return {
      ...r,
      shared: {
        trips: trips.map((t) => mine.find((l) => l.trip_id === t)?.trip?.trip_number).filter(Boolean),
        run_km: runKm ? round2(runKm) : null,
        shared_with: sharedWith,
      },
    };
  });
};

/** Extra columns for a request row in the request reports. */
export const sharedColumns = (r) => ({
  'Shared Trip(s)': r.shared ? r.shared.trips.join(', ') : 'No',
  'Car Run KM (whole trip)': r.shared?.run_km ?? '—',
  'Shared With (people)': r.shared ? r.shared.shared_with : '—',
});

/** Completed shared trips (car runs), optionally by trip date. */
export const loadSharedTrips = async ({ start, end } = {}) => {
  let q = supabase.from('trips')
    .select(`id, trip_number, trip_date, start_time, status, waits, opening_meter, closing_meter,
      meter_km, loaded_km, gps_distance_km,
      vehicle:vehicles(vehicle_number, vehicle_type), driver:drivers(full_name),
      legs:trip_legs(leg, status, persons, solo_km, billed_km,
        request:transport_requests(request_number, department, rate_per_km, user:users!transport_requests_user_id_fkey(full_name))),
      expenses:trip_expenses(kind, litres, amount)`)
    .eq('status', 'completed')
    .order('trip_date', { ascending: false });
  if (start) q = q.gte('trip_date', start);
  if (end) q = q.lte('trip_date', end);
  const { data, error } = await q;
  if (error) throw error;
  return data || [];
};

export const countSharedTrips = async () => {
  const { count } = await supabase.from('trips').select('id', { count: 'exact', head: true }).eq('status', 'completed');
  return count || 0;
};

// The figures for one car run
export const tripFigures = (t) => {
  const meter = Number(t.meter_km) || 0;
  const loaded = Number(t.loaded_km) || 0;
  const empty = Math.max(0, round2(meter - loaded));
  const rode = (t.legs || []).filter((l) => RODE.includes(l.status));
  const noShows = (t.legs || []).filter((l) => l.status === 'no_show');
  // The rate the passengers were billed at (set when they confirm), if any has confirmed
  const rate = Number(rode.find((l) => l.request?.rate_per_km != null)?.request?.rate_per_km);
  const sum = (kind) => (t.expenses || []).filter((e) => kind(e.kind)).reduce((n, e) => n + (Number(e.amount) || 0), 0);
  return {
    meter, loaded, empty, rode, noShows,
    people: rode.reduce((n, l) => n + l.persons, 0),
    billed: round2(rode.reduce((n, l) => n + (Number(l.billed_km) || 0), 0)),
    emptyCost: Number.isFinite(rate) && empty ? round2(empty * rate) : null,
    litres: round2((t.expenses || []).filter((e) => e.kind === 'fuel').reduce((n, e) => n + (Number(e.litres) || 0), 0)),
    fuelAmount: round2(sum((k) => k === 'fuel')),
    otherAmount: round2(sum((k) => k !== 'fuel')),
  };
};

/** One row per car run, for Excel and Print. */
export const sharedTripRows = (trips) => trips.map((t, idx) => {
  const f = tripFigures(t);
  return {
    'Sr. No.': idx + 1,
    'Trip #': t.trip_number,
    'Date of Travel': fmtDate(t.trip_date),
    'Vehicle': t.vehicle ? `${t.vehicle.vehicle_number} (${t.vehicle.vehicle_type})` : '—',
    'Driver': t.driver?.full_name || '—',
    'Opening KM': t.opening_meter ?? '—',
    'Closing KM': t.closing_meter ?? '—',
    'Meter KM (whole run)': f.meter || '—',
    'KM with Passengers': f.loaded || '—',
    'Empty KM (paid by office)': f.empty,
    'Office Cost of Empty KM (₹)': f.emptyCost ?? '—',
    'Passengers (people)': f.people,
    'KM Billed to Passengers': f.billed,
    'Billed To': f.rode.map((l) => `${l.request?.request_number} ${l.request?.user?.full_name || ''} (${LEG_LABEL[l.leg]}): ${l.billed_km ?? '—'} km`).join('; ') || '—',
    'No-shows': f.noShows.map((l) => l.request?.request_number).join(', ') || 'None',
    'Car Waited for Return': t.waits ? 'Yes' : 'No',
    'Fuel (L)': f.litres || '—',
    'Fuel (₹)': f.fuelAmount || '—',
    'Tolls / Parking / Other (₹)': f.otherAmount || '—',
    'GPS KM': t.gps_distance_km ?? '—',
    'GPS vs Meter': { true: 'Check: GPS and meter differ', false: 'OK' }[meterMismatch(t.gps_distance_km, t.meter_km)] || '—',
  };
});

/** The summary line at the top of the printed Shared Trips report. */
export const sharedTripSummary = (trips) => {
  const all = trips.map(tripFigures);
  const total = (k) => round2(all.reduce((n, f) => n + (Number(f[k]) || 0), 0));
  return [
    [trips.length, 'Car Runs'],
    [`${total('meter')} km`, 'Meter KM'],
    [`${total('loaded')} km`, 'KM with Passengers'],
    [`${total('empty')} km`, 'Empty KM (office)'],
    [total('people'), 'Passengers'],
  ];
};
