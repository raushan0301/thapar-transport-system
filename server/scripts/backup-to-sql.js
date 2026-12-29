/**
 * Turns a backup into SQL that puts back what is missing:
 *
 *   node scripts/backup-to-sql.js TTMS_backup_2026-12-29.ndjson.gz > restore.sql
 *   node scripts/backup-to-sql.js FILE --only=transport_requests,approvals > restore.sql
 *
 * Then run restore.sql in the SQL editor of Supabase, or with psql. It only adds rows that are
 * not there any more. Rows that exist stay as they are, also when they were changed since.
 */
const fs = require('fs');
const { gunzipSync } = require('zlib');

const [, , file, option = ''] = process.argv;
if (!file) {
    console.error('Usage: node scripts/backup-to-sql.js <backup file> [--only=table,table]');
    process.exit(1);
}
const only = option.startsWith('--only=') ? option.slice(7).split(',') : null;
let lines;
try {
    lines = gunzipSync(fs.readFileSync(file)).toString().trim().split('\n').map((line) => JSON.parse(line));
} catch (err) {
    console.error(`This file can't be read as a backup: ${err.message}`);
    process.exit(1);
}
const { counts, made_at: madeAt } = lines.pop();
const found = {};
lines.forEach(({ table, rows }) => { found[table] = (found[table] || 0) + rows.length; });
if (!counts || Object.keys(counts).some((t) => counts[t] !== (found[t] || 0))) {
    console.error('This backup is not complete. Use another one.');
    process.exit(1);
}
const unknown = (only || []).filter((t) => !(t in counts));
if (unknown.length) {
    console.error(`Not in this backup: ${unknown.join(', ')}. It has: ${Object.keys(counts).join(', ')}`);
    process.exit(1);
}

const out = [`-- Backup of ${madeAt}
begin;
-- Off while the rows go in: automatic numbers, messages and the order in which tables are filled
set local session_replication_role = replica;
create function pg_temp.put_back(t text, data jsonb) returns text language plpgsql as $f$
declare
  cols text;
  n int;
begin
  select string_agg(quote_ident(column_name), ', ') into cols from information_schema.columns
   where table_schema = 'public' and table_name = t and is_generated = 'NEVER' and data -> 0 ? column_name;
  execute format('insert into public.%I (%s) overriding system value select %s from jsonb_populate_recordset(null::public.%I, $1) on conflict (%I) do nothing', t, cols, cols, t,
    case when t in ('request_bills', 'trip_otps') then 'request_id' else 'id' end) using data;
  get diagnostics n = row_count;
  return t || ': ' || n || ' put back';
end;
$f$;`];
lines.filter(({ table }) => !only || only.includes(table)).forEach(({ table, rows }) => {
    out.push(`select pg_temp.put_back('${table}', $rows$${JSON.stringify(rows).replace(/\$/g, '\\u0024')}$rows$::jsonb);`);
});
out.push(`-- A backup from before migration 019 has the bills on the requests: they belong in request_bills
insert into public.request_bills (request_id, rate_per_km, total_amount)
select id, rate_per_km, total_amount from public.transport_requests where rate_per_km is not null or total_amount is not null
on conflict do nothing;
update public.transport_requests set rate_per_km = null, total_amount = null where rate_per_km is not null or total_amount is not null;
-- The next TR and TP numbers go on after the largest one
select setval('public.request_number_seq', greatest((select last_value from public.request_number_seq), (select coalesce(max(substring(request_number from '[0-9]+$')::bigint), 1) from public.transport_requests)));
select setval('public.trip_number_seq', greatest((select last_value from public.trip_number_seq), (select coalesce(max(substring(trip_number from '[0-9]+$')::bigint), 1) from public.trips)));
commit;`);
console.log(out.join('\n'));
