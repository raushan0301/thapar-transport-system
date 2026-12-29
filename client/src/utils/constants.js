// User Roles
export const ROLES = {
  USER: 'user',
  HEAD: 'head',
  ADMIN: 'admin',
  REGISTRAR: 'registrar',
  DRIVER: 'driver',
};

// Request Status
export const REQUEST_STATUS = {
  PENDING_HEAD: 'pending_head',
  PENDING_ADMIN: 'pending_admin',
  PENDING_REGISTRAR: 'pending_registrar',
  APPROVED_AWAITING_VEHICLE: 'approved_awaiting_vehicle',
  VEHICLE_ASSIGNED: 'vehicle_assigned',
  IN_PROGRESS: 'in_progress',
  TRAVEL_COMPLETED: 'travel_completed',
  TRIP_DISPUTED: 'trip_disputed',
  CLOSED: 'closed',
  REJECTED: 'rejected',
};

// Status Labels (for display)
export const STATUS_LABELS = {
  pending_head: 'Pending Head Approval',
  pending_admin: 'Pending Admin Review',
  pending_registrar: 'Pending Registrar Approval',
  approved_awaiting_vehicle: 'Approved - Awaiting Vehicle',
  vehicle_assigned: 'Vehicle Assigned',
  in_progress: 'Trip Started',
  travel_completed: 'Awaiting Requester Confirmation',
  trip_disputed: 'Problem Reported',
  completed: 'Completed',
  closed: 'Closed',
  rejected: 'Rejected',
  cancelled: 'Cancelled',
};

// Vehicle Types
export const VEHICLE_TYPES = {
  DIESEL_CAR: 'diesel_car',
  PETROL_CAR: 'petrol_car',
  BUS: 'bus',
};

// Vehicle Type Labels
export const VEHICLE_TYPE_LABELS = {
  diesel_car: 'Diesel Car',
  petrol_car: 'Petrol Car',
  bus: 'Bus',
};

// Notification Types
export const NOTIFICATION_TYPES = {
  APPROVAL: 'approval',
  REJECTION: 'rejection',
  VEHICLE_ASSIGNED: 'vehicle_assigned',
  NEW_REQUEST: 'new_request',
  INFO: 'info',
};

export const MIN_PASSWORD = 6; // as on the sign-up page and in the sign-in system

// File Upload
export const MAX_FILE_SIZE = 5 * 1024 * 1024; // 5MB
export const ALLOWED_FILE_TYPES = ['application/pdf', 'image/jpeg', 'image/jpg', 'image/png'];

// Where a submitted (or resubmitted) request goes first.
// Staff go to their Head; Heads and Admins go to the Registrar;
// the Registrar's own requests go straight to vehicle assignment.
export const firstStatusFor = (role) => {
  if (role === ROLES.REGISTRAR) return REQUEST_STATUS.APPROVED_AWAITING_VEHICLE;
  if (role === ROLES.HEAD || role === ROLES.ADMIN) return REQUEST_STATUS.PENDING_REGISTRAR;
  return REQUEST_STATUS.PENDING_HEAD;
};

// The owner may change a request until the first person has approved it.
export const canEditRequest = (request, role) => {
  const status = request?.current_status;
  if (['draft', REQUEST_STATUS.PENDING_HEAD].includes(status)) return true;
  return status === REQUEST_STATUS.PENDING_REGISTRAR && firstStatusFor(role) === status;
};

/**
 * Whether a request can still be changed, for anyone looking at it. Only its requester can
 * change it, so everyone else is told that. requesterRole: the role of the one who asked.
 */
export const editableText = (request, requesterRole, isOwner) => {
  const status = request?.current_status;
  const by = isOwner ? '' : ', by the requester';
  if (status === REQUEST_STATUS.REJECTED) return isOwner ? 'Yes, with Resubmit Request' : 'Yes, by the requester, to send it again';
  if (!canEditRequest(request, requesterRole)) return 'No';
  if (status === REQUEST_STATUS.PENDING_HEAD) return `Yes${by}, until the Head approves it`;
  if (status === REQUEST_STATUS.PENDING_REGISTRAR) return `Yes${by}, until the Registrar approves it`;
  return `Yes${by}`;
};
