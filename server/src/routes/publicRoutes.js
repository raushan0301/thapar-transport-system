/**
 * Open to everyone, signed in or not. Nothing personal may be added here.
 *   GET /public/stats   totals for the home page: { trips, km, departments, vehicles }
 */
const express = require('express');
const router = express.Router();
const logger = require('../utils/logger');
const { getPublicStats } = require('../services/publicStatsService');

router.get('/stats', async (req, res) => {
    try {
        res.json({ success: true, stats: await getPublicStats() });
    } catch (err) {
        logger.error(`Home page numbers failed: ${err.message}`);
        res.status(503).json({ success: false, message: 'Numbers are not available right now' });
    }
});

module.exports = router;
