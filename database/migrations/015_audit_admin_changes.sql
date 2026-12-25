-- 015: the Audit Logs page could not show who changed a rate, a role, a department's head,
-- a vehicle or a driver, because nothing was recorded. From now on the database writes such a
-- change down by itself (the server does it for users it adds or deletes). It also keeps the
-- time a request was sent before it is sent again.
-- Adds two functions and six triggers. Changes no data and no existing function. To undo:
--   drop function public.log_admin_change() cascade; drop function public.log_resubmission() cascade;

create or replace function public.log_admin_change()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  -- Changes by themselves with every trip or save, so they are no decision of the Admin
  skip text[] := array['id', 'created_at', 'updated_at', 'is_available', 'assigned_vehicle_id', 'department_id', 'department_locked_at'];
  was jsonb := case when tg_op = 'INSERT' then '{}'::jsonb else to_jsonb(old) end;
  now_is jsonb := case when tg_op = 'DELETE' then '{}'::jsonb else to_jsonb(new) end;
  one jsonb;
  changes jsonb := '{}'::jsonb;
  field text;
begin
  -- Only what an Admin does on the website. The server's own work has no signed-in user
  if not coalesce(public.is_admin(), false) then
    return null;
  end if;
  one := case when tg_op = 'DELETE' then was else now_is end;

  -- Names instead of internal ids
  if tg_table_name = 'departments' then
    was := was || jsonb_build_object('head', (select full_name from public.users where id = (was ->> 'head_id')::uuid));
    now_is := now_is || jsonb_build_object('head', (select full_name from public.users where id = (now_is ->> 'head_id')::uuid));
    skip := skip || array['head_id'];
  elsif tg_table_name = 'drivers' then
    was := was || jsonb_build_object('app_account', (was ->> 'user_id') is not null);
    now_is := now_is || jsonb_build_object('app_account', (now_is ->> 'user_id') is not null);
    skip := skip || array['user_id'];
  end if;

  if tg_op = 'UPDATE' then
    for field in select jsonb_object_keys(now_is) loop
      if not (field = any (skip)) and (was -> field) is distinct from (now_is -> field) then
        changes := changes || jsonb_build_object(field, jsonb_build_array(was -> field, now_is -> field));
      end if;
    end loop;
    if changes = '{}'::jsonb then
      return null;
    end if;
  end if;

  -- The name is kept in the entry: a user id would stop that Admin from being deleted
  insert into public.audit_logs (action, entity_type, entity_id, metadata)
  values ('admin_change', tg_table_name, (one ->> 'id')::uuid, jsonb_build_object(
    'table', tg_table_name,
    'op', tg_op,
    'name', coalesce(one ->> 'full_name', one ->> 'vehicle_number', one ->> 'code'),
    'changes', changes,
    'by', (select full_name from public.users where id = auth.uid())));
  return null;
exception when others then
  -- The change itself matters more than its entry
  raise warning 'audit entry failed: %', sqlerrm;
  return null;
end;
$function$;

create or replace function public.log_resubmission()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
begin
  insert into public.audit_logs (action, entity_type, entity_id, metadata)
  values ('request_resubmitted', 'transport_request', new.id, jsonb_build_object('previous', old.submitted_at));
  return null;
exception when others then
  -- The change itself matters more than its entry
  raise warning 'audit entry failed: %', sqlerrm;
  return null;
end;
$function$;

-- They only run as triggers
revoke all on function public.log_admin_change() from public, anon, authenticated;
revoke all on function public.log_resubmission() from public, anon, authenticated;

drop trigger if exists log_admin_change on public.rate_settings;
create trigger log_admin_change after insert or update or delete on public.rate_settings for each row execute function public.log_admin_change();
drop trigger if exists log_admin_change on public.departments;
create trigger log_admin_change after insert or update or delete on public.departments for each row execute function public.log_admin_change();
drop trigger if exists log_admin_change on public.vehicles;
create trigger log_admin_change after insert or update or delete on public.vehicles for each row execute function public.log_admin_change();
drop trigger if exists log_admin_change on public.drivers;
create trigger log_admin_change after insert or update or delete on public.drivers for each row execute function public.log_admin_change();
drop trigger if exists log_admin_change on public.users;
create trigger log_admin_change after insert or update or delete on public.users for each row execute function public.log_admin_change();

drop trigger if exists log_resubmission on public.transport_requests;
create trigger log_resubmission after update of submitted_at on public.transport_requests for each row
  when (old.submitted_at is not null and new.submitted_at is distinct from old.submitted_at)
  execute function public.log_resubmission();
