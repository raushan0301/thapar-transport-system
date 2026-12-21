-- 005: Remove the Transport Office review step.
-- New flow: User -> Head -> Registrar -> Admin assigns a vehicle.
--   Heads' (and Admins') own requests start with the Registrar.
--   The Registrar's own requests go straight to vehicle assignment.
--   The Admin can still reject at the vehicle assignment step (admins may change anything).
-- Requests waiting in pending_admin move to pending_registrar.
-- Until the new website is live, the old routes (to pending_admin) are still
-- accepted so the old website keeps working. 006 removes them afterwards.

-- Owners can edit their request until the Registrar has approved it
drop policy if exists "Users can update own open requests" on public.transport_requests;
create policy "Users can update own open requests" on public.transport_requests for update to authenticated
  using (user_id = auth.uid() and current_status in ('draft', 'pending_head', 'pending_registrar', 'pending_admin', 'rejected'))
  with check (user_id = auth.uid());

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
$$;


-- Requests that were waiting for the Admin's review now wait for the Registrar
update public.transport_requests
   set current_status = 'pending_registrar', updated_at = now()
 where current_status = 'pending_admin';
