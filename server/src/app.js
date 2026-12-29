require('dotenv').config();
const http = require('http');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');
const compression = require('compression');
const logger = require('./utils/logger');
const { errorHandler, notFound } = require('./middleware/errorHandler');
const { apiLimiter, trackingLimiter } = require('./middleware/rateLimiter');
const PROXIES = require('./config/proxies');
const routes = require('./routes');
const realtime = require('./realtime/socket');
const trackingJob = require('./realtime/trackingJob');
const { PORT, FRONTEND_URL, NODE_ENV } = require('./config/constants');

// Create Express app
const app = express();

// Without this every visitor would seem to come from Render's own machines
app.set('trust proxy', PROXIES);

// Security middleware
app.use(helmet());

// CORS configuration
const allowedOrigins = [
    FRONTEND_URL,
    'https://thapar-transport-system.vercel.app',
    'http://localhost:3000',
    'http://localhost:5173'
].filter(Boolean);

app.use(cors({
    origin: (origin, callback) => {
        // allow requests with no origin (like mobile apps or curl requests)
        if (!origin) return callback(null, true);
        if (allowedOrigins.indexOf(origin) === -1) {
            const msg = 'The CORS policy for this site does not allow access from the specified Origin.';
            return callback(new Error(msg), false);
        }
        return callback(null, true);
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'Accept', 'Origin'],
    maxAge: 86400 // let browsers remember the answer instead of asking before every request
}));

// Body parsing middleware
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// Compression middleware
app.use(compression());

// Logging middleware
if (NODE_ENV === 'development') {
    app.use(morgan('dev'));
} else {
    app.use(morgan('combined', {
        stream: {
            write: (message) => logger.info(message.trim())
        }
    }));
}

// Rate limiting
app.use('/api', (req, res, next) => {
    if (req.path.startsWith('/v1/upload')) return next();
    if (req.path === '/v1/tracking/points') return trackingLimiter(req, res, next);
    return apiLimiter(req, res, next);
});

// API routes
app.use('/api/v1', routes);

// Root endpoint
app.get('/', (req, res) => {
    res.json({
        success: true,
        message: 'Thapar Transport Management API',
        version: '1.0.0',
        endpoints: {
            health: '/api/v1/health',
            pdf: '/api/v1/export/pdf/request/:id',
            excel: '/api/v1/export/excel/requests',
            upload: '/api/v1/upload/attachment',
            analytics: '/api/v1/analytics/dashboard'
        }
    });
});

// 404 handler
app.use(notFound);

// Global error handler
app.use(errorHandler);

// Start server
const server = http.createServer(app);
realtime.init(server, allowedOrigins);
trackingJob.start();
server.listen(PORT, () => {
    logger.info(`🚀 Server running on port ${PORT} in ${NODE_ENV} mode`);
    logger.info(`📡 API available at http://localhost:${PORT}/api/v1`);
    logger.info(`🌐 CORS enabled for ${FRONTEND_URL}`);
});

// Graceful shutdown
process.on('SIGTERM', () => {
    logger.info('SIGTERM signal received: closing HTTP server');
    trackingJob.stop();
    server.close(() => {
        logger.info('HTTP server closed');
        process.exit(0);
    });
});

process.on('SIGINT', () => {
    logger.info('SIGINT signal received: closing HTTP server');
    trackingJob.stop();
    server.close(() => {
        logger.info('HTTP server closed');
        process.exit(0);
    });
});

// Log unhandled promise rejections, but keep serving: one failed background
// promise should not take the API down for everyone.
process.on('unhandledRejection', (err) => {
    logger.error('Unhandled Promise Rejection:', err);
});

module.exports = app;
