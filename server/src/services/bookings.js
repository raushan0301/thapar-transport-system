/**
 * When a vehicle or driver is taken. A planned trip takes them only for its own time, from the
 * first pickup until the car is back, so a car planned for next week can still go out today.
 *
 * `is_available` on vehicles and drivers is about now: false while they are on the road, or when
 * the Admin has marked them unavailable.
 */
const { supabaseAdmin: db } = require('../config/database');
const { RULES, metresBetween, at } = require('./tripPlanner');
const { requestsInTrips } = require('./tripService');

const MINUTE = 60 * 1000;
const RUNNING = ['planned', 'in_progress'];

/** { from, until } of a trip, by its stops: from the first pickup until it is back there. */
const windowOf = (stops) => {
    const planned = stops.filter((s) => s.planned_at).sort((a, b) => a.seq - b.seq);
    if (!planned.length) return null;
    const first = planned[0];
    const last = planned[planned.length - 1];
    const kmBack = (metresBetween(last, first) / 1000) * RULES.ROAD_FACTOR;
    return {
        from: new Date(first.planned_at),
        until: new Date(new Date(last.planned_at).getTime() + (kmBack / RULES.FALLBACK_KMH) * 60 * MINUTE),
    };
};

/** A request that has a car of its own without a planned trip: nobody knows when it is back, so it takes the rest of the day. */
const windowOfRequest = (r) => ({
    from: at(r.date_of_visit, r.time_of_visit),
    until: at(r.journey === 'return' && r.return_date ? r.return_date : r.date_of_visit, '23:59:59'),
});

const overlap = (a, b) => a.from < b.until && b.from < a.until;
const show = (d) => d.toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Kolkata' });

const rows = async (query) => {
    const { data, error } = await query;
    if (error) throw error;
    return data;
};

/**
 * Who can't be used in this time, and why: { vehicles: { id: reason }, drivers: { id: reason } }.
 * exceptTrip: the trip that is being changed. onlyBooked: leave out those marked unavailable.
 */
const busyDuring = async (wanted, { exceptTrip = null, exceptRequest = null, onlyBooked = false } = {}) => {
    const [trips, requests, offVehicles, offDrivers] = await Promise.all([
        rows(db.from('trips').select('id, trip_number, status, vehicle_id, driver_id, stops:trip_stops(seq, lat, lng, planned_at)').in('status', RUNNING)),
        rows(db.from('transport_requests')
            .select('id, request_number, current_status, vehicle_id, driver_id, date_of_visit, time_of_visit, journey, return_date')
            .in('current_status', ['vehicle_assigned', 'in_progress', 'travel_completed', 'trip_disputed']).not('vehicle_id', 'is', null)),
        rows(db.from('vehicles').select('id').eq('is_available', false)),
        rows(db.from('drivers').select('id').eq('is_available', false)),
    ]);
    const shared = await requestsInTrips(requests.map((r) => r.id));
    const singles = requests.filter((r) => !shared.has(r.id));
    const now = new Date();
    const busy = { vehicles: {}, drivers: {} };
    const take = (item, window, name, running) => {
        if (!window?.from) return;
        const real = running && window.until < now ? { ...window, until: now } : window; // late, and still out
        if (!overlap(real, wanted)) return;
        const reason = `on ${name}, ${show(real.from)} to ${show(real.until)}`;
        if (item.vehicle_id) busy.vehicles[item.vehicle_id] = busy.vehicles[item.vehicle_id] || reason;
        if (item.driver_id) busy.drivers[item.driver_id] = busy.drivers[item.driver_id] || reason;
    };
    trips.filter((t) => t.id !== exceptTrip).forEach((t) => take(t, windowOf(t.stops || []), `trip ${t.trip_number}`, t.status === 'in_progress'));
    singles.filter((r) => r.id !== exceptRequest && ['vehicle_assigned', 'in_progress'].includes(r.current_status))
        .forEach((r) => take(r, windowOfRequest(r), `request ${r.request_number}`, r.current_status === 'in_progress'));
    if (onlyBooked) return busy;

    // Unavailable now because they are out, or until their last trip is confirmed: that says nothing
    // about another day. Anyone else was marked unavailable by the Admin.
    const out = [...trips.filter((t) => t.status === 'in_progress'), ...singles.filter((r) => r.current_status !== 'vehicle_assigned')];
    const mark = (list, kind, column) => list.filter(({ id }) => !out.some((x) => x[column] === id))
        .forEach(({ id }) => { busy[kind][id] = 'marked unavailable'; });
    mark(offVehicles, 'vehicles', 'vehicle_id');
    mark(offDrivers, 'drivers', 'driver_id');
    return busy;
};

/** Why this car or driver can't set off now, or null: they are still on another trip. */
const stillOut = async (vehicleId, driverId) => {
    const either = `vehicle_id.eq.${vehicleId},driver_id.eq.${driverId}`;
    const [trips, requests] = await Promise.all([
        rows(db.from('trips').select('trip_number, vehicle_id, driver_id').eq('status', 'in_progress').or(either)),
        rows(db.from('transport_requests').select('id, request_number, vehicle_id, driver_id').eq('current_status', 'in_progress').or(either)),
    ]);
    const shared = await requestsInTrips(requests.map((r) => r.id));
    const other = trips[0] || requests.find((r) => !shared.has(r.id));
    if (!other) return null;
    const name = other.trip_number ? `trip ${other.trip_number}` : `request ${other.request_number}`;
    return other.driver_id === driverId ? `You are still on ${name}. Finish it first.`
        : `This car is still on ${name}. Its driver has to finish that first.`;
};

/** Marks a car and driver as out on the road. */
const setOut = async (vehicleId, driverId) => {
    const now = new Date().toISOString();
    await Promise.all([
        vehicleId && db.from('vehicles').update({ is_available: false, updated_at: now }).eq('id', vehicleId),
        driverId && db.from('drivers').update({ is_available: false, updated_at: now }).eq('id', driverId),
    ]);
};

module.exports = { windowOf, windowOfRequest, busyDuring, stillOut, setOut };
