// The events of the Audit Logs page. Most are read from the tables themselves (requests,
// approvals, trips); what leaves no time or reason there is in the audit_logs table.

import { supabase } from '../services/supabase';
import { fetchAll } from './fetchAll';
import { getDriverLog } from './driverLog';
import { BILL, withBill } from './bill';

/** Every event type, with its name on the page and its colour. */
export const EVENT_TYPES = {
  submitted: ['Submitted', 'blue'],
  resubmitted: ['Sent Again', 'blue'],
  head_approved: ['Head Approved', 'green'],
  head_rejected: ['Head Rejected', 'red'],
  registrar_approved: ['Registrar Approved', 'green'],
  registrar_rejected: ['Registrar Rejected', 'red'],
  admin_approved: ['Admin Approved', 'green'],
  admin_rejected: ['Admin Rejected', 'red'],
  admin_vehicle_assigned: ['Vehicle Assigned', 'teal'],
  taken_off_trip: ['Taken Off Trip', 'amber'],
  trip_cancelled: ['Trip Cancelled', 'red'],
  request_cancelled: ['Request Cancelled', 'red'],
  driver_told: ['Message to Driver', 'gray'],
  trip_started: ['Trip Started', 'indigo'],
  picked_up: ['Picked Up', 'indigo'],
  absent: ['Passenger Absent', 'red'],
  dropped: ['Dropped', 'indigo'],
  trip_finished: ['Trip Finished', 'indigo'],
  problem_reported: ['Problem Reported', 'red'],
  confirmed: ['Confirmed by Requester', 'green'],
  admin_travel_completed: ['Completed by Admin', 'green'],
  meter_corrected: ['Meter Corrected', 'amber'],
  admin_change: ['Settings Changed', 'purple'],
  backup: ['Backup', 'purple'],
};

// The steps a request waits for; the time each took is counted from the one before
const STEPS = ['submitted', 'resubmitted', 'head_approved', 'head_rejected', 'registrar_approved', 'registrar_rejected',
  'admin_approved', 'admin_rejected', 'admin_vehicle_assigned'];

const between = (from, to) => {
  const minutes = Math.floor((new Date(to) - new Date(from)) / 60000);
  if (!(minutes >= 0)) return null;
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);
  if (days) return `${days}d ${hours % 24}h`;
  return hours ? `${hours}h ${minutes % 60}m` : `${minutes}m`;
};
// Until then the Admin closed every finished trip; since then the requester confirms it
const REQUESTER_CONFIRMS_SINCE = Date.parse('2026-12-21T16:20:39Z');
const quoted = (text) => (text ? ` "${text}"` : '');
const LEG = { out: 'outward', return: 'return' };

// What an Admin changed, from the entry the database (or the server, for new and deleted users) writes
const TABLES = { rate_settings: 'Rates', users: 'User', departments: 'Department', vehicles: 'Vehicle', drivers: 'Driver' };
const FIELDS = {
  per_km_rate: 'rate per km', base_rate: 'base rate', night_charge: 'night charge', waiting_charge_per_hour: 'waiting charge per hour',
  is_active: 'active', head: 'head', role: 'role', department: 'department', vehicle_number: 'number', vehicle_type: 'type',
  full_name: 'name', license_number: 'licence number', license_expiry: 'licence valid until', app_account: 'app account',
};
const said = (value) => ({ true: 'yes', false: 'no', null: 'nothing' }[String(value)] ?? String(value));
const changeText = (m) => {
  const what = `${TABLES[m.table] || m.table}${m.name ? ` ${m.name}` : ''}`;
  if (m.op === 'INSERT') return `${what} added${m.role ? ` as ${m.role}` : ''}`;
  if (m.op === 'REPLACE') return `${what} set up again as ${m.role}, with a new password`;
  if (m.op === 'DELETE') return `${what} deleted`;
  return `${what}: ${Object.entries(m.changes || {}).map(([f, [from, to]]) => `${FIELDS[f] || f.replace(/_/g, ' ')} from ${said(from)} to ${said(to)}`).join('; ')}`;
};

/**
 * All events, newest first: { id, type, at, requestId, request, tripNumber, actor, role, detail,
 * took }. An event of a car trip is listed under each request that was on it.
 */
export const buildEvents = ({ requests, approvals, trips, logs, vehicles }) => {
  const requestById = new Map(requests.map((r) => [r.id, r]));
  const carNumber = new Map(vehicles.map((v) => [v.id, v.vehicle_number]));
  // Older assignments were recorded with the vehicle's internal id
  const readable = (comment) => comment.replace(/Vehicle ID: ([0-9a-f-]{36})/gi, (_, id) => `Vehicle: ${carNumber.get(id.toLowerCase()) || 'no longer in the list'}`);
  const events = [];
  const add = (type, id, at, requestId, more) => {
    if (at) events.push({ type, id: `${type}-${id}`, at, requestId: requestId || null, request: requestById.get(requestId) || null, ...more });
  };
  const logsOf = (action) => logs.filter((l) => l.action === action);

  const approvalsOf = new Map();
  approvals.forEach((a) => approvalsOf.set(a.request_id, [...(approvalsOf.get(a.request_id) || []), a]));
  const sentBefore = new Map(); // request → the times it was sent before the last one
  logsOf('request_resubmitted').forEach((l) => sentBefore.set(l.entity_id, [...(sentBefore.get(l.entity_id) || []), l.metadata.previous]));
  const reported = new Set(logsOf('problem_reported').map((l) => l.entity_id));
  const onTrip = new Set(trips.flatMap((t) => t.legs.filter((l) => ['dropped', 'aboard', 'no_show'].includes(l.status)).map((l) => l.request_id)));

  requests.forEach((r) => {
    const mine = { actor: r.user?.full_name, role: r.user?.role || 'user' };
    const times = [...(sentBefore.get(r.id) || []).sort(), r.submitted_at];
    // Sent again before those times were kept: something was decided before it was "submitted"
    const lost = times.length === 1 && (approvalsOf.get(r.id) || []).some((a) => a.approved_at < r.submitted_at);
    times.forEach((at, i) => add(i || lost ? 'resubmitted' : 'submitted', `${r.id}-${i}`, at, r.id, {
      ...mine, detail: lost ? 'Corrected and sent again. The time it was first sent was not kept.' : i ? 'Corrected and sent again' : 'Request sent for approval',
    }));
    if (r.trip_started_at && !onTrip.has(r.id)) add('trip_started', r.id, r.trip_started_at, r.id, { actor: r.driver_name, role: 'driver', detail: 'The driver started the trip with the OTP' });
    const byAdmin = (approvalsOf.get(r.id) || []).some((a) => a.action === 'travel_completed');
    if (r.current_status === 'completed' && !byAdmin) {
      const bill = `${r.total_distance ?? 0} km${r.total_amount != null ? `, ₹${r.total_amount}` : ''}`;
      if (new Date(r.completed_at) >= REQUESTER_CONFIRMS_SINCE) add('confirmed', r.id, r.completed_at, r.id, { ...mine, detail: `Trip confirmed: ${bill}` });
      else add('admin_travel_completed', r.id, r.completed_at, r.id, { actor: 'Transport Office', role: 'admin', detail: `Trip completed: ${bill}. Which Admin did it was not kept.` });
    }
  });

  approvals.forEach((a) => {
    const r = requestById.get(a.request_id);
    const problem = a.action === 'travel_completed' && r?.completion_issue && !reported.has(r.id) ? ` Problem reported before:${quoted(r.completion_issue)}` : '';
    add(`${a.approver_role}_${a.action}`, a.id, a.approved_at, a.request_id, {
      actor: a.approver?.full_name, role: a.approver_role, detail: `${a.comment ? readable(a.comment) : ''}${problem}`.trim(),
    });
  });

  const cancelLog = new Set(logsOf('trip_cancelled').map((l) => l.entity_id));
  trips.forEach((t) => {
    const driver = { actor: t.driver?.full_name, role: 'driver', tripNumber: t.trip_number };
    const car = t.vehicle?.vehicle_number ? ` with ${t.vehicle.vehicle_number}` : '';
    const travellers = t.legs.filter((l) => l.status !== 'cancelled');
    [...new Set(travellers.map((l) => l.request_id))].forEach((id) => {
      add('trip_started', `${t.id}-${id}`, t.started_at, id, { ...driver, detail: `Trip ${t.trip_number} left${car}, meter ${t.opening_meter} km` });
      add('trip_finished', `${t.id}-${id}`, t.ended_at, id, { ...driver, detail: `Trip ${t.trip_number} finished, meter ${t.closing_meter} km: ${t.meter_km} km driven` });
    });
    travellers.forEach((l) => {
      const note = `Trip ${t.trip_number}, ${LEG[l.leg]} journey`;
      add('picked_up', l.id, l.picked_up_at, l.request_id, { ...driver, detail: note });
      add('dropped', l.id, l.dropped_at, l.request_id, { ...driver, detail: note });
      if (l.status === 'no_show') {
        const stop = t.stops.find((s) => s.leg_id === l.id && s.kind === 'pickup');
        const remarks = l.leg === 'out' ? getDriverLog(requestById.get(l.request_id))?.remarks : null;
        add('absent', l.id, stop?.done_at, l.request_id, { ...driver, detail: `${note}. ${remarks || 'Passenger was absent at the pickup point'}${l.leg === 'out' ? '. The request was cancelled' : ''}` });
      }
    });
    // Cancelled before the office's reason was kept
    if (t.status === 'cancelled' && !cancelLog.has(t.id)) {
      [...new Set(t.legs.map((l) => l.request_id))].forEach((id) => add('trip_cancelled', `${t.id}-${id}`, t.updated_at, id, {
        actor: 'Transport Office', role: 'admin', tripNumber: t.trip_number, detail: `Trip ${t.trip_number} cancelled before it started`,
      }));
    }
  });

  const tripNumber = new Map(trips.map((t) => [t.id, t.trip_number]));
  logs.forEach((l) => {
    const m = l.metadata || {};
    const each = (type, more) => (m.request_ids || []).forEach((id) => add(type, `${l.id}-${id}`, l.created_at, id, { tripNumber: m.trip_number, ...more(id) }));
    if (l.action === 'trip_cancelled') each('trip_cancelled', () => ({ actor: m.by, role: m.role || 'admin', detail: `Trip ${m.trip_number} cancelled before it started${m.reason ? `. Reason:${quoted(m.reason)}` : ''}` }));
    if (l.action === 'request_cancelled') each('request_cancelled', () => ({ actor: m.by, role: m.role, detail: `Reason:${quoted(m.reason)}` }));
    if (l.action === 'taken_off_trip') each('taken_off_trip', () => ({ actor: m.by, role: 'admin', detail: `Taken off trip ${m.trip_number} (${LEG[m.leg] || 'journey'})${m.reason ? `. Reason:${quoted(m.reason)}` : ''}` }));
    if (l.action === 'problem_reported') {
      each('problem_reported', (id) => ({ actor: requestById.get(id)?.user?.full_name, role: requestById.get(id)?.user?.role || 'user', detail: m.note }));
    }
    if (['pickup_status', 'return_status'].includes(l.action)) {
      const r = requestById.get(l.entity_id);
      add('driver_told', l.id, l.created_at, l.entity_id, {
        actor: r?.user?.full_name, role: r?.user?.role || 'user', tripNumber: tripNumber.get(m.trip_id),
        detail: `${m.status === 'late' ? `Running ${m.minutes} minutes late` : 'Ready'} for the ${l.action === 'return_status' ? 'return ' : ''}pickup`,
      });
    }
    if (l.action === 'meter_corrected') {
      const reading = (x) => (x.closing_meter == null ? `opening ${x.opening_meter}` : `${x.opening_meter} → ${x.closing_meter}`);
      const billed = (b) => `${b.km} km${b.amount != null ? ` (₹${b.amount})` : ''}`;
      each('meter_corrected', (id) => {
        const bill = (m.bills || []).find((b) => b.request_id === id);
        return { actor: m.by, role: 'admin', detail: `Car meter of trip ${m.trip_number} changed from ${reading(m.from)} to ${reading(m.to)} km.${bill ? ` Bill changed from ${billed(bill.from)} to ${billed(bill.to)}.` : ''} Reason:${quoted(m.reason)}` };
      });
    }
    if (l.action === 'backup') add('backup', l.id, l.created_at, null, { actor: m.by, role: 'admin', detail: `Backup ${m.name} ${m.what}` });
    if (l.action === 'admin_change') add('admin_change', l.id, l.created_at, null, { actor: m.by, role: 'admin', detail: changeText(m) });
  });

  // Same moment: the order in which things happen
  const order = Object.keys(EVENT_TYPES);
  events.sort((a, b) => new Date(b.at) - new Date(a.at) || order.indexOf(b.type) - order.indexOf(a.type));

  // How long each step took, from the step before it
  const before = new Map();
  [...events].reverse().forEach((e) => {
    if (!e.requestId || !STEPS.includes(e.type)) return;
    if (before.has(e.requestId) && !['submitted', 'resubmitted'].includes(e.type)) e.took = between(before.get(e.requestId), e.at);
    before.set(e.requestId, e.at);
  });
  events.forEach((e) => {
    const r = e.request;
    e.text = [EVENT_TYPES[e.type]?.[0], r?.request_number, r?.user?.full_name, r?.user?.department, r?.place_of_visit, e.tripNumber, e.actor, e.detail].filter(Boolean).join(' ').toLowerCase();
  });
  return events;
};

/** Everything the page needs, however much there is. onProgress(loaded, total) */
export const loadAudit = async (onProgress) => {
  const parts = {};
  const step = (name) => (done, total) => {
    parts[name] = [done, total];
    onProgress?.(Object.values(parts).reduce((n, [d]) => n + d, 0), Object.values(parts).reduce((n, [, t]) => n + t, 0));
  };
  const all = (name, columns, order) => fetchAll(() => supabase.from(name).select(columns, { count: 'exact' }).order(order, { ascending: false }).order('id'), { onProgress: step(name) });
  const [requests, approvals, trips, logs, vehicles] = await Promise.all([
    all('transport_requests', `id, request_number, current_status, place_of_visit, submitted_at, completed_at, total_distance, driver_name, driver_remarks,
      completion_issue, trip_started_at, purpose, fuel_consumed, tolls_parking, user:users!transport_requests_user_id_fkey(full_name, department, role), ${BILL}`, 'submitted_at').then((rows) => rows.map(withBill)),
    all('approvals', 'id, request_id, action, approved_at, comment, approver_role, approver:users!approvals_approver_id_fkey(full_name)', 'approved_at'),
    all('trips', `id, trip_number, status, started_at, ended_at, updated_at, opening_meter, closing_meter, meter_km, driver:drivers(full_name), vehicle:vehicles(vehicle_number),
      legs:trip_legs(id, request_id, leg, status, picked_up_at, dropped_at), stops:trip_stops(leg_id, kind, done_at)`, 'created_at'),
    all('audit_logs', 'id, action, entity_id, metadata, created_at', 'created_at'),
    all('vehicles', 'id, vehicle_number', 'vehicle_number'),
  ]);
  return { requests, events: buildEvents({ requests, approvals, trips, logs, vehicles }) };
};
