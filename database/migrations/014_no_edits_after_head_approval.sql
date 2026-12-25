-- 014: a requester could still change their request after the head approved it.
-- The website hides the Edit button then, but the database allowed it. Now it refuses.
-- Still allowed: editing before the first approval, resubmitting after a rejection,
-- cancelling, and heads editing their own request while it waits with the Registrar
-- (nobody has approved it yet). Changes no data. To undo: run the function in 013 again.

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

  first_status := case caller_role
                    when 'registrar' then 'approved_awaiting_vehicle'
                    when 'head' then 'pending_registrar'
                    else 'pending_head' end;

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

  if (to_jsonb(new) - array['current_status', 'updated_at'])
     = (to_jsonb(old) - array['current_status', 'updated_at']) then
    if caller_role = 'head'
       and old.current_status = 'pending_head'
       and new.current_status in ('pending_registrar', 'rejected')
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
    -- Once the head has approved, what they approved stays as it is; it can only be cancelled
    if old.current_status = 'pending_registrar' and first_status = 'pending_head'
       and not (new.current_status = 'cancelled'
                and (to_jsonb(new) - array['current_status', 'updated_at'])
                  = (to_jsonb(old) - array['current_status', 'updated_at'])) then
      raise exception 'Your head has already approved this request, so it can no longer be changed' using errcode = '42501';
    end if;
    if new.current_status is distinct from old.current_status
       and new.current_status not in ('draft', first_status, 'cancelled') then
      raise exception 'You cannot move your own request to %', new.current_status using errcode = '42501';
    end if;
    return new;
  end if;

  raise exception 'You are not allowed to make this change' using errcode = '42501';
end;
$function$;
