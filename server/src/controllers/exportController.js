const { generateRequestPDF } = require('../services/pdfService');
const { generateRequestsExcel, generateVehiclesExcel, generateAnalyticsExcel } = require('../services/excelService');
const { successResponse } = require('../utils/responseFormatter');
const { NotFoundError, ValidationError } = require('../utils/errorTypes');
const { supabaseAdmin } = require('../config/database');

/**
 * Generate PDF for a transport request
 */
const generateRequestPDFController = async (req, res, next) => {
    try {
        const { id } = req.params;

        // Admin and Registrar see any request; a head the ones sent to them; anyone else only their own
        const role = req.profile?.role;
        if (!['admin', 'registrar'].includes(role)) {
            const { data: reqCheck } = await supabaseAdmin
                .from('transport_requests')
                .select('user_id, head_id')
                .eq('id', id)
                .maybeSingle();
            if (!reqCheck) throw new NotFoundError('Transport request not found');
            const allowed = reqCheck.user_id === req.user.id || (role === 'head' && reqCheck.head_id === req.user.id);
            if (!allowed) {
                return res.status(403).json({ success: false, message: 'Unauthorized to view this request PDF' });
            }
        }

        const pdfDoc = await generateRequestPDF(id, { withAmount: role === 'admin' });

        // Set response headers
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename=transport-request-${id}.pdf`);

        // A client disconnecting mid-download emits an error on the stream; without
        // a handler it surfaces as an unhandled rejection and kills the process.
        pdfDoc.on('error', (err) => {
            if (!res.headersSent) return next(err);
            res.destroy();
        });
        res.on('close', () => pdfDoc.destroy());

        pdfDoc.pipe(res);
        pdfDoc.end();
    } catch (error) {
        next(error);
    }
};

/**
 * Export transport requests to Excel
 */
const exportRequestsController = async (req, res, next) => {
    try {
        const filters = {
            status: req.query.status,
            startDate: req.query.startDate,
            endDate: req.query.endDate,
            department: req.query.department,
            // A head gets only the requests sent to them
            headId: req.profile?.role === 'head' ? req.user.id : undefined,
        };

        const workbook = await generateRequestsExcel(filters, { withAmount: req.profile?.role === 'admin' });

        // Set response headers
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Disposition', `attachment; filename=transport-requests-${Date.now()}.xlsx`);

        // Write to response
        await workbook.xlsx.write(res);
        res.end();
    } catch (error) {
        next(error);
    }
};

/**
 * Export vehicles to Excel
 */
const exportVehiclesController = async (req, res, next) => {
    try {
        const workbook = await generateVehiclesExcel();

        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Disposition', `attachment; filename=vehicles-${Date.now()}.xlsx`);

        await workbook.xlsx.write(res);
        res.end();
    } catch (error) {
        next(error);
    }
};

/**
 * Export analytics report to Excel
 */
const exportAnalyticsController = async (req, res, next) => {
    try {
        const { startDate, endDate } = req.query;

        if (!startDate || !endDate) {
            throw new ValidationError('Start date and end date are required');
        }

        const workbook = await generateAnalyticsExcel(startDate, endDate);

        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Disposition', `attachment; filename=analytics-${Date.now()}.xlsx`);

        await workbook.xlsx.write(res);
        res.end();
    } catch (error) {
        next(error);
    }
};

module.exports = {
    generateRequestPDFController,
    exportRequestsController,
    exportVehiclesController,
    exportAnalyticsController
};
