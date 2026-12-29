-- 020: puts lost records back from a backup (server/src/services/restoreService.js decides which).
-- It only adds rows, and fills in links that were emptied when the lost record was deleted. All
-- of it is saved, or nothing. Only our server can call it.
-- To undo: drop function public.put_back(jsonb, jsonb);

-- data:  { table: [row, …] }
-- links: [{ table, id, column, value }] of rows that are still there and lost their link
create function public.put_back(data jsonb, links jsonb default '[]') returns jsonb
language plpgsql security definer set search_path = '' set lock_timeout = '5s' as $$
declare
  -- What a row belongs to comes before the row
  tables constant text[] := array['vehicles', 'departments', 'users', 'drivers', 'trips', 'transport_requests',
    'trip_legs', 'trip_stops', 'request_bills', 'approvals', 'attachments', 'trip_otps', 'trip_expenses',
    'travel_details', 'predefined_heads', 'rate_settings', 'notifications', 'audit_logs'];
  touched text[];
  t text;
  new_rows jsonb;
  cols text;
  n int;
  link jsonb;
  done jsonb := '{}';
begin
  if exists (select 1 from jsonb_object_keys(data) k where k <> all (tables)) then
    raise exception 'Unknown table in the data to put back';
  end if;
  if exists (select 1 from jsonb_array_elements(links) l where (l ->> 'table', l ->> 'column') not in (
      ('users', 'department_id'), ('departments', 'head_id'), ('transport_requests', 'department_id'),
      ('transport_requests', 'driver_id'), ('transport_requests', 'join_trip_id'))) then
    raise exception 'Unknown link in the data to put back';
  end if;

  -- The records come back as they were: no new numbers, messages or log entries. The links
  -- between tables are still checked.
  select array_agg(x) into touched from unnest(tables) x
   where data ? x or x in (select l ->> 'table' from jsonb_array_elements(links) l);
  if touched is null then return done; end if;
  foreach t in array touched loop
    execute format('alter table public.%I disable trigger user', t);
  end loop;

  foreach t in array tables loop
    new_rows := data -> t;
    continue when new_rows is null or jsonb_array_length(new_rows) = 0;
    -- A department and its head point at each other: the head follows below
    if t = 'departments' then
      select jsonb_agg(x - 'head_id') into new_rows from jsonb_array_elements(new_rows) x;
    end if;
    select string_agg(quote_ident(c.column_name), ', ') into cols from information_schema.columns c
     where c.table_schema = 'public' and c.table_name = t and c.is_generated = 'NEVER' and new_rows -> 0 ? c.column_name::text;
    execute format('insert into public.%I (%s) select %s from jsonb_populate_recordset(null::public.%I, $1)', t, cols, cols, t) using new_rows;
    get diagnostics n = row_count;
    done := done || jsonb_build_object(t, n);
  end loop;
  update public.departments d set head_id = (x ->> 'head_id')::uuid
    from jsonb_array_elements(coalesce(data -> 'departments', '[]')) x
   where d.id = (x ->> 'id')::uuid and x ->> 'head_id' is not null;

  for link in select * from jsonb_array_elements(links) loop
    execute format('update public.%I set %I = $1 where id = $2 and %I is null', link ->> 'table', link ->> 'column', link ->> 'column')
      using (link ->> 'value')::uuid, (link ->> 'id')::uuid;
  end loop;

  set constraints all immediate; -- checked now, before the triggers are on again
  foreach t in array touched loop
    execute format('alter table public.%I enable trigger user', t);
  end loop;
  return done;
end;
$$;
revoke all on function public.put_back(jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.put_back(jsonb, jsonb) to service_role;
