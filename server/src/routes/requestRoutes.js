const express = require('express');
const router = express.Router();
const { supabaseAdmin } = require('../config/database');
const { verifyToken } = require('../middleware/auth');
const { fail, isTripHead, loadInvolved } = require('../utils/tripHelpers');
const { confirmTrip, disputeTrip } = require('../utils/tripCompletion');
const { carLogsOf } = require('../services/tripService');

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

// Who decides at which step, and where an approved request goes next. The Admin can only turn
// down a request that waits for a vehicle: giving it one is the approval.
const DECIDES = {
    head: { at: ['pending_head'], next: 'pending_registrar', name: 'your department head' },
    registrar: { at: ['pending_registrar'], next: 'approved_awaiting_vehicle', name: 'the Registrar' },
    admin: { at: ['pending_vehicle', 'approved_awaiting_vehicle'], next: null, name: 'the Transport Office' },
};
const NEXT = {
    pending_registrar: { role: 'registrar', title: 'New Request for Approval', type: 'new_request', text: 'has been approved by the Head and is waiting for your approval.', then: 'It now goes to the Registrar.' },
    approved_awaiting_vehicle: { role: 'admin', title: 'Vehicle Assignment Pending', type: 'info', text: 'has been approved by the Registrar. Please assign a vehicle.', then: 'The Transport Office will assign a vehicle.' },
};

// POST /api/v1/requests/:requestId/decision  { action: 'approved' | 'rejected', comment }
// The request moves on first, and only from the step it is waiting at. So a request that was
// cancelled or decided meanwhile is refused, and nothing is written in its history.
router.post('/:requestId/decision', async (req, res) => {
    try {
        const { action } = req.body || {};
        const comment = String(req.body?.comment || '').trim().slice(0, 1000);
        const role = req.profile.role;
        const step = DECIDES[role];
        if (!step || !['approved', 'rejected'].includes(action) || (action === 'approved' && !step.next)) return fail(res, 403, 'You cannot decide on this request');
        if (action === 'rejected' && !comment) return fail(res, 400, 'Please write why it is rejected');

        const db = supabaseAdmin;
        const { data: request, error } = await db.from('transport_requests')
            .select('id, request_number, user_id, head_id, custom_head_email, current_status, updated_at').eq('id', req.params.requestId).maybeSingle();
        if (error) throw error;
        if (!request) return fail(res, 404, 'Request not found');
        if (role === 'head' && !isTripHead(req.profile, request)) return fail(res, 403, 'This request was not sent to you');
        const before = request.current_status;
        if (!step.at.includes(before)) {
            return fail(res, 409, before === 'cancelled' ? 'This request has been cancelled, so it can no longer be decided.' : 'This request is no longer waiting for you.');
        }

        const now = new Date().toISOString();
        const { data: moved, error: moveError } = await db.from('transport_requests')
            .update({ current_status: action === 'approved' ? step.next : 'rejected', updated_at: now })
            .eq('id', request.id).eq('current_status', before).select('id, current_status').maybeSingle();
        if (moveError) throw moveError;
        if (!moved) return fail(res, 409, 'This request has just changed. Refresh the page and check it.');

        const { error: logError } = await db.from('approvals').insert([{
            request_id: request.id, approver_id: req.user.id, approver_role: role, action, comment: comment || null, approved_at: now,
        }]);
        if (logError) {
            // Never a decision without a record of who made it
            await db.from('transport_requests').update({ current_status: before, updated_at: request.updated_at }).eq('id', request.id).eq('current_status', moved.current_status);
            throw logError;
        }

        const next = NEXT[moved.current_status];
        const { data: waiting } = next ? await db.from('users').select('id').eq('role', next.role) : { data: [] };
        await db.from('notifications').insert([
            {
                user_id: request.user_id,
                title: action === 'approved' ? 'Request Approved' : 'Request Rejected',
                message: `Your request ${request.request_number} was ${action} by ${step.name}. ${action === 'approved' ? next.then : `Reason: ${comment}`}`,
                type: action === 'approved' ? 'approval' : 'rejection',
                related_request_id: request.id,
            },
            ...(waiting || []).map((u) => ({
                user_id: u.id, title: next.title, message: `Request ${request.request_number} ${next.text}`, type: next.type, related_request_id: request.id,
            })),
        ]);
        return res.json({ success: true, message: `Request ${request.request_number} ${action}` });
    } catch (err) {
        console.error('Error saving a decision:', err);
        return fail(res, 500, 'The decision could not be saved. Please try again.');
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
