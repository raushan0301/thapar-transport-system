const express = require('express');
const router = express.Router();

// Import route modules
const exportRoutes = require('./exportRoutes');
const uploadRoutes = require('./uploadRoutes');
const analyticsRoutes = require('./analyticsRoutes');
const userRoutes = require('./userRoutes');
const driverRoutes = require('./driverRoutes');
const requestRoutes = require('./requestRoutes');
const trackingRoutes = require('./trackingRoutes');
const mapsRoutes = require('./mapsRoutes');
const tripRoutes = require('./tripRoutes');
const publicRoutes = require('./publicRoutes');
const backupRoutes = require('./backupRoutes');

// Health check
router.get('/health', (req, res) => {
    res.json({
        success: true,
        message: 'API is running',
        timestamp: new Date().toISOString()
    });
});

const { verifyToken } = require('../middleware/auth');
const { phoneKeyAuth } = require('../middleware/phoneKeyAuth');

// Mount routes
router.use('/public', publicRoutes); // no sign-in: home page totals only
router.use('/export', verifyToken, exportRoutes);
router.use('/upload', verifyToken, uploadRoutes);
router.use('/analytics', verifyToken, analyticsRoutes);
router.use('/users', userRoutes); // Protected internally via optionalAuth & roles
router.use('/driver', verifyToken, driverRoutes);
router.use('/requests', verifyToken, requestRoutes);
router.use('/tracking', phoneKeyAuth, verifyToken, trackingRoutes); // the driver app's phone key works here only
router.use('/maps', verifyToken, mapsRoutes);
router.use('/trips', verifyToken, tripRoutes);
router.use('/backups', verifyToken, backupRoutes);

module.exports = router;
