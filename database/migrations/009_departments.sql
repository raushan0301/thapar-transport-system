-- 009: Departments with a mapped head, a locked department per user, and requests
-- routed automatically to the requester's department head.
--
--  * departments: list kept by the Admin; each has at most one head (a user with role 'head')
--  * users.department_id: chosen at sign-up, confirmed once after login, then locked;
--    only the Admin can change it afterwards (users.department keeps the code, for display)
--  * transport_requests: a request entering 'pending_head' is sent to the head of the
--    requester's department. No department or no head: the request is refused.
--  * Changing a department's head moves its requests still waiting for head approval.

-- ─── Departments ──────────────────────────────────────────────────────────────
create table if not exists public.departments (
  id uuid primary key default gen_random_uuid(),
  code text not null check (code ~ '^[A-Za-z0-9&-]{2,15}$'),
  name text not null check (length(trim(name)) between 2 and 120),
  head_id uuid references public.users(id) on delete set null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists departments_code_key on public.departments (upper(code));
create unique index if not exists departments_name_key on public.departments (lower(name));

alter table public.departments enable row level security;
drop policy if exists "Anyone can read departments" on public.departments;
create policy "Anyone can read departments" on public.departments
  for select to anon, authenticated using (true);  -- the sign-up form lists them
drop policy if exists "Admins manage departments" on public.departments;
create policy "Admins manage departments" on public.departments
  for all to authenticated using (public.is_admin()) with check (public.is_admin());
grant select on public.departments to anon, authenticated;
grant insert, update, delete on public.departments to authenticated;

-- A department's head must be an active user with the head role
create or replace function public.check_department_head()
returns trigger language plpgsql set search_path = public as $$
begin
  new.code := upper(trim(new.code));
  new.name := trim(new.name);
  new.updated_at := now();
  if new.head_id is not null and not exists (
       select 1 from public.users where id = new.head_id and role = 'head' and coalesce(is_active, true)) then
    raise exception 'The department head must be an active user with the Head role' using errcode = '23514';
  end if;
  return new;
end;
$$;
drop trigger if exists check_department_head on public.departments;
create trigger check_department_head before insert or update on public.departments
  for each row execute function public.check_department_head();

-- ─── Users: department chosen once, then locked ───────────────────────────────
alter table public.users
  add column if not exists department_id uuid references public.departments(id) on delete set null,
  add column if not exists department_locked_at timestamptz;

create or replace function public.protect_user_fields()
returns trigger language plpgsql set search_path = public as $$
declare
  dept_active boolean;
begin
  if public.is_app_user() and not public.is_admin() then
    if new.id is distinct from old.id
       or new.role is distinct from old.role
       or new.email is distinct from old.email
       or new.is_active is distinct from old.is_active then
      raise exception 'Only an admin can change a role, email or account status'
        using errcode = '42501';
    end if;

    -- Department: free to set until confirmed, then only the Admin can change it
    if (new.department_id is distinct from old.department_id or new.department is distinct from old.department)
       and old.department_locked_at is not null then
      raise exception 'Your department is locked. Only the Admin can change it.' using errcode = '42501';
    end if;
    if new.department_id is distinct from old.department_id and new.department_id is not null then
      select is_active into dept_active from public.departments where id = new.department_id;
      if not coalesce(dept_active, false) then
        raise exception 'Please choose a department from the list' using errcode = '23514';
      end if;
    end if;
    -- Confirming locks it: only from unlocked to locked, and only with a department chosen
    if new.department_locked_at is distinct from old.department_locked_at then
      if old.department_locked_at is not null or new.department_locked_at is null or new.department_id is null then
        raise exception 'Your department can only be confirmed once' using errcode = '42501';
      end if;
      new.department_locked_at := now();
    end if;
  end if;
  return new;
end;
$$;

-- Keeps users.department (the code shown around the app) in step with department_id
create or replace function public.sync_user_department()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.department_id is not null
     and (tg_op = 'INSERT' or new.department_id is distinct from old.department_id) then
    select code into new.department from public.departments where id = new.department_id;
  end if;
  return new;
end;
$$;
drop trigger if exists sync_user_department on public.users;
create trigger sync_user_department before insert or update on public.users
  for each row execute function public.sync_user_department();

-- ─── Requests: sent to the requester's department head ───────────────────────
alter table public.transport_requests
  add column if not exists department_id uuid references public.departments(id) on delete set null;
alter table public.transport_requests drop constraint if exists transport_requests_head_type_check;
alter table public.transport_requests add constraint transport_requests_head_type_check
  check (head_type is null or head_type in ('predefined', 'custom', 'department'));
create index if not exists transport_requests_department_pending
  on public.transport_requests (department_id) where current_status = 'pending_head';

create or replace function public.route_request_to_head()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  requester_dept uuid;
  dept record;
begin
  -- Already waiting for a head: keep that head unless the department's head changed
  if tg_op = 'UPDATE' and old.current_status = 'pending_head'
     and coalesce(current_setting('ttms.reroute', true), '') <> 'on' then
    new.head_id := old.head_id;
    new.custom_head_email := old.custom_head_email;
    new.head_type := old.head_type;
    new.department_id := old.department_id;
    return new;
  end if;

  select department_id into requester_dept from public.users where id = new.user_id;
  if new.current_status <> 'pending_head' then
    if tg_op = 'INSERT' then new.department_id := requester_dept; end if;
    return new;
  end if;

  if requester_dept is null then
    raise exception 'Please choose your department before sending a request' using errcode = 'P0001';
  end if;
  select d.id, d.code, d.head_id, h.email as head_email,
         (h.role = 'head' and coalesce(h.is_active, true)) as head_ok
    into dept
    from public.departments d left join public.users h on h.id = d.head_id
   where d.id = requester_dept;
  if dept.head_id is null or not coalesce(dept.head_ok, false) then
    raise exception 'Your department (%) has no head set up yet. Please contact the transport office.', dept.code
      using errcode = 'P0001';
  end if;

  new.head_id := dept.head_id;
  new.custom_head_email := dept.head_email;
  new.head_type := 'department';
  new.department_id := dept.id;
  new.department := dept.code;
  return new;
end;
$$;
drop trigger if exists route_request_to_head on public.transport_requests;
create trigger route_request_to_head before insert or update on public.transport_requests
  for each row execute function public.route_request_to_head();

-- A new head takes over the department's requests waiting for head approval
create or replace function public.move_requests_to_new_head()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.head_id is null or new.head_id is not distinct from old.head_id then
    return new;
  end if;
  perform set_config('ttms.reroute', 'on', true);
  update public.transport_requests set updated_at = now()
   where department_id = new.id and current_status = 'pending_head';
  perform set_config('ttms.reroute', 'off', true);
  insert into public.notifications (user_id, title, message, type, related_request_id)
  select new.head_id, 'Request Waiting for Your Approval',
         'Transport request ' || request_number || ' from ' || new.code || ' is now waiting for your approval as department head.',
         'new_request', id
    from public.transport_requests
   where department_id = new.id and current_status = 'pending_head';
  return new;
end;
$$;
drop trigger if exists move_requests_to_new_head on public.departments;
create trigger move_requests_to_new_head after update of head_id on public.departments
  for each row execute function public.move_requests_to_new_head();

-- ─── Starting list (the Admin corrects it on the Departments page) ───────────
insert into public.departments (code, name) values
  ('CSED',   'Computer Science & Engineering Department'),
  ('ECED',   'Electronics & Communication Engineering Department'),
  ('EIED',   'Electrical & Instrumentation Engineering Department'),
  ('MED',    'Mechanical Engineering Department'),
  ('CED',    'Civil Engineering Department'),
  ('CHED',   'Chemical Engineering Department'),
  ('DBT',    'Department of Biotechnology'),
  ('SOM',    'School of Mathematics'),
  ('SPMS',   'School of Physics & Materials Science'),
  ('SCBC',   'School of Chemistry & Biochemistry'),
  ('SHSS',   'School of Humanities & Social Sciences'),
  ('SEE',    'School of Energy & Environment'),
  ('LMTSM',  'LM Thapar School of Management'),
  ('TSLAS',  'Thapar School of Liberal Arts & Sciences'),
  ('ADMIN',  'Central Administration')
on conflict do nothing;

-- Existing staff and heads whose typed department matches a code get it pre-selected
-- (not locked: they still confirm it at their next login)
update public.users u set department_id = d.id
  from public.departments d
 where u.role in ('user', 'head') and u.department_id is null
   and upper(trim(u.department)) = d.code;

-- A department with exactly one existing head of that department gets them as its head
update public.departments d set head_id = h.id
  from (select department_id, min(id::text)::uuid as id from public.users
         where role = 'head' and coalesce(is_active, true) and department_id is not null
         group by department_id having count(*) = 1) h
 where d.id = h.department_id and d.head_id is null;
