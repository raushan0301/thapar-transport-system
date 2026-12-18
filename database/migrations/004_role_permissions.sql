-- 004: Each role can do only its own job, and live updates are switched on.
--
-- NOT APPLIED YET. Run it in the Supabase SQL editor when you are ready.
-- The website works the same before and after it.
--
-- Before this, any signed-in user could make themselves admin, change any user,
-- and move any request to any status, because two policies allowed every update.
--
-- The website's signed-in users reach the database as the "authenticated" role.
-- The server's service key and the SQL editor use other roles and are trusted.
--
-- Safe to run more than once.

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

-- True for requests coming from the website (signed in or not), false for the
-- server's service key and the SQL editor.
create or replace function public.is_app_user()
returns boolean
language sql
stable
set search_path = public
as $$
  select current_user in ('authenticated', 'anon');
$$;

-- ---------------------------------------------------------------------------
-- users: people edit their own profile, only an admin changes roles
-- ---------------------------------------------------------------------------

drop policy if exists "Admins can update users" on public.users;
create policy "Admins can update users" on public.users
  for update to authenticated
  using (public.is_admin())
  with check (public.is_admin());

drop policy if exists "Users can update own profile" on public.users;
create policy "Users can update own profile" on public.users
  for update to authenticated
  using (auth.uid() = id)
  with check (auth.uid() = id);

drop policy if exists "Service role can insert users" on public.users;
drop policy if exists "Admins can insert users" on public.users;
drop policy if exists "Users can create own profile" on public.users;
-- Sign-up creates the person's own profile, always as a regular user.
create policy "Users can create own profile" on public.users
  for insert to authenticated
  with check (id = auth.uid() and role = 'user');
create policy "Admins can insert users" on public.users
  for insert to authenticated
  with check (public.is_admin());

create or replace function public.protect_user_fields()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if public.is_app_user() and not public.is_admin() and (
       new.id is distinct from old.id
       or new.role is distinct from old.role
       or new.email is distinct from old.email
       or new.is_active is distinct from old.is_active) then
    raise exception 'Only an admin can change a role, email or account status'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists protect_user_fields on public.users;
create trigger protect_user_fields
  before update on public.users
  for each row execute function public.protect_user_fields();

-- ---------------------------------------------------------------------------
-- transport_requests: each role moves a request only through its own step
-- ---------------------------------------------------------------------------

drop policy if exists "Admins can update requests" on public.transport_requests;
create policy "Admins can update requests" on public.transport_requests
  for update to authenticated
  using (public.is_admin())
  with check (public.is_admin());

drop policy if exists "Users can update own pending requests" on public.transport_requests;
drop policy if exists "Users can update own open requests" on public.transport_requests;
create policy "Users can update own open requests" on public.transport_requests
  for update to authenticated
  using (user_id = auth.uid() and current_status in ('draft', 'pending_head', 'pending_admin', 'rejected'))
  with check (user_id = auth.uid());

drop policy if exists "Heads can update assigned requests" on public.transport_requests;
create policy "Heads can update assigned requests" on public.transport_requests
  for update to authenticated
  using (
    public.is_head()
    and current_status = 'pending_head'
    and (head_id = auth.uid()
         or custom_head_email = (select email from public.users where id = auth.uid()))
  )
  with check (public.is_head());

drop policy if exists "Registrars can update requests" on public.transport_requests;
create policy "Registrars can update requests" on public.transport_requests
  for update to authenticated
  using (public.is_registrar() and current_status = 'pending_registrar')
  with check (public.is_registrar());

-- Checks every change from the website. Admins may change anything.
create or replace function public.guard_request_change()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  caller_role text := public.get_user_role();
  first_status text;
  -- Set by the transport office or the driver, never by the person who asked
  office_fields text[] := array[
    'routed_to_authority', 'routed_authority_id', 'vehicle_id', 'driver_id',
    'driver_name', 'driver_contact', 'completed_at', 'opening_meter', 'closing_meter',
    'total_distance', 'rate_per_km', 'total_amount', 'trip_type', 'fuel_consumed',
    'tolls_parking', 'driver_remarks'];
  changed text;
begin
  if not public.is_app_user() or caller_role = 'admin' then
    return new;
  end if;

  -- Requests from heads and the registrar go straight to the transport office
  first_status := case when caller_role in ('head', 'registrar') then 'pending_admin' else 'pending_head' end;

  if tg_op = 'INSERT' then
    if new.current_status not in ('draft', first_status) then
      raise exception 'A new request must start as %', first_status using errcode = '42501';
    end if;
    select f into changed from unnest(office_fields) f where to_jsonb(new) ->> f is not null limit 1;
    if changed is not null then
      raise exception 'Only the transport office can set %', changed using errcode = '42501';
    end if;
    return new;
  end if;

  -- An approver's decision changes the status and nothing else
  if (to_jsonb(new) - array['current_status', 'updated_at'])
     = (to_jsonb(old) - array['current_status', 'updated_at']) then
    if caller_role = 'head'
       and old.current_status = 'pending_head'
       and new.current_status in ('pending_admin', 'rejected')
       and (old.head_id = auth.uid()
            or old.custom_head_email = (select email from public.users where id = auth.uid())) then
      return new;
    end if;
    if caller_role = 'registrar'
       and old.current_status = 'pending_registrar'
       and new.current_status in ('approved_awaiting_vehicle', 'rejected') then
      return new;
    end if;
  end if;

  -- The person who made the request, editing or resubmitting it
  if old.user_id = auth.uid() then
    if new.user_id is distinct from old.user_id
       or new.request_number is distinct from old.request_number then
      raise exception 'A request cannot be moved to someone else' using errcode = '42501';
    end if;
    select f into changed from unnest(office_fields) f
      where (to_jsonb(new) -> f) is distinct from (to_jsonb(old) -> f) limit 1;
    if changed is not null then
      raise exception 'Only the transport office can change %', changed using errcode = '42501';
    end if;
    if new.current_status is distinct from old.current_status
       and new.current_status not in ('draft', first_status, 'cancelled') then
      raise exception 'You cannot move your own request to %', new.current_status using errcode = '42501';
    end if;
    return new;
  end if;

  raise exception 'You are not allowed to make this change' using errcode = '42501';
end;
$$;

drop trigger if exists guard_request_change on public.transport_requests;
create trigger guard_request_change
  before insert or update on public.transport_requests
  for each row execute function public.guard_request_change();

-- ---------------------------------------------------------------------------
-- approvals: an admin records only admin decisions
-- (head and registrar rules already check the role and the request)
-- ---------------------------------------------------------------------------

drop policy if exists "Admins can create approvals" on public.approvals;
create policy "Admins can create approvals" on public.approvals
  for insert to authenticated
  with check (public.is_admin() and approver_id = auth.uid() and approver_role = 'admin');

-- ---------------------------------------------------------------------------
-- notifications and audit_logs: no writes from people who are not signed in
-- ---------------------------------------------------------------------------

drop policy if exists "Service can insert notifications" on public.notifications;
drop policy if exists "Signed-in users can send notifications" on public.notifications;
create policy "Signed-in users can send notifications" on public.notifications
  for insert to authenticated
  with check (auth.uid() is not null);

-- Nothing in the app writes audit logs from the website; the server's key still can.
drop policy if exists "System can insert audit logs" on public.audit_logs;

-- ---------------------------------------------------------------------------
-- Indexes for the paged lists
-- ---------------------------------------------------------------------------

create index if not exists idx_requests_user_submitted
  on public.transport_requests (user_id, submitted_at desc);
create index if not exists idx_requests_custom_head_updated
  on public.transport_requests (custom_head_email, updated_at desc);
create index if not exists idx_approvals_role_time
  on public.approvals (approver_role, approved_at desc);
create index if not exists idx_users_created
  on public.users (created_at desc);

-- ---------------------------------------------------------------------------
-- Live updates: send changes to open pages
-- (each person still receives only rows they are allowed to see)
-- ---------------------------------------------------------------------------

do $$
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    create publication supabase_realtime;
  end if;
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'notifications') then
    alter publication supabase_realtime add table public.notifications;
  end if;
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'transport_requests') then
    alter publication supabase_realtime add table public.transport_requests;
  end if;
end;
$$;
