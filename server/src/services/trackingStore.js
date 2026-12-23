/**
 * Reading and writing GPS points. All access to trip_locations goes through here,
 * so moving off Supabase later only means changing this file.
 */
const { supabaseAdmin } = require('../config/database');
const { summarise, meterMismatch } = require('./trackingService');

const PAGE = 1000; // rows per query (Supabase returns at most 1000)

/**
 * A trip's points in time order, optionally from or after a given time, or up to one.
 * `by` is 'request_id' for a single trip, 'trip_id' for a shared trip.
 */
const loadPoints = async (requestId, { from, after, until, limit = 20000, by = 'request_id' } = {}) => {
    const rows = [];
    for (let offset = 0; offset < limit; offset += PAGE) {
        let q = supabaseAdmin.from('trip_locations')
            .select('lat, lng, accuracy, speed, heading, recorded_at')
            .eq(by, requestId)
            .order('recorded_at', { ascending: true })
            .range(offset, Math.min(offset + PAGE, limit) - 1);
        if (from) q = q.gte('recorded_at', from);
        if (after) q = q.gt('recorded_at', after);
        if (until) q = q.lte('recorded_at', until);
        const { data, error } = await q;
        if (error) throw error;
        rows.push(...data);
        if (data.length < PAGE) break;
    }
    return rows;
};

/** The most recent point of each trip, by request id (or trip id with by = 'trip_id'). */
const latestPoints = async (requestIds, by = 'request_id') => {
    const entries = await Promise.all(requestIds.map(async (id) => {
        const { data } = await supabaseAdmin.from('trip_locations')
            .select('lat, lng, accuracy, speed, heading, recorded_at')
            .eq(by, id)
            .order('recorded_at', { ascending: false })
            .limit(1)
            .maybeSingle();
        return [id, data || null];
    }));
    return Object.fromEntries(entries);
};

/** Stores cleaned points; points already stored (same trip and time) are skipped. */
const savePoints = async (requestId, driverId, points, by = 'request_id') => {
    if (!points.length) return 0;
    const rows = points.map((p) => ({ ...p, [by]: requestId, driver_id: driverId }));
    const { data, error } = await supabaseAdmin.from('trip_locations')
        .upsert(rows, { onConflict: `${by},recorded_at`, ignoreDuplicates: true })
        .select('id');
    if (error) throw error;
    return data?.length || 0;
};

/**
 * Works out the GPS distance of a finished trip (from the moment it started) and
 * saves it, flagging a big difference from the meter. Never blocks finishing a trip.
 */
const saveGpsSummary = async (trip) => {
    const points = await loadPoints(trip.id, { from: trip.trip_started_at || undefined });
    const summary = summarise(points);
    const meterKm = Number(trip.total_distance) || (Number(trip.closing_meter) - Number(trip.opening_meter)) || null;
    const fields = {
        gps_distance_km: points.length > 1 ? summary.distanceKm : null,
        gps_points: summary.points,
        gps_gap_minutes: points.length > 1 ? summary.gapMinutes : null,
        gps_meter_mismatch: points.length > 1 ? meterMismatch(summary.distanceKm, meterKm) : null,
    };
    const { error } = await supabaseAdmin.from('transport_requests').update(fields).eq('id', trip.id);
    if (error) throw error;
    return fields;
};

/**
 * Deletes GPS points recorded before a date, except for trips still running.
 * Returns how many points were deleted.
 */
const deleteHistoryBefore = async (before) => {
    const { data: active, error: activeError } = await supabaseAdmin.from('transport_requests')
        .select('id')
        .in('current_status', ['vehicle_assigned', 'in_progress', 'travel_completed', 'trip_disputed']);
    if (activeError) throw activeError;
    // Shared trips still running, or with passengers still to confirm, keep theirs
    const { data: tripLegs, error: tripsError } = await supabaseAdmin.from('trip_legs')
        .select('trip_id, request:transport_requests(current_status), trip:trips(status)');
    if (tripsError) throw tripsError;
    const keepTrips = [...new Set((tripLegs || [])
        .filter((l) => ['planned', 'in_progress'].includes(l.trip?.status)
            || ['vehicle_assigned', 'in_progress', 'travel_completed', 'trip_disputed'].includes(l.request?.current_status))
        .map((l) => l.trip_id))];

    const keep = [];
    if (active.length) keep.push(`or(request_id.is.null,request_id.not.in.(${active.map((r) => r.id).join(',')}))`);
    if (keepTrips.length) keep.push(`or(trip_id.is.null,trip_id.not.in.(${keepTrips.join(',')}))`);
    let q = supabaseAdmin.from('trip_locations').delete({ count: 'exact' }).lt('recorded_at', before);
    if (keep.length) q = q.or(`and(${keep.join(',')})`);
    const { count, error } = await q;
    if (error) throw error;
    return count || 0;
};

module.exports = { loadPoints, latestPoints, savePoints, saveGpsSummary, deleteHistoryBefore };
