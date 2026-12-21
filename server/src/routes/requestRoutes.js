const express = require('express');
const router = express.Router();
const { supabaseAdmin } = require('../config/database');
const { verifyToken } = require('../middleware/auth');
const { confirmTrip, disputeTrip } = require('../utils/tripCompletion');

// GET /api/v1/requests/:requestId/approvals
// Bypass RLS to fetch all approvals for a specific request
router.get('/:requestId/approvals', async (req, res) => {
    try {
        const { requestId } = req.params;
        
        if (!supabaseAdmin) {
            return res.status(500).json({ success: false, message: 'Admin client not configured' });
        }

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
        if (!done) return res.status(409).json({ success: false, message: 'This trip was already confirmed' });
        return res.json({ success: true, message: 'Trip confirmed', data: done });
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
        return res.json({ success: true, message: 'Problem reported to the Transport Office', data: done });
    } catch (err) {
        console.error('Error reporting trip problem:', err);
        return res.status(500).json({ success: false, message: err.message || 'Failed to report the problem' });
    }
});

module.exports = router;
