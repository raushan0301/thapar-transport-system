/**
 * Live trip tracking: when a trip may be tracked, which GPS points to accept,
 * the live state of each trip, and the GPS distance check against the meter.
 *
 * Kept free of Supabase-only features so it moves to AWS unchanged.
 */

const MINUTE = 60 * 1000;

const TRACKING = {
    OPENS_BEFORE_MIN: 30,     // sharing starts 30 minutes before the trip time
    START_GRACE_MIN: 12 * 60, // ...and stops if the trip still hasn't started 12 hours after it (trips can run hours late)
    NEXT_TRIP_AFTER_MIN: 120, // a trip this late and not started gives way to the driver's next one
    NOT_SHARING_AFTER_MIN: 5, // window open this long with no point: "Not sharing"
    SIGNAL_LOST_AFTER_MIN: 2, // no point for this long while tracking: "Signal lost"
    GAP_MIN: 2,               // a pause between points longer than this counts as a gap
    MAX_ACCURACY_M: 50,       // points less accurate than this are left out of the distance
    MIN_STEP_M: 10,           // smaller moves are GPS drift while parked, not driving
    MAX_SPEED_MS: 50,         // 180 km/h: a faster jump between two points is a GPS glitch
    MISMATCH_RATIO: 0.2,      // GPS and meter differ by more than 20%: flag it
    MISMATCH_MIN_KM: 2,       // ...unless it is this little: the meter is read in whole km
    MAX_BATCH: 500,           // points in one upload
    FUTURE_SLACK_MIN: 2,      // phone clocks can run a little fast
};

// Trips are booked in Indian time (no daylight saving)
const IST_OFFSET = '+05:30';

/** The trip's date and time as a Date, or null if it has none. */
const tripTime = (trip) => {
    if (!trip?.date_of_visit) return null;
    const time = (trip.time_of_visit || '00:00:00').slice(0, 8).padEnd(8, ':00');
    const at = new Date(`${trip.date_of_visit}T${time}${IST_OFFSET}`);
    return Number.isNaN(at.getTime()) ? null : at;
};

/**
 * When the trip may be tracked: from 30 minutes before its time.
 * A trip that has started is tracked until it is finished, however late it is.
 * A trip that hasn't started stops being tracked 12 hours after its time.
 */
const trackingWindow = (trip) => {
    const at = tripTime(trip);
    if (!at) return null;
    return {
        opensAt: new Date(at.getTime() - TRACKING.OPENS_BEFORE_MIN * MINUTE),
        startBy: new Date(at.getTime() + TRACKING.START_GRACE_MIN * MINUTE),
    };
};

/**
 * The earliest time a GPS point counts for a trip: when its window opens, or when the
 * driver started it if they set off earlier than that.
 */
const pointsCountFrom = (trip) => {
    const opensAt = trackingWindow(trip)?.opensAt || null;
    const startedAt = trip.trip_started_at ? new Date(trip.trip_started_at) : null;
    return startedAt && opensAt && startedAt < opensAt ? startedAt : opensAt;
};

/** Whether the driver's phone should be sharing its location right now. */
const isTrackingOpen = (trip, now = new Date()) => {
    if (trip.current_status === 'in_progress') return true;
    if (trip.current_status !== 'vehicle_assigned') return false;
    const w = trackingWindow(trip);
    return !!w && now >= w.opensAt && now <= w.startBy;
};

/**
 * The live state shown on the maps:
 *   waiting      before the window opens
 *   not_sharing  window open a while, but no point has arrived
 *   on_the_way   driver heading to the pickup point
 *   on_trip      trip started
 *   signal_lost  points stopped arriving
 *   expired      the trip never started in time
 *   ended        finished, cancelled or rejected
 */
const liveState = (trip, lastPointAt, now = new Date()) => {
    const status = trip.current_status;
    if (!['vehicle_assigned', 'in_progress'].includes(status)) return 'ended';
    const w = trackingWindow(trip);
    if (status === 'vehicle_assigned') {
        if (!w) return 'waiting';
        if (now < w.opensAt) return 'waiting';
        if (now > w.startBy) return 'expired';
    }
    const last = lastPointAt ? new Date(lastPointAt) : null;
    // Only points from this tracking window count
    const sinceOpen = w && last && last >= w.opensAt ? last : (status === 'in_progress' ? last : null);
    if (!sinceOpen) {
        const openedAt = status === 'in_progress' && trip.trip_started_at ? new Date(trip.trip_started_at) : w?.opensAt;
        const silentFor = openedAt ? now - openedAt : Infinity;
        return silentFor > TRACKING.NOT_SHARING_AFTER_MIN * MINUTE ? 'not_sharing' : (status === 'in_progress' ? 'on_trip' : 'on_the_way');
    }
    if (now - sinceOpen > TRACKING.SIGNAL_LOST_AFTER_MIN * MINUTE) return 'signal_lost';
    return status === 'in_progress' ? 'on_trip' : 'on_the_way';
};

/**
 * The driver's phone shares one trip at a time. A late trip that hasn't started keeps being
 * shared, but once it is 2 hours late the driver's next trip takes over when its time comes.
 * Takes and returns the trips of one driver, each with opens_at, start_by and tracking_open.
 */
const giveWayToNextTrip = (trips, now = new Date()) => trips.map((t) => {
    if (t.current_status === 'in_progress' || !t.opens_at) return t;
    const opens = new Date(t.opens_at).getTime();
    const next = Math.min(...trips.map((o) => (o.opens_at ? new Date(o.opens_at).getTime() : 0)).filter((o) => o > opens));
    const late = opens + (TRACKING.OPENS_BEFORE_MIN + TRACKING.NEXT_TRIP_AFTER_MIN) * MINUTE;
    const until = Math.min(new Date(t.start_by).getTime(), Math.max(late, next));
    return { ...t, start_by: new Date(until).toISOString(), tracking_open: t.tracking_open && now.getTime() <= until };
});

const num = (value) => (value === null || value === undefined || value === '' ? null : Number(value));

/**
 * Checks one point from the phone. Returns the row to store, or null to drop it.
 */
const cleanPoint = (raw, now = new Date()) => {
    if (!raw || typeof raw !== 'object') return null;
    const lat = num(raw.lat);
    const lng = num(raw.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
    if (lat === 0 && lng === 0) return null; // "null island": the phone had no fix

    const recordedAt = new Date(raw.recorded_at);
    if (Number.isNaN(recordedAt.getTime())) return null;
    if (recordedAt - now > TRACKING.FUTURE_SLACK_MIN * MINUTE) return null;

    const accuracy = num(raw.accuracy);
    const speed = num(raw.speed);
    let heading = num(raw.heading);
    if (Number.isFinite(heading)) heading = ((heading % 360) + 360) % 360;

    return {
        lat,
        lng,
        accuracy: Number.isFinite(accuracy) && accuracy >= 0 ? accuracy : null,
        speed: Number.isFinite(speed) && speed >= 0 ? speed : null,
        heading: Number.isFinite(heading) ? heading : null,
        recorded_at: recordedAt.toISOString(),
    };
};

/** Distance in metres between two points (haversine). */
const metresBetween = (a, b) => {
    const R = 6371000;
    const rad = (d) => (d * Math.PI) / 180;
    const dLat = rad(b.lat - a.lat);
    const dLng = rad(b.lng - a.lng);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
};

/**
 * GPS summary for a trip's points (sorted by time): distance in km, number of points,
 * and minutes with no signal. Inaccurate points and impossible jumps are skipped.
 */
const summarise = (points) => {
    let metres = 0;
    let gapMs = 0;
    let prev = null;
    let prevAny = null;
    for (const p of points) {
        const at = new Date(p.recorded_at).getTime();
        if (prevAny && at - prevAny > TRACKING.GAP_MIN * MINUTE) gapMs += at - prevAny;
        prevAny = at;
        if (p.accuracy != null && p.accuracy > TRACKING.MAX_ACCURACY_M) continue;
        if (prev) {
            const d = metresBetween(prev, p);
            const secs = (at - new Date(prev.recorded_at).getTime()) / 1000;
            if (secs <= 0 || d / secs > TRACKING.MAX_SPEED_MS) continue; // glitch: keep the earlier point
            if (d < TRACKING.MIN_STEP_M) continue; // counted once the car has really moved
            metres += d;
        }
        prev = p;
    }
    return {
        distanceKm: Math.round(metres / 10) / 100,
        points: points.length,
        gapMinutes: Math.round(gapMs / MINUTE),
    };
};

/**
 * True when the GPS distance and the meter distance differ by more than 20%. A GPS distance
 * of 0 counts: the phone was recording but the car did not move. Null when either is missing.
 */
const meterMismatch = (gpsKm, meterKm) => {
    const gps = num(gpsKm);
    const meter = num(meterKm);
    if (gps === null || !(gps >= 0) || !(meter > 0)) return null;
    const off = Math.abs(gps - meter);
    return off > TRACKING.MISMATCH_MIN_KM && off / meter > TRACKING.MISMATCH_RATIO;
};

/**
 * A shared trip in the shape the tracking rules expect: planned = assigned, the trip's
 * date and first pickup time = the trip time.
 */
const tripClock = (trip) => ({
    current_status: { planned: 'vehicle_assigned', in_progress: 'in_progress' }[trip.status] || 'completed',
    date_of_visit: trip.trip_date,
    time_of_visit: trip.start_time,
    trip_started_at: trip.started_at,
});

module.exports = {
    tripClock,
    TRACKING,
    tripTime,
    trackingWindow,
    pointsCountFrom,
    isTrackingOpen,
    giveWayToNextTrip,
    liveState,
    cleanPoint,
    metresBetween,
    summarise,
    meterMismatch,
};
