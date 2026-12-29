/**
 * The daily backups, for the Admin only (mounted at /api/v1/backups):
 *   GET  /                the backups there are
 *   POST /                make one now
 *   GET  /:name/link      a download address, valid for one minute
 *   GET  /:name/missing   what is in it and not in the database any more
 *   POST /:name/put-back  { seen: { kind: count } }  puts that back (services/restoreService.js)
 */
const express = require('express');
const router = express.Router();
const { supabaseAdmin } = require('../config/database');
const { isAdmin } = require('../middleware/roleCheck');
const { logEvent } = require('../services/auditLog');
const { fail } = require('../utils/tripHelpers');
const backups = require('../services/backupService');
const restore = require('../services/restoreService');
const logger = require('../utils/logger');

router.use(isAdmin);

const handle = (fn) => async (req, res) => {
    try {
        await fn(req, res);
    } catch (err) {
        logger.error(`Backups ${req.method} failed:`, err.message || err);
        fail(res, 500, 'The backups could not be reached. Please try again.');
    }
};
const note = (req, what, name) => logEvent(supabaseAdmin, 'backup', 'backup', null, { by: req.profile.full_name || 'Admin', what, name });

router.get('/', handle(async (req, res) => {
    res.json({ success: true, backups: await backups.list(), keep_days: backups.KEEP_DAYS });
}));

router.post('/', handle(async (req, res) => {
    const made = await backups.make({ byHand: true });
    await note(req, 'made', made.name);
    res.json({ success: true, message: `Backup made: ${made.rows.toLocaleString('en-IN')} records`, backups: await backups.list() });
}));

router.get('/:name/link', handle(async (req, res) => {
    const { name } = req.params;
    if (!backups.NAME.test(name)) return fail(res, 404, 'There is no such backup');
    const url = await backups.link(name);
    await note(req, 'downloaded', name); // it holds everybody's data
    return res.json({ success: true, url });
}));

const known = (req, res, next) => (backups.NAME.test(req.params.name) ? next() : fail(res, 404, 'There is no such backup'));

router.get('/:name/missing', known, handle(async (req, res) => {
    res.json({ success: true, ...await restore.look(req.params.name) });
}));

let busy = false;
router.post('/:name/put-back', known, handle(async (req, res) => {
    const seen = req.body?.seen;
    if (!seen || typeof seen !== 'object' || !Object.keys(seen).length) return fail(res, 400, 'Tick what you want to put back');
    if (busy) return fail(res, 409, 'Something is being put back at this moment. Please wait.');
    busy = true;
    try {
        const { refused, done, names, logins } = await restore.putBack(req.params.name, seen);
        if (refused) return fail(res, 409, refused);
        const what = names.map((k) => `${k.label} ${k.count}${k.names.length ? ` (${k.names.slice(0, 20).join(', ')})` : ''}`).join('; ');
        await note(req, `used to put back lost data: ${what}`, req.params.name);
        const total = Object.values(done).reduce((n, c) => n + c, 0);
        return res.json({ success: true, message: `${total.toLocaleString('en-IN')} records are back`, done, logins });
    } finally {
        busy = false;
    }
}));

module.exports = router;
