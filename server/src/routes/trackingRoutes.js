/**
 * Live trip tracking API (all signed in):
 *   POST   /tracking/points          driver's phone uploads GPS points (batched)
 *   GET    /tracking/my-schedule     driver: upcoming trips and when to share location
 *   GET    /tracking/trips/:id       a trip's route, live state and GPS summary
 *   GET    /tracking/fleet           Admin: every active trip with its last position
 *   DELETE /tracking/history?before= Admin: delete GPS points older than a date
 */
const express = require('express');
const router = express.Router();
const { supabaseAdmin } = require('../config/database');
const {
    TRACKING, trackingWindow, isTrackingOpen, liveState, cleanPoint,
} = require('../services/trackingService');
const store = require('../services/trackingStore');
const realtime = require('../realtime/socket');

const fail = (res, status, message, extra = {}) => res.status(status).json({ success: false, message, ...extra });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const TRIP_FIELDS = 'id, request_number, user_id, driver_id, vehicle_id, current_status, date_of_visit, time_of_visit, '
    + 'place_of_visit, trip_started_at, opening_meter, closing_meter, total_distance, '
    + 'pickup_address, pickup_lat, pickup_lng, destination_address, destination_lat, destination_lng, '
    + 'gps_distance_km, gps_points, gps_gap_minutes, gps_meter_mismatch';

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

/**
 * POST /tracking/points  { request_id, points: [{ lat, lng, accuracy, speed, heading, recorded_at }] }
 * Only the trip's driver, only while tracking is open. Points from before the window opened
 * are dropped. A batch sent twice is stored once.
 */
router.post('/points', async (req, res) => {
    try {
        const { request_id: requestId, points } = req.body || {};
        if (typeof requestId !== 'string' || !UUID.test(requestId)) return fail(res, 400, 'request_id required');
        if (!Array.isArray(points) || points.length === 0) return fail(res, 400, 'points required');
        if (points.length > TRACKING.MAX_BATCH) return fail(res, 413, `Send at most ${TRACKING.MAX_BATCH} points at a time`);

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

        const opensAt = trackingWindow(trip)?.opensAt;
        const clean = points
            .map((p) => cleanPoint(p, now))
            .filter((p) => p && (!opensAt || new Date(p.recorded_at) >= opensAt));
        // One point per timestamp, in time order
        const unique = [...new Map(clean.map((p) => [p.recorded_at, p])).values()]
            .sort((a, b) => a.recorded_at.localeCompare(b.recorded_at));

        const saved = await store.savePoints(trip.id, driver.id, unique);
        const newest = unique[unique.length - 1];
        if (newest) realtime.emitLocation(trip.id, newest);

        res.json({
            success: true,
            accepted: saved,
            dropped: points.length - unique.length,
            tracking: true,
            state: liveState(trip, newest?.recorded_at, now),
        });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

/**
 * GET /tracking/my-schedule
 * The driver's assigned and running trips, with when to share location.
 * The app uses this to set its alarms.
 */
router.get('/my-schedule', async (req, res) => {
    try {
        const driver = await myDriverRecord(req.user.id);
        if (!driver) return fail(res, 403, 'Only drivers have a tracking schedule');
        const { data, error } = await supabaseAdmin.from('transport_requests')
            .select(TRIP_FIELDS)
            .eq('driver_id', driver.id)
            .in('current_status', ['vehicle_assigned', 'in_progress'])
            .order('date_of_visit', { ascending: true });
        if (error) throw error;
        const now = new Date();
        res.json({
            success: true,
            server_time: now.toISOString(),
            trips: data
                .map((t) => ({
                    request_id: t.id,
                    request_number: t.request_number,
                    current_status: t.current_status,
                    place_of_visit: t.place_of_visit,
                    pickup: t.pickup_lat != null ? { address: t.pickup_address, lat: t.pickup_lat, lng: t.pickup_lng } : null,
                    destination: t.destination_lat != null ? { address: t.destination_address, lat: t.destination_lat, lng: t.destination_lng } : null,
                    ...windowInfo(t),
                }))
                // Trips whose time to start has passed are no longer tracked
                .filter((t) => t.current_status === 'in_progress' || !t.start_by || new Date(t.start_by) >= now),
        });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

/**
 * GET /tracking/trips/:id[?after=<time>]
 * The route so far (or only newer points with `after`), the live state and the GPS summary.
 * For whoever asked for the trip, the Admin, the Registrar and the trip's driver.
 */
router.get('/trips/:id', async (req, res) => {
    try {
        const { id } = req.params;
        if (!UUID.test(id)) return fail(res, 404, 'Trip not found');
        const { data: trip } = await supabaseAdmin.from('transport_requests').select(TRIP_FIELDS).eq('id', id).maybeSingle();
        if (!trip) return fail(res, 404, 'Trip not found');

        const role = req.profile.role;
        let allowed = ['admin', 'registrar'].includes(role) || trip.user_id === req.user.id;
        if (!allowed && trip.driver_id) {
            const driver = await myDriverRecord(req.user.id);
            allowed = !!driver && driver.id === trip.driver_id;
        }
        if (!allowed) return fail(res, 403, 'You cannot see this trip');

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
                    meter_mismatch: trip.gps_meter_mismatch,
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

        // Requests have no database link to vehicles, so look them up by id
        const vehicleIds = [...new Set(trips.map((t) => t.vehicle_id).filter(Boolean))];
        const [last, { data: vehicles }] = await Promise.all([
            store.latestPoints(trips.map((t) => t.id)),
            vehicleIds.length
                ? supabaseAdmin.from('vehicles').select('id, vehicle_number, vehicle_type').in('id', vehicleIds)
                : Promise.resolve({ data: [] }),
        ]);
        const vehicleById = Object.fromEntries((vehicles || []).map((v) => [v.id, v]));
        const now = new Date();
        res.json({
            success: true,
            server_time: now.toISOString(),
            trips: trips.map((t) => ({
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
            })),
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
