// Planned trips in Export Data.
//
// A trip is one run of the car (campus to campus, meter to meter), which may carry several
// requests. It has one bill, its meter distance, and each of its requests shows that bill.
// These helpers make sure a report counts it once, and build the per-run "Shared Trips" report.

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

const readings = (legs, field) => (legs.every((l) => l.trip[field] == null) ? null
  : legs.map((l) => l.trip[field] ?? '—').join(' / '));

/**
 * Adds to each request that rode on a planned trip:
 * - shared: { trips: ['TP-2026-0004', …], opening, closing }, the readings of the car. With one
 *   car out and another back, both, in the order of `trips`: '10000 / 500'
 * - bill: { km, amount, note }, what this row adds to the report. A trip that is counted in another
 *   request's row is left out here, and `note` says where it is.
 * Others get `shared: null` and their own km and amount.
 */
export const attachSharedInfo = async (requests) => {
  const own = (r) => ({ ...r, shared: null, bill: { km: r.total_distance, amount: r.total_amount, note: null } });
  if (!requests.length) return requests;
  const legs = await inChunks(requests.map((r) => r.id), (ids) => supabase.from('trip_legs')
    .select('request_id, trip_id, status, trip:trips(trip_number, status, opening_meter, closing_meter, meter_km)')
    .in('request_id', ids).neq('status', 'cancelled'));

  const rodeIn = (r) => [...new Map(legs.filter((l) => l.request_id === r.id && l.status === 'dropped' && l.trip?.status === 'completed')
    .map((l) => [l.trip_id, l])).values()];
  // trip id → the request that shows its bill in this report: the first with an amount, so that
  // it is not lost while another one still waits to be confirmed; otherwise the first with km
  const countedIn = {};
  [requests.filter((r) => r.total_amount != null), requests.filter((r) => r.total_distance != null)].forEach((some) => {
    some.forEach((r) => rodeIn(r).forEach((l) => { countedIn[l.trip_id] = countedIn[l.trip_id] || r.request_number; }));
  });
  return requests.map((r) => {
    const mine = [...new Map(legs.filter((l) => l.request_id === r.id && l.trip).map((l) => [l.trip_id, l])).values()];
    if (!mine.length) return own(r);
    const shared = {
      trips: mine.map((l) => l.trip.trip_number),
      opening: readings(mine, 'opening_meter'),
      closing: readings(mine, 'closing_meter'),
    };
    const base = { ...own(r), shared };
    if (r.total_distance == null) return base; // no bill yet
    const rode = rodeIn(r);
    const elsewhere = rode.filter((l) => countedIn[l.trip_id] !== r.request_number);
    if (!elsewhere.length) return base;
    const km = rode.filter((l) => !elsewhere.includes(l)).reduce((n, l) => n + (Number(l.trip.meter_km) || 0), 0);
    return {
      ...base,
      bill: {
        km,
        amount: r.total_amount == null ? null : round2(km * (Number(r.rate_per_km) || 0)),
        note: elsewhere.map((l) => `${l.trip.trip_number} is billed once, in ${countedIn[l.trip_id]}`).join('; '),
      },
    };
  });
};

/** Extra columns for a request row in the request reports. */
export const sharedColumns = (r) => ({
  'Planned Trip(s)': r.shared ? r.shared.trips.join(', ') : '—',
  'Bill Note': r.bill?.note || '—',
});

/** Completed shared trips (car runs), optionally by trip date. */
export const loadSharedTrips = async ({ start, end } = {}) => {
  let q = supabase.from('trips')
    .select(`id, trip_number, trip_date, start_time, status, waits, opening_meter, closing_meter,
      meter_km, gps_distance_km,
      vehicle:vehicles(vehicle_number, vehicle_type), driver:drivers(full_name),
      legs:trip_legs(leg, status,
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
  const rode = (t.legs || []).filter((l) => RODE.includes(l.status));
  const absent = (t.legs || []).filter((l) => l.status === 'no_show');
  // The rate it was billed at (set when a requester confirms), if any has confirmed
  const billedAt = rode.find((l) => l.request?.rate_per_km != null)?.request?.rate_per_km;
  const rate = billedAt == null ? null : Number(billedAt);
  const sum = (kind) => (t.expenses || []).filter((e) => kind(e.kind)).reduce((n, e) => n + (Number(e.amount) || 0), 0);
  return {
    meter, rode, absent, rate,
    amount: rate == null ? null : round2(meter * rate),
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
    'KM Billed (car meter)': f.meter || '—',
    'Rate (₹/km)': f.rate ?? '—',
    'Bill (₹)': f.amount ?? '—',
    'Requests': f.rode.map((l) => `${l.request?.request_number} ${l.request?.user?.full_name || ''} (${LEG_LABEL[l.leg]})`).join('; ') || '—',
    'Absent at Pickup': f.absent.map((l) => l.request?.request_number).join(', ') || 'None',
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
    [`${total('meter')} km`, 'KM Billed'],
    [`₹${total('amount')}`, 'Total Bill'],
  ];
};
