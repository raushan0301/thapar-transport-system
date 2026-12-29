// Everything that belongs to one request (TR) or trip (TP) number, for the Admin's Find page.

import { supabase } from '../services/supabase';
import { fetchSharedTrip } from '../services/sharedTripsApi';
import { fetchTripLog } from '../services/tripService';
import { buildEvents } from './auditEvents';
import { BILL, withBill } from './bill';

/** What people type: "TR-2026-0089", "tp 9", "0089" → { kind, year, end }, or null. */
export const readNumber = (text) => {
  const m = String(text || '').trim().toUpperCase().match(/^(?:(TR|TP)[\s-]*)?(?:(20\d{2})[\s-]+)?0*(\d{1,9})$/);
  return m ? { kind: m[1] || null, year: m[2] || null, end: m[3].padStart(4, '0') } : null;
};

const take = async (query) => {
  const { data, error } = await query;
  if (error) throw error;
  return data;
};

/** The requests and trips with this number: [{ kind: 'TR' | 'TP', id, number }] */
export const findNumber = async (text) => {
  const wanted = readNumber(text);
  if (!wanted) return [];
  const pattern = (kind) => `${kind}-${wanted.year || '____'}-${wanted.end}`; // _ is any one character
  const look = (kind, table, column) => (wanted.kind && wanted.kind !== kind ? [] : take(supabase.from(table).select(`id, number:${column}`).like(column, pattern(kind)))
    .then((rows) => rows.map((r) => ({ kind, ...r }))));
  return (await Promise.all([look('TR', 'transport_requests', 'request_number'), look('TP', 'trips', 'trip_number')])).flat();
};

const PERSON = 'full_name, email, phone, department, designation, role';
const REQUEST = `*, user:users!transport_requests_user_id_fkey(${PERSON}), ${BILL}`;
const TRIP = `*, vehicle:vehicles(vehicle_number, vehicle_type, model), driver:drivers(full_name, phone),
  legs:trip_legs(id, request_id, leg, status, persons, picked_up_at, dropped_at, request:transport_requests(id, request_number, current_status, place_of_visit, total_distance, user:users!transport_requests_user_id_fkey(full_name))),
  stops:trip_stops(leg_id, kind, done_at)`;

const eventsOf = async (requests, trips) => {
  const ids = requests.map((r) => r.id);
  const [approvals, logs, vehicles] = await Promise.all([
    ids.length ? take(supabase.from('approvals').select('id, request_id, action, approved_at, comment, approver_role, approver:users!approvals_approver_id_fkey(full_name)').in('request_id', ids)) : [],
    take(supabase.from('audit_logs').select('id, action, entity_id, metadata, created_at').in('entity_id', [...ids, ...trips.map((t) => t.id)])),
    take(supabase.from('vehicles').select('id, vehicle_number')),
  ]);
  return { vehicles, events: buildEvents({ requests, approvals, trips, logs, vehicles }).reverse() }; // oldest first
};

/** A request with its trips (also cancelled ones). */
const traceRequest = async (id) => {
  const [request, legs] = await Promise.all([
    take(supabase.from('transport_requests').select(REQUEST).eq('id', id).single()).then(withBill),
    take(supabase.from('trip_legs').select('trip_id').eq('request_id', id)),
  ]);
  const tripIds = [...new Set(legs.map((l) => l.trip_id))];
  const trips = tripIds.length ? await take(supabase.from('trips').select(TRIP).in('id', tripIds).order('created_at')) : [];
  const { events, vehicles } = await eventsOf([request], trips);
  return {
    kind: 'TR', request, trips, mapRequest: request,
    car: vehicles.find((v) => v.id === request.vehicle_id)?.vehicle_number || null,
    events: events.filter((e) => e.requestId === id),
    driven: [request, ...trips].some((x) => x.opening_meter != null),
    loadLog: () => fetchTripLog(id),
  };
};

const OF_THE_CAR = ['trip_started', 'trip_finished', 'trip_cancelled']; // not of one request

/** A trip with all its requests. What happened to the car is told once, not once per request. */
const traceTrip = async (id) => {
  const trip = await take(supabase.from('trips').select(TRIP).eq('id', id).single());
  const requestIds = [...new Set(trip.legs.map((l) => l.request_id))];
  const requests = requestIds.length ? (await take(supabase.from('transport_requests').select(REQUEST).in('id', requestIds).order('request_number'))).map(withBill) : [];
  const rider = requests.find((r) => trip.legs.some((l) => l.request_id === r.id && ['dropped', 'aboard', 'planned'].includes(l.status)));
  const { events } = await eventsOf(requests, [trip]);
  const told = new Set();
  return {
    kind: 'TP', trip, requests, mapRequest: rider || null,
    events: events.filter((e) => e.tripNumber === trip.trip_number || e.text.includes(trip.trip_number.toLowerCase())).filter((e) => {
      if (!OF_THE_CAR.includes(e.type)) return true;
      const first = !told.has(e.type);
      told.add(e.type);
      return first;
    }).map((e) => (OF_THE_CAR.includes(e.type) ? { ...e, request: null } : e)),
    driven: trip.opening_meter != null,
    loadLog: async () => {
      const log = rider && (await fetchTripLog(rider.id)).car_trips.find((c) => c.id === id);
      if (log) return log;
      // Nobody rode, for example the passenger was absent: the readings and bills are only with the trip
      return { ...trip, legs: ['out'], expenses: (await fetchSharedTrip(id)).expenses || [], shared_with: 0 };
    },
  };
};

/**
 * What the Find page shows. `loadLog` gets the meter photos and bills: they come from our
 * server, which can take seconds to wake up, so the page asks for them after showing the rest.
 */
export const loadTrace = ({ kind, id }) => (kind === 'TP' ? traceTrip(id) : traceRequest(id));
