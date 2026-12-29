const express = require('express');
const router = express.Router();
const { supabaseAdmin } = require('../config/database');
const { verifyToken } = require('../middleware/auth');
const { isTripHead } = require('../utils/tripHelpers');
const { confirmTrip, disputeTrip } = require('../utils/tripCompletion');
const { carLogsOf } = require('../services/tripService');

// The request, for everyone involved in it: whoever asked for it, its head, its driver, the
// Registrar and the Admin. Anyone else gets an answer that refuses, and null comes back here.
const loadInvolved = async (req, res) => {
    const { data: trip, error } = await supabaseAdmin.from('transport_requests')
        .select('id, user_id, head_id, custom_head_email, driver:drivers(user_id)')
        .eq('id', req.params.requestId).maybeSingle();
    if (error) throw error;
    if (!trip) {
        res.status(404).json({ success: false, message: 'Request not found' });
        return null;
    }
    const office = ['admin', 'registrar'].includes(req.profile.role);
    const staff = office || trip.driver?.user_id === req.user.id;
    if (!staff && trip.user_id !== req.user.id && !isTripHead(req.profile, trip)) {
        res.status(403).json({ success: false, message: 'You cannot see this trip' });
        return null;
    }
    return { trip, office, staff };
};

// GET /api/v1/requests/:requestId/approvals
// Who approved or rejected the request, for everyone involved in it. The database itself would
// show the Registrar only their own decisions.
router.get('/:requestId/approvals', async (req, res) => {
    try {
        const { requestId } = req.params;
        if (!await loadInvolved(req, res)) return;

        // Fetch approval history (approved, rejected) with approver details
        const { data: approvalsData, error } = await supabaseAdmin
            .from('approvals')
            .select(`
                *,
                approver:users!approvals_approver_id_fkey(full_name, email)
            `)
            .eq('request_id', requestId)
            .in('action', ['approved', 'rejected'])
            .order('approved_at', { ascending: true });

        if (error) {
            throw error;
        }

        return res.json({ success: true, data: approvalsData });
    } catch (err) {
        console.error('Error fetching approvals:', err);
        return res.status(500).json({ success: false, message: err.message || 'Failed to fetch approval timeline' });
    }
});

// GET /api/v1/requests/:requestId/expenses
// Fuel and charges of a trip with their receipts, for everyone involved in it. A trip planned
// by the office keeps them with the car, together with the meter photos: those come in `car_trips`.
router.get('/:requestId/expenses', async (req, res) => {
    try {
        const involved = await loadInvolved(req, res);
        if (!involved) return;
        const { trip, office, staff } = involved;

        const [{ data, error: listError }, cars] = await Promise.all([
            supabaseAdmin.from('trip_expenses')
                .select('*').eq('request_id', trip.id).order('created_at', { ascending: true }),
            carLogsOf(trip.id),
        ]);
        if (listError) throw listError;
        return res.json({
            success: true,
            expenses: data,
            car_trips: cars.map((c) => ({
                ...c,
                // The driver's remarks on a shared car may be about the other passengers
                driver_remarks: staff || !c.shared_with ? c.driver_remarks : null,
                // Everyone sees that a reading was corrected; who did it and why is for the office
                correction: c.correction && (office ? c.correction : { at: c.correction.at, from: c.correction.from }),
            })),
        });
    } catch (err) {
        return res.status(500).json({ success: false, message: err.message || 'Failed to load fuel and charges' });
    }
});

// The person who requested a trip reviews it after the driver has finished.
// Only they may confirm it (or report a problem); the trip must be waiting on them.
const loadOwnFinishedTrip = async (req, res) => {
    if (!supabaseAdmin) {
        res.status(500).json({ success: false, message: 'Admin client not configured' });
        return null;
    }
    const { data: trip, error } = await supabaseAdmin
        .from('transport_requests').select('*').eq('id', req.params.requestId).maybeSingle();
    if (error) throw error;
    if (!trip) {
        res.status(404).json({ success: false, message: 'Request not found' });
        return null;
    }
    if (trip.user_id !== req.user.id) {
        res.status(403).json({ success: false, message: 'Only the person who requested this trip can do this' });
        return null;
    }
    if (trip.current_status !== 'travel_completed') {
        res.status(409).json({ success: false, message: 'This trip is not waiting for your confirmation' });
        return null;
    }
    return trip;
};

// POST /api/v1/requests/:requestId/confirm-trip
router.post('/:requestId/confirm-trip', async (req, res) => {
    try {
        const trip = await loadOwnFinishedTrip(req, res);
        if (!trip) return;
        const done = await confirmTrip(supabaseAdmin, trip);
        if (!done) return res.status(409).json({ success: false, message: 'This trip was already confirmed, or has just changed. Refresh the page and check it' });
        return res.json({ success: true, message: 'Trip confirmed' });
    } catch (err) {
        console.error('Error confirming trip:', err);
        return res.status(500).json({ success: false, message: err.message || 'Failed to confirm the trip' });
    }
});

// POST /api/v1/requests/:requestId/report-trip-problem  { note }
router.post('/:requestId/report-trip-problem', async (req, res) => {
    try {
        const note = String(req.body?.note || '').trim().slice(0, 1000);
        if (!note) return res.status(400).json({ success: false, message: 'Please describe the problem' });
        const trip = await loadOwnFinishedTrip(req, res);
        if (!trip) return;
        const done = await disputeTrip(supabaseAdmin, trip, note);
        if (!done) return res.status(409).json({ success: false, message: 'This trip was already reviewed' });
        return res.json({ success: true, message: 'Problem reported to the Transport Office' });
    } catch (err) {
        console.error('Error reporting trip problem:', err);
        return res.status(500).json({ success: false, message: err.message || 'Failed to report the problem' });
    }
});

module.exports = router;
