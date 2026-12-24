/**
 * Live updates over WebSockets (Socket.IO), run by this server so it moves to AWS as is.
 *
 * Rooms:
 *   trip:<request id>  the requester, their head, the Admin, the Registrar and the trip's driver
 *   fleet              Admins only: every active trip
 *
 * Events sent to the browser:
 *   location    { request_id, lat, lng, speed, heading, accuracy, recorded_at }
 *   trip-state  { request_id, state, current_status }
 */
const { Server } = require('socket.io');
const { verifyToken } = require('../middleware/auth');
const { supabaseAdmin } = require('../config/database');
const { isTripHead } = require('../utils/tripHelpers');
const logger = require('../utils/logger');

let io = null;

// Who may watch a trip: whoever asked for it, their head, the Admin and Registrar, and its driver
const canWatchTrip = async (profile, requestId) => {
    if (['admin', 'registrar'].includes(profile.role)) return true;
    const { data: trip } = await supabaseAdmin.from('transport_requests')
        .select('user_id, driver_id, head_id, custom_head_email').eq('id', requestId).maybeSingle();
    if (!trip) return false;
    if (trip.user_id === profile.id || isTripHead(profile, trip)) return true;
    if (!trip.driver_id) return false;
    const { data: driver } = await supabaseAdmin.from('drivers')
        .select('id').eq('user_id', profile.id).maybeSingle();
    return !!driver && driver.id === trip.driver_id;
};

// Checks the sign-in token sent when the socket connects, the same way as API calls
const authenticate = (socket, next) => {
    const token = socket.handshake.auth?.token;
    if (!token) return next(new Error('Sign in required'));
    const req = { headers: { authorization: `Bearer ${token}` } };
    verifyToken(req, {}, (err) => {
        if (err) return next(new Error('Sign in required'));
        socket.data.profile = req.profile;
        next();
    });
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const init = (httpServer, allowedOrigins) => {
    io = new Server(httpServer, {
        path: '/socket.io',
        cors: { origin: allowedOrigins, credentials: true },
        pingInterval: 25000,
        pingTimeout: 20000,
    });

    io.use(authenticate);

    io.on('connection', (socket) => {
        const profile = socket.data.profile;

        // Runs a handler safely. Messages come from browsers, so they may be in any shape:
        // the reply callback is whichever argument is a function, if any, and an error
        // inside a handler must never stop the server.
        const on = (event, handler) => socket.on(event, async (...args) => {
            const callback = args.find((a) => typeof a === 'function');
            let replied = false;
            const reply = (value) => {
                if (replied || !callback) return;
                replied = true;
                try { callback(value); } catch { /* the browser went away */ }
            };
            try {
                await handler(args.filter((a) => typeof a !== 'function'), reply);
            } catch (err) {
                logger.error(`Live tracking ${event} failed:`, err.message || err);
                reply({ ok: false, message: 'Something went wrong' });
            }
        });

        on('watch-trip', async ([requestId], reply) => {
            if (typeof requestId !== 'string' || !UUID.test(requestId)) return reply({ ok: false, message: 'Unknown trip' });
            if (!(await canWatchTrip(profile, requestId))) return reply({ ok: false, message: 'Not allowed' });
            socket.join(`trip:${requestId}`);
            reply({ ok: true });
        });

        on('unwatch-trip', ([requestId]) => {
            if (typeof requestId === 'string') socket.leave(`trip:${requestId}`);
        });

        on('watch-fleet', (_args, reply) => {
            if (profile?.role !== 'admin') return reply({ ok: false, message: 'Admins only' });
            socket.join('fleet');
            reply({ ok: true });
        });
    });

    logger.info('Live tracking WebSockets ready');
    return io;
};

/** Sends a trip's newest point and live state to everyone watching it, and to the Admin fleet map. */
const emitLocation = (requestId, point, state) => {
    if (!io || !point) return;
    const payload = { request_id: requestId, ...point, state };
    io.to(`trip:${requestId}`).to('fleet').emit('location', payload);
};

/** Tells watchers that a trip's live state changed (for example "Signal lost"). */
const emitTripState = (requestId, state, currentStatus) => {
    if (!io) return;
    io.to(`trip:${requestId}`).to('fleet').emit('trip-state', {
        request_id: requestId, state, current_status: currentStatus,
    });
};

/**
 * A shared trip's newest point: each passenger's request room gets it under their own
 * request id; the fleet map gets it once, under the trip id.
 */
const emitSharedLocation = (tripId, requestIds, point, state) => {
    if (!io || !point) return;
    requestIds.forEach((id) => io.to(`trip:${id}`).emit('location', { request_id: id, trip_id: tripId, ...point }));
    io.to('fleet').emit('location', { request_id: null, trip_id: tripId, ...point, state });
};

/** A shared trip's live state, to each passenger and the fleet map. */
const emitSharedState = (tripId, requestIds, state, tripStatus) => {
    if (!io) return;
    requestIds.forEach((id) => io.to(`trip:${id}`).emit('trip-state', { request_id: id, trip_id: tripId, state, current_status: null }));
    io.to('fleet').emit('trip-state', { request_id: null, trip_id: tripId, state, trip_status: tripStatus });
};

/** Tells a passenger's map that their stops changed (picked up, dropped, re-planned). */
const emitStops = (tripId, requestIds) => {
    if (!io) return;
    requestIds.forEach((id) => io.to(`trip:${id}`).emit('trip-stops', { request_id: id, trip_id: tripId }));
    io.to('fleet').emit('trip-stops', { request_id: null, trip_id: tripId });
};

module.exports = { init, emitLocation, emitTripState, emitSharedLocation, emitSharedState, emitStops };
