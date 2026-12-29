// Turns a backup file (server/src/services/backupService.js) into an Excel file people can read:
// one sheet for each kind of record, with names and numbers in place of internal ids. It happens
// in the browser; nothing is sent anywhere and nothing changes in the system.

import { STATUS_LABELS } from './constants';
import { getDriverLog, guestOf, mainPurpose, stripDriverLog } from './driverLog';
import { istDay, saveBook } from './exportFile';

const CORRUPT = 'This file is not a complete backup of this system.';

// A backup is many gzip parts one after another. The browser unpacks one part at a time, and a
// part starts with these bytes.
const isStart = (b, i) => b[i] === 0x1f && b[i + 1] === 0x8b && b[i + 2] === 8 && !b[i + 3] && !b[i + 4] && !b[i + 5] && !b[i + 6] && !b[i + 7];
const unpackPart = (part) => new Response(new Blob([part]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();

const unpack = async (bytes) => {
  if (bytes[0] !== 0x1f) return new TextDecoder().decode(bytes); // unpacked by the computer already
  const starts = [0];
  for (let i = 1; i < bytes.length - 7; i += 1) if (isStart(bytes, i)) starts.push(i);
  const parts = await Promise.all(starts.map((from, i) => unpackPart(bytes.subarray(from, starts[i + 1]))));
  return new TextDecoder().decode(await new Blob(parts).arrayBuffer());
};

/** The records in a backup file: { madeAt, tables: { table: [row] } } */
export const openBackup = async (file) => {
  const tables = {};
  let end;
  try {
    const lines = (await unpack(new Uint8Array(await file.arrayBuffer()))).trim().split('\n').map((line) => JSON.parse(line));
    end = lines.pop();
    lines.forEach(({ table, rows }) => { tables[table] = (tables[table] || []).concat(rows); });
  } catch {
    throw new Error(CORRUPT);
  }
  if (!end?.counts || Object.entries(end.counts).some(([t, n]) => n !== (tables[t]?.length || 0))) throw new Error(CORRUPT);
  return { madeAt: end.made_at, tables };
};

// The sheets in this order; a table that is not here comes after them under its own name
const SHEETS = {
  transport_requests: ['Requests', ['request_number', 'current_status', 'user_id', 'department', 'designation', 'date_of_visit', 'time_of_visit', 'pickup_address', 'place_of_visit',
    'purpose', 'guest', 'guest_phone', 'special_requirements', 'number_of_persons', 'journey', 'return_date', 'return_time', 'trip_type', 'head_id', 'vehicle_id', 'driver_name', 'opening_meter', 'closing_meter',
    'total_distance', 'rate_per_km', 'total_amount', 'submitted_at', 'completed_at']],
  trips: ['Trips', ['trip_number', 'status', 'trip_date', 'start_time', 'vehicle_id', 'driver_id', 'opening_meter', 'closing_meter', 'meter_km', 'gps_distance_km', 'started_at', 'ended_at']],
  trip_legs: ['Journeys', ['trip_id', 'request_id', 'leg', 'status', 'persons', 'picked_up_at', 'dropped_at']],
  trip_stops: ['Stops', ['trip_id', 'seq', 'leg_id', 'kind', 'address', 'planned_at', 'done_at']],
  request_bills: ['Bills', ['request_id', 'rate_per_km', 'total_amount']],
  approvals: ['Approvals', ['request_id', 'action', 'approver_id', 'approver_role', 'approved_at', 'comment']],
  trip_expenses: ['Fuel and tolls', ['trip_id', 'request_id', 'kind', 'litres', 'rate_per_litre', 'amount', 'note', 'created_at']],
  attachments: ['Attached files', ['request_id', 'file_name', 'file_url', 'uploaded_by', 'uploaded_at']],
  users: ['Users', ['full_name', 'role', 'email', 'phone', 'department', 'designation', 'is_active']],
  drivers: ['Drivers', ['full_name', 'phone', 'license_number', 'license_expiry', 'user_id', 'is_available']],
  vehicles: ['Vehicles', ['vehicle_number', 'vehicle_type', 'model', 'capacity', 'is_available']],
  departments: ['Departments', ['code', 'name', 'head_id', 'is_active']],
  rate_settings: ['Rate', ['per_km_rate', 'updated_at']],
  notifications: ['Notifications', ['created_at', 'user_id', 'title', 'message', 'related_request_id', 'is_read']],
  audit_logs: ['Audit log', ['created_at', 'action', 'by', 'entity_type', 'metadata']],
};
const LEFT_OUT = ['trip_otps']; // the codes of the requesters
const LABELS = {
  user_id: 'Person', request_id: 'Request', related_request_id: 'Request', trip_id: 'Trip', join_trip_id: 'Asked to join trip', leg_id: 'Journey', vehicle_id: 'Vehicle',
  assigned_vehicle_id: 'Assigned vehicle', driver_id: 'Driver', department_id: 'Department code', head_id: 'Head', approver_id: 'By', uploaded_by: 'Uploaded by', created_by: 'Entered by',
  filled_by: 'Filled in by', routed_authority_id: 'Sent on to', current_status: 'Status', time_of_visit: 'Time', place_of_visit: 'To', pickup_address: 'From', number_of_persons: 'Persons',
  total_distance: 'Distance (km)', meter_km: 'Distance (km)', rate_per_km: 'Rate (₹/km)', per_km_rate: 'Rate (₹/km)', total_amount: 'Bill (₹)', amount: 'Amount (₹)', seq: 'Stop no.',
  by: 'By', metadata: 'Details', full_name: 'Name', leg: 'Journey', share_ok: 'May share a car', waits: 'Car waits', guest_phone: 'Guest phone',
  fuel_consumed: 'Fuel (L)', tolls_parking: 'Tolls and parking (₹)', litres: 'Litres', rate_per_litre: 'Rate per litre (₹)',
};
const PEOPLE = ['user_id', 'head_id', 'approver_id', 'uploaded_by', 'created_by', 'filled_by', 'routed_authority_id'];
const HIDDEN = /^(id|entity_id|lat|lng|.*_lat|.*_lng|is_editable|head_type|ip_address|gps_points|gps_gap_minutes|tracking_reminder_sent_at|department_locked_at|solo_km|billed_km|loaded_km)$/;
const MONEY = /amount|charge|^rate_|_rate$/;
const WORDS = { ...STATUS_LABELS, planned: 'Planned', aboard: 'On board', dropped: 'Dropped', no_show: 'Absent', in_progress: 'On the way', out: 'Outward', return: 'Return', one_way: 'One way' };
const WORD_COLUMNS = ['current_status', 'status', 'leg', 'journey'];

const ID = /[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/g;

const words = (column) => LABELS[column] || column.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
// "vehicle_number: [PB-01-9876, PB-01-9877]; by: Raaj"
const plain = (value) => (value === null || typeof value !== 'object' ? String(value ?? '') : Array.isArray(value) ? value.map(plain).join(', ')
  : Object.entries(value).map(([k, v]) => `${k.replace(/_/g, ' ')}: ${v && typeof v === 'object' ? `[${plain(v)}]` : plain(v)}`).join('; '));

const typeOf = (column, rows) => {
  const value = rows.find((r) => r[column] !== null && r[column] !== undefined)?.[column];
  if (typeof value === 'number') return MONEY.test(column) ? 'money' : 'number';
  if (typeof value !== 'string') return undefined;
  if (/^\d{4}-\d{2}-\d{2}T[\d:.]+(Z|[+-]\d{2}:\d{2})$/.test(value)) return 'time';
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? 'date' : undefined;
};

/** The sheets of a backup: [{ name, columns, rows }] */
export const backupSheets = ({ madeAt, tables }) => {
  const all = (name) => tables[name] || [];
  const lookup = (table, column) => new Map(all(table).map((r) => [r.id, r[column]]));
  const people = lookup('users', 'full_name');
  const requests = lookup('transport_requests', 'request_number');
  const trips = lookup('trips', 'trip_number');
  const cars = lookup('vehicles', 'vehicle_number');
  const codes = lookup('departments', 'code');
  const drivers = lookup('drivers', 'full_name');
  const legs = new Map(all('trip_legs').map((l) => [l.id, `${requests.get(l.request_id) || ''} ${WORDS[l.leg] || l.leg}`.trim()]));
  const bills = new Map(all('request_bills').map((b) => [b.request_id, b]));
  const names = {
    ...Object.fromEntries(PEOPLE.map((c) => [c, people])), request_id: requests, related_request_id: requests, trip_id: trips, join_trip_id: trips,
    vehicle_id: cars, assigned_vehicle_id: cars, driver_id: drivers, department_id: codes, leg_id: legs,
  };

  // Comments and details can have ids in their text
  const everyone = new Map([people, requests, trips, cars, codes, drivers, legs].flatMap((m) => [...m]));
  const readable = (text) => (/^https?:/.test(text) ? text : text.replace(ID, (id) => everyone.get(id) || 'not in this backup'));

  // What the pages show apart, but the database keeps in one column
  const ready = {
    transport_requests: (r) => {
      const guest = guestOf(r.purpose);
      const bill = bills.get(r.id);
      const log = getDriverLog(r);
      return { ...r, purpose: mainPurpose(r.purpose), guest: guest?.name, guest_phone: guest?.phone, special_requirements: stripDriverLog(r.purpose).split('\n\n[Special Requirements]:')[1]?.trim(),
        fuel_consumed: log?.fuel, tolls_parking: log?.tolls, driver_remarks: log?.remarks, rate_per_km: r.rate_per_km ?? bill?.rate_per_km, total_amount: r.total_amount ?? bill?.total_amount };
    },
    audit_logs: ({ metadata, ...r }) => {
      const { by, request_ids: ids, ...rest } = metadata || {};
      return { ...r, by, metadata: { ...(ids?.length ? { requests: ids.map((id) => requests.get(id) || 'not in this backup') } : {}), ...rest } };
    },
  };

  const sheetOf = (table) => {
    const [name, first] = SHEETS[table] || [words(table).slice(0, 31), []];
    const rows = all(table).map(ready[table] || ((r) => r));
    const used = [...new Set(rows.flatMap((r) => Object.keys(r)))].filter((c) => !HIDDEN.test(c) && rows.some((r) => r[c] !== null && r[c] !== undefined && r[c] !== ''));
    const order = [...first.filter((c) => used.includes(c)), ...used.filter((c) => !first.includes(c))];
    const columns = order.map((c) => {
      const value = (r) => {
        const v = r[c];
        if (v === null || v === undefined || v === '') return null;
        if (names[c]) return names[c].get(v) || 'not in this backup';
        if (typeof v === 'boolean') return v ? 'Yes' : 'No';
        if (typeof v === 'object') return readable(plain(v));
        if (typeof v !== 'string') return v;
        return WORD_COLUMNS.includes(c) ? WORDS[v] || v : readable(v);
      };
      const type = names[c] ? undefined : typeOf(c, rows);
      const longest = rows.slice(0, 500).reduce((n, r) => Math.max(n, String(value(r) ?? '').length), words(c).length);
      return { label: words(c), value, type, width: type === 'time' ? 18 : Math.min(60, longest + 3) };
    });
    return { name, columns, rows };
  };

  const shown = [...Object.keys(SHEETS), ...Object.keys(tables).filter((t) => !SHEETS[t] && !LEFT_OUT.includes(t))].filter((t) => all(t).length);
  const sheets = shown.map(sheetOf);
  const about = [
    ['Backup of the Thapar Transport Management System', ''], ['Made on', new Date(madeAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' })],
    ['Keep it safe', "It holds everybody's names and phone numbers."], ['', ''], ...sheets.map((s) => [s.name, `${s.rows.length.toLocaleString('en-IN')} records`]),
    ['', ''], ['Not in it', 'Passwords, trip OTPs and GPS points. Photos and receipts are links.'],
  ];
  return [{ name: 'About', columns: [{ label: 'About this file', value: (r) => r[0], width: 50 }, { label: ' ', value: (r) => r[1], width: 70 }], rows: about }, ...sheets];
};

/** Saves a backup file as Excel. Gives the name of the new file. */
export const saveReadable = async (file) => {
  const backup = await openBackup(file);
  return saveBook(`TTMS_backup_${istDay(backup.madeAt)}_readable.xlsx`, backupSheets(backup));
};
