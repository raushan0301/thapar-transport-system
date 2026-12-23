-- 010: Shared trips and return journeys
--
--  * transport_requests: "OK to share" tick, one way or return, and the return's date,
--    time and pickup point (the return drops off at the outward pickup)
--  * trips:      one run of a vehicle from campus back to campus (meter to meter)
--  * trip_legs:  one passenger journey on a trip: a request's outward or return leg
--  * trip_stops: the trip's pickups and drops, in driving order
--  * GPS points and expenses of a trip are stored against the trip
--
-- Trips are created and run only through the server (service role); people can read
-- what concerns them. Requests assigned the old way (one request, one run) are unchanged.

-- ─── Requests: sharing and return ────────────────────────────────────────────
alter table public.transport_requests
  add column if not exists share_ok boolean not null default true,
  add column if not exists journey text not null default 'one_way',
  add column if not exists return_date date,
  add column if not exists return_time time,
  add column if not exists return_pickup_address text,
  add column if not exists return_pickup_lat double precision,
  add column if not exists return_pickup_lng double precision;

alter table public.transport_requests drop constraint if exists transport_requests_journey_check;
alter table public.transport_requests add constraint transport_requests_journey_check check (
  journey = 'one_way'
  or (journey = 'return'
      and return_date is not null and return_time is not null
      and (return_date > date_of_visit
           or (return_date = date_of_visit and return_time > coalesce(time_of_visit, '00:00'::time))))
);
alter table public.transport_requests drop constraint if exists transport_requests_return_pin_check;
alter table public.transport_requests add constraint transport_requests_return_pin_check check (
  (return_pickup_lat is null) = (return_pickup_lng is null)
  and (return_pickup_lat is null or (return_pickup_lat between -90 and 90 and return_pickup_lng between -180 and 180))
);

-- ─── Trips ───────────────────────────────────────────────────────────────────
create sequence if not exists public.trip_number_seq;

create table if not exists public.trips (
  id uuid primary key default gen_random_uuid(),
  trip_number text unique,
  vehicle_id uuid not null references public.vehicles(id),
  driver_id uuid not null references public.drivers(id),
  trip_date date not null,
  start_time time not null,                 -- planned time of the first pickup
  waits boolean not null default false,     -- the car waits at the destination for the return
  status text not null default 'planned' check (status in ('planned', 'in_progress', 'completed', 'cancelled')),
  opening_meter integer check (opening_meter is null or opening_meter >= 0),
  closing_meter integer,
  opening_meter_photo text,
  closing_meter_photo text,
  started_at timestamptz,
  ended_at timestamptz,
  meter_km numeric(10,2),                   -- closing - opening
  loaded_km numeric(10,2),                  -- km with at least one passenger on board (billed)
  gps_distance_km numeric(10,2),
  gps_points integer,
  gps_gap_minutes integer,
  gps_meter_mismatch boolean,
  tracking_reminder_sent_at timestamptz,
  driver_remarks text,
  created_by uuid references public.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (closing_meter is null or opening_meter is null or closing_meter > opening_meter)
);
create index if not exists idx_trips_active on public.trips (status, trip_date);
create index if not exists idx_trips_driver on public.trips (driver_id, status);

create or replace function public.set_trip_number()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.trip_number is null then
    new.trip_number := 'TP-' || to_char(new.trip_date, 'YYYY') || '-' || lpad(nextval('public.trip_number_seq')::text, 4, '0');
  end if;
  new.updated_at := now();
  return new;
end;
$$;
drop trigger if exists set_trip_number on public.trips;
create trigger set_trip_number before insert or update on public.trips
  for each row execute function public.set_trip_number();

create table if not exists public.trip_legs (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  request_id uuid not null references public.transport_requests(id) on delete cascade,
  leg text not null check (leg in ('out', 'return')),
  persons integer not null check (persons > 0),
  solo_km numeric(10,2),                    -- road distance alone, for splitting the cost
  status text not null default 'planned' check (status in ('planned', 'aboard', 'dropped', 'no_show', 'cancelled')),
  picked_up_at timestamptz,
  dropped_at timestamptz,
  billed_km numeric(10,2),
  created_at timestamptz not null default now()
);
-- A leg is on one trip at a time (a cancelled leg can be planned again)
create unique index if not exists trip_legs_one_trip on public.trip_legs (request_id, leg) where status <> 'cancelled';
create index if not exists idx_trip_legs_trip on public.trip_legs (trip_id);

create table if not exists public.trip_stops (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  leg_id uuid not null references public.trip_legs(id) on delete cascade,
  kind text not null check (kind in ('pickup', 'drop')),
  seq integer not null check (seq > 0),
  address text,
  lat double precision not null check (lat between -90 and 90),
  lng double precision not null check (lng between -180 and 180),
  planned_at timestamptz,
  done_at timestamptz,
  unique (trip_id, seq) deferrable initially deferred,
  unique (leg_id, kind)
);

-- Seats: passengers on a trip's outward legs, and on its return legs, fit the vehicle
-- (its capacity counts the driver's seat)
create or replace function public.check_trip_seats()
returns trigger language plpgsql set search_path = public as $$
declare
  seats int;
  used int;
begin
  select v.capacity - 1 into seats
    from public.trips t join public.vehicles v on v.id = t.vehicle_id where t.id = new.trip_id;
  select coalesce(sum(persons), 0) into used
    from public.trip_legs where trip_id = new.trip_id and leg = new.leg and status <> 'cancelled';
  if seats is not null and used > seats then
    raise exception 'Not enough seats: % passengers for % seats', used, seats using errcode = '23514';
  end if;
  return new;
end;
$$;
drop trigger if exists check_trip_seats on public.trip_legs;
create constraint trigger check_trip_seats after insert or update on public.trip_legs
  deferrable initially deferred
  for each row execute function public.check_trip_seats();

-- A request that is cancelled or rejected leaves the trips it has not travelled yet
create or replace function public.release_trip_legs()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.current_status in ('cancelled', 'rejected') and old.current_status is distinct from new.current_status then
    update public.trip_legs set status = 'cancelled' where request_id = new.id and status = 'planned';
  end if;
  return new;
end;
$$;
drop trigger if exists release_trip_legs on public.transport_requests;
create trigger release_trip_legs after update of current_status on public.transport_requests
  for each row execute function public.release_trip_legs();

-- ─── GPS points and expenses belong to a trip ───────────────────────────────
alter table public.trip_locations add column if not exists trip_id uuid references public.trips(id) on delete cascade;
alter table public.trip_locations alter column request_id drop not null;
alter table public.trip_locations drop constraint if exists trip_locations_owner_check;
alter table public.trip_locations add constraint trip_locations_owner_check check (request_id is not null or trip_id is not null);
alter table public.trip_locations drop constraint if exists trip_locations_trip_time_key;
alter table public.trip_locations add constraint trip_locations_trip_time_key unique (trip_id, recorded_at);

alter table public.trip_expenses add column if not exists trip_id uuid references public.trips(id) on delete cascade;
alter table public.trip_expenses alter column request_id drop not null;
alter table public.trip_expenses drop constraint if exists trip_expenses_owner_check;
alter table public.trip_expenses add constraint trip_expenses_owner_check check (request_id is not null or trip_id is not null);
create index if not exists idx_trip_expenses_trip on public.trip_expenses (trip_id) where trip_id is not null;

-- ─── Who can read what (all changes go through the server) ──────────────────
create or replace function public.is_trip_driver(p_trip uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.trips t join public.drivers d on d.id = t.driver_id
                  where t.id = p_trip and d.user_id = auth.uid());
$$;
create or replace function public.is_trip_passenger(p_trip uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.trip_legs l join public.transport_requests r on r.id = l.request_id
                  where l.trip_id = p_trip and r.user_id = auth.uid());
$$;
revoke execute on function public.is_trip_driver(uuid) from public, anon;
revoke execute on function public.is_trip_passenger(uuid) from public, anon;
grant execute on function public.is_trip_driver(uuid) to authenticated;
grant execute on function public.is_trip_passenger(uuid) to authenticated;

alter table public.trips enable row level security;
alter table public.trip_legs enable row level security;
alter table public.trip_stops enable row level security;
revoke all on public.trips, public.trip_legs, public.trip_stops from anon, authenticated;
grant select on public.trips, public.trip_legs, public.trip_stops to authenticated;

drop policy if exists "Office, driver and passengers see the trip" on public.trips;
create policy "Office, driver and passengers see the trip" on public.trips for select to authenticated
  using (public.is_admin() or public.is_registrar() or public.is_trip_driver(id) or public.is_trip_passenger(id));

-- Passengers see only their own legs and stops, not other people's addresses
drop policy if exists "Office, driver and the passenger see a leg" on public.trip_legs;
create policy "Office, driver and the passenger see a leg" on public.trip_legs for select to authenticated
  using (public.is_admin() or public.is_registrar() or public.is_trip_driver(trip_id)
         or exists (select 1 from public.transport_requests r where r.id = trip_legs.request_id and r.user_id = auth.uid()));

drop policy if exists "Office, driver and the passenger see a stop" on public.trip_stops;
create policy "Office, driver and the passenger see a stop" on public.trip_stops for select to authenticated
  using (public.is_admin() or public.is_registrar() or public.is_trip_driver(trip_id)
         or exists (select 1 from public.trip_legs l join public.transport_requests r on r.id = l.request_id
                     where l.id = trip_stops.leg_id and r.user_id = auth.uid()));

-- Expenses of a trip: the office and the trip's driver (passengers see their share on the bill)
drop policy if exists "People on the trip can see its expenses" on public.trip_expenses;
create policy "People on the trip can see its expenses" on public.trip_expenses
  for select to authenticated
  using (
    public.is_admin() or public.is_registrar()
    or (trip_id is not null and public.is_trip_driver(trip_id))
    or exists (
      select 1 from public.transport_requests r
       where r.id = trip_expenses.request_id
         and (r.user_id = auth.uid()
              or r.driver_id in (select d.id from public.drivers d where d.user_id = auth.uid()))
    )
  );
