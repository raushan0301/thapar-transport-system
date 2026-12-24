// Helpers shared by the driver's single-trip and shared-trip routes
const { supabaseAdmin } = require('../config/database');

const fail = (res, status, message) => res.status(status).json({ success: false, message });

const OTP_TRIES = 5;
const OTP_LOCK_MINUTES = 15;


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

// Whether this person is the head a request was sent to
const isTripHead = (profile, trip) => profile?.role === 'head'
    && (trip.head_id === profile.id || (!!profile.email && trip.custom_head_email === profile.email));

module.exports = { fail, isTripHead, checkOtp, readNumber, requirePhoto, OTP_TRIES };
