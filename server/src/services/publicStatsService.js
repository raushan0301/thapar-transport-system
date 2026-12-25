/**
 * The totals shown on the public home page. Only sums and counts leave the server.
 *
 * A trip is one run of the car: a request that had its own car, or one shared trip
 * however many people rode in it (its distance is the car's meter, not the passengers' shares).
 */
const { supabase, supabaseAdmin } = require('../config/database');

const FRESH_MS = 5 * 60 * 1000;
const RETRY_MS = 30 * 1000; // after a failure, before asking the database again
const PAGE = 1000; // the database returns at most this many rows at once

const rows = async (query) => {
    const all = [];
    for (let from = 0; ; from += PAGE) {
        const { data, error } = await query().order('id').range(from, from + PAGE - 1);
        if (error) throw error;
        all.push(...data);
        if (data.length < PAGE) return all;
    }
};

const count = async (query) => {
    const { count: n, error } = await query;
    if (error) throw error;
    return n || 0;
};

const totals = ({ requests, legs, trips, vehicles, departments }) => {
    const shared = new Set(legs.map((l) => l.request_id));
    const single = requests.filter((r) => !shared.has(r.id));
    const km = single.reduce((sum, r) => sum + (Number(r.total_distance) || 0), 0)
        + trips.reduce((sum, t) => sum + (Number(t.meter_km) || 0), 0);
    return { trips: single.length + trips.length, km: Math.round(km), departments, vehicles };
};

const load = async () => {
    const db = supabaseAdmin || supabase;
    const [requests, legs, trips, vehicles, departments] = await Promise.all([
        rows(() => db.from('transport_requests').select('id, total_distance').eq('current_status', 'completed')),
        rows(() => db.from('trip_legs').select('id, request_id').neq('status', 'cancelled')),
        rows(() => db.from('trips').select('id, meter_km').eq('status', 'completed')),
        count(db.from('vehicles').select('id', { count: 'exact', head: true })),
        count(db.from('departments').select('id', { count: 'exact', head: true }).eq('is_active', true)),
    ]);
    return totals({ requests, legs, trips, vehicles, departments });
};

/** Remembers the answer for 5 minutes; visitors arriving together share one count. */
const createStats = (loader, now = Date.now) => {
    let value = null;
    let nextAt = 0;
    let running = null;
    return () => {
        if (value && now() < nextAt) return Promise.resolve(value);
        if (!running) {
            running = loader()
                .then((fresh) => { value = fresh; nextAt = now() + FRESH_MS; return fresh; })
                .catch((err) => {
                    if (!value) throw err;
                    nextAt = now() + RETRY_MS;
                    return value; // the last real numbers are better than none
                })
                .finally(() => { running = null; });
        }
        return running;
    };
};

module.exports = { getPublicStats: createStats(load), createStats, totals };
