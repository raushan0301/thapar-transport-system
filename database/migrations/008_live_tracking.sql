-- 008: Live trip tracking (Phase 1)
-- Pickup and destination pins, the driver's GPS points, and a GPS summary per trip.
-- Everything here is plain Postgres. The browser never reads trip_locations directly:
-- all access goes through the Express server, so this moves to AWS RDS unchanged.

-- 1. Pickup and destination pins, set by the requester
alter table public.transport_requests
  add column if not exists pickup_address      text,
  add column if not exists pickup_lat          double precision check (pickup_lat between -90 and 90),
  add column if not exists pickup_lng          double precision check (pickup_lng between -180 and 180),
  add column if not exists destination_address text,
  add column if not exists destination_lat     double precision check (destination_lat between -90 and 90),
  add column if not exists destination_lng     double precision check (destination_lng between -180 and 180);

-- 2. GPS summary, saved by the server when the driver finishes the trip
alter table public.transport_requests
  add column if not exists gps_distance_km    numeric(10,2),
  add column if not exists gps_points         integer,
  add column if not exists gps_gap_minutes    integer,
  add column if not exists gps_meter_mismatch boolean,
  add column if not exists tracking_reminder_sent_at timestamptz;

-- 3. The driver's GPS points
create table if not exists public.trip_locations (
  id          bigint generated always as identity primary key,
  request_id  uuid not null references public.transport_requests(id) on delete cascade,
  driver_id   uuid references public.drivers(id) on delete set null,
  lat         double precision not null check (lat between -90 and 90),
  lng         double precision not null check (lng between -180 and 180),
  accuracy    real check (accuracy is null or accuracy >= 0),   -- metres
  speed       real check (speed is null or speed >= 0),         -- metres per second
  heading     real check (heading is null or (heading >= 0 and heading < 360)),
  recorded_at timestamptz not null,                             -- time on the phone
  received_at timestamptz not null default now(),
  unique (request_id, recorded_at)                              -- a resent batch is not stored twice
);
create index if not exists idx_trip_locations_trip_time on public.trip_locations (request_id, recorded_at);
create index if not exists idx_trip_locations_recorded on public.trip_locations (recorded_at);

-- Only the server (service role) reads or writes GPS points: no policies for app users.
alter table public.trip_locations enable row level security;
revoke all on public.trip_locations from anon, authenticated;

-- 4. Fields that only the office, the driver or the server may set.
--    Adds the trip photo, GPS and tracking columns (007 and 008) to the protected list.
create or replace function public.guard_request_change()
 returns trigger
 language plpgsql
 set search_path to 'public'
as $function$
declare
  caller_role text := public.get_user_role();
  first_status text;
  -- Set by the transport office or the driver, never by the person who asked
  office_fields text[] := array[
    'routed_to_authority', 'routed_authority_id', 'vehicle_id', 'driver_id',
    'driver_name', 'driver_contact', 'completed_at', 'opening_meter', 'closing_meter',
    'total_distance', 'rate_per_km', 'total_amount', 'trip_type', 'fuel_consumed',
    'tolls_parking', 'driver_remarks',
    'trip_started_at', 'opening_meter_photo', 'closing_meter_photo', 'completion_issue',
    'gps_distance_km', 'gps_points', 'gps_gap_minutes', 'gps_meter_mismatch',
    'tracking_reminder_sent_at'];
  changed text;
begin
  if not public.is_app_user() or caller_role = 'admin' then
    return new;
  end if;

  -- Where a new request starts: staff to their Head, Heads to the Registrar,
  -- the Registrar straight to vehicle assignment
  first_status := case caller_role
                    when 'registrar' then 'approved_awaiting_vehicle'
                    when 'head' then 'pending_registrar'
                    else 'pending_head' end;

  if tg_op = 'INSERT' then
    if new.current_status not in ('draft', first_status)
       and not (new.current_status = 'pending_admin' and caller_role in ('head', 'registrar')) then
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
       and new.current_status in ('pending_registrar', 'pending_admin', 'rejected')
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
       and new.current_status not in ('draft', first_status, 'cancelled')
       and not (new.current_status = 'pending_admin' and caller_role in ('head', 'registrar')) then
      raise exception 'You cannot move your own request to %', new.current_status using errcode = '42501';
    end if;
    return new;
  end if;

  raise exception 'You are not allowed to make this change' using errcode = '42501';
end;
$function$;
