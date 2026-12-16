// The driver's report on a finished trip (fuel, tolls, remarks) has its own columns,
// added by database/migrations/add_driver_log_fields.sql. Trips finished before that
// have it at the end of the purpose text. client/src/utils/driverLog.js reads both too.

const MARKER = '--- [DRIVER LOG] ---';

/** The purpose as the requester wrote it, without any driver log after it. */
const stripDriverLog = (purpose) => (purpose || '').split(MARKER)[0].trimEnd();

/** Adds the log to the purpose text. Only for databases without the log columns. */
const appendDriverLog = (purpose, { fuel_consumed, tolls_parking, driver_remarks }) => [
    `${purpose || ''}\n\n${MARKER}`,
    fuel_consumed != null && `Fuel: ${fuel_consumed}L`,
    tolls_parking != null && `Tolls/Parking: ₹${tolls_parking}`,
    driver_remarks && `Driver Remarks: ${driver_remarks}`
].filter(Boolean).join('\n');

module.exports = { stripDriverLog, appendDriverLog };
