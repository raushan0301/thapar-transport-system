/**
 * Runs every minute inside the server:
 *  - when a trip's tracking window opens (30 minutes before), tells the driver that
 *    location sharing has started and the requester that they can watch the driver coming
 *  - spots live-state changes ("Not sharing", "Signal lost", ...) and sends them to the
 *    maps over WebSockets
 *
 * On Render's free plan the server sleeps when idle, so this can miss a minute or two.
 * The driver app sets its own alarms as well, and the maps work out the state on load.
 */
const { supabaseAdmin } = require('../config/database');
const { isTrackingOpen, liveState } = require('../services/trackingService');
const { latestPoints } = require('../services/trackingStore');
const realtime = require('./socket');
const logger = require('../utils/logger');

const EVERY_MS = 60 * 1000;
const lastStates = new Map(); // request id -> last state sent
let timer = null;
let running = false;

const notify = (rows) => rows.length && supabaseAdmin.from('notifications').insert(rows);

const tick = async () => {
    if (running) return;
    running = true;
    try {
        const { data: trips, error } = await supabaseAdmin.from('transport_requests')
            .select('id, request_number, user_id, driver_id, current_status, date_of_visit, time_of_visit, place_of_visit, trip_started_at, tracking_reminder_sent_at, driver:drivers(user_id)')
            .in('current_status', ['vehicle_assigned', 'in_progress']);
        if (error) throw error;

        const now = new Date();

        // 1. Tracking windows that have just opened
        const opening = trips.filter((t) => t.current_status === 'vehicle_assigned'
            && !t.tracking_reminder_sent_at && isTrackingOpen(t, now));
        for (const t of opening) {
            // Mark first, so two servers never send the same message twice
            const { data: marked } = await supabaseAdmin.from('transport_requests')
                .update({ tracking_reminder_sent_at: now.toISOString() })
                .eq('id', t.id).is('tracking_reminder_sent_at', null)
                .select('id');
            if (!marked?.length) continue;
            const time = (t.time_of_visit || '').slice(0, 5);
            await notify([
                t.driver?.user_id && {
                    user_id: t.driver.user_id,
                    title: 'Trip Starting Soon: Location Sharing On',
                    message: `Your trip ${t.request_number} to ${t.place_of_visit} is at ${time}. Your location is now shared with the requester. Head to the pickup point.`,
                    type: 'info',
                    related_request_id: t.id,
                },
                {
                    user_id: t.user_id,
                    title: 'Your Driver Is On the Way Soon',
                    message: `Your trip ${t.request_number} is at ${time}. Open the request to watch your driver coming.`,
                    type: 'info',
                    related_request_id: t.id,
                },
            ].filter(Boolean));
        }

        // 2. Live-state changes for the maps
        const last = await latestPoints(trips.map((t) => t.id));
        const seen = new Set();
        for (const t of trips) {
            seen.add(t.id);
            const state = liveState(t, last[t.id]?.recorded_at, now);
            if (lastStates.get(t.id) !== state) {
                lastStates.set(t.id, state);
                realtime.emitTripState(t.id, state, t.current_status);
            }
        }
        // Trips that left the active list (finished, cancelled...)
        for (const id of lastStates.keys()) {
            if (!seen.has(id)) {
                lastStates.delete(id);
                realtime.emitTripState(id, 'ended', null);
            }
        }
    } catch (err) {
        logger.error('Tracking job failed:', err.message || err);
    } finally {
        running = false;
    }
};

const start = () => {
    if (timer || process.env.TRACKING_JOB === 'off') return;
    timer = setInterval(tick, EVERY_MS);
    timer.unref?.();
    setTimeout(tick, 5000).unref?.();
};

const stop = () => {
    if (timer) clearInterval(timer);
    timer = null;
};

module.exports = { start, stop, tick };
