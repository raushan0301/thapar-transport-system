/**
 * The Audit Logs page builds most of its events from the tables themselves: submissions,
 * approvals, and the times a trip started, picked up, dropped and finished. This saves the
 * ones that leave no time or reason there.
 */
const logger = require('../utils/logger');

/**
 * metadata: { by, reason or note, trip_number, request_ids }. The name is kept in the entry:
 * a user id would stop that user from being deleted. The action itself has already happened,
 * so a failure is only noted in the server's log.
 */
const logEvent = async (db, action, entityType, entityId, metadata) => {
    try {
        const { error } = await db.from('audit_logs').insert([{ action, entity_type: entityType, entity_id: entityId, metadata }]);
        if (error) throw error;
    } catch (err) {
        logger.error(`Audit log entry ${action} failed:`, err.message || err);
    }
};

module.exports = { logEvent };
