-- 016: TR (request) and TP (trip) numbers are what every record is traced by.
--
-- 1. After 9,999 the number was cut: 10,000 and 10,001 both became "1000", so making a request
--    would have failed for everybody. Now the number simply gets longer.
-- 2. The year in a request number follows Indian time (it changed at 5:30 in the morning).
-- 3. A number can't be changed once it is given, by anyone, and a trip always has one.
-- 4. A request can't be deleted from the website, and deleting a person's login no longer
--    deletes their requests, approvals and bills with it: the database refuses it instead.
--    A request made by mistake is cancelled, which keeps its number.
--
-- Changes no existing number and no data. To undo:
--   drop function public.number_is_final() cascade;
--   alter table public.trips alter column trip_number drop not null;
--   put "on delete cascade" back on transport_requests_user_id_fkey;
--   create policy "Users can delete own pending requests" on public.transport_requests for delete
--     using (user_id = (select auth.uid()) and current_status = any (array['draft', 'pending_head']));
--   the two number functions can stay: they give the same numbers up to 9,999.

create or replace function public.generate_request_number()
 returns trigger
 language plpgsql
 set search_path to 'public'
as $function$
declare
  n text := nextval('public.request_number_seq')::text;
begin
  -- lpad alone cuts a longer number down to 4 digits
  new.request_number := 'TR-' || to_char(now() at time zone 'Asia/Kolkata', 'YYYY') || '-' || lpad(n, greatest(4, length(n)), '0');
  return new;
end;
$function$;

create or replace function public.set_trip_number()
 returns trigger
 language plpgsql
 set search_path to 'public'
as $function$
declare
  n text;
begin
  if new.trip_number is null then
    n := nextval('public.trip_number_seq')::text;
    new.trip_number := 'TP-' || to_char(new.trip_date, 'YYYY') || '-' || lpad(n, greatest(4, length(n)), '0');
  end if;
  new.updated_at := now();
  return new;
end;
$function$;

create or replace function public.number_is_final()
 returns trigger
 language plpgsql
 set search_path to 'public'
as $function$
begin
  raise exception 'A request or trip number can never be changed' using errcode = '42501';
end;
$function$;
revoke all on function public.number_is_final() from public, anon, authenticated;

drop trigger if exists number_is_final on public.transport_requests;
create trigger number_is_final before update on public.transport_requests for each row
  when (new.request_number is distinct from old.request_number) execute function public.number_is_final();
-- After set_trip_number (triggers run in alphabetical order), which fills an empty number
drop trigger if exists trip_number_is_final on public.trips;
create trigger trip_number_is_final before update on public.trips for each row
  when (new.trip_number is distinct from old.trip_number) execute function public.number_is_final();
alter table public.trips alter column trip_number set not null;

drop policy if exists "Users can delete own pending requests" on public.transport_requests;

-- The same link under the same name, only without deleting along
alter table public.transport_requests
  drop constraint transport_requests_user_id_fkey,
  add constraint transport_requests_user_id_fkey foreign key (user_id) references public.users (id);
