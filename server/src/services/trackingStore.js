/**
 * Reading and writing GPS points. All access to trip_locations goes through here,
 * so moving off Supabase later only means changing this file.
 */
const { supabaseAdmin } = require('../config/database');
const { summarise, meterMismatch } = require('./trackingService');

const PAGE = 1000; // rows per query (Supabase returns at most 1000)

/** A trip's points in time order, optionally from a given time. */
const loadPoints = async (requestId, { from, after, limit = 20000 } = {}) => {
    const rows = [];
    for (let offset = 0; offset < limit; offset += PAGE) {
        let q = supabaseAdmin.from('trip_locations')
            .select('lat, lng, accuracy, speed, heading, recorded_at')
            .eq('request_id', requestId)
            .order('recorded_at', { ascending: true })
            .range(offset, Math.min(offset + PAGE, limit) - 1);
        if (from) q = q.gte('recorded_at', from);
        if (after) q = q.gt('recorded_at', after);
        const { data, error } = await q;
        if (error) throw error;
        rows.push(...data);
        if (data.length < PAGE) break;
    }
    return rows;
};

/** The most recent point of each trip, by request id. */
const latestPoints = async (requestIds) => {
    const entries = await Promise.all(requestIds.map(async (id) => {
        const { data } = await supabaseAdmin.from('trip_locations')
            .select('lat, lng, accuracy, speed, heading, recorded_at')
            .eq('request_id', id)
            .order('recorded_at', { ascending: false })
            .limit(1)
            .maybeSingle();
        return [id, data || null];
    }));
    return Object.fromEntries(entries);
};

/** Stores cleaned points; points already stored (same trip and time) are skipped. */
const savePoints = async (requestId, driverId, points) => {
    if (!points.length) return 0;
    const rows = points.map((p) => ({ ...p, request_id: requestId, driver_id: driverId }));
    const { data, error } = await supabaseAdmin.from('trip_locations')
        .upsert(rows, { onConflict: 'request_id,recorded_at', ignoreDuplicates: true })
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
    let q = supabaseAdmin.from('trip_locations').delete({ count: 'exact' }).lt('recorded_at', before);
    if (active.length) q = q.not('request_id', 'in', `(${active.map((r) => r.id).join(',')})`);
    const { count, error } = await q;
    if (error) throw error;
    return count || 0;
};

module.exports = { loadPoints, latestPoints, savePoints, saveGpsSummary, deleteHistoryBefore };
