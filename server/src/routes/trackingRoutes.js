/**
 * Live trip tracking API (all signed in):
 *   POST   /tracking/points          driver's phone uploads GPS points (batched)
 *   GET    /tracking/my-schedule     driver: upcoming trips and when to share location
 *   POST   /tracking/phone-key       driver's app: its own key for the two calls above
 *   GET    /tracking/trips/:id       a trip's route, live state and GPS summary
 *   GET    /tracking/fleet           Admin: every active trip with its last position
 *   DELETE /tracking/history?before= Admin: delete GPS points older than a date
 */
const express = require('express');
const router = express.Router();
const { supabaseAdmin } = require('../config/database');
const {
    TRACKING, trackingWindow, pointsCountFrom, isTrackingOpen, giveWayToNextTrip, liveState, cleanPoint, tripClock, meterMismatch,
} = require('../services/trackingService');
const { isTripHead } = require('../utils/tripHelpers');
const { requestsInTrips, loadTrip, meterCorrections } = require('../services/tripService');
const { matrix } = require('../services/tripPlanner');
const store = require('../services/trackingStore');
const realtime = require('../realtime/socket');
const { makePhoneKey } = require('../services/phoneKey');

const fail = (res, status, message, extra = {}) => res.status(status).json({ success: false, message, ...extra });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const TRIP_FIELDS = 'id, request_number, user_id, head_id, custom_head_email, driver_id, vehicle_id, current_status, date_of_visit, time_of_visit, '
    + 'place_of_visit, trip_started_at, opening_meter, closing_meter, total_distance, '
    + 'pickup_address, pickup_lat, pickup_lng, destination_address, destination_lat, destination_lng, '
    + 'gps_distance_km, gps_points, gps_gap_minutes';

const myDriverRecord = async (userId) => {
    const { data } = await supabaseAdmin.from('drivers').select('id, full_name').eq('user_id', userId).maybeSingle();
    return data;
};

const windowInfo = (trip) => {
    const w = trackingWindow(trip);
    return {
        opens_at: w ? w.opensAt.toISOString() : null,
        start_by: w ? w.startBy.toISOString() : null,
        tracking_open: isTrackingOpen(trip),
    };
};

// Points of a shared trip: stored under the trip, sent to every passenger's map
const saveSharedPoints = async (req, res, tripId, points) => {
    if (typeof tripId !== 'string' || !UUID.test(tripId)) return fail(res, 400, 'trip_id required');
    const [driver, { data: trip }] = await Promise.all([
        myDriverRecord(req.user.id),
        supabaseAdmin.from('trips').select('id, driver_id, status, trip_date, start_time, started_at').eq('id', tripId).maybeSingle(),
    ]);
    if (!trip) return fail(res, 404, 'Trip not found');
    if (!driver || trip.driver_id !== driver.id) return fail(res, 403, 'This trip is not assigned to you');
    const clock = tripClock(trip);
    const now = new Date();
    if (!isTrackingOpen(clock, now)) {
        return fail(res, 409, 'Location sharing is not open for this trip', { tracking: false, ...windowInfo(clock) });
    }
    const opensAt = pointsCountFrom(clock);
    const clean = points.map((p) => cleanPoint(p, now)).filter((p) => p && (!opensAt || new Date(p.recorded_at) >= opensAt));
    const unique = [...new Map(clean.map((p) => [p.recorded_at, p])).values()].sort((a, b) => a.recorded_at.localeCompare(b.recorded_at));
    const saved = await store.savePoints(trip.id, driver.id, unique, 'trip_id');
    const newest = unique[unique.length - 1];
    const state = liveState(clock, newest?.recorded_at, now);
    if (newest) {
        const { data: legs } = await supabaseAdmin.from('trip_legs').select('request_id').eq('trip_id', trip.id).in('status', ['planned', 'aboard']);
        realtime.emitSharedLocation(trip.id, [...new Set((legs || []).map((l) => l.request_id))], newest, state);
    }
    res.json({ success: true, accepted: saved, dropped: points.length - unique.length, tracking: true, state });
};

/**
 * POST /tracking/points  { request_id, points: [{ lat, lng, accuracy, speed, heading, recorded_at }] }
 * Only the trip's driver, only while tracking is open. Points from before the window opened
 * (or before the driver started, if that was earlier) are dropped. A batch sent twice is stored once.
 */
router.post('/points', async (req, res) => {
    try {
        const { request_id: requestId, trip_id: tripId, points } = req.body || {};
        if (!Array.isArray(points) || points.length === 0) return fail(res, 400, 'points required');
        if (points.length > TRACKING.MAX_BATCH) return fail(res, 413, `Send at most ${TRACKING.MAX_BATCH} points at a time`);
        if (tripId !== undefined) return await saveSharedPoints(req, res, tripId, points); // awaited, so an error is caught below
        if (typeof requestId !== 'string' || !UUID.test(requestId)) return fail(res, 400, 'request_id required');

        const [driver, { data: trip }] = await Promise.all([
            myDriverRecord(req.user.id),
            supabaseAdmin.from('transport_requests').select(TRIP_FIELDS).eq('id', requestId).maybeSingle(),
        ]);
        if (!trip) return fail(res, 404, 'Trip not found');
        if (!driver || trip.driver_id !== driver.id) return fail(res, 403, 'This trip is not assigned to you');

        const now = new Date();
        if (!isTrackingOpen(trip, now)) {
            // Tells the app to stop sharing for this trip
            return fail(res, 409, 'Location sharing is not open for this trip', { tracking: false, ...windowInfo(trip) });
        }

        const opensAt = pointsCountFrom(trip);
        const clean = points
            .map((p) => cleanPoint(p, now))
            .filter((p) => p && (!opensAt || new Date(p.recorded_at) >= opensAt));
        // One point per timestamp, in time order
        const unique = [...new Map(clean.map((p) => [p.recorded_at, p])).values()]
            .sort((a, b) => a.recorded_at.localeCompare(b.recorded_at));

        const saved = await store.savePoints(trip.id, driver.id, unique);
        const newest = unique[unique.length - 1];
        const state = liveState(trip, newest?.recorded_at, now);
        if (newest) realtime.emitLocation(trip.id, newest, state);

        res.json({
            success: true,
            accepted: saved,
            dropped: points.length - unique.length,
            tracking: true,
            state,
        });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

/**
 * POST /tracking/phone-key
 * The key the driver app uses to send locations from Android itself, when the page isn't
 * running. Only given to a signed-in driver: a phone key can't be used to get another here.
 */
router.post('/phone-key', async (req, res) => {
    try {
        if (!await myDriverRecord(req.user.id)) return fail(res, 403, 'Only drivers share their location');
        const phoneKey = makePhoneKey(req.user.id);
        if (!phoneKey) return fail(res, 503, 'Not available on this server');
        res.json({ success: true, phone_key: phoneKey });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

/**
 * GET /tracking/my-schedule
 * The driver's assigned and running trips, with when to share location.
 * The app uses this to set its alarms. A phone key close to its end is replaced here.
 */
router.get('/my-schedule', async (req, res) => {
    try {
        const driver = await myDriverRecord(req.user.id);
        if (!driver) return fail(res, 403, 'Only drivers have a tracking schedule');
        const [{ data, error }, { data: sharedTrips }] = await Promise.all([
            supabaseAdmin.from('transport_requests')
                .select(TRIP_FIELDS)
                .eq('driver_id', driver.id)
                .in('current_status', ['vehicle_assigned', 'in_progress'])
                .order('date_of_visit', { ascending: true }),
            supabaseAdmin.from('trips')
                .select('id, trip_number, status, trip_date, start_time, started_at')
                .eq('driver_id', driver.id).in('status', ['planned', 'in_progress']),
        ]);
        if (error) throw error;
        const now = new Date();
        const shared = await requestsInTrips(data.map((t) => t.id));
        res.json({
            success: true,
            server_time: now.toISOString(),
            ...(req.phoneKey?.renew ? { phone_key: makePhoneKey(req.user.id) } : {}),
            trips: giveWayToNextTrip([
                // Shared trips are tracked once for the whole car, under the trip id
                ...(sharedTrips || []).map((t) => ({
                    trip_id: t.id,
                    request_number: t.trip_number,
                    place_of_visit: 'the first pickup (see My Trips)',
                    current_status: tripClock(t).current_status,
                    ...windowInfo(tripClock(t)),
                })),
                ...data.filter((t) => !shared.has(t.id))
                .map((t) => ({
                    request_id: t.id,
                    request_number: t.request_number,
                    current_status: t.current_status,
                    place_of_visit: t.place_of_visit,
                    pickup: t.pickup_lat != null ? { address: t.pickup_address, lat: t.pickup_lat, lng: t.pickup_lng } : null,
                    destination: t.destination_lat != null ? { address: t.destination_address, lat: t.destination_lat, lng: t.destination_lng } : null,
                    ...windowInfo(t),
                }))
            ], now)
                // Trips whose time to start has passed are no longer tracked
                .filter((t) => t.current_status === 'in_progress' || !t.start_by || new Date(t.start_by) >= now),
        });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

// The journey a request is on now: the one the passenger is in the car for, else the next
// one still to come, else the last one done. Outward and return can be on the same trip.
const sharedTripOf = async (requestId) => {
    const { data: legs } = await supabaseAdmin.from('trip_legs')
        .select('id, leg, status, trip:trips(id, status, trip_date, start_time)')
        .eq('request_id', requestId).neq('status', 'cancelled');
    if (!legs?.length) return null;
    const step = (l) => {
        if (!['planned', 'in_progress'].includes(l.trip.status)) return 2;
        return { aboard: 0, planned: 1 }[l.status] ?? 2;
    };
    const rank = { in_progress: 0, planned: 1, completed: 2, cancelled: 3 };
    // Trip date and time, then outward before return on the same trip
    const order = (l) => `${l.trip.trip_date}${l.trip.start_time}${l.leg === 'out' ? 0 : 1}`;
    const pick = legs.filter((l) => l.trip)
        .sort((a, b) => step(a) - step(b)
            || rank[a.trip.status] - rank[b.trip.status]
            || order(a).localeCompare(order(b)) * (step(a) === 2 ? -1 : 1))[0];
    return pick ? { legId: pick.id, tripId: pick.trip.id } : null;
};

/**
 * Every finished run a request rode on (outward and return), oldest first: the GPS points
 * while this passenger was aboard (the office sees each whole run), the first pickup, the
 * outward drop, the km billed in all, and each car's own GPS and meter distance. Null if it
 * has no finished run.
 */
const finishedRuns = async (requestId, isOffice) => {
    const { data: legs } = await supabaseAdmin.from('trip_legs')
        .select('leg, picked_up_at, dropped_at, billed_km, trip:trips(id, trip_number, status, started_at, ended_at, meter_km, gps_distance_km, gps_gap_minutes), stops:trip_stops(kind, address, lat, lng)')
        .eq('request_id', requestId).eq('status', 'dropped');
    const runs = (legs || []).filter((l) => l.trip?.status === 'completed')
        .sort((a, b) => String(a.picked_up_at).localeCompare(String(b.picked_up_at)));
    if (!runs.length) return null;
    const [corrected, ...parts] = await Promise.all([
        meterCorrections([...new Set(runs.map((l) => l.trip.id))]),
        ...runs.map((l) => store.loadPoints(l.trip.id, {
            by: 'trip_id',
            from: isOffice ? l.trip.started_at : l.picked_up_at,
            until: isOffice ? l.trip.ended_at : l.dropped_at,
        })),
    ]);
    const stopOf = (l, kind) => {
        const s = l?.stops?.find((x) => x.kind === kind);
        return s ? { address: s.address, lat: s.lat, lng: s.lng } : null;
    };
    const out = runs.find((l) => l.leg === 'out') || runs[0];
    // Going and coming back in the same car is one drive on its meter
    const cars = [...new Map(runs.map((l) => [l.trip.id, l.trip])).values()];
    return {
        cars: cars.map((t) => ({
            trip_number: t.trip_number,
            distance_km: t.gps_distance_km,
            gap_minutes: t.gps_gap_minutes,
            meter_km: t.meter_km,
            meter_mismatch: meterMismatch(t.gps_distance_km, t.meter_km),
            // Both readings looked at by the Admin, not just the opening one on the way
            meter_corrected: corrected[t.id]?.from.closing_meter != null,
        })),
        points: parts.flat().sort((a, b) => a.recorded_at.localeCompare(b.recorded_at)),
        started_at: isOffice ? runs[0].trip.started_at : runs[0].picked_up_at,
        pickup: stopOf(runs[0], 'pickup'),
        destination: stopOf(out, 'drop'),
        billed_km: Math.round(runs.reduce((n, l) => n + (Number(l.billed_km) || 0), 0) * 100) / 100,
    };
};

/**
 * A request on a shared trip: the car's position, this passenger's own stops, how many
 * stops come before theirs and an ETA through them. The car's path is shown only from
 * this passenger's pickup, so they don't see where the others were collected.
 */
const sendSharedTracking = async (req, res, request, { legId, tripId }) => {
    const trip = await loadTrip(tripId);
    const live = trip.legs.filter((l) => l.status !== 'cancelled');
    const liveIds = new Set(live.map((l) => l.id));
    const stops = trip.stops.filter((s) => liveIds.has(s.leg_id));
    const myLegs = live.filter((l) => l.request_id === request.id);
    const myLeg = myLegs.find((l) => l.id === legId) || myLegs[0];
    const myStops = stops.filter((s) => myLegs.some((l) => l.id === s.leg_id));
    const stopNow = (kind) => myStops.find((s) => s.leg_id === myLeg?.id && s.kind === kind) || null;
    const isOffice = ['admin', 'registrar'].includes(req.profile.role);

    const clock = tripClock(trip);
    const since = myLeg?.picked_up_at;
    const after = req.query.after && !Number.isNaN(Date.parse(req.query.after)) ? new Date(req.query.after).toISOString() : undefined;
    const lastMap = await store.latestPoints([trip.id], 'trip_id');
    const last = lastMap[trip.id] || null;
    let points = [];
    if (trip.status !== 'planned' && (since || isOffice)) {
        const from = isOffice ? trip.started_at : since;
        const until = myLeg?.dropped_at && !isOffice ? myLeg.dropped_at : undefined;
        points = await store.loadPoints(trip.id, { by: 'trip_id', from: after ? undefined : from, after, until });
        if (after && from) points = points.filter((p) => p.recorded_at >= from);
    }

    // Stops still to do before this passenger's next one, and the time to get there
    const next = myStops.find((s) => !s.done_at);
    const ahead = next ? stops.filter((s) => !s.done_at && s.seq < next.seq) : [];
    let eta = null;
    if (next && last && trip.status === 'in_progress') {
        const path = [last, ...ahead, next];
        try {
            const m = await matrix(path);
            const mins = path.slice(1).reduce((sum, _p, i) => sum + m.min[i][i + 1], 0) + ahead.length * 3;
            eta = { seconds: Math.round(mins * 60), estimated: m.estimated };
        } catch { eta = null; }
    }
    // From when sharing starts, also before the driver taps Start Trip: the live updates show it then too
    const lastShown = since || isOffice || ['planned', 'in_progress'].includes(trip.status) ? last : null;

    // A finished journey with an outward and a return run: the replay shows both runs
    // (not when the live map asks only for newer points)
    const replay = trip.status === 'completed' && !after ? await finishedRuns(request.id, isOffice) : null;
    if (replay) points = replay.points;

    res.json({
        success: true,
        shared: {
            trip_id: trip.id,
            trip_number: trip.trip_number,
            status: trip.status,
            vehicle: trip.vehicle && { vehicle_number: trip.vehicle.vehicle_number, vehicle_type: trip.vehicle.vehicle_type },
            driver: trip.driver && { full_name: trip.driver.full_name, phone: trip.driver.phone },
            my_stops: myStops.map((s) => ({ id: s.id, kind: s.kind, seq: s.seq, address: s.address, lat: s.lat, lng: s.lng, planned_at: s.planned_at, done_at: s.done_at, leg: myLegs.find((l) => l.id === s.leg_id)?.leg })),
            next_stop: next ? { id: next.id, kind: next.kind } : null,
            stops_before: ahead.length,
            eta,
            others: live.filter((l) => l.request_id !== request.id).reduce((n, l) => n + l.persons, 0),
            my_leg: myLeg ? { leg: myLeg.leg, status: myLeg.status, picked_up_at: myLeg.picked_up_at, dropped_at: myLeg.dropped_at, billed_km: myLeg.billed_km } : null,
        },
        trip: {
            id: request.id,
            request_number: request.request_number,
            current_status: request.current_status,
            trip_started_at: replay ? replay.started_at : (myLeg?.picked_up_at || null),
            pickup: replay ? replay.pickup : stopNow('pickup'),
            destination: replay ? replay.destination : stopNow('drop'),
            place_of_visit: request.place_of_visit,
            // What the GPS and the meter measured is the whole car's drive; the request is
            // billed only for the part with this passenger aboard, so that is kept apart
            gps: { ...(replay?.cars[0] || { distance_km: null, meter_km: null, meter_mismatch: null }), cars: replay?.cars || [] },
            billed_km: replay ? (request.total_distance ?? replay.billed_km) : null,
            ...windowInfo(clock),
        },
        state: myLeg && ['dropped', 'no_show'].includes(myLeg.status) ? 'ended'
            : (trip.status === 'in_progress' && myLeg?.status === 'planned' && liveState(clock, last?.recorded_at) === 'on_trip'
                ? 'on_the_way' : liveState(clock, last?.recorded_at)),
        last_point: lastShown,
        points,
    });
};

/**
 * GET /tracking/trips/:id[?after=<time>]
 * The route so far (or only newer points with `after`), the live state and the GPS summary.
 * For whoever asked for the trip, the Admin, the Registrar and the trip's driver.
 */
router.get('/trips/:id', async (req, res) => {
    try {
        const { id } = req.params;
        if (!UUID.test(id)) return fail(res, 404, 'Trip not found');
        const role = req.profile.role;
        const office = ['admin', 'registrar'].includes(role);
        // Read together; nothing is sent until the permission check below passes
        const [{ data: trip }, driver, shared] = await Promise.all([
            supabaseAdmin.from('transport_requests').select(TRIP_FIELDS).eq('id', id).maybeSingle(),
            office ? null : myDriverRecord(req.user.id),
            sharedTripOf(id),
        ]);
        if (!trip) return fail(res, 404, 'Trip not found');

        let allowed = office || trip.user_id === req.user.id || isTripHead(req.profile, trip);
        if (!allowed && trip.driver_id) allowed = !!driver && driver.id === trip.driver_id;
        if (!allowed) return fail(res, 403, 'You cannot see this trip');

        if (shared) return sendSharedTracking(req, res, trip, shared);

        const after = req.query.after && !Number.isNaN(Date.parse(req.query.after)) ? new Date(req.query.after).toISOString() : undefined;
        const points = await store.loadPoints(id, { after });
        const { [id]: last } = after ? await store.latestPoints([id]) : { [id]: points[points.length - 1] || null };

        res.json({
            success: true,
            trip: {
                id: trip.id,
                request_number: trip.request_number,
                current_status: trip.current_status,
                trip_started_at: trip.trip_started_at,
                pickup: trip.pickup_lat != null ? { address: trip.pickup_address, lat: trip.pickup_lat, lng: trip.pickup_lng } : null,
                destination: trip.destination_lat != null ? { address: trip.destination_address, lat: trip.destination_lat, lng: trip.destination_lng } : null,
                place_of_visit: trip.place_of_visit,
                gps: {
                    distance_km: trip.gps_distance_km,
                    points: trip.gps_points,
                    gap_minutes: trip.gps_gap_minutes,
                    meter_km: trip.total_distance,
                    meter_mismatch: meterMismatch(trip.gps_distance_km, trip.total_distance),
                },
                ...windowInfo(trip),
            },
            state: liveState(trip, last?.recorded_at),
            last_point: last || null,
            points,
        });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

// Shared trips for the fleet map, in the same shape as single trips (keyed by trip id)
const fleetSharedTrips = async () => {
    const { data: rows } = await supabaseAdmin.from('trips').select('id').in('status', ['planned', 'in_progress']);
    if (!rows?.length) return [];
    const loaded = (await Promise.all(rows.map((r) => loadTrip(r.id)))).filter(Boolean);
    const last = await store.latestPoints(loaded.map((t) => t.id), 'trip_id');
    const now = new Date();
    return loaded.map((t) => {
        const live = t.legs.filter((l) => l.status !== 'cancelled');
        const stops = t.stops.filter((s) => live.some((l) => l.id === s.leg_id));
        const next = stops.find((s) => !s.done_at);
        const clock = tripClock(t);
        return {
            request_id: null,
            trip_id: t.id,
            request_number: t.trip_number,
            shared: true,
            passengers: live.map((l) => ({ request_number: l.request?.request_number, name: l.request?.user?.full_name, leg: l.leg, status: l.status })),
            current_status: clock.current_status,
            state: liveState(clock, last[t.id]?.recorded_at, now),
            place_of_visit: `${live.length} journey${live.length === 1 ? '' : 's'}${next ? ` · next: ${next.kind} ${next.address || ''}` : ''}`,
            date_of_visit: t.trip_date,
            time_of_visit: t.start_time,
            driver: { name: t.driver?.full_name, phone: t.driver?.phone },
            requester: null,
            vehicle: t.vehicle ? { id: t.vehicle.id, vehicle_number: t.vehicle.vehicle_number, vehicle_type: t.vehicle.vehicle_type } : null,
            pickup: next ? { address: next.address, lat: next.lat, lng: next.lng } : null,
            destination: stops.length ? { address: stops[stops.length - 1].address, lat: stops[stops.length - 1].lat, lng: stops[stops.length - 1].lng } : null,
            stops: stops.map((s) => ({ seq: s.seq, kind: s.kind, address: s.address, lat: s.lat, lng: s.lng, done_at: s.done_at })),
            last_point: last[t.id],
            ...windowInfo(clock),
        };
    });
};

/**
 * GET /tracking/fleet  (Admin only)
 * Every assigned or running trip, with its driver, vehicle, live state and last position.
 */
router.get('/fleet', async (req, res) => {
    try {
        if (req.profile.role !== 'admin') return fail(res, 403, 'Admins only');
        const { data: trips, error } = await supabaseAdmin.from('transport_requests')
            .select(`${TRIP_FIELDS}, driver_name, driver_contact, user:users!transport_requests_user_id_fkey(full_name, phone, department)`)
            .in('current_status', ['vehicle_assigned', 'in_progress'])
            .order('date_of_visit', { ascending: true });
        if (error) throw error;
        const [sharedIds, sharedTrips] = await Promise.all([requestsInTrips(trips.map((t) => t.id)), fleetSharedTrips()]);
        const singles = trips.filter((t) => !sharedIds.has(t.id));

        // Requests have no database link to vehicles, so look them up by id
        const vehicleIds = [...new Set(singles.map((t) => t.vehicle_id).filter(Boolean))];
        const [last, { data: vehicles }] = await Promise.all([
            store.latestPoints(singles.map((t) => t.id)),
            vehicleIds.length
                ? supabaseAdmin.from('vehicles').select('id, vehicle_number, vehicle_type').in('id', vehicleIds)
                : Promise.resolve({ data: [] }),
        ]);
        const vehicleById = Object.fromEntries((vehicles || []).map((v) => [v.id, v]));
        const now = new Date();
        res.json({
            success: true,
            server_time: now.toISOString(),
            trips: [...sharedTrips, ...singles.map((t) => ({
                request_id: t.id,
                request_number: t.request_number,
                current_status: t.current_status,
                state: liveState(t, last[t.id]?.recorded_at, now),
                place_of_visit: t.place_of_visit,
                date_of_visit: t.date_of_visit,
                time_of_visit: t.time_of_visit,
                driver: { name: t.driver_name, phone: t.driver_contact },
                requester: t.user || null,
                vehicle: vehicleById[t.vehicle_id] || null,
                pickup: t.pickup_lat != null ? { address: t.pickup_address, lat: t.pickup_lat, lng: t.pickup_lng } : null,
                destination: t.destination_lat != null ? { address: t.destination_address, lat: t.destination_lat, lng: t.destination_lng } : null,
                last_point: last[t.id],
                ...windowInfo(t),
            }))],
        });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

/**
 * DELETE /tracking/history?before=YYYY-MM-DD  (Admin only)
 * Deletes GPS points recorded before that date. Trips still running or awaiting
 * confirmation keep theirs.
 */
router.delete('/history', async (req, res) => {
    try {
        if (req.profile.role !== 'admin') return fail(res, 403, 'Admins only');
        const before = String(req.query.before || '');
        if (!/^\d{4}-\d{2}-\d{2}$/.test(before) || Number.isNaN(Date.parse(before))) {
            return fail(res, 400, 'Give the date as YYYY-MM-DD');
        }
        const cutoff = new Date(`${before}T00:00:00+05:30`);
        if (cutoff > new Date()) return fail(res, 400, 'The date must not be in the future');
        const deleted = await store.deleteHistoryBefore(cutoff.toISOString());
        res.json({ success: true, deleted, message: `Deleted ${deleted} GPS point${deleted === 1 ? '' : 's'} from before ${before}` });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

module.exports = router;
