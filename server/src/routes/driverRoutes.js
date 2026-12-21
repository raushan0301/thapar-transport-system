const express = require('express');
const router = express.Router();
const { supabaseAdmin, supabase } = require('../config/database');

const TRIP_FIELDS = '*, user:users!transport_requests_user_id_fkey(full_name, email, phone, department, designation)';

const { notifyTripFinished } = require('../utils/tripCompletion');
const { upload } = require('../controllers/uploadController');
const { uploadFile } = require('../services/cloudinaryService');
const realtime = require('../realtime/socket');
const { saveGpsSummary } = require('../services/trackingStore');
const logger = require('../utils/logger');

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
            const active = (t) => ['in_progress', 'vehicle_assigned'].includes(t.current_status);
            if (active(a) && !active(b)) return -1;
            if (!active(a) && active(b)) return 1;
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

// ─── Running a trip ────────────────────────────────────────────────────────
//   vehicle_assigned --OTP + opening meter + photo--> in_progress
//   in_progress      --fuel / parking / toll / other charges, each with a receipt-->
//   in_progress      --closing meter + photo--> travel_completed (requester confirms)

const OTP_TRIES = 5;
const OTP_LOCK_MINUTES = 15;

const fail = (res, status, message) => res.status(status).json({ success: false, message });

// The trip, if the caller is the driver assigned to it and it is in one of `statuses`
const loadMyTrip = async (req, res, requestId, statuses) => {
    if (!requestId) { fail(res, 400, 'request_id required'); return null; }
    const db = supabaseAdmin;
    const [{ data: trip }, { data: me }] = await Promise.all([
        db.from('transport_requests').select('*').eq('id', requestId).maybeSingle(),
        db.from('drivers').select('id').eq('user_id', req.user.id).maybeSingle(),
    ]);
    if (!trip) { fail(res, 404, 'Trip not found'); return null; }
    if (!me || trip.driver_id !== me.id) { fail(res, 403, 'This trip is not assigned to you'); return null; }
    if (!statuses.includes(trip.current_status)) {
        const message = {
            vehicle_assigned: 'Start the trip with the OTP first',
            in_progress: 'This trip has already started',
        }[trip.current_status] || 'This trip has already been finished';
        fail(res, 409, message);
        return null;
    }
    return trip;
};

// Checks the requester's OTP for a trip, locking it for a while after too many wrong tries
const checkOtp = async (res, trip, otp) => {
    const db = supabaseAdmin;
    const { data: row } = await db.from('trip_otps').select('*').eq('request_id', trip.id).maybeSingle();
    if (!row) { fail(res, 409, 'This trip has no OTP. Ask the Transport Office.'); return false; }
    if (row.locked_until && new Date(row.locked_until) > new Date()) {
        const mins = Math.ceil((new Date(row.locked_until) - new Date()) / 60000);
        fail(res, 429, `Too many wrong OTPs. Try again in ${mins} minute${mins === 1 ? '' : 's'}.`);
        return false;
    }
    if (String(otp || '').trim() === row.otp) {
        if (row.failed_attempts) await db.from('trip_otps').update({ failed_attempts: 0, locked_until: null }).eq('request_id', trip.id);
        return true;
    }
    const tries = row.failed_attempts + 1;
    const locked = tries >= OTP_TRIES;
    await db.from('trip_otps').update({
        failed_attempts: locked ? 0 : tries,
        locked_until: locked ? new Date(Date.now() + OTP_LOCK_MINUTES * 60000).toISOString() : null,
    }).eq('request_id', trip.id);
    fail(res, 400, locked
        ? `Wrong OTP. Too many tries, so it is locked for ${OTP_LOCK_MINUTES} minutes.`
        : `Wrong OTP. ${OTP_TRIES - tries} tr${OTP_TRIES - tries === 1 ? 'y' : 'ies'} left.`);
    return false;
};

const readNumber = (value) => {
    const n = parseFloat(value);
    return Number.isFinite(n) ? n : null;
};

const requirePhoto = (res, file, what) => {
    if (!file) { fail(res, 400, `Please upload a photo of the ${what}`); return false; }
    if (!file.mimetype.startsWith('image/')) { fail(res, 400, `The ${what} must be a photo (JPG or PNG)`); return false; }
    return true;
};

const tellRequester = (trip, title, message) => supabaseAdmin.from('notifications').insert([{
    user_id: trip.user_id, title, message, type: 'info', related_request_id: trip.id,
}]);

/**
 * POST /api/v1/driver/verify-otp  { request_id, otp }
 * Checks the OTP before the driver fills in the opening meter. Changes nothing.
 */
router.post('/verify-otp', async (req, res) => {
    try {
        const trip = await loadMyTrip(req, res, req.body?.request_id, ['vehicle_assigned']);
        if (!trip) return;
        if (!(await checkOtp(res, trip, req.body?.otp))) return;
        res.json({ success: true, message: 'OTP verified' });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

/**
 * POST /api/v1/driver/start-trip  multipart: request_id, otp, opening_meter, photo
 */
router.post('/start-trip', upload.single('photo'), async (req, res) => {
    try {
        const { request_id, otp } = req.body;
        const trip = await loadMyTrip(req, res, request_id, ['vehicle_assigned']);
        if (!trip) return;
        if (!(await checkOtp(res, trip, otp))) return;

        const opening = readNumber(req.body.opening_meter);
        if (opening === null || opening < 0) return fail(res, 400, 'Please enter the opening meter reading');
        if (!requirePhoto(res, req.file, 'opening meter')) return;

        const photo = await uploadFile(req.file, 'trip-meters');
        const now = new Date().toISOString();
        const { data, error } = await supabaseAdmin.from('transport_requests')
            .update({
                current_status: 'in_progress',
                opening_meter: Math.round(opening),
                opening_meter_photo: photo.url,
                trip_started_at: now,
                updated_at: now,
            })
            .eq('id', trip.id)
            .eq('current_status', 'vehicle_assigned')
            .select('*')
            .maybeSingle();
        if (error) throw error;
        if (!data) return fail(res, 409, 'This trip has already started');

        realtime.emitTripState(data.id, 'on_trip', 'in_progress');
        await tellRequester(data, 'Your Trip Has Started',
            `Your driver has started the trip to ${data.place_of_visit} (${data.request_number}).`);
        res.json({ success: true, message: 'Trip started', trip: data });
    } catch (err) {
        res.status(err.statusCode || 500).json({ success: false, message: err.message });
    }
});

/**
 * POST /api/v1/driver/trip-expense
 * multipart: request_id, kind (fuel|parking|toll|other), receipt,
 *   fuel: litres, rate_per_litre (amount = litres x rate)
 *   others: amount, note (note required for "other")
 */
router.post('/trip-expense', upload.single('receipt'), async (req, res) => {
    try {
        const { request_id, kind } = req.body;
        const trip = await loadMyTrip(req, res, request_id, ['in_progress']);
        if (!trip) return;
        if (!['fuel', 'parking', 'toll', 'other'].includes(kind)) return fail(res, 400, 'Choose fuel, parking, toll or other');

        const note = String(req.body.note || '').trim().slice(0, 500) || null;
        const row = { request_id: trip.id, kind, note, created_by: req.user.id };
        if (kind === 'fuel') {
            const litres = readNumber(req.body.litres);
            const rate = readNumber(req.body.rate_per_litre);
            if (!litres || litres <= 0) return fail(res, 400, 'Please enter the litres of fuel');
            if (!rate || rate <= 0) return fail(res, 400, 'Please enter the fuel rate per litre');
            Object.assign(row, { litres, rate_per_litre: rate, amount: Math.round(litres * rate * 100) / 100 });
        } else {
            const amount = readNumber(req.body.amount);
            if (!amount || amount <= 0) return fail(res, 400, 'Please enter the amount paid');
            if (kind === 'other' && !note) return fail(res, 400, 'Please say what the charge was for');
            row.amount = Math.round(amount * 100) / 100;
        }
        if (!req.file) return fail(res, 400, kind === 'fuel' ? 'Please upload the fuel receipt or a photo of the fuel meter' : 'Please upload the receipt');

        const receipt = await uploadFile(req.file, 'trip-receipts');
        row.receipt_url = receipt.url;
        const { data, error } = await supabaseAdmin.from('trip_expenses').insert([row]).select('*').single();
        if (error) throw error;
        res.json({ success: true, message: 'Saved', expense: data });
    } catch (err) {
        res.status(err.statusCode || 500).json({ success: false, message: err.message });
    }
});

/**
 * DELETE /api/v1/driver/trip-expense/:id  (while the trip is running)
 */
router.delete('/trip-expense/:id', async (req, res) => {
    try {
        const { data: expense } = await supabaseAdmin.from('trip_expenses').select('id, request_id').eq('id', req.params.id).maybeSingle();
        if (!expense) return fail(res, 404, 'Entry not found');
        const trip = await loadMyTrip(req, res, expense.request_id, ['in_progress']);
        if (!trip) return;
        const { error } = await supabaseAdmin.from('trip_expenses').delete().eq('id', expense.id);
        if (error) throw error;
        res.json({ success: true, message: 'Removed' });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

/**
 * POST /api/v1/driver/complete-trip  multipart: request_id, closing_meter, photo, remarks, trip_type
 * Ends a started trip; the requester then confirms it.
 */
router.post('/complete-trip', upload.single('photo'), async (req, res) => {
    try {
        const { request_id, remarks, trip_type } = req.body;
        const trip = await loadMyTrip(req, res, request_id, ['in_progress']);
        if (!trip) return;

        const closing = readNumber(req.body.closing_meter);
        if (closing === null) return fail(res, 400, 'Please enter the closing meter reading');
        if (closing <= Number(trip.opening_meter)) return fail(res, 400, `Closing reading must be more than the opening reading (${trip.opening_meter})`);
        if (!requirePhoto(res, req.file, 'closing meter')) return;

        // Fuel and charges come from the entries made during the trip
        const { data: expenses } = await supabaseAdmin.from('trip_expenses').select('kind, litres, amount').eq('request_id', trip.id);
        const sum = (rows, key) => rows.reduce((total, row) => total + (Number(row[key]) || 0), 0);
        const fuel = (expenses || []).filter((e) => e.kind === 'fuel');
        const charges = (expenses || []).filter((e) => e.kind !== 'fuel');

        const photo = await uploadFile(req.file, 'trip-meters');
        const { data, error } = await supabaseAdmin.from('transport_requests')
            .update({
                current_status: 'travel_completed',
                closing_meter: Math.round(closing),
                closing_meter_photo: photo.url,
                total_distance: Math.round(closing - Number(trip.opening_meter)),
                trip_type: ['official', 'private'].includes(trip_type) ? trip_type : trip.trip_type,
                fuel_consumed: fuel.length ? Math.round(sum(fuel, 'litres') * 100) / 100 : null,
                tolls_parking: charges.length ? Math.round(sum(charges, 'amount') * 100) / 100 : null,
                driver_remarks: String(remarks || '').trim().slice(0, 1000) || null,
                updated_at: new Date().toISOString(),
            })
            .eq('id', trip.id)
            .eq('current_status', 'in_progress')
            .select('*')
            .maybeSingle();
        if (error) throw error;
        if (!data) return fail(res, 409, 'This trip has already been finished');

        // GPS distance check against the meter. Never stops the trip from finishing.
        try {
            Object.assign(data, await saveGpsSummary(data));
        } catch (gpsErr) {
            logger.error('GPS summary failed:', gpsErr.message || gpsErr);
        }
        realtime.emitTripState(data.id, 'ended', 'travel_completed');

        // The driver and vehicle stay busy until the requester confirms the trip
        await notifyTripFinished(supabaseAdmin, data);
        res.json({ success: true, message: 'Trip finished. Sent to the requester to confirm.', trip: data });
    } catch (err) {
        res.status(err.statusCode || 500).json({ success: false, message: err.message });
    }
});

module.exports = router;
