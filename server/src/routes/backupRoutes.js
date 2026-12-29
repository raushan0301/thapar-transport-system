/**
 * The daily backups, for the Admin only (mounted at /api/v1/backups):
 *   GET  /             the backups there are
 *   POST /             make today's again now
 *   GET  /:name/link   a download address, valid for one minute
 */
const express = require('express');
const router = express.Router();
const { supabaseAdmin } = require('../config/database');
const { isAdmin } = require('../middleware/roleCheck');
const { logEvent } = require('../services/auditLog');
const { fail } = require('../utils/tripHelpers');
const backups = require('../services/backupService');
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
    const made = await backups.make();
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

module.exports = router;
