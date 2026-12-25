/**
 * The driver app sends the car's location from Android itself, also while the phone is locked,
 * the app is closed or the phone has restarted. The website's sign-in lasts an hour and is
 * renewed by the page, which isn't running then, so the phone gets its own key.
 *
 * The key can only be used to send trip locations and to read that driver's own trip schedule
 * (see middleware/phoneKeyAuth). It is signed, not stored: the signing secret is made from a
 * key the server already has, so there is nothing new to set up.
 */
const crypto = require('crypto');

const DAY = 24 * 60 * 60 * 1000;
const LASTS_MS = 14 * DAY;
const RENEW_BEFORE_MS = 10 * DAY; // renewed about every 4 days while the app is in use
const PREFIX = 'ttmsphone.';

const secret = () => {
    const base = process.env.SUPABASE_SERVICE_ROLE_KEY;
    return base ? crypto.createHmac('sha256', base).update('ttms-phone-key-v1').digest() : null;
};
const sign = (body) => crypto.createHmac('sha256', secret()).update(body).digest('base64url');

/** A new key for this driver's phone, or null if the server can't sign one. */
const makePhoneKey = (userId, now = Date.now()) => {
    if (!secret()) return null;
    const expires = now + LASTS_MS;
    const body = Buffer.from(JSON.stringify({ u: userId, e: expires })).toString('base64url');
    return { key: `${PREFIX}${body}.${sign(body)}`, expires_at: new Date(expires).toISOString() };
};

const isPhoneKey = (token) => typeof token === 'string' && token.startsWith(PREFIX);

/** { userId, renew } if the key is ours and still valid, else null. */
const readPhoneKey = (token, now = Date.now()) => {
    if (!isPhoneKey(token) || !secret()) return null;
    const [body, signature, extra] = token.slice(PREFIX.length).split('.');
    if (!body || !signature || extra !== undefined) return null;
    const given = Buffer.from(signature);
    const right = Buffer.from(sign(body));
    if (given.length !== right.length || !crypto.timingSafeEqual(given, right)) return null;
    try {
        const { u: userId, e: expires } = JSON.parse(Buffer.from(body, 'base64url').toString());
        if (!userId || !(expires > now)) return null;
        return { userId, renew: expires - now < RENEW_BEFORE_MS };
    } catch {
        return null;
    }
};

module.exports = { makePhoneKey, readPhoneKey, isPhoneKey };
