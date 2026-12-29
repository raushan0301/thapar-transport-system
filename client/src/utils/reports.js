// The reports of Export Data: what each one loads, its columns and its totals.
//
// A planned trip is one run of the car (campus to campus, meter to meter), which may carry
// several requests. It has one bill, its meter distance, and each of its requests shows that
// bill. A report of requests therefore counts each trip once, in one of its requests.

import { supabase } from '../services/supabase';
import { LEG_LABEL } from '../services/sharedTripsApi';
import { STATUS_LABELS } from './constants';
import { getDriverLog, guestOf, mainPurpose } from './driverLog';
import { fetchAll, inParallel } from './fetchAll';
import { meterMismatch } from './meterCheck';
import { BILL, withBill } from './bill';

const round2 = (n) => Math.round(Number(n) * 100) / 100;
const sum = (list, value) => round2(list.reduce((n, x) => n + (Number(value(x)) || 0), 0));
const groupBy = (list, key) => list.reduce((map, x) => {
  if (!map.has(key(x))) map.set(key(x), []);
  map.get(key(x)).push(x);
  return map;
}, new Map());
const uniqueBy = (list, key) => [...new Map(list.map((x) => [key(x), x])).values()];
// Nothing if none has a value; one car out and another back give '10000 / 500'
const joined = (list) => (list.some((x) => x !== null && x !== undefined && x !== '') ? list.map((x) => x ?? '—').join(' / ') : null);

// ── Requests ─────────────────────────────────────────────────────────────────

const IDS_AT_ONCE = 100; // so that the address stays short

/**
 * Adds what a report needs to each request:
 * - trips: its planned trips; vehicle, driver, opening, closing: the readings of its car(s)
 * - bill: { km, amount, fuel, tolls, note }, what its row adds to the report. A trip that is
 *   counted in another request's row is left out here, and `note` says where it is.
 */
export const withTrips = async (requests) => {
  const chunks = [];
  for (let i = 0; i < requests.length; i += IDS_AT_ONCE) chunks.push(requests.slice(i, i + IDS_AT_ONCE).map((r) => r.id));
  const [legs, { data: vehicles, error }] = await Promise.all([
    inParallel(chunks, async (ids) => {
      const { data, error: legError } = await supabase.from('trip_legs')
        .select(`request_id, trip_id, status, trip:trips(trip_number, status, opening_meter, closing_meter, meter_km,
          vehicle:vehicles(vehicle_number), driver:drivers(full_name), expenses:trip_expenses(kind, litres, amount))`)
        .in('request_id', ids).neq('status', 'cancelled');
      if (legError) throw legError;
      return data;
    }).then((parts) => groupBy(parts.flat().filter((l) => l.trip), (l) => l.request_id)),
    supabase.from('vehicles').select('id, vehicle_number'),
  ]);
  if (error) throw error;
  const numberOf = new Map(vehicles.map((v) => [v.id, v.vehicle_number]));
  const legsOf = (r) => uniqueBy(legs.get(r.id) || [], (l) => l.trip_id);
  const rodeIn = (r) => uniqueBy((legs.get(r.id) || []).filter((l) => l.status === 'dropped' && l.trip.status === 'completed'), (l) => l.trip_id);

  // trip id → the request that shows its bill in this report: the first with an amount, so that
  // it is not lost while another one still waits to be confirmed; otherwise the first with km
  const countedIn = new Map();
  [requests.filter((r) => r.total_amount != null), requests.filter((r) => r.total_distance != null)].forEach((some) => {
    some.forEach((r) => rodeIn(r).forEach((l) => { if (!countedIn.has(l.trip_id)) countedIn.set(l.trip_id, r.request_number); }));
  });

  return requests.map((r) => {
    const mine = legsOf(r);
    const log = getDriverLog(r);
    const own = { km: r.total_distance, amount: r.total_amount, fuel: log?.fuel ?? null, tolls: log?.tolls ?? null, note: null };
    if (!mine.length) {
      return { ...r, trips: [], vehicle: numberOf.get(r.vehicle_id) || null, driver: r.driver_name || null, opening: r.opening_meter, closing: r.closing_meter, bill: own };
    }
    const base = {
      ...r,
      trips: mine.map((l) => l.trip.trip_number),
      vehicle: joined(mine.map((l) => l.trip.vehicle?.vehicle_number)),
      driver: joined([...new Set(mine.map((l) => l.trip.driver?.full_name))]),
      opening: joined(mine.map((l) => l.trip.opening_meter)),
      closing: joined(mine.map((l) => l.trip.closing_meter)),
      bill: own,
    };
    if (r.total_distance == null) return base; // no bill yet
    const rode = rodeIn(r);
    const elsewhere = rode.filter((l) => countedIn.get(l.trip_id) !== r.request_number);
    if (!elsewhere.length) return base;
    const here = rode.filter((l) => !elsewhere.includes(l));
    const km = sum(here, (l) => l.trip.meter_km);
    const expenses = here.flatMap((l) => l.trip.expenses || []);
    return {
      ...base,
      bill: {
        km,
        amount: r.total_amount == null ? null : round2(km * (Number(r.rate_per_km) || 0)),
        fuel: sum(expenses.filter((e) => e.kind === 'fuel'), (e) => e.litres),
        tolls: sum(expenses.filter((e) => e.kind !== 'fuel'), (e) => e.amount),
        note: elsewhere.map((l) => `Trip ${l.trip.trip_number} is billed once, in request ${countedIn.get(l.trip_id)}`).join('; '),
      },
    };
  });
};

const shortPlace = (address) => address?.split(',').slice(0, 2).join(',').trim();
const title = (text) => (text ? text.charAt(0).toUpperCase() + text.slice(1) : null);

// The 16 columns of the transport office's register, in its order, with the rest around them
export const REQUEST_COLUMNS = [
  { label: 'Sr. No.', value: (r, i) => i + 1, type: 'number', print: 3 },
  { label: 'ID / Request #', value: (r) => r.request_number || r.id, width: 15, print: 8 },
  { label: 'Status', value: (r) => STATUS_LABELS[r.current_status] || r.current_status, width: 24, print: 8 },
  { label: 'Date of Travel', value: (r) => r.date_of_visit, type: 'date', print: 7 },
  { label: 'Requester Name', value: (r) => r.user?.full_name, width: 22, print: 9 },
  { label: 'Designation', value: (r) => r.designation || r.user?.designation, width: 18 },
  { label: 'Department', value: (r) => r.department || r.user?.department, width: 13, print: 6 },
  { label: 'Opening Date', value: (r) => r.submitted_at, type: 'date', width: 13 },
  // Only a finished trip has one. For others the last change is no closing date
  { label: 'Closing Date', value: (r) => r.completed_at, type: 'date', width: 13 },
  { label: 'Destination (From → To)', value: (r) => [shortPlace(r.pickup_address), r.place_of_visit].filter(Boolean).join(' → '), width: 45, print: 15 },
  { label: 'Opening KM', value: (r) => r.opening, type: 'number', print: 6 },
  { label: 'Closing KM', value: (r) => r.closing, type: 'number', print: 6 },
  { label: 'Total KM', value: (r) => r.bill.km, type: 'number', print: 5 },
  { label: 'Rate (₹/km)', value: (r) => r.rate_per_km, type: 'number', print: 5 },
  { label: 'Total Amount (₹)', value: (r) => r.bill.amount, type: 'money', width: 16, print: 8 },
  { label: 'Type', value: (r) => title(r.trip_type), print: 5 },
  { label: 'Purpose', value: (r) => mainPurpose(r.purpose), width: 40, print: 12 },
  { label: 'Vehicle', value: (r) => r.vehicle, width: 15, print: 8 },
  { label: 'Driver', value: (r) => r.driver, width: 18 },
  { label: 'Trip #', value: (r) => r.trips.join(', '), width: 15 },
  { label: 'Bill Note', value: (r) => r.bill.note, width: 45 },
  { label: 'Guest', value: (r) => guestOf(r.purpose)?.name, width: 18 },
  { label: 'Fuel (L)', value: (r) => r.bill.fuel, type: 'number' },
  { label: 'Tolls / Parking (₹)', value: (r) => r.bill.tolls, type: 'money', width: 18 },
  { label: 'Driver Remarks', value: (r) => getDriverLog(r)?.remarks, width: 35 },
];

const number = (n) => Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 });

export const requestSummary = (rows) => [
  [number(rows.length), 'Requests'],
  [`${number(sum(rows, (r) => r.bill.km))} km`, 'Total Distance'],
  [`₹${number(sum(rows, (r) => r.bill.amount))}`, 'Total Amount'],
  [number(rows.filter((r) => r.trip_type === 'official').length), 'Official'],
  [number(rows.filter((r) => r.trip_type === 'private').length), 'Private'],
];

// ── Car trips ────────────────────────────────────────────────────────────────

const rode = (t) => (t.legs || []).filter((l) => ['dropped', 'aboard'].includes(l.status));
const absent = (t) => (t.legs || []).filter((l) => l.status === 'no_show');
const spent = (t, isFuel, field) => sum((t.expenses || []).filter((e) => (e.kind === 'fuel') === isFuel), (e) => e[field]);
// Nobody rode, for example the passenger was absent: the car drove, but there is no bill
const billedKm = (t) => (rode(t).length ? Number(t.meter_km) || 0 : 0);
// The rate it was billed at (set when a requester confirms), if any has confirmed
const rateOf = (t) => rode(t).find((l) => l.request?.bill?.rate_per_km != null)?.request.bill.rate_per_km ?? null;
export const billOf = (t) => (rateOf(t) == null ? null : round2(billedKm(t) * Number(rateOf(t))));

export const TRIP_COLUMNS = [
  { label: 'Sr. No.', value: (t, i) => i + 1, type: 'number', print: 3 },
  { label: 'Trip #', value: (t) => t.trip_number, width: 15, print: 8 },
  { label: 'Date of Travel', value: (t) => t.trip_date, type: 'date', print: 7 },
  { label: 'Start Time', value: (t) => t.start_time?.slice(0, 5) },
  { label: 'Vehicle', value: (t) => t.vehicle && `${t.vehicle.vehicle_number} (${t.vehicle.vehicle_type})`, width: 24, print: 10 },
  { label: 'Driver', value: (t) => t.driver?.full_name, width: 18, print: 8 },
  { label: 'Opening KM', value: (t) => t.opening_meter, type: 'number', print: 6 },
  { label: 'Closing KM', value: (t) => t.closing_meter, type: 'number', print: 6 },
  { label: 'KM Driven (car meter)', value: (t) => t.meter_km, type: 'number', width: 20, print: 6 },
  { label: 'KM Billed', value: billedKm, type: 'number', print: 6 },
  { label: 'Rate (₹/km)', value: rateOf, type: 'number', print: 5 },
  { label: 'Bill (₹)', value: billOf, type: 'money', width: 14, print: 8 },
  { label: 'Requests', value: (t) => rode(t).map((l) => `${l.request?.request_number} ${l.request?.user?.full_name || ''} (${LEG_LABEL[l.leg]})`).join('; '), width: 55, print: 20 },
  { label: 'Absent at Pickup', value: (t) => absent(t).map((l) => l.request?.request_number).join(', '), width: 18, print: 8 },
  { label: 'Car Waited for Return', value: (t) => (t.waits ? 'Yes' : 'No'), width: 20 },
  { label: 'Fuel (L)', value: (t) => spent(t, true, 'litres') || null, type: 'number' },
  { label: 'Fuel (₹)', value: (t) => spent(t, true, 'amount') || null, type: 'money', width: 12 },
  { label: 'Tolls / Parking / Other (₹)', value: (t) => spent(t, false, 'amount') || null, type: 'money', width: 25 },
  { label: 'GPS KM', value: (t) => t.gps_distance_km, type: 'number' },
  { label: 'GPS vs Meter', value: (t) => ({ true: 'Check: GPS and meter differ', false: 'OK' }[meterMismatch(t.gps_distance_km, t.meter_km)]), width: 26 },
];

export const tripSummary = (rows) => [
  [number(rows.length), 'Car Trips'],
  [`${number(sum(rows, (t) => t.meter_km))} km`, 'Driven'],
  [`${number(sum(rows, billedKm))} km`, 'Billed'],
  [`₹${number(sum(rows, billOf))}`, 'Total Bill'],
];

// ── Loading ──────────────────────────────────────────────────────────────────

/** Every request with one of `statuses` (all without it), newest travel date first. */
export const loadRequests = async ({ statuses, start, end }, onProgress) => {
  const rows = await fetchAll(() => {
    let q = supabase.from('transport_requests')
      .select(`*, user:users!transport_requests_user_id_fkey(full_name, email, department, designation), ${BILL}`, { count: 'exact' });
    if (statuses) q = q.in('current_status', statuses);
    if (start) q = q.gte('date_of_visit', start);
    if (end) q = q.lte('date_of_visit', end);
    return q.order('date_of_visit', { ascending: false }).order('id');
  }, { onProgress });
  return withTrips(rows.map(withBill));
};

/** Every finished car trip, newest first. */
export const loadCarTrips = ({ start, end }, onProgress) => fetchAll(() => {
  let q = supabase.from('trips')
    .select(`id, trip_number, trip_date, start_time, status, waits, opening_meter, closing_meter, meter_km, gps_distance_km,
      vehicle:vehicles(vehicle_number, vehicle_type), driver:drivers(full_name),
      legs:trip_legs(leg, status, request:transport_requests(request_number, ${BILL}, user:users!transport_requests_user_id_fkey(full_name))),
      expenses:trip_expenses(kind, litres, amount)`, { count: 'exact' })
    .eq('status', 'completed');
  if (start) q = q.gte('trip_date', start);
  if (end) q = q.lte('trip_date', end);
  return q.order('trip_date', { ascending: false }).order('start_time', { ascending: false }).order('id');
}, { onProgress });
