/**
 * Map helpers, called through the server so the website never depends on one provider:
 *   GET /maps/search?q=           find places (for the pickup and destination pins)
 *   GET /maps/reverse?lat=&lng=   the address of a dropped pin
 *   GET /maps/route?from=lat,lng&to=lat,lng   road route, distance and ETA
 *
 * Development uses free OpenStreetMap services (Nominatim for places, the OSRM demo
 * server for routes). Both have fair-use limits, so answers are cached and place
 * searches are spaced out. Point GEOCODER_URL / ROUTER_URL at another provider
 * (self-hosted, or Amazon Location on AWS) without changing the website.
 */
const express = require('express');
const router = express.Router();

const GEOCODER_URL = (process.env.GEOCODER_URL || 'https://nominatim.openstreetmap.org').replace(/\/$/, '');
const ROUTER_URL = (process.env.ROUTER_URL || 'https://router.project-osrm.org').replace(/\/$/, '');
const USER_AGENT = 'TTMS-transport-management/1.0';
const COUNTRY = process.env.GEOCODER_COUNTRY || 'in';

const fail = (res, status, message) => res.status(status).json({ success: false, message });

// Small in-memory cache
const cache = new Map();
const MAX_CACHE = 1000;
const cached = async (key, ttlMs, load) => {
    const hit = cache.get(key);
    if (hit && hit.expires > Date.now()) return hit.value;
    const value = await load();
    if (cache.size >= MAX_CACHE) cache.delete(cache.keys().next().value);
    cache.set(key, { value, expires: Date.now() + ttlMs });
    return value;
};

// Nominatim allows one request per second: queue place lookups
let nextGeocodeAt = 0;
const geocoderTurn = async () => {
    const wait = Math.max(0, nextGeocodeAt - Date.now());
    nextGeocodeAt = Math.max(Date.now(), nextGeocodeAt) + 1100;
    if (wait) await new Promise((r) => setTimeout(r, wait));
};

const fetchJson = async (url) => {
    const response = await fetch(url, {
        headers: { 'User-Agent': USER_AGENT, Accept: 'application/json', 'Accept-Language': 'en' },
        signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw new Error(`Map service answered ${response.status}`);
    return response.json();
};

const toPlace = (p) => ({
    name: p.name || p.display_name?.split(',')[0] || '',
    address: p.display_name,
    lat: Number(p.lat),
    lng: Number(p.lon),
});

const readLatLng = (text) => {
    const [lat, lng] = String(text || '').split(',').map(Number);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
    return { lat, lng };
};

router.get('/search', async (req, res) => {
    try {
        const q = String(req.query.q || '').trim().slice(0, 200);
        if (q.length < 3) return fail(res, 400, 'Type at least 3 letters');
        const places = await cached(`s:${q.toLowerCase()}`, 24 * 3600 * 1000, async () => {
            await geocoderTurn();
            const url = `${GEOCODER_URL}/search?format=jsonv2&limit=6&countrycodes=${COUNTRY}&q=${encodeURIComponent(q)}`;
            return (await fetchJson(url)).map(toPlace);
        });
        res.json({ success: true, places });
    } catch (err) {
        fail(res, 502, 'Place search is not available right now');
    }
});

router.get('/reverse', async (req, res) => {
    try {
        const point = readLatLng(`${req.query.lat},${req.query.lng}`);
        if (!point) return fail(res, 400, 'lat and lng required');
        // About 10 m precision is plenty for an address
        const key = `r:${point.lat.toFixed(4)},${point.lng.toFixed(4)}`;
        const place = await cached(key, 24 * 3600 * 1000, async () => {
            await geocoderTurn();
            const url = `${GEOCODER_URL}/reverse?format=jsonv2&zoom=18&lat=${point.lat}&lon=${point.lng}`;
            const data = await fetchJson(url);
            return data?.lat ? toPlace(data) : null;
        });
        res.json({ success: true, place: place ? { ...place, lat: point.lat, lng: point.lng } : null });
    } catch (err) {
        fail(res, 502, 'Address lookup is not available right now');
    }
});

router.get('/route', async (req, res) => {
    try {
        const from = readLatLng(req.query.from);
        const to = readLatLng(req.query.to);
        if (!from || !to) return fail(res, 400, 'from and to required as lat,lng');
        const key = `t:${from.lat.toFixed(4)},${from.lng.toFixed(4)};${to.lat.toFixed(4)},${to.lng.toFixed(4)}`;
        const route = await cached(key, 10 * 60 * 1000, async () => {
            const url = `${ROUTER_URL}/route/v1/driving/${from.lng},${from.lat};${to.lng},${to.lat}?overview=full&geometries=geojson`;
            const data = await fetchJson(url);
            const best = data?.routes?.[0];
            if (!best) return null;
            return {
                distance_m: Math.round(best.distance),
                duration_s: Math.round(best.duration),
                // [lat, lng] pairs, the order map libraries expect
                coordinates: best.geometry.coordinates.map(([lng, lat]) => [lat, lng]),
            };
        });
        if (!route) return fail(res, 404, 'No road route found between these points');
        res.json({ success: true, route });
    } catch (err) {
        fail(res, 502, 'Route lookup is not available right now');
    }
});

module.exports = router;
