/**
 * A copy of the whole database once a day, kept for 30 days in the private storage folder
 * "backups" (database/migrations/017_backups.sql). The job in trackingJob.js calls daily().
 *
 * A backup is a gzip file with one JSON line for each 1,000 rows, { table, rows }, and a last
 * line { counts } that shows it is complete. scripts/backup-to-sql.js turns it back into SQL.
 *
 * Not in it: passwords (they belong to the sign-in system), the photos and receipts (they are
 * on Cloudinary), and the GPS points of the trips, which would make it too big within months.
 * Each trip's GPS distance is in it.
 */
const { gzip } = require('zlib');
const { promisify } = require('util');
const { supabaseAdmin } = require('../config/database');
const logger = require('../utils/logger');

const BUCKET = 'backups';
const KEEP_DAYS = 30;
const PAGE = 1000;
const RETRY_MS = 60 * 60 * 1000;
const LEFT_OUT = ['trip_locations'];
const NAME = /^\d{4}-\d{2}-\d{2}(_\d{6})?\.ndjson\.gz$/; // with the time if it was made by hand
const pack = promisify(gzip);

const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const files = () => supabaseAdmin.storage.from(BUCKET);

/** Every table with its key, asked from the database, so that a new table is never forgotten. */
const tables = async () => {
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    const response = await fetch(`${process.env.SUPABASE_URL}/rest/v1/`, { headers: { apikey: key, Authorization: `Bearer ${key}` } });
    if (!response.ok) throw new Error(`The list of tables could not be read (${response.status})`);
    const { definitions } = await response.json();
    return Object.entries(definitions).filter(([name]) => !LEFT_OUT.includes(name)).map(([name, { properties }]) => {
        const [column] = Object.entries(properties).find(([, p]) => p.description?.includes('<pk/>')) || [];
        if (!column) throw new Error(`Table ${name} has no key`);
        return { name, column };
    });
};

const list = async () => {
    const { data, error } = await files().list('', { limit: 1000, sortBy: { column: 'name', order: 'desc' } });
    if (error) throw error;
    return data.filter((f) => NAME.test(f.name))
        .map((f) => ({ name: f.name, day: f.name.slice(0, 10), size: f.metadata?.size ?? null, made_at: f.updated_at }))
        .sort((a, b) => String(b.made_at).localeCompare(String(a.made_at)));
};

/** Makes a backup. One made by hand never replaces the day's own, which may hold what was lost since. */
const make = async ({ byHand = false } = {}) => {
    const parts = [];
    const counts = {};
    for (const { name, column } of await tables()) {
        counts[name] = 0;
        let last = null;
        for (;;) {
            let query = supabaseAdmin.from(name).select('*').order(column, { ascending: true }).limit(PAGE);
            if (last !== null) query = query.gt(column, last);
            // eslint-disable-next-line no-await-in-loop
            const { data, error } = await query;
            if (error) throw new Error(`${name}: ${error.message}`);
            if (!data.length) break;
            counts[name] += data.length;
            last = data[data.length - 1][column];
            // Gzip parts one after another are one valid gzip file, so only packed rows are held
            // eslint-disable-next-line no-await-in-loop
            parts.push(await pack(`${JSON.stringify({ table: name, rows: data })}\n`));
        }
    }
    parts.push(await pack(`${JSON.stringify({ made_at: new Date().toISOString(), counts })}\n`));

    const time = byHand ? `_${new Date().toLocaleTimeString('en-GB', { timeZone: 'Asia/Kolkata' }).replace(/:/g, '')}` : '';
    const name = `${today()}${time}.ndjson.gz`;
    const file = Buffer.concat(parts);
    const { error } = await files().upload(name, file, { contentType: 'application/gzip', upsert: true });
    if (error) throw error;

    const kept = await list();
    const days = [...new Set(kept.map((f) => f.day))].sort().slice(-KEEP_DAYS);
    const old = kept.filter((f) => !days.includes(f.day)).map((f) => f.name);
    if (old.length) {
        const { error: removeError } = await files().remove(old);
        if (removeError) logger.error('Old backups could not be removed:', removeError.message);
    }
    return { name, size: file.length, rows: Object.values(counts).reduce((n, c) => n + c, 0) };
};

/** An address that downloads the file, valid for one minute. */
const link = async (name) => {
    const { data, error } = await files().createSignedUrl(name, 60, { download: `TTMS_backup_${name}` });
    if (error) throw error;
    return data.signedUrl;
};

/** The file itself. */
const read = async (name) => {
    const { data, error } = await files().download(name);
    if (error) throw error;
    return Buffer.from(await data.arrayBuffer());
};

let doneFor = null; // the day that has its backup
let retryAt = 0;
let running = false;

/** Called every minute: makes today's backup if there is none yet. */
const daily = async () => {
    const day = today();
    if (running || doneFor === day || Date.now() < retryAt) return;
    running = true;
    try {
        if (!(await list()).some((f) => f.name === `${day}.ndjson.gz`)) {
            const made = await make();
            logger.info(`Backup ${made.name}: ${made.rows} rows, ${Math.round(made.size / 1024)} KB`);
        }
        doneFor = day;
    } catch (err) {
        retryAt = Date.now() + RETRY_MS;
        logger.error('Daily backup failed, next try in an hour:', err.message || err);
    } finally {
        running = false;
    }
};

module.exports = { NAME, KEEP_DAYS, list, make, link, read, daily };
