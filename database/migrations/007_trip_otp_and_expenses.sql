-- 007: Trip OTP, meter photos and trip expenses.
--   When a vehicle is assigned, the trip gets its own 4-digit OTP. Only the
--   requester (and admins) can see it. The driver enters it to start the trip,
--   then the opening meter reading and a meter photo:
--     vehicle_assigned -> in_progress -> travel_completed (closing reading + photo)
--   During the trip the driver records fuel and other charges, each with a
--   receipt photo. The driver's changes go through the server, not straight to
--   the database.
-- Only additions: the old website keeps working.

alter table public.transport_requests
  add column if not exists trip_started_at timestamptz,
  add column if not exists opening_meter_photo text,
  add column if not exists closing_meter_photo text;

-- One fixed OTP per trip
create table if not exists public.trip_otps (
  request_id uuid primary key references public.transport_requests(id) on delete cascade,
  otp text not null check (otp ~ '^[0-9]{4}$'),
  failed_attempts int not null default 0,
  locked_until timestamptz,
  created_at timestamptz not null default now()
);
alter table public.trip_otps enable row level security;
drop policy if exists "Requester and admins can see the trip OTP" on public.trip_otps;
create policy "Requester and admins can see the trip OTP" on public.trip_otps
  for select to authenticated
  using (
    public.is_admin()
    or exists (select 1 from public.transport_requests r
               where r.id = trip_otps.request_id and r.user_id = auth.uid())
  );

create or replace function public.create_trip_otp()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  if new.current_status = 'vehicle_assigned' then
    insert into public.trip_otps (request_id, otp)
    values (new.id, lpad(floor(random() * 10000)::int::text, 4, '0'))
    on conflict (request_id) do nothing;
  end if;
  return new;
end;
$$;
revoke execute on function public.create_trip_otp() from public, anon, authenticated;
drop trigger if exists create_trip_otp on public.transport_requests;
create trigger create_trip_otp after insert or update of current_status on public.transport_requests
  for each row execute function public.create_trip_otp();

-- Trips that already have a vehicle get their OTP now
insert into public.trip_otps (request_id, otp)
select id, lpad(floor(random() * 10000)::int::text, 4, '0')
  from public.transport_requests
 where current_status = 'vehicle_assigned'
on conflict (request_id) do nothing;

-- Fuel and other charges during a trip, each with a receipt photo
create table if not exists public.trip_expenses (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.transport_requests(id) on delete cascade,
  kind text not null check (kind in ('fuel', 'parking', 'toll', 'other')),
  litres numeric check (litres is null or litres > 0),
  rate_per_litre numeric check (rate_per_litre is null or rate_per_litre > 0),
  amount numeric not null check (amount >= 0),
  note text,
  receipt_url text not null,
  created_by uuid references public.users(id),
  created_at timestamptz not null default now()
);
create index if not exists idx_trip_expenses_request on public.trip_expenses (request_id, created_at);
alter table public.trip_expenses enable row level security;
drop policy if exists "People on the trip can see its expenses" on public.trip_expenses;
create policy "People on the trip can see its expenses" on public.trip_expenses
  for select to authenticated
  using (
    public.is_admin() or public.is_registrar()
    or exists (
      select 1 from public.transport_requests r
       where r.id = trip_expenses.request_id
         and (r.user_id = auth.uid()
              or r.driver_id in (select d.id from public.drivers d where d.user_id = auth.uid()))
    )
  );
