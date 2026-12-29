/**
 * The machines that stand between a visitor and this server: Cloudflare first, then Render's
 * own, which have private addresses. Each adds the address it was called from to the end of
 * X-Forwarded-For. Express reads that list from the end and passes over the ones named here,
 * so `req.ip` is the visitor. What a visitor writes into that header themself is further to
 * the front and is never reached.
 *
 * Cloudflare's addresses are from https://www.cloudflare.com/ips (29 December 2026). If one is
 * ever missing here, its visitors only share one allowance, as if they were one network.
 */
const CLOUDFLARE = [
    '173.245.48.0/20', '103.21.244.0/22', '103.22.200.0/22', '103.31.4.0/22', '141.101.64.0/18',
    '108.162.192.0/18', '190.93.240.0/20', '188.114.96.0/20', '197.234.240.0/22', '198.41.128.0/17',
    '162.158.0.0/15', '104.16.0.0/13', '104.24.0.0/14', '172.64.0.0/13', '131.0.72.0/22',
    '2400:cb00::/32', '2606:4700::/32', '2803:f800::/32', '2405:b500::/32', '2405:8100::/32',
    '2a06:98c0::/29', '2c0f:f248::/32',
];

module.exports = ['loopback', 'linklocal', 'uniquelocal', ...CLOUDFLARE];
