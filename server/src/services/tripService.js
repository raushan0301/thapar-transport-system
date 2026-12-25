/**
 * Running shared trips: loading a trip with its passengers and stops, the bill when a
 * trip ends, and closing the requests whose journeys are all done.
 *
 * Billing rule (agreed with the transport office): only the km driven with at least one
 * passenger on board are billed. Each stretch between two stops is split among the
 * people on board by their solo distance. Empty km (driving out to collect someone, or
 * back to campus alone) are absorbed by the office.
 */
const { supabaseAdmin } = require('../config/database');
const { summarise } = require('./trackingService');
const { metresBetween, RULES } = require('./tripPlanner');
const { notifyTripFinished } = require('../utils/tripCompletion');

const ACTIVE_LEG = ['planned', 'aboard', 'dropped', 'no_show'];
const DONE_LEG = ['dropped', 'no_show'];
const round2 = (n) => Math.round(n * 100) / 100;

const REQUEST_FIELDS = 'id, request_number, user_id, number_of_persons, current_status, place_of_visit, purpose, date_of_visit, time_of_visit, '
    + 'journey, return_date, return_time, vehicle_id, driver_id, driver_name, driver_contact, trip_started_at, '
    + 'user:users!transport_requests_user_id_fkey(full_name, phone, department)';

/** A trip with its vehicle, driver, legs (with request and requester) and stops in order. */
const loadTrip = async (tripId) => {
    const db = supabaseAdmin;
    const [{ data: trip }, { data: legs }, { data: stops }] = await Promise.all([
        db.from('trips').select('*, vehicle:vehicles(id, vehicle_number, vehicle_type, capacity), driver:drivers(id, full_name, phone, user_id)').eq('id', tripId).maybeSingle(),
        db.from('trip_legs').select(`*, request:transport_requests(${REQUEST_FIELDS})`).eq('trip_id', tripId),
        db.from('trip_stops').select('*').eq('trip_id', tripId).order('seq', { ascending: true }),
    ]);
    if (!trip) return null;
    return { ...trip, legs: legs || [], stops: stops || [] };
};

/** Requests that are (or were) on a shared trip: id -> true. Cancelled legs don't count. */
const requestsInTrips = async (requestIds) => {
    if (!requestIds.length) return new Set();
    const { data } = await supabaseAdmin.from('trip_legs')
        .select('request_id').in('request_id', requestIds).in('status', ACTIVE_LEG);
    return new Set((data || []).map((l) => l.request_id));
};

const isInTrip = async (requestId) => (await requestsInTrips([requestId])).has(requestId);

/** The driver record of a signed-in user. */
const myDriver = async (userId) => {
    const { data } = await supabaseAdmin.from('drivers').select('id, full_name, phone').eq('user_id', userId).maybeSingle();
    return data;
};

/**
 * One leg for each request, for messages about the whole trip: someone whose outward and
 * return are both on it has two legs, but should be told once.
 */
const oneLegPerRequest = (legs) => legs.filter((l, i) => legs.findIndex((x) => x.request_id === l.request_id) === i);

// ─── Billing ────────────────────────────────────────────────────────────────

/**
 * Splits a finished trip's driving among its passengers.
 * events: stops with done_at, in time order. points: the trip's GPS points.
 * Returns { loadedKm, billedByLeg: { legId: km } }.
 */
const splitTrip = (stops, legs, points) => {
    const legById = Object.fromEntries(legs.map((l) => [l.id, l]));
    const events = stops
        // A passenger who never got in rode no km
        .filter((s) => s.done_at && legById[s.leg_id] && legById[s.leg_id].status !== 'no_show')
        .sort((a, b) => new Date(a.done_at) - new Date(b.done_at) || a.seq - b.seq);
    const aboard = new Set();
    const billed = Object.fromEntries(legs.map((l) => [l.id, 0]));
    let loadedKm = 0;

    for (let i = 0; i < events.length; i += 1) {
        const ev = events[i];
        if (ev.kind === 'pickup') aboard.add(ev.leg_id);
        else aboard.delete(ev.leg_id);
        const next = events[i + 1];
        if (!next || aboard.size === 0) continue;

        // This stretch's km: GPS between the two stops when it was recorded well,
        // otherwise the straight line between the stops, as road distance
        const from = new Date(ev.done_at).getTime();
        const to = new Date(next.done_at).getTime();
        const seg = points.filter((p) => {
            const t = new Date(p.recorded_at).getTime();
            return t >= from && t <= to;
        });
        const straightKm = (metresBetween(ev, next) / 1000) * RULES.ROAD_FACTOR;
        const gps = seg.length > 1 ? summarise(seg) : null;
        const gpsGood = gps && gps.gapMinutes <= Math.max(5, (to - from) / 60000 / 3) && gps.distanceKm >= straightKm / RULES.ROAD_FACTOR * 0.8;
        const km = gpsGood ? gps.distanceKm : straightKm;
        loadedKm += km;

        // Split by solo distance among those on board
        const onBoard = [...aboard].map((id) => legById[id]);
        const weight = onBoard.reduce((s, l) => s + (Number(l.solo_km) || 1), 0);
        onBoard.forEach((l) => { billed[l.id] += km * ((Number(l.solo_km) || 1) / weight); });
    }
    Object.keys(billed).forEach((k) => { billed[k] = round2(billed[k]); });
    return { loadedKm: round2(loadedKm), billedByLeg: billed };
};

/**
 * After a trip ends: each request whose journeys are all done gets its distance (the
 * billed km of its legs) and its share of fuel and charges, and goes to the requester
 * to confirm. A request still waiting for its return trip stays in progress.
 */
const closeFinishedRequests = async (requestIds) => {
    const db = supabaseAdmin;
    const closed = [];
    for (const requestId of requestIds) {
        // eslint-disable-next-line no-await-in-loop
        const { data: legs } = await db.from('trip_legs')
            .select('*, trip:trips(id, status, loaded_km)')
            .eq('request_id', requestId).neq('status', 'cancelled');
        // eslint-disable-next-line no-await-in-loop
        const { data: request } = await db.from('transport_requests').select('*').eq('id', requestId).maybeSingle();
        if (!request || !['vehicle_assigned', 'in_progress'].includes(request.current_status)) continue;

        const needsReturn = request.journey === 'return';
        const hasLeg = (leg) => legs.some((l) => l.leg === leg);
        const allDone = legs.length > 0
            && legs.every((l) => DONE_LEG.includes(l.status) && l.trip?.status === 'completed')
            && (!needsReturn || hasLeg('return') || legs.find((l) => l.leg === 'out')?.status === 'no_show');
        if (!allDone) continue;

        const travelled = legs.filter((l) => l.status === 'dropped');
        const km = travelled.reduce((s, l) => s + (Number(l.billed_km) || 0), 0);

        // Fuel and charges of each trip, shared in proportion to the billed km
        let litres = 0;
        let charges = 0;
        for (const l of travelled) {
            const loaded = Number(l.trip?.loaded_km) || 0;
            if (!loaded) continue;
            // eslint-disable-next-line no-await-in-loop
            const { data: expenses } = await db.from('trip_expenses').select('kind, litres, amount').eq('trip_id', l.trip_id);
            const share = (Number(l.billed_km) || 0) / loaded;
            (expenses || []).forEach((e) => {
                if (e.kind === 'fuel') litres += (Number(e.litres) || 0) * share;
                else charges += (Number(e.amount) || 0) * share;
            });
        }

        if (!travelled.length) {
            // Never travelled (no-show): nothing to confirm
            // eslint-disable-next-line no-await-in-loop
            await db.from('transport_requests').update({
                current_status: 'cancelled',
                driver_remarks: 'Passenger was not at the pickup point (no-show)',
                updated_at: new Date().toISOString(),
            }).eq('id', requestId);
            continue;
        }

        // eslint-disable-next-line no-await-in-loop
        const { data: updated, error } = await db.from('transport_requests').update({
            current_status: 'travel_completed',
            total_distance: Math.max(1, Math.round(km)),
            fuel_consumed: litres ? round2(litres) : null,
            tolls_parking: charges ? round2(charges) : null,
            updated_at: new Date().toISOString(),
        }).eq('id', requestId).in('current_status', ['vehicle_assigned', 'in_progress']).select('*').maybeSingle();
        if (error) throw error;
        if (updated) {
            // eslint-disable-next-line no-await-in-loop
            await notifyTripFinished(db, updated);
            closed.push(updated.id);
        }
    }
    return closed;
};

const METER_CORRECTED = 'meter_corrected'; // audit action of an Admin's meter correction

/**
 * Trips whose meter reading the Admin has corrected: trip id -> { at, by, reason } of the
 * latest correction, with the reading the driver entered in `from`.
 */
const meterCorrections = async (tripIds) => {
    if (!tripIds.length) return {};
    const { data, error } = await supabaseAdmin.from('audit_logs').select('entity_id, metadata, created_at')
        .eq('action', METER_CORRECTED).in('entity_id', tripIds).order('created_at', { ascending: true });
    if (error) throw error;
    const byTrip = {};
    (data || []).forEach(({ entity_id: id, metadata: m, created_at: at }) => {
        // An opening reading corrected on the way has no closing reading yet: take the driver's later one
        const first = byTrip[id]?.from;
        const from = first ? { opening_meter: first.opening_meter, closing_meter: first.closing_meter ?? m.from.closing_meter } : m.from;
        byTrip[id] = { at, by: m.by, reason: m.reason, from };
    });
    return byTrip;
};

/**
 * What the driver recorded on each car trip a request rode on: meter readings with their
 * photos, remarks, and fuel and charges with receipts. These belong to the car, not to one
 * request, so `shared_with` says how many other people were in it.
 */
const carLogsOf = async (requestId) => {
    const db = supabaseAdmin;
    const rode = ['planned', 'aboard', 'dropped'];
    const { data: legs, error } = await db.from('trip_legs')
        .select('leg, trip_id, trip:trips(id, trip_number, status, opening_meter, closing_meter, opening_meter_photo, closing_meter_photo, meter_km, loaded_km, gps_distance_km, gps_gap_minutes, driver_remarks)')
        .eq('request_id', requestId).in('status', rode).order('leg', { ascending: true }); // outward, then return
    if (error) throw error;
    const cars = new Map();
    (legs || []).forEach((l) => {
        if (['in_progress', 'completed'].includes(l.trip?.status)) cars.set(l.trip_id, l.trip);
    });
    if (!cars.size) return [];

    const ids = [...cars.keys()];
    const [bills, others, corrected] = await Promise.all([
        db.from('trip_expenses').select('*').in('trip_id', ids).order('created_at', { ascending: true }),
        db.from('trip_legs').select('trip_id, request_id, persons').in('trip_id', ids).neq('request_id', requestId).in('status', rode),
        meterCorrections(ids),
    ]);
    if (bills.error) throw bills.error;
    if (others.error) throw others.error;
    return ids.map((id) => {
        const car = cars.get(id);
        // People, not journeys: someone going and coming back in this car counts once
        const people = {};
        others.data.filter((l) => l.trip_id === id).forEach((l) => { people[l.request_id] = Math.max(people[l.request_id] || 0, l.persons); });
        return {
            id, trip_number: car.trip_number, status: car.status,
            legs: legs.filter((l) => l.trip_id === id).map((l) => l.leg),
            opening_meter: car.opening_meter, closing_meter: car.closing_meter,
            opening_meter_photo: car.opening_meter_photo, closing_meter_photo: car.closing_meter_photo,
            correction: corrected[id] || null,
            meter_km: car.meter_km, loaded_km: car.loaded_km, gps_distance_km: car.gps_distance_km, gps_gap_minutes: car.gps_gap_minutes,
            driver_remarks: car.driver_remarks,
            shared_with: Object.values(people).reduce((n, p) => n + p, 0),
            expenses: bills.data.filter((e) => e.trip_id === id),
        };
    });
};

// Busy: a shared trip planned or running, or a single (old-style) trip still out on the road.
// A single trip waiting only for the requester's confirmation is back, so it doesn't count.
const isBusy = async (column, id) => {
    const db = supabaseAdmin;
    const { count: trips } = await db.from('trips').select('id', { count: 'exact', head: true })
        .eq(column, id).in('status', ['planned', 'in_progress']);
    if (trips) return true;
    const { data: requests } = await db.from('transport_requests').select('id').eq(column, id)
        .in('current_status', ['vehicle_assigned', 'in_progress']);
    if (!requests?.length) return false;
    const shared = await requestsInTrips(requests.map((r) => r.id));
    return requests.some((r) => !shared.has(r.id));
};

/** Frees a vehicle and driver unless they have another trip planned or running. */
const freeIfIdle = async (vehicleId, driverId) => {
    const db = supabaseAdmin;
    const now = new Date().toISOString();
    if (vehicleId && !(await isBusy('vehicle_id', vehicleId))) {
        await db.from('vehicles').update({ is_available: true, updated_at: now }).eq('id', vehicleId);
    }
    if (driverId && !(await isBusy('driver_id', driverId))) {
        await db.from('drivers').update({ is_available: true, assigned_vehicle_id: null, updated_at: now }).eq('id', driverId);
    }
};

module.exports = {
    ACTIVE_LEG, DONE_LEG, loadTrip, requestsInTrips, isInTrip, myDriver, oneLegPerRequest, splitTrip, closeFinishedRequests, carLogsOf, freeIfIdle,
    METER_CORRECTED, meterCorrections,
};
