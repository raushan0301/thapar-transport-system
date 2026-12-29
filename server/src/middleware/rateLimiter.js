const crypto = require('crypto');
const rateLimit = require('express-rate-limit');
const { RATE_LIMIT_WINDOW_MS, RATE_LIMIT_MAX_REQUESTS } = require('../config/constants');

/**
 * The network a visitor comes from. With IPv6 one home or office has a whole /64 block of
 * addresses (the first four groups), so the block counts as one.
 */
const networkOf = (req) => {
    const ip = (req.ip || '').replace(/^::ffff:/, '');
    if (!ip.includes(':')) return ip;
    const [front, back] = ip.split('::').map((part) => part.split(':').filter(Boolean));
    const zeros = back ? Array(8 - front.length - back.length).fill('0') : [];
    return [...front, ...zeros, ...(back || [])].slice(0, 4).join(':');
};

// Everyone on the campus network can share one public IP address, so limits are
// counted per signed-in session rather than per IP. The key is a hash of the
// session's token: it can't be guessed, so nobody can use up someone else's limit.
const sessionKey = (req) => {
    const header = req.headers.authorization;
    if (header && header.startsWith('Bearer ') && header.length > 20) {
        return 'session:' + crypto.createHash('sha256').update(header.slice(7)).digest('base64url');
    }
    return 'network:' + networkOf(req);
};

const tooMany = (message) => ({
    success: false,
    error: { message, statusCode: 429 }
});

/**
 * Per person: each signed-in session gets its own allowance.
 * Requests without a sign-in share one allowance per network. The wake-up call every page
 * makes when it opens is left out: it must not use up what registering needs.
 */
const perUserLimiter = rateLimit({
    windowMs: RATE_LIMIT_WINDOW_MS,
    max: RATE_LIMIT_MAX_REQUESTS,
    keyGenerator: sessionKey,
    skip: (req) => req.path === '/v1/health',
    message: tooMany('Too many requests, please wait a few minutes and try again'),
    standardHeaders: true,
    legacyHeaders: false
});

/**
 * Per network: a high ceiling so one address can't flood the server, for example
 * by sending made-up tokens. Set well above what a whole campus normally sends: an open page
 * makes about 45 requests in 15 minutes, so this is some 600 pages at the same time.
 */
const perNetworkLimiter = rateLimit({
    windowMs: RATE_LIMIT_WINDOW_MS,
    max: parseInt(process.env.RATE_LIMIT_NETWORK_MAX, 10) || 30000,
    keyGenerator: networkOf,
    message: tooMany('Too many requests from this network, please try again later'),
    standardHeaders: false,
    legacyHeaders: false
});

const apiLimiter = (req, res, next) =>
    perNetworkLimiter(req, res, (err) => (err ? next(err) : perUserLimiter(req, res, next)));

/**
 * File uploads, per person
 */
const uploadLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: 100, // 100 uploads per 15 minutes
    keyGenerator: sessionKey,
    message: tooMany('Too many upload requests, please try again later')
});

/**
 * PDF/Excel generation, per person
 */
const exportLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: 20, // 20 exports per 15 minutes
    keyGenerator: sessionKey,
    message: tooMany('Too many export requests, please try again later')
});

/**
 * GPS uploads from a driver's phone, per person: a batch every 10-30 seconds
 * through a whole trip, kept apart from the normal allowance.
 */
const trackingLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: parseInt(process.env.RATE_LIMIT_TRACKING_MAX, 10) || 300,
    keyGenerator: sessionKey,
    message: tooMany('Too many location uploads, please slow down')
});

module.exports = {
    apiLimiter,
    trackingLimiter,
    uploadLimiter,
    exportLimiter
};
