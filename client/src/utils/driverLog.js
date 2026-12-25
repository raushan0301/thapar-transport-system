// What the driver reported when finishing a trip: fuel, tolls and remarks.
//
// These are saved in their own columns (see database/migrations/add_driver_log_fields.sql).
// Trips finished before those columns existed have the log written at the end of
// the request's purpose text instead, so both forms are read here.

const MARKER = '--- [DRIVER LOG] ---';

// Requests cancelled before 25 December 2026 say "no-show"
const inPlainWords = (remarks) => remarks?.replace(/^(Not|Passenger was not) at the pickup point \(no-show\)/, 'Passenger was absent at the pickup point') ?? null;

const hasValue = (value) => value !== null && value !== undefined && value !== '';

/** The purpose as the requester wrote it, without any driver log after it. */
export const stripDriverLog = (purpose) => (purpose || '').split(MARKER)[0].trimEnd();

/**
 * Only the purpose itself, for lists: guest details and special requirements are saved
 * in the same text, and have their own places on the request page.
 */
export const mainPurpose = (purpose) => stripDriverLog(purpose)
  .split('\n\n[Guest Details]:')[0]
  .split('\n\n[Special Requirements]:')[0]
  .trim();

/** The guest a trip was booked for: { name, phone }, or null if it is for the requester. */
export const guestOf = (purpose) => {
  const found = stripDriverLog(purpose).match(/\[Guest Details\]:\s*\nName:[ \t]*([^\n]*)(?:\nContact:[ \t]*([^\n]*))?/);
  const name = found?.[1].trim() || '';
  const phone = found?.[2]?.trim() || '';
  return name || phone ? { name: name || 'Name not given', phone } : null;
};

/** { fuel, tolls, remarks } for a request, or null if the driver reported nothing. */
export const getDriverLog = (request) => {
  if (!request) return null;

  const text = (request.purpose || '').split(MARKER).slice(1).pop() || '';
  const find = (pattern) => text.match(pattern)?.[1]?.trim() || null;

  const fuel = hasValue(request.fuel_consumed) ? request.fuel_consumed : find(/^Fuel:\s*([\d.]+)L/m);
  const tolls = hasValue(request.tolls_parking) ? request.tolls_parking : find(/^Tolls\/Parking:\s*₹?([\d.]+)/m);
  const remarks = inPlainWords(hasValue(request.driver_remarks)
    ? request.driver_remarks
    : find(/^Driver Remarks:\s*([\s\S]*?)(?:\nOdometer: [\d.]+ - [\d.]+)?$(?![\s\S])/m));

  return [fuel, tolls, remarks].some(hasValue) ? { fuel, tolls, remarks } : null;
};
