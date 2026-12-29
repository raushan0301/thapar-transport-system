/**
 * Puts lost records back from a backup (see backupService.js).
 *
 * It only adds what is in the backup and not in the database any more. A record that exists is
 * never changed or deleted, also when it was changed since the backup; only a link that was
 * emptied when the lost record was deleted (for example the driver of a request) is filled in
 * again. The rows are saved by the database function put_back (database/migrations/020): all of
 * them, or none.
 */
const { gunzip } = require('zlib');
const { promisify } = require('util');
const { supabaseAdmin } = require('../config/database');
const logger = require('../utils/logger');
const backups = require('./backupService');

const PAGE = 1000;
const NAMES = 50; // shown of each kind

// Records of their own, with what a person calls them
const MAIN = {
    transport_requests: { label: 'Requests', name: (r) => r.request_number },
    trips: { label: 'Trips', name: (r) => r.trip_number },
    users: { label: 'Users', name: (r) => r.full_name },
    departments: { label: 'Departments', name: (r) => r.code },
    vehicles: { label: 'Vehicles', name: (r) => r.vehicle_number },
    drivers: { label: 'Drivers', name: (r) => r.full_name },
};
// What belongs to them. It is lost, and comes back, together with its record. When it is missing
// from a record that still exists, someone may have removed it on purpose.
const PARTS = {
    trip_legs: 'Journeys', trip_stops: 'Stops', request_bills: 'Bills', approvals: 'Approvals', attachments: 'Attached files',
    trip_otps: 'Trip OTPs', trip_expenses: 'Fuel and toll receipts', travel_details: 'Travel details', predefined_heads: 'Heads',
    rate_settings: 'Rate per km', notifications: 'Notifications', audit_logs: 'Audit log entries',
};
const labelOf = (table) => MAIN[table]?.label || PARTS[table];
const SHOWN = [...Object.keys(MAIN), ...Object.keys(PARTS)]; // in this order

// table: [column, table it points at, kind]
//   part   it is deleted together with that record
//   needs  it can't exist without that record
//   loose  the link is emptied when that record is deleted
const LINKS = {
    users: [['department_id', 'departments', 'loose']],
    departments: [['head_id', 'users', 'loose']],
    drivers: [['user_id', 'users', 'needs'], ['assigned_vehicle_id', 'vehicles', 'loose']],
    trips: [['vehicle_id', 'vehicles', 'needs'], ['driver_id', 'drivers', 'needs'], ['created_by', 'users', 'needs']],
    transport_requests: [['user_id', 'users', 'needs'], ['head_id', 'users', 'needs'], ['routed_authority_id', 'users', 'needs'],
        ['department_id', 'departments', 'loose'], ['driver_id', 'drivers', 'loose'], ['join_trip_id', 'trips', 'loose']],
    trip_legs: [['request_id', 'transport_requests', 'part'], ['trip_id', 'trips', 'part']],
    trip_stops: [['trip_id', 'trips', 'part'], ['leg_id', 'trip_legs', 'part']],
    request_bills: [['request_id', 'transport_requests', 'part']],
    approvals: [['request_id', 'transport_requests', 'part'], ['approver_id', 'users', 'needs']],
    attachments: [['request_id', 'transport_requests', 'part'], ['uploaded_by', 'users', 'needs']],
    trip_otps: [['request_id', 'transport_requests', 'part']],
    trip_expenses: [['request_id', 'transport_requests', 'part'], ['trip_id', 'trips', 'part'], ['created_by', 'users', 'needs']],
    travel_details: [['request_id', 'transport_requests', 'part'], ['filled_by', 'users', 'needs']],
    predefined_heads: [['user_id', 'users', 'part']],
    notifications: [['related_request_id', 'transport_requests', 'part'], ['user_id', 'users', 'part']],
    audit_logs: [['user_id', 'users', 'needs']],
};
// A link that is filled in again. Not the car a driver has: that changes with every trip.
const REFILL = [['users', 'department_id'], ['departments', 'head_id'], ['transport_requests', 'department_id'],
    ['transport_requests', 'driver_id'], ['transport_requests', 'join_trip_id']];
const UNIQUE = { vehicles: ['vehicle_number'], users: ['email'], departments: ['code', 'name'], transport_requests: ['request_number'], trips: ['trip_number'] };
const ORDER = ['vehicles', 'departments', 'users', 'drivers', 'trips', 'transport_requests', ...Object.keys(PARTS)]; // as in put_back

const keyOf = (table) => (['request_bills', 'trip_otps'].includes(table) ? 'request_id' : 'id');
const same = (value) => String(value ?? '').trim().toLowerCase();

/** What is in a backup file: { madeAt, tables: { table: [row] } }. Throws if it is not complete. */
const open = async (file) => {
    const lines = (await promisify(gunzip)(file)).toString().trim().split('\n').map((line) => JSON.parse(line));
    const { counts, made_at: madeAt } = lines.pop();
    const tables = {};
    lines.forEach(({ table, rows }) => { tables[table] = (tables[table] || []).concat(rows); });
    if (!counts || Object.keys(counts).some((t) => counts[t] !== (tables[t]?.length || 0))) throw new Error('This backup is not complete');

    // Before migration 019 the bill was kept on the request itself
    const billed = new Set((tables.request_bills || []).map((b) => b.request_id));
    (tables.transport_requests || []).forEach((r) => {
        if (!billed.has(r.id) && (r.rate_per_km != null || r.total_amount != null)) {
            (tables.request_bills = tables.request_bills || []).push({ request_id: r.id, rate_per_km: r.rate_per_km, total_amount: r.total_amount });
        }
        r.rate_per_km = null;
        r.total_amount = null;
    });
    return { madeAt, tables };
};

/** What is in the database now: { table: Map(key → { the columns needed here }) } */
const loadLive = async () => {
    const columns = {
        users: 'id, email, department_id', departments: 'id, code, name, head_id', vehicles: 'id, vehicle_number', trips: 'id, trip_number',
        transport_requests: 'id, request_number, department_id, driver_id, join_trip_id', trip_stops: 'id, trip_id, seq',
        trip_legs: 'id, request_id, leg, status',
    };
    const all = await Promise.all(ORDER.map(async (table) => {
        const key = keyOf(table);
        const found = new Map();
        for (let last = null; ;) {
            let query = supabaseAdmin.from(table).select(columns[table] || key).order(key, { ascending: true }).limit(PAGE);
            if (last !== null) query = query.gt(key, last);
            // eslint-disable-next-line no-await-in-loop
            const { data, error } = await query;
            if (error) throw new Error(`${table}: ${error.message}`);
            if (!data.length) return [table, found];
            data.forEach((row) => found.set(row[key], row));
            last = data[data.length - 1][key];
        }
    }));
    return Object.fromEntries(all);
};

/**
 * What can be put back. picked: the kinds (tables) to put back, or null for all of them.
 *   rows     { table: [row] } to add
 *   links    [{ table, id, column, value }] to fill in again
 *   kinds    what is missing, for people: [{ key, label, main, count, names, along }]
 *   blocked  what can't be put back: [{ key, name, why }]
 *   needs    what must be picked too: [{ key, name, why }]
 */
const compare = (tables, live, picked = null) => {
    const lost = {};
    ORDER.forEach((t) => { lost[t] = new Map((tables[t] || []).filter((r) => !live[t].has(r[keyOf(t)])).map((r) => [r[keyOf(t)], r])); });
    const linksOf = (t, row, ...kinds) => (LINKS[t] || []).filter(([column, , kind]) => row[column] != null && kinds.includes(kind));
    const requests = new Map((tables.transport_requests || []).map((r) => [r.id, r]));
    const trips = new Map((tables.trips || []).map((r) => [r.id, r]));
    const nameOf = (t, row) => MAIN[t]?.name(row) || requests.get(row.request_id || row.related_request_id)?.request_number
        || trips.get(row.trip_id)?.trip_number || row.title || row.action || labelOf(t);
    const stopsNow = new Map(); // trip → the numbers of its stops now
    live.trip_stops.forEach((s) => stopsNow.set(s.trip_id, (stopsNow.get(s.trip_id) || new Set()).add(s.seq)));
    // Names and numbers that only one record can have, and that another one has now
    const taken = {};
    Object.entries(UNIQUE).forEach(([t, columns]) => columns.forEach((c) => { taken[`${t}.${c}`] = new Set([...live[t].values()].map((r) => same(r[c]))); }));
    const travelling = new Set([...live.trip_legs.values()].filter((l) => l.status !== 'cancelled').map((l) => `${l.request_id} ${l.leg}`));
    const inUse = (t, row) => {
        const column = (UNIQUE[t] || []).find((c) => taken[`${t}.${c}`].has(same(row[c])));
        if (column) return `there is another one now with ${row[column]}`;
        if (t === 'trip_legs' && row.status !== 'cancelled' && travelling.has(`${row.request_id} ${row.leg}`)) return 'the request is on another trip now';
        return null;
    };
    // The record of its own that a part was lost with
    const rootOf = (t, row) => {
        const parents = linksOf(t, row, 'part').filter(([column, parent]) => !live[parent].has(row[column]));
        const main = parents.find(([, parent]) => MAIN[parent]);
        if (main) return main[1];
        const [column, parent] = parents[0] || [];
        const above = parent && lost[parent].get(row[column]);
        return above ? rootOf(parent, above) : null;
    };

    const chosen = Object.fromEntries(ORDER.map((t) => [t, new Map()]));
    const kinds = {};
    const blocked = [];
    const needs = [];
    ORDER.forEach((t) => lost[t].forEach((row, id) => {
        const gone = linksOf(t, row, 'part').filter(([column, parent]) => !live[parent].has(row[column]));
        const own = !gone.length;
        // Planning a trip again replaces its stops, so old ones are missed only if it has none
        if (t === 'trip_stops' && own && stopsNow.has(row.trip_id)) return;
        if (own) {
            const kind = kinds[t] = kinds[t] || { key: t, label: labelOf(t), main: !!MAIN[t], count: 0, names: [], along: {} };
            kind.count += 1;
            if (kind.names.length < NAMES) kind.names.push({ name: nameOf(t, row), status: MAIN[t] ? row.current_status || row.status || null : null });
        }
        if (own && picked && !picked.has(t)) return;
        if (gone.some(([column, parent]) => !chosen[parent].has(row[column]))) return; // its record does not come back either
        const why = inUse(t, row);
        if (why) {
            blocked.push({ key: t, name: nameOf(t, row), why });
            return;
        }
        const missing = linksOf(t, row, 'needs').find(([column, parent]) => !live[parent].has(row[column]) && !chosen[parent].has(row[column]));
        if (missing) {
            const [column, parent] = missing;
            const wanted = lost[parent].get(row[column]);
            const unpicked = wanted && picked && !picked.has(parent);
            (unpicked ? needs : blocked).push({
                key: t, name: nameOf(t, row),
                why: wanted ? `it needs ${nameOf(parent, wanted)} from ${labelOf(parent)}` : `it needs a record from ${labelOf(parent)} that is not in this backup`,
            });
            return;
        }
        chosen[t].set(id, row);
        if (!own) {
            const kind = kinds[rootOf(t, row)];
            if (kind) kind.along[labelOf(t)] = (kind.along[labelOf(t)] || 0) + 1;
        }
    }));

    const rowsOfTrip = (id) => [...chosen.trip_stops.values()].filter((s) => s.trip_id === id).map((s) => s.seq);
    const rows = {};
    ORDER.forEach((t) => {
        if (!chosen[t].size) return;
        rows[t] = [...chosen[t].values()].map((row) => {
            const copy = { ...row };
            linksOf(t, row, 'loose').forEach(([column, parent]) => {
                if (!live[parent].has(row[column]) && !chosen[parent].has(row[column])) copy[column] = null;
            });
            // If the trip was planned again since, another stop may have this number: then it goes last
            const numbers = t === 'trip_stops' && stopsNow.get(row.trip_id);
            if (numbers) {
                if (numbers.has(row.seq)) copy.seq = Math.max(...numbers, ...rowsOfTrip(row.trip_id)) + 1;
                numbers.add(copy.seq);
            }
            return copy;
        });
    });
    const links = REFILL.flatMap(([table, column]) => {
        const parent = LINKS[table].find(([c]) => c === column)[1];
        return (tables[table] || []).filter((r) => chosen[parent].has(r[column]) && live[table].has(r.id) && live[table].get(r.id)[column] == null)
            .map((r) => ({ table, id: r.id, column, value: r[column] }));
    });
    return { rows, links, kinds: SHOWN.filter((t) => kinds[t]).map((t) => kinds[t]), blocked, needs };
};

/** What is missing now, compared with this backup. Changes nothing. */
const look = async (name) => {
    const [{ madeAt, tables }, live] = await Promise.all([backups.read(name).then(open), loadLive()]);
    const { kinds, blocked } = compare(tables, live);
    return { made_at: madeAt, kinds, blocked: blocked.slice(0, NAMES) };
};

const removeLogins = async (ids) => {
    for (const id of ids) {
        // eslint-disable-next-line no-await-in-loop
        const { error } = await supabaseAdmin.auth.admin.deleteUser(id);
        if (error) logger.error(`The login ${id} made for a restore could not be removed:`, error.message);
    }
};

/** Logins for users who come back. They have no password: that is not in a backup. */
const makeLogins = async (users) => {
    const made = [];
    try {
        for (const user of users) {
            // eslint-disable-next-line no-await-in-loop
            const { data } = await supabaseAdmin.auth.admin.getUserById(user.id);
            if (data?.user) continue; // only the profile was lost
            // eslint-disable-next-line no-await-in-loop
            const { error } = await supabaseAdmin.auth.admin.createUser({ id: user.id, email: user.email, email_confirm: true, user_metadata: { full_name: user.full_name } });
            if (error) throw new Error(`The login of ${user.full_name} could not be made: ${error.message}`);
            made.push(user.id);
        }
        return made;
    } catch (err) {
        await removeLogins(made);
        throw err;
    }
};

/**
 * Puts the picked kinds back. seen: { kind: count } as the Admin saw it, so that nothing else
 * comes back than what they agreed to. Gives { refused } or { done, names, logins }.
 */
const putBack = async (name, seen) => {
    const [{ tables }, live] = await Promise.all([backups.read(name).then(open), loadLive()]);
    const picked = new Set(Object.keys(seen));
    const { rows, links, kinds, needs } = compare(tables, live, picked);
    const now = Object.fromEntries(kinds.filter((k) => picked.has(k.key)).map((k) => [k.key, k.count]));
    if ([...picked].some((k) => now[k] !== seen[k])) return { refused: 'The data has changed since you looked. Please look again.' };
    if (needs.length) return { refused: `${needs[0].name} can't come back alone: ${needs[0].why}. Tick that too.` };
    if (!Object.keys(rows).length) return { refused: 'There is nothing to put back.' };

    const logins = await makeLogins(rows.users || []);
    const { data: done, error } = await supabaseAdmin.rpc('put_back', { data: rows, links });
    if (error) {
        await removeLogins(logins);
        if (error.code === 'PGRST202') return { refused: 'The database is not ready for this yet: migration 020 is missing.' };
        logger.error('Putting back lost data failed:', error.message);
        return { refused: `Nothing was put back. The database answered: ${error.message}` };
    }
    return { done, logins: logins.length, names: kinds.filter((k) => picked.has(k.key)).map((k) => ({ label: k.label, count: done[k.key] || 0, names: k.names.map((n) => n.name) })) };
};

module.exports = { open, compare, look, putBack };
