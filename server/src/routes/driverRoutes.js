const express = require('express');
const router = express.Router();
const { supabaseAdmin, supabase } = require('../config/database');
const { appendDriverLog } = require('../utils/driverLog');
const logger = require('../utils/logger');

const TRIP_FIELDS = '*, user:users!transport_requests_user_id_fkey(full_name, email, phone, department, designation)';

const { notifyTripFinished } = require('../utils/tripCompletion');

const toNumber = (value) => {
    const number = parseFloat(value);
    return Number.isFinite(number) ? number : null;
};

/**
 * GET /api/v1/driver/trips?user_id=xxx
 * Returns all trips assigned to a driver, using service role to bypass RLS.
 * Also returns requester details joined from users table.
 */
router.get('/trips', async (req, res) => {
    try {
        const { user_id } = req.query;
        if (!user_id) {
            return res.status(400).json({ success: false, message: 'user_id required' });
        }

        // IDOR Protection
        const isManager = ['admin', 'registrar', 'head'].includes(req.profile?.role);
        if (user_id !== req.user.id && !isManager) {
            return res.status(403).json({ success: false, message: 'Unauthorized' });
        }

        const db = supabaseAdmin || supabase;

        // verifyToken has already loaded the caller's own profile
        let userProfile = req.profile;
        if (user_id !== req.user.id) {
            ({ data: userProfile } = await db.from('users').select('*').eq('id', user_id).maybeSingle());
        }

        // The database is far from this server, so everything is asked for at once
        const none = { data: [] };
        const [driverResult, linkedTrips, namedTrips, notified] = await Promise.all([
            db.from('drivers').select('*, vehicle:vehicles(*)').eq('user_id', user_id).maybeSingle(),
            db.from('transport_requests')
                .select(`${TRIP_FIELDS}, driver:drivers!inner(user_id)`)
                .eq('driver.user_id', user_id),
            userProfile?.full_name
                ? db.from('transport_requests').select(TRIP_FIELDS).ilike('driver_name', `%${userProfile.full_name}%`)
                : none,
            db.from('notifications')
                .select(`request:transport_requests(${TRIP_FIELDS})`)
                .eq('user_id', user_id)
                .not('related_request_id', 'is', null)
        ]);

        // Driver accounts not linked by user_id are matched by name or phone instead
        let driverRecord = driverResult.data;
        let matchedTrips = none;
        if (!driverRecord && userProfile) {
            ({ data: driverRecord } = await db.from('drivers')
                .select('*, vehicle:vehicles(*)')
                .or(`full_name.ilike.%${userProfile.full_name}%,phone.eq.${userProfile.phone || 'none'}`)
                .maybeSingle());

            if (driverRecord) {
                matchedTrips = await db.from('transport_requests').select(TRIP_FIELDS).eq('driver_id', driverRecord.id);
            }
        }

        const failed = [linkedTrips, namedTrips, notified, matchedTrips].find(result => result.error);
        if (failed) throw failed.error;

        const tripMap = new Map();
        [
            ...linkedTrips.data.map(({ driver, ...trip }) => trip),
            ...namedTrips.data,
            ...matchedTrips.data,
            ...notified.data.map(n => n.request).filter(Boolean)
        ].forEach(trip => tripMap.set(trip.id, trip));

        const allTrips = Array.from(tripMap.values()).sort((a, b) => {
            if (a.current_status === 'vehicle_assigned' && b.current_status !== 'vehicle_assigned') return -1;
            if (a.current_status !== 'vehicle_assigned' && b.current_status === 'vehicle_assigned') return 1;
            return new Date(b.date_of_visit || b.submitted_at) - new Date(a.date_of_visit || a.submitted_at);
        });

        res.json({
            success: true,
            trips: allTrips,
            driver: driverRecord,
            profile: userProfile && {
                full_name: userProfile.full_name,
                phone: userProfile.phone,
                department: userProfile.department,
                designation: userProfile.designation
            }
        });

    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

/**
 * POST /api/v1/driver/complete-trip
 * Marks a trip as travel_completed (driver side completion)
 */
router.post('/complete-trip', async (req, res) => {
    try {
        const { 
            request_id, 
            opening_meter,
            closing_meter,
            fuel_consumed,
            tolls_parking,
            remarks,
            trip_type,
            total_distance
        } = req.body;

        if (!request_id) {
            return res.status(400).json({ success: false, message: 'request_id required' });
        }

        const db = supabaseAdmin || supabase;

        // 1. Fetch current trip to preserve existing purpose/logs
        const { data: trip } = await db.from('transport_requests').select('*').eq('id', request_id).maybeSingle();
        if (!trip) return res.status(404).json({ success: false, message: 'Trip not found' });

        // Only the driver assigned to this trip (or a manager) may complete it.
        const isManager = ['admin', 'registrar'].includes(req.profile?.role);
        if (!isManager) {
            const { data: callerDriver } = await db.from('drivers')
                .select('id')
                .eq('user_id', req.user.id)
                .maybeSingle();

            if (!callerDriver || trip.driver_id !== callerDriver.id) {
                return res.status(403).json({ success: false, message: 'Unauthorized to complete this trip' });
            }
        }

        if (trip.current_status !== 'vehicle_assigned') {
            return res.status(409).json({ success: false, message: 'This trip has already been finished' });
        }

        // 2. Update trip status and meter readings
        const updateObj = {
            current_status: 'travel_completed',
            updated_at: new Date().toISOString(),
            trip_type: trip_type || trip.trip_type
        };
        if (opening_meter) updateObj.opening_meter = parseInt(opening_meter);
        if (closing_meter) updateObj.closing_meter = parseInt(closing_meter);
        if (total_distance) updateObj.total_distance = Math.round(parseFloat(total_distance));

        const driverLog = {
            fuel_consumed: toNumber(fuel_consumed),
            tolls_parking: toNumber(tolls_parking),
            driver_remarks: remarks?.trim() || null
        };
        const saveTrip = (fields) => db.from('transport_requests').update(fields).eq('id', request_id).select('*');

        // 3. Save the driver's log in its own columns
        let { data: updatedData, error } = await saveTrip({ ...updateObj, ...driverLog });

        // PGRST204 / 42703: add_driver_log_fields.sql hasn't been run on this database yet
        if (error && ['PGRST204', '42703'].includes(error.code)) {
            logger.warn('Driver log columns are missing, saving the log with the purpose. Run add_driver_log_fields.sql.');
            const hasLog = Object.values(driverLog).some(value => value !== null);
            ({ data: updatedData, error } = await saveTrip({
                ...updateObj,
                ...(hasLog && { purpose: appendDriverLog(trip.purpose, driverLog) })
            }));
        }
        if (error) throw error;

        let tripResult = updatedData?.[0] || trip;

        // 4. The driver and vehicle stay busy until the requester confirms the trip.
        //    Ask the requester to review it.
        await notifyTripFinished(db, tripResult);

        res.json({ 
            success: true, 
            message: 'Trip details logged successfully. Sent to the requester to confirm.',
            trip: tripResult
        });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

module.exports = router;
