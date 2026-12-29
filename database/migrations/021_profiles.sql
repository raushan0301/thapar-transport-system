-- 021: what the profile page needs, and drivers' licences only for those they concern.
-- To undo: drop the trigger and function pass_on_contact and the two constraints, put back
-- protect_user_fields from before, drop users.avatar_url, and make "Everyone can view drivers".

-- 1. The profile photo. Only our server writes it, and only a photo in our own storage.
alter table public.users add column avatar_url text
  constraint users_avatar_url_check check (avatar_url like 'https://res.cloudinary.com/%');

-- 2. A name can't be empty
alter table public.users add constraint users_full_name_check check (length(trim(full_name)) > 0);

create or replace function public.protect_user_fields() returns trigger
language plpgsql set search_path to 'public' as $$
declare
  dept_active boolean;
begin
  if public.is_app_user() and new.avatar_url is distinct from old.avatar_url then
    raise exception 'The photo can only be changed on the profile page' using errcode = '42501';
  end if;
  if public.is_app_user() and not public.is_admin() then
    if new.id is distinct from old.id
       or new.role is distinct from old.role
       or new.email is distinct from old.email
       or new.is_active is distinct from old.is_active then
      raise exception 'Only an admin can change a role, email or account status'
        using errcode = '42501';
    end if;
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

-- 3. A driver's new name or number goes to the drivers list, and to the requesters whose trip
-- is not over yet
create function public.pass_on_contact() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.drivers d set full_name = new.full_name, phone = coalesce(new.phone, d.phone), updated_at = now()
   where d.user_id = new.id and (d.full_name, d.phone) is distinct from (new.full_name, coalesce(new.phone, d.phone));
  update public.transport_requests r set driver_name = d.full_name, driver_contact = d.phone
    from public.drivers d
   where d.user_id = new.id and r.driver_id = d.id and r.current_status in ('vehicle_assigned', 'in_progress')
     and (r.driver_name, r.driver_contact) is distinct from (d.full_name, d.phone);
  return null;
end;
$$;
revoke all on function public.pass_on_contact() from public, anon, authenticated;
create trigger pass_on_contact after update of full_name, phone on public.users
  for each row when (old.full_name is distinct from new.full_name or old.phone is distinct from new.phone)
  execute function public.pass_on_contact();

-- 4. Licence numbers were readable for everyone who is signed in. The website asks for drivers
-- only on the Admin's pages and on a driver's own; everything else comes from our server.
drop policy "Everyone can view drivers" on public.drivers;
create policy "Drivers can view their own record" on public.drivers
  for select to authenticated using (user_id = (select auth.uid()));
