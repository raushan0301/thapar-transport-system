/**
 * Shared trips and return journeys (all signed in):
 *
 * Transport Office (Admin):
 *   GET    /trips/open                   journeys waiting for a car, sharing suggestions, planned trips
 *   POST   /trips/plan                   best stop order and extra km for chosen journeys, and which
 *                                        vehicles and drivers are taken at that time (saves nothing)
 *   GET    /trips/taken?request_id=      vehicles and drivers taken at the time of one request
 *   POST   /trips                        create a trip: journeys, vehicle, driver, optional stop order
 *   POST   /trips/:id/remove-leg         take one passenger's journey off a planned trip (split)
 *   POST   /trips/:id/cancel             cancel a planned trip
 *   POST   /trips/:id/correct-meter      { opening_meter, closing_meter, reason } fix a wrong reading
 *
 * Driver:
 *   GET    /trips/mine                   my planned and running trips with their stops
 *   POST   /trips/:id/start              opening meter + photo
 *   POST   /trips/:id/stops/:stopId/pickup    { otp } passenger's OTP
 *   POST   /trips/:id/stops/:stopId/no-show   the passenger was absent
 *   POST   /trips/:id/stops/:stopId/drop
 *   POST   /trips/:id/expense            fuel, parking, toll, other (with receipt)
 *   DELETE /trips/expense/:expenseId
 *   POST   /trips/:id/finish             closing meter + photo; bills each passenger
 *
 * Everyone on the trip:
 *   GET    /trips/:id                    the trip (a passenger sees only their own stops)
 *   POST   /trips/pickup-status          requester: "Ready" or "Running late" for their next pickup
 *   GET    /trips/pickup-status/:requestId    what the requester has told the driver so far
 */
const express = require('express');
const router = express.Router();
const { supabaseAdmin } = require('../config/database');
const { upload } = require('../controllers/uploadController');
const { uploadFile } = require('../services/cloudinaryService');
const { fail, checkOtp, readNumber, requirePhoto } = require('../utils/tripHelpers');
const planner = require('../services/tripPlanner');
const trips = require('../services/tripService');
const bookings = require('../services/bookings');
const store = require('../services/trackingStore');
const { summarise, meterMismatch } = require('../services/trackingService');
const realtime = require('../realtime/socket');
const logger = require('../utils/logger');
const { logEvent } = require('../services/auditLog');

const db = supabaseAdmin;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NEEDS_CAR = ['pending_vehicle', 'approved_awaiting_vehicle'];
const ON_THE_WAY = ['vehicle_assigned', 'in_progress'];
const tripType = (value) => (value === 'private' ? 'private' : 'official');

const REQUEST_FIELDS = 'id, request_number, user_id, number_of_persons, share_ok, journey, current_status, purpose, place_of_visit, '
    + 'date_of_visit, time_of_visit, return_date, return_time, return_pickup_address, return_pickup_lat, return_pickup_lng, '
    + 'pickup_address, pickup_lat, pickup_lng, destination_address, destination_lat, destination_lng, '
    + 'vehicle_id, driver_id, department, join_trip_id, user:users!transport_requests_user_id_fkey(full_name, phone, department)';

const isAdmin = (req) => req.profile?.role === 'admin';
const isOffice = (req) => ['admin', 'registrar'].includes(req.profile?.role);

const notify = (rows) => (rows.length ? db.from('notifications').insert(rows) : Promise.resolve());
const adminIds = async () => {
    const { data } = await db.from('users').select('id').eq('role', 'admin');
    return (data || []).map((u) => u.id);
};

// Indian date and time of an instant
const ist = (iso) => {
    const d = new Date(new Date(iso).getTime() + 5.5 * 3600 * 1000).toISOString();
    return { date: d.slice(0, 10), time: d.slice(11, 19), hm: d.slice(11, 16) };
};
const when = (iso) => {
    const { date, hm } = ist(iso);
    return `${date.split('-').reverse().join('/')} ${hm}`;
};

const handle = (fn) => async (req, res) => {
    try {
        await fn(req, res);
    } catch (err) {
        logger.error(`Trips ${req.method} ${req.path} failed:`, err.message || err);
        if (!res.headersSent) res.status(err.statusCode || 500).json({ success: false, message: err.message });
    }
};

// Active (not cancelled) legs of these requests: "requestId:leg" -> leg
const activeLegs = async (requestIds) => {
    if (!requestIds.length) return {};
    const { data, error } = await db.from('trip_legs').select('id, trip_id, request_id, leg, status')
        .in('request_id', requestIds).neq('status', 'cancelled');
    if (error) throw error;
    return Object.fromEntries((data || []).map((l) => [`${l.request_id}:${l.leg}`, l]));
};

// Each request's journeys that still need a car
const openLegsOf = (requests, taken) => requests.flatMap((r) => {
    const legs = planner.legsOfRequest(r);
    return legs.filter((l) => {
        if (taken[l.key]) return false;
        if (l.leg === 'out') return NEEDS_CAR.includes(r.current_status);
        return [...NEEDS_CAR, ...ON_THE_WAY].includes(r.current_status);
    });
});

// The legs of a request list, by key, checked as open; throws a 400 with the reason
const pickLegs = async (keys) => {
    if (!Array.isArray(keys) || !keys.length) throw Object.assign(new Error('Choose at least one journey'), { statusCode: 400 });
    const ids = [...new Set(keys.map((k) => String(k).split(':')[0]))];
    if (ids.some((id) => !UUID.test(id))) throw Object.assign(new Error('Unknown journey'), { statusCode: 400 });
    const { data: requests, error } = await db.from('transport_requests').select(REQUEST_FIELDS).in('id', ids);
    if (error) throw error;
    const taken = await activeLegs(ids);
    const byKey = Object.fromEntries(requests.flatMap((r) => planner.legsOfRequest(r).map((l) => [l.key, { leg: l, request: r }])));
    const picked = keys.map((k) => {
        const hit = byKey[k];
        if (!hit) throw Object.assign(new Error('A chosen journey has no pickup and destination pins on the map'), { statusCode: 400 });
        if (taken[k]) throw Object.assign(new Error(`Request ${hit.request.request_number}: this journey is already on a trip`), { statusCode: 409 });
        const status = hit.request.current_status;
        if (hit.leg.leg === 'out' && !NEEDS_CAR.includes(status)) {
            throw Object.assign(new Error(`Request ${hit.request.request_number} is not waiting for a vehicle`), { statusCode: 409 });
        }
        if (hit.leg.leg === 'return') {
            if (![...NEEDS_CAR, ...ON_THE_WAY].includes(status)) {
                throw Object.assign(new Error(`Request ${hit.request.request_number} can no longer be given a return`), { statusCode: 409 });
            }
            // The outward journey must be on a trip already, or on this one
            if (!taken[`${hit.request.id}:out`] && !keys.includes(`${hit.request.id}:out`)) {
                throw Object.assign(new Error(`Request ${hit.request.request_number}: plan the outward journey first`), { statusCode: 409 });
            }
        }
        return hit;
    });
    return { legs: picked.map((p) => p.leg), requests: Object.fromEntries(requests.map((r) => [r.id, r])) };
};

// Most people in the car at once, following the stop order
const peakSeats = (plan) => {
    const persons = Object.fromEntries(plan.legs.map((l) => [l.key, l.persons]));
    let now = 0;
    let peak = 0;
    plan.stops.forEach((s) => {
        now += s.kind === 'pickup' ? persons[s.key] : -persons[s.key];
        peak = Math.max(peak, now);
    });
    return peak;
};

// Other trips or single assignments the vehicle or driver has on that day
const busyNotes = async (vehicleId, driverId, date) => {
    const notes = [];
    const [{ data: vTrips }, { data: dTrips }] = await Promise.all([
        db.from('trips').select('trip_number, start_time').eq('vehicle_id', vehicleId).eq('trip_date', date).in('status', ['planned', 'in_progress']),
        db.from('trips').select('trip_number, start_time').eq('driver_id', driverId).eq('trip_date', date).in('status', ['planned', 'in_progress']),
    ]);
    (vTrips || []).forEach((t) => notes.push(`The vehicle is also on trip ${t.trip_number} at ${t.start_time.slice(0, 5)}`));
    (dTrips || []).forEach((t) => notes.push(`The driver is also on trip ${t.trip_number} at ${t.start_time.slice(0, 5)}`));
    return [...new Set(notes)];
};

// ─── Transport Office ───────────────────────────────────────────────────────

router.get('/open', handle(async (req, res) => {
    if (!isAdmin(req)) return fail(res, 403, 'Admins only');
    const { data: requests, error } = await db.from('transport_requests').select(REQUEST_FIELDS)
        .in('current_status', [...NEEDS_CAR, ...ON_THE_WAY])
        .order('date_of_visit', { ascending: true });
    if (error) throw error;
    // Relevant requests decide the rest; everything below that doesn't depend on
    // something else is fetched at the same time, so the page waits once, not five times.
    const relevant = requests.filter((r) => NEEDS_CAR.includes(r.current_status) || r.journey === 'return');
    const wishIds = [...new Set(relevant.map((r) => r.join_trip_id).filter(Boolean))];
    const [taken, { data: wishTrips }, { data: vehicles }, { data: planned }] = await Promise.all([
        activeLegs(requests.map((r) => r.id)),
        wishIds.length ? db.from('trips').select('id, trip_number, status').in('id', wishIds) : { data: [] },
        db.from('vehicles').select('capacity'),
        db.from('trips')
            .select('*, vehicle:vehicles(vehicle_number, vehicle_type, capacity), driver:drivers(full_name, phone)')
            .in('status', ['planned', 'in_progress']).order('trip_date').order('start_time'),
    ]);
    // Single (old-style) assignments are on their way already; only their returns can be open
    const open = openLegsOf(relevant, taken);

    // "Wants to join TP-…": only while that car is still planned
    const wishTrip = Object.fromEntries((wishTrips || []).map((t) => [t.id, t]));
    await Promise.all((wishTrips || []).filter((t) => t.status !== 'planned')
        .map((t) => dropJoinWishes(t.id, t.trip_number, t.status === 'cancelled' ? 'was cancelled' : 'has already left')));
    const joinOf = Object.fromEntries(relevant.filter((r) => wishTrip[r.join_trip_id]?.status === 'planned')
        .map((r) => [r.id, { trip_id: r.join_trip_id, trip_number: wishTrip[r.join_trip_id].trip_number }]));

    const maxSeats = Math.max(1, ...(vehicles || []).map((v) => (Number(v.capacity) || 1) - 1));

    // Wait or come back, for returns not planned yet (each asks the router; all at once)
    const waitFor = relevant.filter((x) => x.journey === 'return').map((r) => {
        const [out, back] = planner.legsOfRequest(r);
        return out && back && !taken[back.key] ? [r.id, out, back] : null;
    }).filter(Boolean);
    const [suggestions, waitList, sameRoute] = await Promise.all([
        planner.suggestGroups(open, { maxSeats }),
        Promise.all(waitFor.map(([, out, back]) => planner.waitAdvice(out, back))),
        // A warning only: the page still works without it
        sameRouteTrips(open, planned || []).catch((err) => { logger.error('Looking for trips on the same route failed:', err.message); return {}; }),
    ]);
    const waits = Object.fromEntries(waitFor.map(([id], i) => [id, waitList[i]]));

    const tripIds = (planned || []).map((t) => t.id);
    const [{ data: tripLegs }, { data: tripStops }] = tripIds.length ? await Promise.all([
        db.from('trip_legs').select('id, trip_id, request_id, leg, persons, status, request:transport_requests(request_number, place_of_visit, user:users!transport_requests_user_id_fkey(full_name))')
            .in('trip_id', tripIds).neq('status', 'cancelled'),
        db.from('trip_stops').select('id, trip_id, leg_id, kind, seq, address, planned_at, done_at').in('trip_id', tripIds).order('seq'),
    ]) : [{ data: [] }, { data: [] }];

    res.json({
        success: true,
        rules: planner.RULES,
        open: open.map((l) => ({
            key: l.key, request_id: l.request_id, request_number: l.request_number, leg: l.leg, persons: l.persons,
            share_ok: l.share_ok, requester: l.requester, department: l.department, at: l.at, from: l.from, to: l.to,
            current_status: l.current_status, join: l.leg === 'out' ? joinOf[l.request_id] || null : null,
        })),
        no_pins: relevant.filter((r) => r.journey === 'return' && planner.legsOfRequest(r).length === 0)
            .map((r) => ({ request_id: r.id, request_number: r.request_number })),
        suggestions,
        same_route: sameRoute,
        wait_advice: waits,
        trips: (planned || []).map((t) => {
            const legs = (tripLegs || []).filter((l) => l.trip_id === t.id);
            const legIds = new Set(legs.map((l) => l.id));
            return { ...t, legs, stops: (tripStops || []).filter((s) => s.trip_id === t.id && legIds.has(s.leg_id)) };
        }),
    });
}));

const readOrder = (order) => (Array.isArray(order) && order.length
    ? order.map((s) => ({ key: String(s.key), kind: s.kind === 'drop' ? 'drop' : 'pickup' }))
    : null);

router.post('/plan', handle(async (req, res) => {
    if (!isAdmin(req)) return fail(res, 403, 'Admins only');
    const { legs } = await pickLegs(req.body?.legs);
    let plan;
    try {
        plan = await planner.planTrip(legs, { fixedOrder: readOrder(req.body?.order) });
    } catch (err) {
        return fail(res, 400, err.message);
    }
    let seatsNote = null;
    if (req.body?.vehicle_id) {
        const { data: v } = await db.from('vehicles').select('capacity').eq('id', req.body.vehicle_id).maybeSingle();
        const seats = (Number(v?.capacity) || 1) - 1;
        if (peakSeats(plan) > seats) seatsNote = `Needs ${peakSeats(plan)} seats; this vehicle has ${seats}`;
    }
    const taken = await bookings.busyDuring(bookings.windowOf(plan.stops));
    res.json({ success: true, plan: { ...plan, peak_seats: peakSeats(plan) }, seats_note: seatsNote, taken });
}));

router.get('/taken', handle(async (req, res) => {
    if (!isAdmin(req)) return fail(res, 403, 'Admins only');
    const id = String(req.query.request_id || '');
    if (!UUID.test(id)) return fail(res, 400, 'request_id required');
    const { data: request, error } = await db.from('transport_requests')
        .select('id, date_of_visit, time_of_visit, journey, return_date').eq('id', id).maybeSingle();
    if (error) throw error;
    if (!request) return fail(res, 404, 'Request not found');
    res.json({ success: true, taken: await bookings.busyDuring(bookings.windowOfRequest(request), { exceptRequest: id }) });
}));

router.post('/', handle(async (req, res) => {
    if (!isAdmin(req)) return fail(res, 403, 'Admins only');
    const { vehicle_id: vehicleId, driver_id: driverId } = req.body || {};
    if (!UUID.test(String(vehicleId || ''))) return fail(res, 400, 'Choose a vehicle');
    if (!UUID.test(String(driverId || ''))) return fail(res, 400, 'Choose a driver');

    const { legs, requests } = await pickLegs(req.body?.legs);
    let plan;
    try {
        plan = await planner.planTrip(legs, { fixedOrder: readOrder(req.body?.order) });
    } catch (err) {
        return fail(res, 400, err.message);
    }

    const [{ data: vehicle }, { data: driver }] = await Promise.all([
        db.from('vehicles').select('id, vehicle_number, vehicle_type, capacity').eq('id', vehicleId).maybeSingle(),
        db.from('drivers').select('id, full_name, phone, user_id').eq('id', driverId).maybeSingle(),
    ]);
    if (!vehicle) return fail(res, 400, 'Vehicle not found');
    if (!driver) return fail(res, 400, 'Driver not found');
    if (!driver.user_id) return fail(res, 400, 'This driver has no app account, so they cannot run a shared trip');
    const seats = (Number(vehicle.capacity) || 1) - 1;
    if (peakSeats(plan) > seats) return fail(res, 400, `This trip needs ${peakSeats(plan)} seats; ${vehicle.vehicle_number} has ${seats}`);

    const taken = await bookings.busyDuring(bookings.windowOf(plan.stops));
    if (taken.vehicles[vehicle.id]) return fail(res, 409, `${vehicle.vehicle_number} is ${taken.vehicles[vehicle.id]}. Choose another vehicle.`);
    if (taken.drivers[driver.id]) return fail(res, 409, `${driver.full_name} is ${taken.drivers[driver.id]}. Choose another driver.`);

    const first = ist(plan.stops[0].planned_at);
    const outIds = legs.filter((l) => l.leg === 'out').map((l) => l.request_id);
    const waits = legs.some((l) => l.leg === 'return' && outIds.includes(l.request_id));

    const { data: trip, error: tripError } = await db.from('trips').insert([{
        vehicle_id: vehicle.id, driver_id: driver.id, trip_date: first.date, start_time: first.time, waits, created_by: req.user.id,
    }]).select('*').single();
    if (tripError) throw tripError;

    try {
        const legRows = plan.legs.map((l) => ({
            trip_id: trip.id, request_id: l.request_id, leg: l.leg, persons: l.persons, solo_km: l.solo_km,
        }));
        const { data: savedLegs, error: legError } = await db.from('trip_legs').insert(legRows).select('id, request_id, leg');
        if (legError) throw legError;
        const legId = Object.fromEntries(savedLegs.map((l) => [`${l.request_id}:${l.leg}`, l.id]));
        const { error: stopError } = await db.from('trip_stops').insert(plan.stops.map((s) => ({
            trip_id: trip.id, leg_id: legId[s.key], kind: s.kind, seq: s.seq, address: s.address, lat: s.lat, lng: s.lng, planned_at: s.planned_at,
        })));
        if (stopError) throw stopError;
    } catch (err) {
        await db.from('trips').delete().eq('id', trip.id);
        if (err.code === '23514' || err.code === '23505') return fail(res, 409, err.message);
        throw err;
    }

    // Requests whose outward journey is now planned: vehicle assigned (this creates their OTP)
    const now = new Date().toISOString();
    for (const id of outIds) {
        // eslint-disable-next-line no-await-in-loop
        await db.from('transport_requests').update({
            current_status: 'vehicle_assigned', vehicle_id: vehicle.id, driver_id: driver.id,
            driver_name: driver.full_name, driver_contact: driver.phone,
            trip_type: tripType(req.body?.trip_types?.[id]), updated_at: now,
        }).eq('id', id).in('current_status', NEEDS_CAR);
    }
    await db.from('approvals').insert(plan.legs.map((l) => ({
        request_id: l.request_id, approver_id: req.user.id, approver_role: 'admin', action: 'vehicle_assigned',
        comment: `${l.leg === 'return' ? 'Return' : 'Outward'} journey on trip ${trip.trip_number}${Object.keys(requests).length > 1 ? ' (shared)' : ''}: ${vehicle.vehicle_number}, driver ${driver.full_name}`,
    })));

    const others = (n) => (n > 0 ? ` You share the vehicle with ${n} other ${n === 1 ? 'person' : 'people'}.` : '');
    const pickupOf = Object.fromEntries(plan.stops.filter((s) => s.kind === 'pickup').map((s) => [s.key, s.planned_at]));
    await notify([
        ...plan.legs.map((l) => {
            const r = requests[l.request_id];
            return {
                user_id: r.user_id,
                title: l.leg === 'return' ? 'Return Journey Arranged' : 'Vehicle Assigned',
                message: `${l.leg === 'return' ? 'The return of your request' : 'Your request'} ${r.request_number} is on trip ${trip.trip_number}: ${vehicle.vehicle_number}, driver ${driver.full_name} (${driver.phone}). Pickup around ${when(pickupOf[l.key])}.${others(plan.legs.filter((x) => x.request_id !== l.request_id).reduce((s, x) => s + x.persons, 0))} Give the driver your OTP when you get in.`,
                type: 'info',
                related_request_id: r.id,
            };
        }),
        {
            user_id: driver.user_id,
            title: 'New Trip Assigned',
            message: `Trip ${trip.trip_number}: ${plan.stops.length} stops, ${legs.length} passenger journey${legs.length === 1 ? '' : 's'}, first pickup ${when(plan.stops[0].planned_at)}. Open My Trips for the stop list.`,
            type: 'info',
        },
    ]);

    const notes = await busyNotes(vehicle.id, driver.id, trip.trip_date);
    res.json({ success: true, message: `Trip ${trip.trip_number} planned`, trip, notes: notes.filter((n) => !n.includes(trip.trip_number)) });
}));

/**
 * Takes a passenger journey off a planned trip. Its request goes back to waiting for a
 * vehicle if this was its outward journey. A trip left empty is cancelled.
 * `tell: false` when the requester is told by another message already.
 */
const removeLeg = async (trip, leg, byUser, reason, { tell = true } = {}) => {
    await db.from('trip_legs').update({ status: 'cancelled' }).eq('id', leg.id).eq('status', 'planned');
    await db.from('trip_stops').delete().eq('leg_id', leg.id);
    const { data: request } = await db.from('transport_requests').select('id, request_number, user_id, current_status').eq('id', leg.request_id).maybeSingle();
    if (leg.leg === 'out' && request?.current_status === 'vehicle_assigned') {
        await db.from('transport_requests').update({
            current_status: 'approved_awaiting_vehicle', vehicle_id: null, driver_id: null, driver_name: null, driver_contact: null,
            updated_at: new Date().toISOString(),
        }).eq('id', request.id).eq('current_status', 'vehicle_assigned');
        // Its return (if planned elsewhere) waits for a new outward trip too
        const { data: ret } = await db.from('trip_legs').select('id, trip_id, request_id, leg').eq('request_id', request.id).eq('leg', 'return').eq('status', 'planned');
        for (const r of ret || []) {
            // eslint-disable-next-line no-await-in-loop
            if (r.trip_id !== trip.id) await removeLeg({ id: r.trip_id }, r, byUser, reason);
            else {
                // eslint-disable-next-line no-await-in-loop
                await db.from('trip_legs').update({ status: 'cancelled' }).eq('id', r.id);
                // eslint-disable-next-line no-await-in-loop
                await db.from('trip_stops').delete().eq('leg_id', r.id);
            }
        }
    }
    if (request && tell) {
        await notify([{
            user_id: request.user_id,
            title: leg.leg === 'return' ? 'Return Journey Changed' : 'Vehicle Assignment Changed',
            message: `${leg.leg === 'return' ? 'The return' : 'The vehicle'} for request ${request.request_number} has been taken off its trip${reason ? ` (${reason})` : ''}. The Transport Office will arrange it again.`,
            type: 'info',
            related_request_id: request.id,
        }]);
    }
    const { count } = await db.from('trip_legs').select('id', { count: 'exact', head: true }).eq('trip_id', trip.id).neq('status', 'cancelled');
    if (!count) {
        const { data: t } = await db.from('trips').update({ status: 'cancelled' }).eq('id', trip.id).eq('status', 'planned').select('trip_number').maybeSingle();
        if (t) await dropJoinWishes(trip.id, t.trip_number, 'was cancelled');
    }
};

router.post('/:id/remove-leg', handle(async (req, res) => {
    if (!isAdmin(req)) return fail(res, 403, 'Admins only');
    const trip = await trips.loadTrip(req.params.id);
    if (!trip) return fail(res, 404, 'Trip not found');
    const leg = trip.legs.find((l) => l.id === req.body?.leg_id);
    if (!leg || leg.status !== 'planned') return fail(res, 409, 'Only a passenger not picked up yet can be taken off');
    const reason = String(req.body?.reason || '').trim().slice(0, 200);
    await removeLeg(trip, leg, req.user.id, reason);
    await logEvent(db, 'taken_off_trip', 'trip', trip.id, {
        trip_number: trip.trip_number, request_ids: [leg.request_id], leg: leg.leg, by: req.profile.full_name || 'Admin', reason: reason || null,
    });
    realtime.emitStops(trip.id, trip.legs.map((l) => l.request_id));
    res.json({ success: true, message: 'Taken off the trip' });
}));

router.post('/:id/cancel', handle(async (req, res) => {
    if (!isAdmin(req)) return fail(res, 403, 'Admins only');
    const trip = await trips.loadTrip(req.params.id);
    if (!trip) return fail(res, 404, 'Trip not found');
    if (trip.status !== 'planned') return fail(res, 409, 'Only a trip that has not started can be cancelled');
    const reason = String(req.body?.reason || '').trim().slice(0, 200);
    const planned = trip.legs.filter((l) => l.status === 'planned');
    for (const leg of planned) {
        // The message about the outward journey covers a return on the same trip
        const tell = leg.leg === 'out' || !planned.some((l) => l.leg === 'out' && l.request_id === leg.request_id);
        // eslint-disable-next-line no-await-in-loop
        await removeLeg(trip, leg, req.user.id, reason || 'trip cancelled', { tell });
    }
    await db.from('trips').update({ status: 'cancelled' }).eq('id', trip.id).eq('status', 'planned');
    await dropJoinWishes(trip.id, trip.trip_number, 'was cancelled');
    await logEvent(db, 'trip_cancelled', 'trip', trip.id, {
        trip_number: trip.trip_number, request_ids: [...new Set(planned.map((l) => l.request_id))], by: req.profile.full_name || 'Admin', reason: reason || null,
    });
    if (trip.driver?.user_id) {
        await notify([{ user_id: trip.driver.user_id, title: 'Trip Cancelled', message: `Trip ${trip.trip_number} has been cancelled by the Transport Office.`, type: 'info' }]);
    }
    realtime.emitSharedState(trip.id, trip.legs.map((l) => l.request_id), 'ended', 'cancelled');
    res.json({ success: true, message: `Trip ${trip.trip_number} cancelled` });
}));

// ─── Cancelling a request ───────────────────────────────────────────────────

/**
 * POST /cancel-request/:requestId { reason }: the one who asked, or the Admin, until the car sets
 * off. The request keeps its number and history. Its trip is cancelled if nobody else is on it,
 * and whoever has to act on it, or was going to drive, is told.
 */
const CAN_CANCEL = ['pending_head', 'pending_admin', 'pending_registrar', ...NEEDS_CAR, 'vehicle_assigned'];
router.post('/cancel-request/:requestId', handle(async (req, res) => {
    const { requestId } = req.params;
    if (!UUID.test(requestId)) return fail(res, 404, 'Request not found');
    const { data: request } = await db.from('transport_requests')
        .select('id, request_number, user_id, head_id, current_status, place_of_visit, date_of_visit, vehicle_id, driver_id').eq('id', requestId).maybeSingle();
    const own = request?.user_id === req.user.id;
    if (!request || !(own || isAdmin(req))) return fail(res, 404, 'Request not found');
    const reason = String(req.body?.reason || '').trim().slice(0, 200);
    if (!reason) return fail(res, 400, 'Please write why it is cancelled');
    if (!CAN_CANCEL.includes(request.current_status)) return fail(res, 409, 'This request can no longer be cancelled');

    const { data: legs, error: legsError } = await db.from('trip_legs').select('id, trip_id, status').eq('request_id', requestId).neq('status', 'cancelled');
    if (legsError) throw legsError;
    const cars = (await Promise.all([...new Set(legs.map((l) => l.trip_id))].map(trips.loadTrip))).filter(Boolean);
    if (legs.some((l) => l.status !== 'planned') || cars.some((t) => t.status !== 'planned')) {
        return fail(res, 409, 'The car has already set off, so the request can no longer be cancelled. Please call the driver.');
    }

    // Only if nobody moved it on meanwhile. The database takes its journeys off their trips
    const by = req.profile.full_name || (own ? 'Requester' : 'Admin');
    const { data: done, error } = await db.from('transport_requests').update({
        current_status: 'cancelled', join_trip_id: null, updated_at: new Date().toISOString(),
        driver_remarks: `Cancelled by the ${own ? 'requester' : 'Transport Office'}: ${reason}`,
    }).eq('id', requestId).eq('current_status', request.current_status).select('id').maybeSingle();
    if (error) throw error;
    if (!done) return fail(res, 409, 'This request has just changed. Refresh the page and try again');
    await logEvent(db, 'request_cancelled', 'transport_request', requestId, { request_ids: [requestId], by, role: req.profile.role, reason });

    const about = `Request ${request.request_number} to ${request.place_of_visit} on ${request.date_of_visit.split('-').reverse().join('/')}`;
    const told = [];
    for (const trip of cars) {
        // eslint-disable-next-line no-await-in-loop
        for (const leg of trip.legs.filter((l) => l.request_id === requestId && l.status === 'planned')) await removeLeg(trip, leg, req.user.id, reason, { tell: false });
        const others = [...new Set(trip.legs.filter((l) => l.request_id !== requestId && l.status !== 'cancelled').map((l) => l.request_id))];
        if (!others.length) {
            // eslint-disable-next-line no-await-in-loop
            await logEvent(db, 'trip_cancelled', 'trip', trip.id, { trip_number: trip.trip_number, request_ids: [requestId], by, role: req.profile.role, reason: `Request ${request.request_number} was cancelled` });
            realtime.emitSharedState(trip.id, [requestId], 'ended', 'cancelled');
        } else {
            realtime.emitStops(trip.id, [requestId, ...others]);
        }
        if (trip.driver?.user_id) {
            told.push({
                user_id: trip.driver.user_id, type: 'info', title: others.length ? 'Passenger Cancelled' : 'Trip Cancelled',
                message: others.length
                    ? `Trip ${trip.trip_number}: request ${request.request_number} was cancelled. Open My Trips for the new stop list.`
                    : `Trip ${trip.trip_number} is cancelled, because request ${request.request_number} was cancelled.`,
            });
        }
    }
    // An older assignment: the car was given to the request itself
    if (!cars.length && request.current_status === 'vehicle_assigned') {
        const { data: driver } = request.driver_id ? await db.from('drivers').select('user_id').eq('id', request.driver_id).maybeSingle() : { data: null };
        if (driver?.user_id) told.push({ user_id: driver.user_id, type: 'info', title: 'Trip Cancelled', message: `${about} was cancelled.`, related_request_id: requestId });
    }

    let waiting = [];
    if (request.current_status === 'pending_head') waiting = [request.head_id];
    else if (request.current_status === 'pending_registrar') waiting = ((await db.from('users').select('id').eq('role', 'registrar')).data || []).map((u) => u.id);
    else waiting = await adminIds();
    [...new Set(own ? waiting : [...waiting, request.user_id])].filter((id) => id && id !== req.user.id).forEach((id) => told.push({
        user_id: id, type: 'info', title: 'Request Cancelled', related_request_id: requestId,
        message: `${about} was cancelled by ${own ? by : 'the Transport Office'}: "${reason}".`,
    }));
    await notify(told);
    res.json({ success: true, message: `Request ${request.request_number} is cancelled` });
}));

// The meter as the driver left it cannot be changed by anyone but the Admin, and every change
// keeps the reading it replaced. While the car is out only the opening reading exists.
// The bills of its requests follow the new reading: they always use the meter's distance.
const MAX_METER = 9999999;
router.post('/:id/correct-meter', handle(async (req, res) => {
    if (!isAdmin(req)) return fail(res, 403, 'Only the Admin can correct a meter reading');
    if (!UUID.test(req.params.id)) return fail(res, 404, 'Trip not found');
    const { data: trip, error } = await db.from('trips')
        .select('id, trip_number, status, opening_meter, closing_meter, gps_distance_km').eq('id', req.params.id).maybeSingle();
    if (error) throw error;
    if (!trip) return fail(res, 404, 'Trip not found');
    const finished = trip.status === 'completed';
    if (!finished && trip.status !== 'in_progress') return fail(res, 409, 'This trip has no meter reading to correct');

    const read = (value) => { const n = readNumber(value); return n === null ? null : Math.round(n); };
    const opening = read(req.body?.opening_meter);
    const closing = finished ? read(req.body?.closing_meter) : null;
    const reason = String(req.body?.reason || '').trim().slice(0, 500);
    if (opening === null || opening < 0) return fail(res, 400, 'Please enter the opening meter reading');
    if (finished && closing === null) return fail(res, 400, 'Please enter the closing meter reading');
    if (finished && closing <= opening) return fail(res, 400, `Closing reading must be more than the opening reading (${opening})`);
    if (Math.max(opening, closing || 0) > MAX_METER) return fail(res, 400, 'This meter reading is too large');
    if (!reason) return fail(res, 400, 'Please say why the reading is being corrected');
    const meterKm = finished ? closing - opening : null;
    const bills = finished ? await trips.billChanges(trip.id, meterKm) : [];
    // The same readings are taken again only to finish a correction whose bills were not all saved
    if (opening === trip.opening_meter && closing === trip.closing_meter && !bills.length) return fail(res, 400, 'These are the readings already saved');

    // Logged first, so a reading or a bill can never change without a record of the old one
    const { data: legs, error: legsError } = await db.from('trip_legs').select('request_id').eq('trip_id', trip.id).neq('status', 'cancelled');
    if (legsError) throw legsError;
    const { data: entry, error: logError } = await db.from('audit_logs').insert([{
        // The name is kept in the entry: a user id here would stop that user from being deleted
        action: trips.METER_CORRECTED, entity_type: 'trip', entity_id: trip.id,
        metadata: {
            trip_number: trip.trip_number,
            request_ids: [...new Set(legs.map((l) => l.request_id))],
            by: req.profile.full_name || 'Admin',
            reason,
            from: { opening_meter: trip.opening_meter, closing_meter: trip.closing_meter },
            to: { opening_meter: opening, closing_meter: closing },
            bills: bills.map(({ request, from, to }) => ({ request_id: request.id, from, to })),
        },
    }]).select('id').single();
    if (logError) throw logError;

    let change = db.from('trips').update({
        opening_meter: opening,
        ...(finished ? { closing_meter: closing, meter_km: meterKm, gps_meter_mismatch: meterMismatch(trip.gps_distance_km, meterKm) } : {}),
    }).eq('id', trip.id).eq('status', trip.status).eq('opening_meter', trip.opening_meter);
    if (finished) change = change.eq('closing_meter', trip.closing_meter);
    const { data: saved, error: saveError } = await change.select('id, opening_meter, closing_meter, meter_km').maybeSingle();
    if (saveError || !saved) {
        await db.from('audit_logs').delete().eq('id', entry.id); // nothing was changed after all
        if (saveError) throw saveError;
        return fail(res, 409, 'This trip has just changed. Refresh the page and try again');
    }

    // The bills: once more if a requester confirmed at that very moment
    const changed = new Map(bills.map((b) => [b.request.id, b]));
    for (let tries = 0; finished && tries < 3; tries += 1) {
        // eslint-disable-next-line no-await-in-loop
        const due = await trips.billChanges(trip.id);
        if (!due.length) break;
        for (const { request, from, to } of due) {
            // eslint-disable-next-line no-await-in-loop
            const { error: billError } = await db.from('transport_requests')
                .update({ total_distance: to.km, ...(to.amount != null ? { total_amount: to.amount } : {}), updated_at: new Date().toISOString() })
                .eq('id', request.id).eq('current_status', request.current_status);
            if (billError) throw billError;
            changed.set(request.id, { request, from: changed.get(request.id)?.from || from, to });
        }
    }
    // Amounts are for the Admin only: the requester is told the distance, if that has changed
    const money = (b) => `${b.km} km${b.amount != null ? `, ₹${b.amount}` : ''}`;
    await notify([...changed.values()].filter(({ from, to }) => from.km !== to.km).map(({ request, from, to }) => ({
        user_id: request.user_id,
        title: 'Trip Distance Corrected',
        message: `The Transport Office corrected the car meter for your request ${request.request_number}. The distance of your trip is now ${to.km} km (before: ${from.km} km).`,
        type: 'info',
        related_request_id: request.id,
    })));
    const now = [...changed.values()].map(({ request, to }) => `Request ${request.request_number} is billed ${money(to)}`).join('; ');
    res.json({ success: true, message: `Meter reading of trip ${trip.trip_number} corrected.${now ? ` ${now}.` : ''}`, trip: saved });
}));

// ─── Join a car already going ───────────────────────────────────────────────

// The passengers already on a trip (not taken off), as planner journeys
const tripJourneys = async (tripId) => {
    const { data: legs, error } = await db.from('trip_legs').select('id, request_id, leg, persons')
        .eq('trip_id', tripId).neq('status', 'cancelled');
    if (error) throw error;
    if (!legs.length) return { legs: [], requests: [], journeys: [] };
    const { data: requests, error: rError } = await db.from('transport_requests').select(REQUEST_FIELDS)
        .in('id', [...new Set(legs.map((l) => l.request_id))]);
    if (rError) throw rError;
    const keys = new Set(legs.map((l) => `${l.request_id}:${l.leg}`));
    return { legs, requests, journeys: requests.flatMap((r) => planner.legsOfRequest(r)).filter((j) => keys.has(j.key)) };
};

// "Sector 17, Chandigarh" from a full address: no house, postcode or country
const areaOf = (address) => {
    const parts = String(address || '').split(',').map((p) => p.trim())
        .filter((p) => p && !/^\d{5,6}$/.test(p) && p.toLowerCase() !== 'india');
    return parts.slice(-2).join(', ') || null;
};

const NO_SEAT = 'no seat left';

// Would one more journey fit this planned trip? Re-plans the whole trip with it.
const tryJoin = async (trip, journeys, extra, capacity) => {
    const seats = (Number(capacity) || 1) - 1;
    let plan;
    try {
        plan = await planner.planTrip([...journeys, ...extra]);
    } catch (err) {
        return { ok: false, reason: err.message };
    }
    if (peakSeats(plan) > seats) return { ok: false, reason: NO_SEAT, plan };
    if (!plan.ok) return { ok: false, reason: 'it would make a ride too long or too late', plan };
    return { ok: true, plan, seats_left: seats - peakSeats(plan) };
};

const JOIN_SEARCH_MIN = 90;   // trips starting this close to the person's time are tried
const JOIN_MAX_TRIPS = 8;

/**
 * Planned cars that already go the way of a request waiting for one, at about the same time,
 * so the Admin does not send a second car: { 'request:out': [trip, …] }, the nearest in time
 * first. The new pickup may be anywhere along the way. `fits` says whether the request can
 * simply be added; if not, `problem` is what stands in the way: no seats, or the passenger
 * who would be picked up late, ride much longer or travel too far round. Except for seats,
 * the Admin may add it all the same (`can_add`).
 */
const SAME_WAY_RATIO = 0.1; // extra km up to a tenth of someone's own trip still is the same way
const problemOf = (plan, nameOf) => {
    const late = plan.legs.map((l) => (l.late_minutes >= l.held_minutes
        ? { kind: 'late', minutes: l.late_minutes, who: nameOf(l.key) }
        : { kind: 'longer', minutes: l.held_minutes, who: nameOf(l.key) }))
        .sort((a, b) => b.minutes - a.minutes)[0];
    if (late.minutes > planner.RULES.TIME_WINDOW_MIN) return late;
    const round = plan.legs.filter((l) => !l.within_limit).sort((a, b) => b.extra_km - a.extra_km)[0];
    // Neither: one car could only do them one after the other
    return round ? { kind: 'detour', km: Math.round(round.extra_km), who: nameOf(round.key) } : { kind: 'apart' };
};
const sameRouteTrips = async (open, planned) => {
    const loaded = {};
    const journeysOf = (id) => { loaded[id] = loaded[id] || tripJourneys(id); return loaded[id]; };
    const alone = (plan) => plan.legs.reduce((sum, l) => sum + l.solo_km, 0);
    const compare = async (leg, trip, gap) => {
        const { legs, requests, journeys } = await journeysOf(trip.id);
        if (!journeys.length || journeys.length !== legs.length) return null;
        // Do they go the same way? The shortest drive for all of them, whatever the times
        const all = [...journeys, leg];
        const route = await planner.planTrip(all.map((l) => ({ ...l, at: null })), { shortest: true });
        if (route.total_km >= alone(route) || route.legs.some((l) => l.extra_km > Math.max(l.allowed_extra_km, SAME_WAY_RATIO * l.solo_km))) return null;

        const seats = (Number(trip.vehicle?.capacity) || 1) - 1;
        const fit = await tryJoin(trip, journeys, [leg], trip.vehicle?.capacity);
        if (!fit.plan) return null;
        const together = fit.plan.total_km < alone(fit.plan); // not one after the other
        const fits = fit.ok && together;
        // What that shared drive means for everyone at their own times
        const shared = await planner.planTrip(all, { fixedOrder: route.stops.map(({ key, kind }) => ({ key, kind })) });
        const nameOf = (key) => { const j = all.find((x) => x.key === key); return `${j.requester || 'The passenger'} (${j.request_number})`; };
        const problem = fits ? null : peakSeats(shared) > seats ? { kind: 'seats' } : problemOf(shared, nameOf);
        // Near in time: by its start, or by when it passes this pickup
        if (problem && Math.abs(gap) > JOIN_SEARCH_MIN && !(problem.minutes <= JOIN_SEARCH_MIN)) return null;
        const going = journeys.filter((j) => j.leg === 'out');
        const people = going.length ? going : journeys;
        const canAdd = fits || (problem.kind !== 'seats' && fit.reason !== NO_SEAT && !fit.ok && together);
        const pickup = canAdd ? fit.plan.stops.find((s) => s.key === leg.key && s.kind === 'pickup') : null;
        return {
            trip_id: trip.id, trip_number: trip.trip_number, trip_date: trip.trip_date, start_time: trip.start_time.slice(0, 5),
            gap_minutes: gap,
            vehicle: trip.vehicle && { vehicle_number: trip.vehicle.vehicle_number, vehicle_type: trip.vehicle.vehicle_type },
            driver: trip.driver?.full_name || null,
            seats, seats_taken: people.reduce((sum, j) => sum + j.persons, 0),
            fits,
            can_add: canAdd,
            problem,
            pickup_at: pickup?.planned_at || null,
            keys: journeys.map((j) => j.key),
            passengers: requests.map((r) => ({ request_number: r.request_number, requester: r.user?.full_name || null, share_ok: r.share_ok !== false })),
        };
    };
    const found = {};
    const waiting = planned.filter((t) => t.status === 'planned');
    const outward = open.filter((l) => l.leg === 'out' && l.at);
    if (!waiting.length || !outward.length) return found;
    const { data: stops, error } = await db.from('trip_stops').select('trip_id, planned_at').in('trip_id', waiting.map((t) => t.id));
    if (error) throw error;
    // Minutes from this request to the start of a trip, and to its last stop
    const minutesTo = (time, leg) => Math.round((new Date(time) - leg.at) / 60000);
    const lastStop = (t) => stops.filter((s) => s.trip_id === t.id && s.planned_at).map((s) => s.planned_at).sort((a, b) => new Date(b) - new Date(a))[0];
    await Promise.all(outward.map(async (leg) => {
        const near = waiting
            .map((t) => {
                const gap = minutesTo(`${t.trip_date}T${t.start_time.slice(0, 5)}:00+05:30`, leg);
                return { t, gap, end: lastStop(t) ? minutesTo(lastStop(t), leg) : gap };
            })
            .filter(({ gap, end }) => gap <= JOIN_SEARCH_MIN && (gap >= -JOIN_SEARCH_MIN || end >= 0))
            .sort((a, b) => Math.abs(a.gap) - Math.abs(b.gap))
            .slice(0, JOIN_MAX_TRIPS);
        const hits = (await Promise.all(near.map(({ t, gap }) => compare(leg, t, gap)))).filter(Boolean);
        if (hits.length) found[leg.key] = hits;
    }));
    return found;
};

/**
 * For New Request: planned shared cars this journey could join. Shows no names or
 * pickup points of others; only the trip, its time, seats and the area it goes to.
 */
router.get('/joinable', handle(async (req, res) => {
    const q = req.query || {};
    const date = String(q.date || '');
    const time = String(q.time || '');
    const num = (v) => (v === undefined || v === '' ? NaN : Number(v));
    const from = { lat: num(q.pickup_lat), lng: num(q.pickup_lng), address: null };
    const to = { lat: num(q.dest_lat), lng: num(q.dest_lng), address: null };
    const persons = Math.max(1, Math.min(20, parseInt(q.persons, 10) || 1));
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}/.test(time)) return fail(res, 400, 'Date and time are needed');
    if (![from.lat, from.lng, to.lat, to.lng].every(Number.isFinite)) return fail(res, 400, 'Pickup and destination pins are needed');

    const atTime = new Date(`${date}T${time.slice(0, 5)}:00+05:30`);
    const { data: planned, error } = await db.from('trips')
        .select('id, trip_number, trip_date, start_time, vehicle:vehicles(vehicle_type, capacity)')
        .eq('status', 'planned').eq('trip_date', date);
    if (error) throw error;
    const near = (planned || [])
        .map((t) => ({ ...t, gap: Math.abs(new Date(`${t.trip_date}T${t.start_time.slice(0, 5)}:00+05:30`) - atTime) / 60000 }))
        .filter((t) => t.gap <= JOIN_SEARCH_MIN)
        .sort((a, b) => a.gap - b.gap)
        .slice(0, JOIN_MAX_TRIPS);

    const mine = {
        request_id: 'new', request_number: 'You', key: 'new:out', leg: 'out', persons, share_ok: true, at: atTime, from, to,
    };
    const cars = [];
    for (const t of near) {
        // eslint-disable-next-line no-await-in-loop
        const { legs, journeys } = await tripJourneys(t.id);
        if (!journeys.length || journeys.length !== legs.length) continue;
        // eslint-disable-next-line no-await-in-loop
        const fit = await tryJoin(t, journeys, [mine], t.vehicle?.capacity);
        if (!fit.ok) continue;
        const myInfo = fit.plan.legs.find((l) => l.key === mine.key);
        const myPickup = fit.plan.stops.find((s) => s.key === mine.key && s.kind === 'pickup');
        // Where the car heads: the last outward drop (a car waiting for a return comes back later)
        const drops = [...fit.plan.stops].reverse().filter((s) => s.kind === 'drop' && s.key !== mine.key);
        const lastDrop = drops.find((s) => s.leg === 'out') || drops[0];
        cars.push({
            trip_id: t.id,
            trip_number: t.trip_number,
            start_time: t.start_time.slice(0, 5),
            vehicle_type: t.vehicle?.vehicle_type || null,
            seats_left: fit.seats_left,
            going_to: areaOf(lastDrop?.address),
            your_pickup_at: myPickup?.planned_at || null,
            your_extra_minutes: myInfo?.held_minutes || 0,
            your_extra_km: myInfo?.extra_km || 0,
        });
    }
    res.json({ success: true, cars });
}));

// For the request page: the car this request asked to join, if any (own requests, or the office)
router.get('/join-wish/:requestId', handle(async (req, res) => {
    const requestId = String(req.params.requestId || '');
    if (!UUID.test(requestId)) return fail(res, 400, 'Unknown request');
    const { data: request, error } = await db.from('transport_requests').select('id, user_id, join_trip_id').eq('id', requestId).maybeSingle();
    if (error) throw error;
    if (!request || (request.user_id !== req.user.id && !isOffice(req))) return fail(res, 404, 'Request not found');
    if (!request.join_trip_id) return res.json({ success: true, wish: null });
    const { data: trip } = await db.from('trips').select('trip_number, trip_date, start_time, status').eq('id', request.join_trip_id).maybeSingle();
    if (!trip) return res.json({ success: true, wish: null });
    res.json({
        success: true,
        wish: { trip_number: trip.trip_number, trip_date: trip.trip_date, start_time: trip.start_time?.slice(0, 5), still_open: trip.status === 'planned' },
    });
}));

// Clears join wishes for a trip that can no longer be joined, telling each requester
const dropJoinWishes = async (tripId, tripNumber, why) => {
    const { data: wishes } = await db.from('transport_requests').update({ join_trip_id: null })
        .eq('join_trip_id', tripId).select('id, request_number, user_id');
    await notify((wishes || []).map((r) => ({
        user_id: r.user_id,
        title: 'Shared Car Not Available',
        message: `The car you asked to join (trip ${tripNumber}) ${why}. Your request ${r.request_number} will be given a vehicle as usual.`,
        type: 'info',
        related_request_id: r.id,
    })));
};

router.post('/:id/add-request', handle(async (req, res) => {
    if (!isAdmin(req)) return fail(res, 403, 'Admins only');
    const requestId = String(req.body?.request_id || '');
    if (!UUID.test(requestId)) return fail(res, 400, 'Unknown request');
    const trip = await trips.loadTrip(req.params.id);
    if (!trip) return fail(res, 404, 'Trip not found');
    if (trip.status !== 'planned') {
        await dropJoinWishes(trip.id, trip.trip_number, trip.status === 'cancelled' ? 'was cancelled' : 'has already left');
        return fail(res, 409, `Trip ${trip.trip_number} has ${trip.status === 'cancelled' ? 'been cancelled' : 'already started'}; assign this request as usual`);
    }
    const { legs: picked, requests } = await pickLegs([`${requestId}:out`]);
    const request = requests[requestId];

    const { legs: onTrip, requests: tripRequests, journeys } = await tripJourneys(trip.id);
    if (journeys.length !== onTrip.length) return fail(res, 409, `Trip ${trip.trip_number}: a passenger has no map pins, so it cannot be re-planned`);
    const { data: vehicle } = await db.from('vehicles').select('id, vehicle_number, capacity').eq('id', trip.vehicle_id).maybeSingle();
    const fit = await tryJoin(trip, journeys, picked, vehicle?.capacity);
    // `anyway`: the Admin has seen who waits or travels longer. Without seats it cannot be done
    if (!fit.ok && !(req.body?.anyway === true && fit.plan && fit.reason !== NO_SEAT)) {
        // Only someone who asked for this car is told that they did not get it
        if (request.join_trip_id) {
            await db.from('transport_requests').update({ join_trip_id: null }).eq('id', requestId);
            await notify([{
                user_id: request.user_id,
                title: 'Shared Car Not Available',
                message: `Request ${request.request_number} could not join trip ${trip.trip_number} (${fit.reason}). It will be given a vehicle as usual.`,
                type: 'info',
                related_request_id: requestId,
            }]);
        }
        return fail(res, 409, `Does not fit trip ${trip.trip_number}: ${fit.reason}. The request now waits for a vehicle as usual.`);
    }
    const { plan } = fit;
    // One more stop can make the trip run into the next one of this car or driver
    const taken = await bookings.busyDuring(bookings.windowOf(plan.stops), { exceptTrip: trip.id, onlyBooked: true });
    const clash = (taken.vehicles[trip.vehicle_id] && `its car is ${taken.vehicles[trip.vehicle_id]}`)
        || (taken.drivers[trip.driver_id] && `its driver is ${taken.drivers[trip.driver_id]}`);
    if (clash) return fail(res, 409, `Trip ${trip.trip_number} would take too long with one more stop: ${clash}. Assign a vehicle to this request instead.`);

    // Old stops, to put back if saving the new order fails
    const { data: oldStops } = await db.from('trip_stops').select('trip_id, leg_id, kind, seq, address, lat, lng, planned_at').eq('trip_id', trip.id);
    const oldPickup = Object.fromEntries((oldStops || []).filter((s) => s.kind === 'pickup').map((s) => [s.leg_id, s.planned_at]));
    const newInfo = plan.legs.find((l) => l.key === picked[0].key);
    const { data: newLeg, error: legError } = await db.from('trip_legs').insert([{
        trip_id: trip.id, request_id: requestId, leg: 'out', persons: newInfo.persons, solo_km: newInfo.solo_km,
    }]).select('id, request_id, leg').single();
    if (legError) {
        if (legError.code === '23505') return fail(res, 409, `Request ${request.request_number} is already on a trip`);
        throw legError;
    }
    const legId = Object.fromEntries([...onTrip, newLeg].map((l) => [`${l.request_id}:${l.leg}`, l.id]));
    try {
        const { error: delError } = await db.from('trip_stops').delete().eq('trip_id', trip.id);
        if (delError) throw delError;
        const { error: stopError } = await db.from('trip_stops').insert(plan.stops.map((s) => ({
            trip_id: trip.id, leg_id: legId[s.key], kind: s.kind, seq: s.seq, address: s.address, lat: s.lat, lng: s.lng, planned_at: s.planned_at,
        })));
        if (stopError) throw stopError;
    } catch (err) {
        await db.from('trip_stops').delete().eq('trip_id', trip.id);
        if (oldStops?.length) await db.from('trip_stops').insert(oldStops);
        await db.from('trip_legs').delete().eq('id', newLeg.id);
        throw err;
    }
    // Solo km of the others stay; their order and times may change
    const first = ist(plan.stops[0].planned_at);
    const now = new Date().toISOString();
    await db.from('trips').update({ start_time: first.time, updated_at: now }).eq('id', trip.id);
    await db.from('transport_requests').update({
        current_status: 'vehicle_assigned', vehicle_id: trip.vehicle_id, driver_id: trip.driver_id,
        driver_name: trip.driver?.full_name || null, driver_contact: trip.driver?.phone || null,
        trip_type: tripType(req.body?.trip_type), join_trip_id: null, updated_at: now,
    }).eq('id', requestId).in('current_status', NEEDS_CAR);
    await db.from('approvals').insert([{
        request_id: requestId, approver_id: req.user.id, approver_role: 'admin', action: 'vehicle_assigned',
        comment: `Joined trip ${trip.trip_number} (shared): ${vehicle?.vehicle_number || ''}, driver ${trip.driver?.full_name || ''}`,
    }]);

    const pickupAt = Object.fromEntries(plan.stops.filter((s) => s.kind === 'pickup').map((s) => [legId[s.key], s.planned_at]));
    const byRequest = Object.fromEntries(tripRequests.map((r) => [r.id, r]));
    const moved = onTrip.filter((l) => oldPickup[l.id] && Math.abs(new Date(pickupAt[l.id]) - new Date(oldPickup[l.id])) >= 5 * 60000);
    const others = plan.legs.filter((l) => l.leg === 'out' && l.request_id !== requestId).reduce((s, l) => s + l.persons, 0);
    await notify([
        {
            user_id: request.user_id,
            title: 'Vehicle Assigned',
            message: `Your request ${request.request_number} joins trip ${trip.trip_number}: ${vehicle?.vehicle_number || ''}, driver ${trip.driver?.full_name || ''} (${trip.driver?.phone || ''}). Pickup around ${when(pickupAt[newLeg.id])}. You share the vehicle with ${others} other ${others === 1 ? 'person' : 'people'}. Give the driver your OTP when you get in.`,
            type: 'info',
            related_request_id: requestId,
        },
        ...moved.filter((l) => byRequest[l.request_id]).map((l) => ({
            user_id: byRequest[l.request_id].user_id,
            title: 'Pickup Time Changed',
            message: `One more passenger joined trip ${trip.trip_number}. Your new ${l.leg === 'return' ? 'return ' : ''}pickup time for request ${byRequest[l.request_id].request_number} is around ${when(pickupAt[l.id])}.`,
            type: 'info',
            related_request_id: l.request_id,
        })),
        ...(trip.driver?.user_id ? [{
            user_id: trip.driver.user_id,
            title: 'Passenger Added',
            message: `Trip ${trip.trip_number}: one more passenger, now ${plan.stops.length} stops, first pickup ${when(plan.stops[0].planned_at)}. Open My Trips for the new stop list.`,
            type: 'info',
        }] : []),
    ]);
    realtime.emitStops(trip.id, [...onTrip.map((l) => l.request_id), requestId]);
    res.json({ success: true, message: `Request ${request.request_number} added to trip ${trip.trip_number}`, moved: moved.length });
}));

// ─── Driver ─────────────────────────────────────────────────────────────────

const driverView = (trip) => ({
    ...trip,
    legs: trip.legs.filter((l) => l.status !== 'cancelled').map((l) => ({
        id: l.id, request_id: l.request_id, leg: l.leg, persons: l.persons, status: l.status, picked_up_at: l.picked_up_at, dropped_at: l.dropped_at,
        request_number: l.request?.request_number, place_of_visit: l.request?.place_of_visit, purpose: l.request?.purpose,
        requester: l.request?.user?.full_name, phone: l.request?.user?.phone,
    })),
    stops: trip.stops.filter((s) => trip.legs.some((l) => l.id === s.leg_id && l.status !== 'cancelled')),
});

// The trip, if the caller is its driver and it is in one of `statuses`
const myTrip = async (req, res, statuses) => {
    if (!UUID.test(req.params.id)) { fail(res, 404, 'Trip not found'); return null; }
    const [trip, me] = await Promise.all([trips.loadTrip(req.params.id), trips.myDriver(req.user.id)]);
    if (!trip) { fail(res, 404, 'Trip not found'); return null; }
    if (!me || trip.driver_id !== me.id) { fail(res, 403, 'This trip is not assigned to you'); return null; }
    if (!statuses.includes(trip.status)) {
        fail(res, 409, { planned: 'Start the trip first', in_progress: 'This trip has already started' }[trip.status] || 'This trip is over');
        return null;
    }
    return trip;
};

const requestIdsOf = (trip) => [...new Set(trip.legs.filter((l) => l.status !== 'cancelled').map((l) => l.request_id))];

router.get('/mine', handle(async (req, res) => {
    const me = await trips.myDriver(req.user.id);
    if (!me) return fail(res, 403, 'Only drivers have trips');
    const { data, error } = await db.from('trips').select('id').eq('driver_id', me.id)
        .or(`status.in.(planned,in_progress),and(status.eq.completed,ended_at.gte.${new Date(Date.now() - 7 * 86400000).toISOString()})`)
        .order('trip_date').order('start_time');
    if (error) throw error;
    const [loaded, { data: expenses }, { data: cancelled }] = await Promise.all([
        Promise.all(data.map((t) => trips.loadTrip(t.id))),
        data.length ? db.from('trip_expenses').select('*').in('trip_id', data.map((t) => t.id)).order('created_at') : { data: [] },
        // Cancelled by the office in the last month: only to show that they are off
        db.from('trips').select('id, trip_number, trip_date, start_time, vehicle:vehicles(vehicle_number)')
            .eq('driver_id', me.id).eq('status', 'cancelled').gte('updated_at', new Date(Date.now() - 30 * 86400000).toISOString()),
    ]);
    res.json({
        success: true,
        cancelled: cancelled || [],
        trips: loaded.filter(Boolean).map((t) => ({ ...driverView(t), expenses: (expenses || []).filter((e) => e.trip_id === t.id) })),
    });
}));

router.post('/:id/start', upload.single('photo'), handle(async (req, res) => {
    const trip = await myTrip(req, res, ['planned']);
    if (!trip) return;
    const opening = readNumber(req.body?.opening_meter);
    if (opening === null || opening < 0) return fail(res, 400, 'Please enter the opening meter reading');
    if (!requirePhoto(res, req.file, 'opening meter')) return;
    if (!trip.legs.some((l) => l.status === 'planned')) return fail(res, 409, 'Nobody is left on this trip. Ask the Transport Office.');
    const out = await bookings.stillOut(trip.vehicle_id, trip.driver_id);
    if (out) return fail(res, 409, out);

    const photo = await uploadFile(req.file, 'trip-meters');
    const now = new Date().toISOString();
    const { data, error } = await db.from('trips').update({
        status: 'in_progress', opening_meter: Math.round(opening), opening_meter_photo: photo.url, started_at: now,
    }).eq('id', trip.id).eq('status', 'planned').select('*').maybeSingle();
    if (error) throw error;
    if (!data) return fail(res, 409, 'This trip has already started');
    await bookings.setOut(trip.vehicle_id, trip.driver_id);

    const ids = requestIdsOf(trip);
    realtime.emitSharedState(trip.id, ids, 'on_the_way', 'in_progress');
    await dropJoinWishes(trip.id, trip.trip_number, 'has already left');
    await notify(trips.oneLegPerRequest(trip.legs.filter((l) => l.status === 'planned')).map((l) => ({
        user_id: l.request.user_id,
        title: 'Your Driver Has Set Off',
        message: `Trip ${trip.trip_number} has started. Open request ${l.request.request_number} to see when the car reaches you.`,
        type: 'info',
        related_request_id: l.request_id,
    })));
    res.json({ success: true, message: 'Trip started', trip: data });
}));

// A stop of this trip whose passenger is still on it
const stopOf = (trip, stopId, kind) => {
    const stop = trip.stops.find((s) => s.id === stopId);
    if (!stop || stop.kind !== kind) return {};
    const leg = trip.legs.find((l) => l.id === stop.leg_id);
    return { stop, leg };
};

router.post('/:id/stops/:stopId/pickup', handle(async (req, res) => {
    const trip = await myTrip(req, res, ['in_progress']);
    if (!trip) return;
    const { stop, leg } = stopOf(trip, req.params.stopId, 'pickup');
    if (!stop || !leg) return fail(res, 404, 'Stop not found');
    if (leg.status !== 'planned') return fail(res, 409, 'This passenger has already been picked up or marked absent');
    if (!(await checkOtp(res, { id: leg.request_id }, req.body?.otp))) return;

    const now = new Date().toISOString();
    const { data: done } = await db.from('trip_legs').update({ status: 'aboard', picked_up_at: now })
        .eq('id', leg.id).eq('status', 'planned').select('id').maybeSingle();
    if (!done) return fail(res, 409, 'This passenger has already been picked up');
    await db.from('trip_stops').update({ done_at: now }).eq('id', stop.id);
    await db.from('transport_requests').update({ current_status: 'in_progress', trip_started_at: now, updated_at: now })
        .eq('id', leg.request_id).eq('current_status', 'vehicle_assigned');
    if (leg.leg === 'return') {
        // The return's driver may differ from the outward one
        await db.from('transport_requests').update({
            vehicle_id: trip.vehicle_id, driver_id: trip.driver_id, driver_name: trip.driver?.full_name, driver_contact: trip.driver?.phone,
        }).eq('id', leg.request_id);
    }
    await notify([{
        user_id: leg.request.user_id,
        title: leg.leg === 'return' ? 'Return Journey Started' : 'Your Trip Has Started',
        message: `You have been picked up (request ${leg.request.request_number}, trip ${trip.trip_number}).`,
        type: 'info',
        related_request_id: leg.request_id,
    }]);
    realtime.emitStops(trip.id, requestIdsOf(trip));
    realtime.emitTripState(leg.request_id, 'on_trip', 'in_progress');
    res.json({ success: true, message: 'Picked up' });
}));

router.post('/:id/stops/:stopId/no-show', handle(async (req, res) => {
    const trip = await myTrip(req, res, ['in_progress']);
    if (!trip) return;
    const { stop, leg } = stopOf(trip, req.params.stopId, 'pickup');
    if (!stop || !leg) return fail(res, 404, 'Stop not found');
    if (leg.status !== 'planned') return fail(res, 409, 'This passenger has already been picked up or marked absent');

    const now = new Date().toISOString();
    await db.from('trip_legs').update({ status: 'no_show' }).eq('id', leg.id).eq('status', 'planned');
    await db.from('trip_stops').update({ done_at: now }).eq('leg_id', leg.id);
    const note = String(req.body?.note || '').trim().slice(0, 300);
    const admins = await adminIds();
    if (leg.leg === 'out') {
        // Never travelled: the request is cancelled (its return too)
        await db.from('transport_requests').update({
            current_status: 'cancelled', driver_remarks: `Passenger was absent at the pickup point${note ? `: ${note}` : ''}`, updated_at: now,
        }).eq('id', leg.request_id).in('current_status', ON_THE_WAY);
    }
    await notify([
        {
            user_id: leg.request.user_id,
            title: 'Passenger Marked Absent',
            message: `The driver of trip ${trip.trip_number} did not find the passenger at the ${leg.leg === 'return' ? 'return ' : ''}pickup for request ${leg.request.request_number} and marked them absent${leg.leg === 'out' ? ', so the request was cancelled' : ''}. Contact the Transport Office if this is wrong.`,
            type: 'info',
            related_request_id: leg.request_id,
        },
        ...admins.map((id) => ({
            user_id: id,
            title: 'Passenger Absent',
            message: `The passenger of request ${leg.request.request_number} was absent at the ${leg.leg === 'return' ? 'return ' : ''}pickup on trip ${trip.trip_number}${leg.leg === 'out' ? ', so the request was cancelled' : ''}.${note ? ` Driver's note: "${note}"` : ''}`,
            type: 'info',
            related_request_id: leg.request_id,
        })),
    ]);
    realtime.emitStops(trip.id, requestIdsOf(trip));
    res.json({ success: true, message: 'Marked absent' });
}));

router.post('/:id/stops/:stopId/drop', handle(async (req, res) => {
    const trip = await myTrip(req, res, ['in_progress']);
    if (!trip) return;
    const { stop, leg } = stopOf(trip, req.params.stopId, 'drop');
    if (!stop || !leg) return fail(res, 404, 'Stop not found');
    if (leg.status !== 'aboard') return fail(res, 409, 'Pick this passenger up first');
    const now = new Date().toISOString();
    await db.from('trip_legs').update({ status: 'dropped', dropped_at: now }).eq('id', leg.id).eq('status', 'aboard');
    await db.from('trip_stops').update({ done_at: now }).eq('id', stop.id);
    realtime.emitStops(trip.id, requestIdsOf(trip));
    res.json({ success: true, message: 'Dropped' });
}));

router.post('/:id/expense', upload.single('receipt'), handle(async (req, res) => {
    const trip = await myTrip(req, res, ['in_progress']);
    if (!trip) return;
    const { kind } = req.body || {};
    if (!['fuel', 'parking', 'toll', 'other'].includes(kind)) return fail(res, 400, 'Choose fuel, parking, toll or other');
    const note = String(req.body.note || '').trim().slice(0, 500) || null;
    const row = { trip_id: trip.id, kind, note, created_by: req.user.id };
    if (kind === 'fuel') {
        const litres = readNumber(req.body.litres);
        const rate = readNumber(req.body.rate_per_litre);
        if (!litres || litres <= 0) return fail(res, 400, 'Please enter the litres of fuel');
        if (!rate || rate <= 0) return fail(res, 400, 'Please enter the fuel rate per litre');
        Object.assign(row, { litres, rate_per_litre: rate, amount: Math.round(litres * rate * 100) / 100 });
    } else {
        const amount = readNumber(req.body.amount);
        if (!amount || amount <= 0) return fail(res, 400, 'Please enter the amount paid');
        if (kind === 'other' && !note) return fail(res, 400, 'Please say what the charge was for');
        row.amount = Math.round(amount * 100) / 100;
    }
    if (!req.file) return fail(res, 400, kind === 'fuel' ? 'Please upload the fuel receipt or a photo of the fuel meter' : 'Please upload the receipt');
    row.receipt_url = (await uploadFile(req.file, 'trip-receipts')).url;
    const { data, error } = await db.from('trip_expenses').insert([row]).select('*').single();
    if (error) throw error;
    res.json({ success: true, message: 'Saved', expense: data });
}));

router.delete('/expense/:expenseId', handle(async (req, res) => {
    const { data: expense } = await db.from('trip_expenses').select('id, trip_id').eq('id', req.params.expenseId).maybeSingle();
    if (!expense?.trip_id) return fail(res, 404, 'Entry not found');
    req.params.id = expense.trip_id;
    const trip = await myTrip(req, res, ['in_progress']);
    if (!trip) return;
    const { error } = await db.from('trip_expenses').delete().eq('id', expense.id);
    if (error) throw error;
    res.json({ success: true, message: 'Removed' });
}));

router.post('/:id/finish', upload.single('photo'), handle(async (req, res) => {
    const trip = await myTrip(req, res, ['in_progress']);
    if (!trip) return;
    const live = trip.legs.filter((l) => l.status !== 'cancelled');
    const pending = live.filter((l) => ['planned', 'aboard'].includes(l.status));
    if (pending.length) {
        return fail(res, 409, `Finish every stop first: ${pending.map((l) => `request ${l.request.request_number} ${l.status === 'aboard' ? 'drop' : 'pickup'}`).join(', ')}`);
    }
    const closing = readNumber(req.body?.closing_meter);
    if (closing === null) return fail(res, 400, 'Please enter the closing meter reading');
    if (closing <= Number(trip.opening_meter)) return fail(res, 400, `Closing reading must be more than the opening reading (${trip.opening_meter})`);
    if (!requirePhoto(res, req.file, 'closing meter')) return;

    const photo = await uploadFile(req.file, 'trip-meters');
    const now = new Date().toISOString();
    const meterKm = Math.round(closing - Number(trip.opening_meter));

    let points = [];
    try {
        points = await store.loadPoints(trip.id, { by: 'trip_id', from: trip.started_at || undefined });
    } catch (err) {
        logger.error('Loading trip GPS failed:', err.message || err);
    }
    const gps = points.length > 1 ? summarise(points) : null;

    const { data, error } = await db.from('trips').update({
        status: 'completed', closing_meter: Math.round(closing), closing_meter_photo: photo.url, ended_at: now,
        meter_km: meterKm,
        gps_distance_km: gps ? gps.distanceKm : null, gps_points: points.length,
        gps_gap_minutes: gps ? gps.gapMinutes : null, gps_meter_mismatch: gps ? meterMismatch(gps.distanceKm, meterKm) : null,
        driver_remarks: String(req.body?.remarks || '').trim().slice(0, 1000) || null,
    }).eq('id', trip.id).eq('status', 'in_progress').select('*').maybeSingle();
    if (error) throw error;
    if (!data) return fail(res, 409, 'This trip has already been finished');

    const ids = requestIdsOf(trip);
    const closed = await trips.closeFinishedRequests(ids);
    await trips.freeIfIdle(trip.vehicle_id, trip.driver_id);
    realtime.emitSharedState(trip.id, ids, 'ended', 'completed');
    closed.forEach((id) => realtime.emitTripState(id, 'ended', 'travel_completed'));
    res.json({
        success: true,
        message: `Trip ${trip.trip_number} finished. ${closed.length} request${closed.length === 1 ? '' : 's'} sent to the requester${closed.length === 1 ? '' : 's'} to confirm.`,
        trip: data,
    });
}));

// ─── Requester ──────────────────────────────────────────────────────────────

const REPEAT_MIN = 10; // the same message is not sent to the driver again within this time
const TAP = { out: 'pickup_status', return: 'return_status' }; // audit action of each pickup's taps

// The requester's journeys, and the pickup they are waiting for: the first one until they
// are picked up, then the return. A one-way request may have its car without a trip.
const nextPickup = async (request) => {
    const { data, error } = await db.from('trip_legs').select('leg, status, trip_id, trip:trips(id, trip_number, status, driver:drivers(user_id))')
        .eq('request_id', request.id).neq('status', 'cancelled');
    if (error) throw error;
    const of = (leg) => (data || []).find((l) => l.leg === leg);
    const waiting = (l) => l?.status === 'planned' && ['planned', 'in_progress'].includes(l.trip?.status);
    const out = of('out');
    const ret = of('return');
    const single = !out && request.current_status === 'vehicle_assigned';
    return {
        next: waiting(out) || single ? 'out' : waiting(ret) ? 'return' : null,
        out, ret,
        trips: { out: out?.trip_id || null, return: ret?.trip_id || null },
    };
};

// Keeps each tap of Ready or Running late, for the requester's history. Saved against the
// request only: a user id here would stop the Admin from deleting that user.
const saveTap = (requestId, leg, tripId, status, minutes) => db.from('audit_logs').insert([{
    action: TAP[leg], entity_type: 'transport_request', entity_id: requestId,
    metadata: { status, minutes: status === 'late' ? minutes : null, trip_id: tripId },
}]);

// What the driver of each pickup has been told, newest first. The same message tapped
// again in a row is one line with a count. A journey moved to another car starts afresh.
const tapHistory = async (requestId, tripOf) => {
    const { data, error } = await db.from('audit_logs').select('action, metadata, created_at')
        .in('action', Object.values(TAP)).eq('entity_id', requestId)
        .order('created_at', { ascending: false }).limit(100);
    if (error) throw error;
    const lines = [];
    (data || []).forEach(({ action, metadata: m, created_at: at }) => {
        const leg = action === TAP.out ? 'out' : 'return';
        if (!m || (m.trip_id || null) !== tripOf[leg]) return;
        const newer = lines[lines.length - 1];
        if (newer && newer.leg === leg && newer.status === m.status && newer.minutes === m.minutes) newer.count += 1;
        else lines.push({ leg, status: m.status, minutes: m.minutes, count: 1, at });
    });
    return lines;
};

// return-status is the older address, still used by pages opened before an update
router.get(['/pickup-status/:requestId', '/return-status/:requestId'], handle(async (req, res) => {
    const { requestId } = req.params;
    if (!UUID.test(requestId)) return fail(res, 404, 'Request not found');
    const { data: request } = await db.from('transport_requests').select('id, user_id, current_status').eq('id', requestId).maybeSingle();
    if (!request || request.user_id !== req.user.id) return fail(res, 404, 'Request not found');
    const { trips: tripOf } = await nextPickup(request);
    res.json({ success: true, history: await tapHistory(requestId, tripOf) });
}));

router.post(['/pickup-status', '/return-status'], handle(async (req, res) => {
    const { request_id: requestId, status, leg = 'return' } = req.body || {};
    const minutes = Math.round(Number(req.body?.minutes) || 0);
    if (!UUID.test(String(requestId || ''))) return fail(res, 400, 'request_id required');
    if (!['ready', 'late'].includes(status)) return fail(res, 400, 'Say ready or running late');
    if (!['out', 'return'].includes(leg)) return fail(res, 400, 'Say which pickup');
    if (status === 'late' && (minutes < 5 || minutes > 600)) return fail(res, 400, 'Say how many minutes late (5 to 600)');

    const { data: request } = await db.from('transport_requests').select('id, request_number, user_id, driver_id, current_status').eq('id', requestId).maybeSingle();
    if (!request || request.user_id !== req.user.id) return fail(res, 404, 'Request not found');
    const { next, out, ret, trips: tripOf } = await nextPickup(request);
    // A page left open can still show a pickup that is over: never pass it on as the other one
    if (next !== leg) {
        if (leg === 'return' && next === 'out') return fail(res, 409, 'Your first pickup comes before the return. Refresh this page');
        const over = leg === 'return' ? !!ret : !!out || !NEEDS_CAR.includes(request.current_status);
        return fail(res, 409, over ? 'This pickup is already over. Refresh this page' : `Your ${leg === 'out' ? 'pickup' : 'return'} has no car arranged yet`);
    }

    const trip = (leg === 'out' ? out : ret)?.trip || null;
    let driverUser = trip?.driver?.user_id;
    if (!trip && request.driver_id) {
        const { data: driver } = await db.from('drivers').select('user_id').eq('id', request.driver_id).maybeSingle();
        driverUser = driver?.user_id;
    }
    if (!driverUser) return fail(res, 409, 'This driver does not use the app. Please call them');

    const where = leg === 'out' ? 'pickup' : 'return pickup';
    // Tapped early, or the drop was not marked: the driver must not come for the return yet
    const early = leg === 'return' && out?.status === 'aboard';
    const text = status === 'ready'
        ? `Request ${request.request_number} is ready for the ${where}.${early ? ' Their outward journey is not marked as finished yet.' : ''}`
        : `Request ${request.request_number} will be about ${minutes} minutes late for the ${where}.`;
    // Saved before anything is sent; a problem here must not stop the driver being told
    let history;
    try {
        const { error } = await saveTap(requestId, leg, tripOf[leg], status, minutes);
        if (error) throw error;
        history = await tapHistory(requestId, tripOf);
    } catch (err) {
        logger.error('Saving a pickup message failed:', err.message || err);
    }

    const prefix = trip ? `Trip ${trip.trip_number}: ` : '';
    const message = `${prefix}${text}`;
    // Tapped again with nothing new to say: the driver has this message already
    const { data: last } = await db.from('notifications').select('message')
        .eq('user_id', driverUser).in('title', ['Passenger Ready', 'Passenger Running Late'])
        .like('message', `${prefix}Request ${request.request_number} %`)
        .gte('created_at', new Date(Date.now() - REPEAT_MIN * 60000).toISOString())
        .order('created_at', { ascending: false }).limit(1).maybeSingle();
    if (last?.message === message) {
        return res.json({ success: true, message: 'The driver has already been told', admin_alerted: false, history });
    }
    const rows = [{ user_id: driverUser, title: status === 'ready' ? 'Passenger Ready' : 'Passenger Running Late', message, type: 'info' }];

    // Late on a shared car: the office may want to split it
    let alertAdmin = false;
    if (trip && status === 'late' && minutes > planner.RULES.TIME_WINDOW_MIN) {
        const { count: others } = await db.from('trip_legs').select('id', { count: 'exact', head: true })
            .eq('trip_id', trip.id).neq('request_id', requestId).in('status', ['planned', 'aboard']);
        alertAdmin = others > 0;
        if (alertAdmin) {
            (await adminIds()).forEach((id) => rows.push({
                user_id: id, title: leg === 'out' ? 'Shared Trip Running Late' : 'Shared Return Running Late', type: 'info', related_request_id: requestId,
                message: `${text} ${others} other passenger journey${others === 1 ? '' : 's'} on trip ${trip.trip_number} may be held up. Open Vehicle Assignment to take them off and arrange separately if needed.`,
            }));
        }
    }
    await notify(rows);
    res.json({ success: true, message: status === 'ready' ? 'The driver has been told you are ready' : `The driver has been told you will be ${minutes} min late`, admin_alerted: alertAdmin, history });
}));

// ─── Anyone on the trip ─────────────────────────────────────────────────────

router.get('/:id', handle(async (req, res) => {
    if (!UUID.test(req.params.id)) return fail(res, 404, 'Trip not found');
    const office = isOffice(req);
    const [trip, me, { data: expenses }] = await Promise.all([
        trips.loadTrip(req.params.id),
        office ? null : trips.myDriver(req.user.id),
        office ? db.from('trip_expenses').select('*').eq('trip_id', req.params.id).order('created_at') : { data: null },
    ]);
    if (!trip) return fail(res, 404, 'Trip not found');
    if (office) {
        return res.json({ success: true, trip: { ...driverView(trip), all_legs: trip.legs, expenses: expenses || [] } });
    }
    if (me && me.id === trip.driver_id) return res.json({ success: true, trip: driverView(trip) });

    // A passenger: their own journeys and stops, and how many others share the car
    const mine = trip.legs.filter((l) => l.request?.user_id === req.user.id && l.status !== 'cancelled');
    if (!mine.length) return fail(res, 403, 'You cannot see this trip');
    const mineIds = new Set(mine.map((l) => l.id));
    // Others in the car: not cancelled, and not someone who never turned up
    const others = trip.legs.filter((l) => !mineIds.has(l.id) && !['cancelled', 'no_show'].includes(l.status) && l.request?.user_id !== req.user.id);
    res.json({
        success: true,
        trip: {
            id: trip.id, trip_number: trip.trip_number, status: trip.status, trip_date: trip.trip_date, start_time: trip.start_time,
            started_at: trip.started_at, ended_at: trip.ended_at,
            vehicle: trip.vehicle && { vehicle_number: trip.vehicle.vehicle_number, vehicle_type: trip.vehicle.vehicle_type },
            driver: trip.driver && { full_name: trip.driver.full_name, phone: trip.driver.phone },
            legs: mine.map((l) => ({ id: l.id, leg: l.leg, persons: l.persons, status: l.status, solo_km: l.solo_km, picked_up_at: l.picked_up_at, dropped_at: l.dropped_at })),
            stops: trip.stops.filter((s) => mineIds.has(s.leg_id)),
            shared_with: others.reduce((s, l) => s + l.persons, 0),
        },
    });
}));

module.exports = router;
module.exports.removeLeg = removeLeg;
