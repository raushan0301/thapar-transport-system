-- 012: speed. No change to who can see or do what.
--
-- 1. Permission rules ask "who is signed in?" once per query instead of once per row.
--    Each rule keeps its exact meaning: auth.uid() becomes (select auth.uid()), which
--    Postgres works out once and reuses (Supabase's own advice, lint 0003).
-- 2. Indexes on the 15 links between tables that had none, so lookups and deletes
--    along them don't scan whole tables as the data grows (lint 0001).

do $$
declare
  p record;
  new_qual text;
  new_check text;
  sql text;
begin
  for p in
    select tablename, policyname, qual, with_check
    from pg_policies
    where schemaname = 'public'
      and (coalesce(qual, '') || coalesce(with_check, '')) ~ 'auth\.(uid|role)\(\)'
  loop
    new_qual  := regexp_replace(p.qual,       '(?<!select )auth\.(uid|role)\(\)', '(select auth.\1())', 'g');
    new_check := regexp_replace(p.with_check, '(?<!select )auth\.(uid|role)\(\)', '(select auth.\1())', 'g');
    sql := format('alter policy %I on public.%I', p.policyname, p.tablename);
    if new_qual is not null then sql := sql || format(' using (%s)', new_qual); end if;
    if new_check is not null then sql := sql || format(' with check (%s)', new_check); end if;
    execute sql;
  end loop;
end $$;

create index if not exists approvals_approver_idx              on public.approvals (approver_id);
create index if not exists attachments_request_idx             on public.attachments (request_id);
create index if not exists attachments_uploaded_by_idx         on public.attachments (uploaded_by);
create index if not exists audit_logs_user_idx                 on public.audit_logs (user_id);
create index if not exists departments_head_idx                on public.departments (head_id);
create index if not exists drivers_assigned_vehicle_idx        on public.drivers (assigned_vehicle_id);
create index if not exists drivers_user_idx                    on public.drivers (user_id);
create index if not exists notifications_related_request_idx   on public.notifications (related_request_id);
create index if not exists transport_requests_driver_idx       on public.transport_requests (driver_id);
create index if not exists travel_details_filled_by_idx        on public.travel_details (filled_by);
create index if not exists trip_expenses_created_by_idx        on public.trip_expenses (created_by);
create index if not exists trip_locations_driver_idx           on public.trip_locations (driver_id);
create index if not exists trips_created_by_idx                on public.trips (created_by);
create index if not exists trips_vehicle_idx                   on public.trips (vehicle_id);
create index if not exists users_department_idx                on public.users (department_id);
