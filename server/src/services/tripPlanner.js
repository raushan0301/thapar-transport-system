/**
 * Shared trips: which passenger journeys ("legs") can share a car, the best order to
 * pick up and drop people, and how far each person travels compared with going alone.
 *
 * Rules agreed with the transport office:
 *   - start times within 30 minutes of each other
 *   - each person's extra travel at most 20% of their own journey, never more than 5 km
 *     (with 1 km allowed on very short journeys)
 *   - everyone is picked up before they are dropped; seats fit the vehicle
 *
 * Road distances come from the routing service (OSRM). If it can't be reached, a
 * straight-line estimate is used so planning still works; the plan says so.
 */

const ROUTER_URL = (process.env.ROUTER_URL || 'https://router.project-osrm.org').replace(/\/$/, '');
const USER_AGENT = 'TTMS-transport-management/1.0';

const RULES = {
    TIME_WINDOW_MIN: 30,
    EXTRA_RATIO: 0.2,
    EXTRA_MAX_KM: 5,
    EXTRA_MIN_KM: 1,
    STOP_MINUTES: 3,          // time at each stop
    EARLY_PICKUP_MIN: 10,     // the car may arrive this much before someone's time, no earlier
    MAX_LEGS_EXACT: 5,        // up to this many legs every order is tried; more uses insertion
    WAIT_MAX_GAP_HOURS: 3,    // suggest the car waits for a return this soon...
    WAIT_MIN_KM: 40,          // ...or when the place is this far away
    ROAD_FACTOR: 1.3,         // straight line to road distance, for the fallback
    FALLBACK_KMH: 35,
};

const IST = '+05:30';
const MINUTE = 60 * 1000;

const allowedExtraKm = (soloKm) =>
    Math.min(RULES.EXTRA_MAX_KM, Math.max(RULES.EXTRA_MIN_KM, RULES.EXTRA_RATIO * soloKm));

const round2 = (n) => Math.round(n * 100) / 100;

const at = (date, time) => {
    if (!date) return null;
    const t = (time || '00:00:00').slice(0, 8).padEnd(8, ':00');
    const d = new Date(`${date}T${t}${IST}`);
    return Number.isNaN(d.getTime()) ? null : d;
};

const hasPin = (lat, lng) => Number.isFinite(Number(lat)) && Number.isFinite(Number(lng)) && lat !== null && lng !== null;

/**
 * A request's legs: the outward journey, and the return if one is needed.
 * The return goes from the return pickup (or the outward destination) back to the
 * outward pickup.
 */
const legsOfRequest = (r) => {
    const persons = Math.max(1, Number(r.number_of_persons) || 1);
    const base = {
        request_id: r.id,
        request_number: r.request_number,
        user_id: r.user_id,
        requester: r.user?.full_name || null,
        department: r.user?.department || r.department || null,
        persons,
        share_ok: r.share_ok !== false,
        current_status: r.current_status,
        journey: r.journey || 'one_way',
    };
    const pickup = hasPin(r.pickup_lat, r.pickup_lng)
        ? { lat: Number(r.pickup_lat), lng: Number(r.pickup_lng), address: r.pickup_address || null } : null;
    const dest = hasPin(r.destination_lat, r.destination_lng)
        ? { lat: Number(r.destination_lat), lng: Number(r.destination_lng), address: r.destination_address || r.place_of_visit || null } : null;
    const legs = [];
    if (pickup && dest) {
        legs.push({ ...base, leg: 'out', key: `${r.id}:out`, at: at(r.date_of_visit, r.time_of_visit), from: pickup, to: dest });
        if (r.journey === 'return') {
            const back = hasPin(r.return_pickup_lat, r.return_pickup_lng)
                ? { lat: Number(r.return_pickup_lat), lng: Number(r.return_pickup_lng), address: r.return_pickup_address || null }
                : dest;
            legs.push({ ...base, leg: 'return', key: `${r.id}:return`, at: at(r.return_date, r.return_time), from: back, to: pickup });
        }
    }
    return legs;
};

// ─── Distances ──────────────────────────────────────────────────────────────

const metresBetween = (a, b) => {
    const R = 6371000;
    const rad = (d) => (d * Math.PI) / 180;
    const dLat = rad(b.lat - a.lat);
    const dLng = rad(b.lng - a.lng);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
};

const cache = new Map();
const MAX_CACHE = 300;

const fallbackMatrix = (points) => {
    const km = points.map((a) => points.map((b) => (metresBetween(a, b) / 1000) * RULES.ROAD_FACTOR));
    const min = km.map((row) => row.map((d) => (d / RULES.FALLBACK_KMH) * 60));
    return { km, min, estimated: true };
};

/**
 * Road distance (km) and driving time (minutes) between every pair of points.
 * One request to the routing service for all of them.
 */
const matrix = async (points) => {
    if (points.length < 2) return { km: [[0]], min: [[0]], estimated: false };
    const coords = points.map((p) => `${Number(p.lng).toFixed(5)},${Number(p.lat).toFixed(5)}`).join(';');
    const hit = cache.get(coords);
    if (hit && hit.expires > Date.now()) return hit.value;
    let value;
    try {
        if (ROUTER_URL === 'off') throw new Error('routing off');
        const response = await fetch(`${ROUTER_URL}/table/v1/driving/${coords}?annotations=distance,duration`, {
            headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
            signal: AbortSignal.timeout(12000),
        });
        if (!response.ok) throw new Error(`routing answered ${response.status}`);
        const data = await response.json();
        if (data.code !== 'Ok' || !data.distances) throw new Error('no table');
        const fb = fallbackMatrix(points);
        value = {
            km: data.distances.map((row, i) => row.map((m, j) => (m == null ? fb.km[i][j] : m / 1000))),
            min: data.durations.map((row, i) => row.map((s, j) => (s == null ? fb.min[i][j] : s / 60))),
            estimated: false,
        };
    } catch (err) {
        value = fallbackMatrix(points);
    }
    if (cache.size >= MAX_CACHE) cache.delete(cache.keys().next().value);
    cache.set(coords, { value, expires: Date.now() + 30 * MINUTE });
    return value;
};

// ─── Ordering stops ─────────────────────────────────────────────────────────

/**
 * Index of each leg's pickup and drop in the points list: legs[i] -> points 2i, 2i+1.
 */
const pointsOf = (legs) => legs.flatMap((l) => [l.from, l.to]);

// Distance of an order (list of point indices), and each leg's ride distance
const evaluate = (order, legs, m) => {
    let total = 0;
    const pos = {};
    const along = [0];
    for (let i = 0; i < order.length; i += 1) {
        if (i > 0) {
            total += m.km[order[i - 1]][order[i]];
            along.push(total);
        }
        pos[order[i]] = i;
    }
    const rides = legs.map((leg, li) => {
        const solo = m.km[2 * li][2 * li + 1];
        const ride = along[pos[2 * li + 1]] - along[pos[2 * li]];
        const extra = Math.max(0, ride - solo);
        return { solo, ride, extra, allowed: allowedExtraKm(solo), ok: extra <= allowedExtraKm(solo) + 1e-6 };
    });
    return { total, rides, ok: rides.every((r) => r.ok) };
};

// Every order where each pickup comes before its drop (small groups)
const allOrders = (n) => {
    const out = [];
    const walk = (seq, picked, dropped) => {
        if (seq.length === 2 * n) { out.push(seq.slice()); return; }
        for (let i = 0; i < n; i += 1) {
            if (!picked[i]) {
                picked[i] = true; seq.push(2 * i); walk(seq, picked, dropped); seq.pop(); picked[i] = false;
            } else if (!dropped[i]) {
                dropped[i] = true; seq.push(2 * i + 1); walk(seq, picked, dropped); seq.pop(); dropped[i] = false;
            }
        }
    };
    walk([], [], []);
    return out;
};

// Larger groups: add legs one by one in time order, each at its cheapest place
const insertionOrder = (legs, m) => {
    const byTime = legs.map((l, i) => i).sort((a, b) => (legs[a].at || 0) - (legs[b].at || 0));
    let order = [];
    for (const li of byTime) {
        let best = null;
        for (let p = 0; p <= order.length; p += 1) {
            for (let d = p + 1; d <= order.length + 1; d += 1) {
                const trial = order.slice();
                trial.splice(p, 0, 2 * li);
                trial.splice(d, 0, 2 * li + 1);
                const cost = trial.reduce((sum, idx, k) => (k ? sum + m.km[trial[k - 1]][idx] : 0), 0);
                if (!best || cost < best.cost) best = { cost, trial };
            }
        }
        order = best.trial;
    }
    return order;
};

// Planned time at each stop: start at the first pickup's time, drive, stop a few minutes;
// never arrive more than 10 minutes before someone's own time
const scheduleTimes = (order, legs, m) => {
    const times = [];
    let clock = null;
    order.forEach((idx, k) => {
        const leg = legs[Math.floor(idx / 2)];
        const isPickup = idx % 2 === 0;
        if (k === 0) {
            clock = leg.at ? leg.at.getTime() : Date.now();
        } else {
            clock += (m.min[order[k - 1]][idx] + RULES.STOP_MINUTES) * MINUTE;
        }
        if (isPickup && leg.at) clock = Math.max(clock, leg.at.getTime() - RULES.EARLY_PICKUP_MIN * MINUTE);
        times.push(new Date(clock));
    });
    return times;
};

// Minutes each person is picked up after their own time
const lateMinutes = (order, legs, m) => {
    const times = scheduleTimes(order, legs, m);
    return legs.map((l, li) => (l.at ? Math.round((times[order.indexOf(2 * li)] - l.at) / MINUTE) : 0));
};

// Minutes each person's ride takes beyond the trip alone (stops for others, or the car
// waiting for a later pickup with them still aboard)
const heldMinutes = (order, legs, m) => {
    const times = scheduleTimes(order, legs, m);
    return legs.map((l, li) => {
        const ride = (times[order.indexOf(2 * li + 1)] - times[order.indexOf(2 * li)]) / MINUTE;
        return Math.max(0, Math.round(ride - m.min[2 * li][2 * li + 1] - RULES.STOP_MINUTES));
    });
};

// Rules a plan breaks: too much extra travel, a pickup over 30 minutes late,
// or a ride over 30 minutes longer than alone
const brokenRules = (e, late, held) => e.rides.filter((r) => !r.ok).length
    + late.filter((x) => x > RULES.TIME_WINDOW_MIN).length
    + held.filter((x) => x > RULES.TIME_WINDOW_MIN).length;

// How badly a plan breaks them, in minutes: 0 when it breaks none. Counting broken rules is
// not enough: driving 3 km too far round would weigh the same as someone waiting 6 hours
const troubleOf = (e, late, held) => {
    const beyond = (minutes) => minutes.reduce((sum, x) => sum + Math.max(0, x - RULES.TIME_WINDOW_MIN), 0);
    const round = e.rides.reduce((sum, r) => sum + (r.ok ? 0 : (r.extra - r.allowed) / RULES.FALLBACK_KMH * 60), 0);
    return beyond(late) + beyond(held) + round;
};

// Nobody goes back before they have arrived
const inSequence = (order, legs) => legs.every((back, b) => back.leg !== 'return'
    || legs.every((out, o) => out.leg !== 'out' || out.request_id !== back.request_id || order.indexOf(2 * o + 1) < order.indexOf(2 * b)));

/**
 * Plans one trip for the given legs. With `fixedOrder` (list of {key, kind}) that order is
 * used; otherwise the shortest order that keeps everyone within their limits, or if there is
 * none, the one that is least trouble. With `shortest` only the distance counts, whatever
 * it means for the passengers: to see whether they go the same way.
 */
const planTrip = async (legs, { fixedOrder = null, shortest = false } = {}) => {
    if (!legs.length) throw new Error('No passengers to plan');
    const m = await matrix(pointsOf(legs));
    let order;
    if (fixedOrder) {
        const indexOf = (key, kind) => {
            const li = legs.findIndex((l) => l.key === key);
            if (li < 0) throw new Error(`Unknown passenger ${key}`);
            return kind === 'drop' ? 2 * li + 1 : 2 * li;
        };
        order = fixedOrder.map((s) => indexOf(s.key, s.kind));
        const seen = new Set(order);
        if (seen.size !== legs.length * 2 || order.length !== legs.length * 2) throw new Error('Every passenger needs one pickup and one drop');
        legs.forEach((l, li) => {
            if (order.indexOf(2 * li) > order.indexOf(2 * li + 1)) throw new Error(`${l.request_number}: the pickup must come before the drop`);
        });
    } else if (legs.length <= RULES.MAX_LEGS_EXACT) {
        let best = null;
        for (const o of allOrders(legs.length)) {
            if (shortest && !inSequence(o, legs)) continue;
            const e = evaluate(o, legs, m);
            const trouble = shortest ? 0 : troubleOf(e, lateMinutes(o, legs, m), heldMinutes(o, legs, m));
            if (!best || trouble < best.trouble - 1e-9 || (trouble <= best.trouble + 1e-9 && e.total < best.total - 1e-9)) {
                best = { o, trouble, total: e.total };
            }
        }
        order = best.o;
    } else {
        order = insertionOrder(legs, m);
    }

    const e = evaluate(order, legs, m);
    const times = scheduleTimes(order, legs, m);
    const lateness = lateMinutes(order, legs, m);
    const held = heldMinutes(order, legs, m);
    return {
        estimated: m.estimated,
        ok: brokenRules(e, lateness, held) === 0,
        total_km: round2(e.total),
        stops: order.map((idx, k) => {
            const leg = legs[Math.floor(idx / 2)];
            const kind = idx % 2 === 0 ? 'pickup' : 'drop';
            const point = kind === 'pickup' ? leg.from : leg.to;
            return { seq: k + 1, key: leg.key, request_id: leg.request_id, leg: leg.leg, kind, ...point, planned_at: times[k].toISOString() };
        }),
        legs: legs.map((l, li) => ({
            key: l.key,
            request_id: l.request_id,
            request_number: l.request_number,
            leg: l.leg,
            persons: l.persons,
            solo_km: round2(e.rides[li].solo),
            ride_km: round2(e.rides[li].ride),
            extra_km: round2(e.rides[li].extra),
            allowed_extra_km: round2(e.rides[li].allowed),
            within_limit: e.rides[li].ok,
            late_minutes: lateness[li],
            held_minutes: held[li],
        })),
        seats_out: legs.filter((l) => l.leg === 'out').reduce((s, l) => s + l.persons, 0),
        seats_return: legs.filter((l) => l.leg === 'return').reduce((s, l) => s + l.persons, 0),
    };
};

// ─── Suggestions ────────────────────────────────────────────────────────────

/**
 * Groups open legs that can share a car. Greedy: legs in time order, each joins the
 * first group it fits (everyone within 30 minutes, everyone OK to share, seats, and
 * the planned trip keeps everyone within their limit).
 */
const suggestGroups = async (openLegs, { maxSeats }) => {
    const candidates = openLegs.filter((l) => l.share_ok && l.at).sort((a, b) => a.at - b.at);
    const groups = [];
    for (const leg of candidates) {
        let placed = false;
        for (const g of groups) {
            if (g.legs.length >= RULES.MAX_LEGS_EXACT) continue;
            const times = [...g.legs, leg].map((l) => l.at.getTime());
            if (Math.max(...times) - Math.min(...times) > RULES.TIME_WINDOW_MIN * MINUTE) continue;
            const seatsOut = [...g.legs, leg].filter((l) => l.leg === 'out').reduce((s, l) => s + l.persons, 0);
            const seatsBack = [...g.legs, leg].filter((l) => l.leg === 'return').reduce((s, l) => s + l.persons, 0);
            if (Math.max(seatsOut, seatsBack) > maxSeats) continue;
            if (g.legs.some((l) => l.request_id === leg.request_id)) continue;
            // eslint-disable-next-line no-await-in-loop
            const plan = await planTrip([...g.legs, leg]);
            const soloSum = plan.legs.reduce((sum, l) => sum + l.solo_km, 0);
            if (!plan.ok || plan.total_km >= soloSum) continue; // sharing must save driving
            g.legs.push(leg);
            g.plan = plan;
            placed = true;
            break;
        }
        if (!placed) groups.push({ legs: [leg], plan: null });
    }
    return groups
        .filter((g) => g.legs.length > 1)
        .map((g) => ({
            keys: g.legs.map((l) => l.key),
            seats: Math.max(g.plan.seats_out, g.plan.seats_return),
            saved_km: round2(g.plan.legs.reduce((s, l) => s + l.solo_km, 0) - g.plan.total_km),
            plan: g.plan,
        }));
};

/**
 * Whether the car should wait at the destination for a request's return, or come back
 * to campus: wait if the return is soon (3 hours) or the place is far (40 km).
 */
const waitAdvice = async (outLeg, returnLeg) => {
    if (!outLeg?.at || !returnLeg?.at) return null;
    const m = await matrix([outLeg.from, outLeg.to]);
    const km = m.km[0][1];
    const arrive = outLeg.at.getTime() + m.min[0][1] * MINUTE;
    const gapHours = Math.max(0, (returnLeg.at.getTime() - arrive) / (60 * MINUTE));
    // A return on a later day: the Transport Office decides (a night stay adds the night charge)
    const sameDay = outLeg.at.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })
        === returnLeg.at.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    if (!sameDay) {
        return {
            wait: null, overnight: true, gap_hours: round2(gapHours), km: round2(km),
            reason: 'overnight: your call; the night charge applies if the car stays',
        };
    }
    const wait = gapHours <= RULES.WAIT_MAX_GAP_HOURS || km >= RULES.WAIT_MIN_KM;
    return {
        wait,
        overnight: false,
        gap_hours: round2(gapHours),
        km: round2(km),
        reason: wait
            ? (gapHours <= RULES.WAIT_MAX_GAP_HOURS ? `the return is ${round2(gapHours)} h after arriving` : `the place is ${Math.round(km)} km away`)
            : `the return is ${round2(gapHours)} h later and the place is only ${Math.round(km)} km away`,
    };
};

module.exports = {
    RULES, allowedExtraKm, legsOfRequest, planTrip, suggestGroups, waitAdvice, matrix, metresBetween, at,
};
