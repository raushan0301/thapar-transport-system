const { supabaseAdmin } = require('../config/database');
const { readPhoneKey, isPhoneKey } = require('../services/phoneKey');

// All a phone key may be used for
const ALLOWED = ['POST /points', 'GET /my-schedule'];

const CHECKED_FOR_MS = 30 * 1000;
const checked = new Map(); // user id -> { profile, until }

const driverProfile = async (userId) => {
    const hit = checked.get(userId);
    if (hit && hit.until > Date.now()) return hit.profile;
    const { data, error } = await supabaseAdmin.from('users').select('*').eq('id', userId).maybeSingle();
    if (error) throw error;
    if (checked.size >= 500) checked.clear();
    checked.set(userId, { profile: data, until: Date.now() + CHECKED_FOR_MS });
    return data;
};

/**
 * Lets the driver app's own key (services/phoneKey) in on the two tracking calls it is for.
 * Everything else goes on to the normal sign-in check, which refuses a phone key.
 */
const phoneKeyAuth = async (req, res, next) => {
    const token = (req.headers.authorization || '').replace(/^Bearer /, '');
    if (!isPhoneKey(token)) return next();
    const refuse = () => res.status(401).json({ success: false, message: 'Open the TTMS app to sign in again' });
    if (!ALLOWED.includes(`${req.method} ${req.path.replace(/\/$/, '')}`)) return refuse();
    const key = readPhoneKey(token);
    if (!key) return refuse();
    try {
        const profile = await driverProfile(key.userId);
        if (profile?.role !== 'driver') return refuse(); // removed, or no longer a driver
        req.user = { id: profile.id };
        req.profile = profile;
        req.phoneKey = key;
        return next();
    } catch (err) {
        return res.status(503).json({ success: false, message: 'Try again in a moment' });
    }
};

module.exports = { phoneKeyAuth };
