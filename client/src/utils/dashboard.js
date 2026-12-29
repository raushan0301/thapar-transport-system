// The numbers of the Admin dashboard. Kilometres and bills follow the same rules as the
// reports of Export Data: by date of travel, and a shared car counts once.

import { supabase } from '../services/supabase';
import { istDay } from './exportFile';
import { fetchAll } from './fetchAll';
import { countOf, runCount } from './queries';
import { billOf } from './reports';
import { BILL } from './bill';

export const PERIODS = {
  today: { label: 'Today', title: 'Today', days: 1 },
  month: { label: '1 Month', title: 'Last 30 days', days: 30 },
};
const FINISHED = ['completed', 'travel_completed', 'trip_disputed', 'closed'];
const TOP = 5;

const addDays = (day, n) => new Date(Date.parse(day) + n * 86400000).toISOString().slice(0, 10);
const startOf = (day) => `${day}T00:00:00+05:30`; // days are Indian days
const total = (list, value) => Math.round(list.reduce((n, x) => n + (Number(value(x)) || 0), 0) * 100) / 100;

/** The largest totals: [[name, total], …]. entries: [[name, amount], …] */
const largest = (entries) => {
  const totals = new Map();
  entries.forEach(([name, amount]) => { if (name) totals.set(name, (totals.get(name) || 0) + (Number(amount) || 0)); });
  return [...totals].filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, TOP);
};

/** What happened in a period that ends today. */
export const loadPeriod = async (period) => {
  const end = istDay();
  const start = addDays(end, 1 - PERIODS[period].days);
  const received = () => countOf('transport_requests').gte('submitted_at', startOf(start)).lt('submitted_at', startOf(addDays(end, 1)));

  const [requestsReceived, refused, trips, requests, vehicles] = await Promise.all([
    runCount(received()),
    runCount(received().in('current_status', ['rejected', 'cancelled'])),
    fetchAll(() => supabase.from('trips')
      .select(`id, meter_km, vehicle_id, legs:trip_legs(status, request:transport_requests(${BILL})), expenses:trip_expenses(amount)`, { count: 'exact' })
      .eq('status', 'completed').gte('trip_date', start).lte('trip_date', end).order('id')),
    fetchAll(() => supabase.from('transport_requests')
      .select(`id, vehicle_id, department, total_distance, tolls_parking, user:users!transport_requests_user_id_fkey(department),
        legs:trip_legs(status), expenses:trip_expenses(amount), ${BILL}`, { count: 'exact' })
      .in('current_status', FINISHED).gte('date_of_visit', start).lte('date_of_visit', end).order('id')),
    fetchAll(() => supabase.from('vehicles').select('id, vehicle_number', { count: 'exact' }).order('id')),
  ]);

  // One entry for each time a car went out: the planned trips, and the older requests that
  // had a car of their own without a trip number
  const runs = [
    ...trips.map((t) => ({ vehicle_id: t.vehicle_id, km: t.meter_km, bill: billOf(t), spent: total(t.expenses, (e) => e.amount) })),
    ...requests.filter((r) => !r.legs.some((l) => l.status === 'dropped')).map((r) => ({
      vehicle_id: r.vehicle_id, km: r.total_distance, bill: r.bill?.total_amount,
      spent: r.expenses.length ? total(r.expenses, (e) => e.amount) : r.tolls_parking,
    })),
  ];
  const carNumber = new Map(vehicles.map((v) => [v.id, v.vehicle_number]));

  return {
    period, start, end, requestsReceived, refused,
    tripsFinished: runs.length,
    km: total(runs, (r) => r.km),
    bill: total(runs, (r) => r.bill),
    spent: total(runs, (r) => r.spent),
    cars: largest(runs.map((r) => [carNumber.get(r.vehicle_id), r.km])),
    departments: largest(requests.map((r) => [(r.department || r.user?.department || 'No department').trim().toUpperCase(), 1])),
  };
};

const byTime = (a, b) => `${a.date} ${a.time || '99'}`.localeCompare(`${b.date} ${b.time || '99'}`);

/** How things stand at this moment, whatever the period. */
export const loadNow = async () => {
  const today = istDay();
  const inStatus = (...list) => runCount(countOf('transport_requests').in('current_status', list));

  const [toAssign, problems, waiting, withApprovers, noHead, vehicles, drivers, trips, requests] = await Promise.all([
    inStatus('approved_awaiting_vehicle'),
    inStatus('trip_disputed'),
    inStatus('travel_completed'),
    inStatus('pending_head', 'pending_admin', 'pending_registrar'),
    runCount(countOf('departments').eq('is_active', true).is('head_id', null)),
    fetchAll(() => supabase.from('vehicles').select('id, vehicle_number, is_available', { count: 'exact' }).order('id')),
    // Only drivers with an app account can be given a trip
    fetchAll(() => supabase.from('drivers').select('id, full_name, is_available, license_expiry', { count: 'exact' }).not('user_id', 'is', null).order('id')),
    // Today's, and any from an earlier day that is still on the road
    fetchAll(() => supabase.from('trips')
      .select(`id, trip_number, trip_date, start_time, status, vehicle:vehicles(vehicle_number), driver:drivers(full_name),
        legs:trip_legs(status, request:transport_requests(id, request_number, place_of_visit, user:users!transport_requests_user_id_fkey(full_name)))`, { count: 'exact' })
      .neq('status', 'cancelled').or(`trip_date.eq.${today},status.eq.in_progress`).order('id')),
    fetchAll(() => supabase.from('transport_requests')
      .select(`id, request_number, date_of_visit, time_of_visit, current_status, place_of_visit, vehicle_id, driver_name,
        user:users!transport_requests_user_id_fkey(full_name), legs:trip_legs(status, trip_id)`, { count: 'exact' })
      .not('current_status', 'in', '(rejected,cancelled)').or(`date_of_visit.eq.${today},current_status.eq.in_progress`).order('id')),
  ]);

  const listed = new Set(trips.map((t) => t.id));
  const single = requests.filter((r) => !r.legs.some((l) => l.status !== 'cancelled' && listed.has(l.trip_id)));
  const carNumber = new Map(vehicles.map((v) => [v.id, v.vehicle_number]));
  const schedule = [
    ...trips.map((t) => {
      const riders = [...new Map(t.legs.filter((l) => l.status !== 'cancelled' && l.request).map((l) => [l.request.id, l.request])).values()];
      return {
        id: t.id, number: t.trip_number, date: t.trip_date, time: t.start_time, status: t.status === 'planned' ? 'vehicle_assigned' : t.status,
        car: t.vehicle?.vehicle_number, driver: t.driver?.full_name, places: [...new Set(riders.map((r) => r.place_of_visit))], requests: riders,
      };
    }),
    ...single.map((r) => ({
      id: r.id, number: null, date: r.date_of_visit, time: r.time_of_visit, status: r.current_status,
      car: carNumber.get(r.vehicle_id), driver: r.driver_name, places: [r.place_of_visit], requests: [r],
    })),
  ].sort(byTime);

  return {
    today, toAssign, problems, waiting, withApprovers, noHead, schedule,
    toAssignToday: single.filter((r) => r.current_status === 'approved_awaiting_vehicle').length,
    expired: drivers.filter((d) => d.license_expiry && d.license_expiry < today).map((d) => d.full_name),
    onRoad: schedule.filter((t) => t.status === 'in_progress').length,
    cars: { free: vehicles.filter((v) => v.is_available).length, all: vehicles.length },
    drivers: { free: drivers.filter((d) => d.is_available).length, all: drivers.length },
  };
};
