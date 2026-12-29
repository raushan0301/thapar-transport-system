// The last steps of a trip, shared by the driver and requester routes.
//
//   vehicle_assigned  --driver (or admin) finishes-->  travel_completed
//   travel_completed  --requester confirms-------->    completed   (driver and vehicle freed)
//   travel_completed  --requester reports problem->    trip_disputed
//   trip_disputed     --admin sorts it out-------->    completed   (driver and vehicle freed)

const { logEvent } = require('../services/auditLog');

const notify = (db, rows) => (rows.length ? db.from('notifications').insert(rows) : Promise.resolve());

const usersWithRole = async (db, role) => {
    const { data } = await db.from('users').select('id').eq('role', role);
    return (data || []).map((u) => u.id);
};

// The driver's app account, if the trip's driver has one
const driverUserId = async (db, trip) => {
    if (!trip.driver_id) return null;
    const { data } = await db.from('drivers').select('user_id').eq('id', trip.driver_id).maybeSingle();
    return data?.user_id || null;
};

// Ask the person who requested the trip to review and confirm it
const notifyTripFinished = async (db, trip) => {
    await notify(db, [{
        user_id: trip.user_id,
        title: 'Please Confirm Your Trip',
        message: `Your trip to ${trip.place_of_visit} (request ${trip.request_number}) has been completed by the driver. Please review the details and confirm it.`,
        type: 'info',
        related_request_id: trip.id,
    }]);
};

// Per-km rate from the admin's Rate Settings (same rule as before: distance x rate)
const currentRatePerKm = async (db) => {
    const { data } = await db.from('rate_settings').select('per_km_rate').order('updated_at', { ascending: false }).limit(1).maybeSingle();
    const rate = parseFloat(data?.per_km_rate);
    return Number.isFinite(rate) ? rate : 10;
};

const freeDriverAndVehicle = async (db, trip) => {
    const now = new Date().toISOString();
    if (trip.vehicle_id) {
        const { error } = await db.from('vehicles').update({ is_available: true, updated_at: now }).eq('id', trip.vehicle_id);
        if (error) throw error;
    }
    if (trip.driver_id) {
        const { error } = await db.from('drivers').update({ is_available: true, assigned_vehicle_id: null, updated_at: now }).eq('id', trip.driver_id);
        if (error) throw error;
    }
};

// Requester confirms: work out the bill, close the trip, free the driver and vehicle
const confirmTrip = async (db, trip) => {
    const rate = await currentRatePerKm(db);
    const distance = Number(trip.total_distance)
        || Math.max(0, (Number(trip.closing_meter) || 0) - (Number(trip.opening_meter) || 0));
    const amount = Math.round(distance * rate * 100) / 100;
    const now = new Date().toISOString();

    let update = db.from('transport_requests')
        .update({
            current_status: 'completed',
            total_distance: Math.round(distance),
            // The database keeps these two in request_bills, which only the Admin can read
            rate_per_km: rate,
            total_amount: amount,
            completed_at: now,
            updated_at: now,
        })
        .eq('id', trip.id)
        .eq('current_status', 'travel_completed'); // a second click does nothing
    // Nor is a distance confirmed that the Admin is correcting at this very moment
    if (trip.total_distance != null) update = update.eq('total_distance', trip.total_distance);
    const { data, error } = await update.select('*').maybeSingle();
    if (error) throw error;
    if (!data) return null;

    // A request on a shared trip: the trip freed its car and driver when it ended
    const { count: sharedLegs } = await db.from('trip_legs').select('id', { count: 'exact', head: true })
        .eq('request_id', data.id).neq('status', 'cancelled');
    if (!sharedLegs) await freeDriverAndVehicle(db, data);

    const driverUid = await driverUserId(db, data);
    const admins = await usersWithRole(db, 'admin');
    await notify(db, [
        ...(driverUid ? [{
            user_id: driverUid,
            title: 'Trip Confirmed',
            message: `Your trip to ${data.place_of_visit} on ${data.date_of_visit} has been confirmed by the requester.`,
            type: 'info',
            related_request_id: data.id,
        }] : []),
        ...admins.map((id) => ({
            user_id: id,
            title: 'Trip Confirmed by Requester',
            message: `The trip of request ${data.request_number} was confirmed: ${Math.round(distance)} km, ₹${amount}. The vehicle and driver are available again.`,
            type: 'info',
            related_request_id: data.id,
        })),
    ]);
    return data;
};

// Requester reports a problem: the admin sorts it out
const disputeTrip = async (db, trip, note) => {
    const { data, error } = await db.from('transport_requests')
        .update({ current_status: 'trip_disputed', completion_issue: note, updated_at: new Date().toISOString() })
        .eq('id', trip.id)
        .eq('current_status', 'travel_completed')
        .select('*')
        .maybeSingle();
    if (error) throw error;
    if (!data) return null;

    await logEvent(db, 'problem_reported', 'transport_request', data.id, { request_ids: [data.id], note });
    const admins = await usersWithRole(db, 'admin');
    await notify(db, admins.map((id) => ({
        user_id: id,
        title: 'Problem Reported on a Trip',
        message: `The requester reported a problem with the trip of request ${data.request_number}: "${note}". Open the request, check the trip and complete it.`,
        type: 'info',
        related_request_id: data.id,
    })));
    return data;
};

module.exports = { notifyTripFinished, confirmTrip, disputeTrip, freeDriverAndVehicle };
