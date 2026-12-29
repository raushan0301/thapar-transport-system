-- 019: step 2 of 018. Only after the website and server that read request_bills are live.
-- From now on transport_requests.rate_per_km and total_amount are always empty: a bill written
-- there goes to request_bills.
-- To undo: run the function of 018 again, then copy the bills back from request_bills.

create or replace function public.keep_bill_apart() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.request_bills as b (request_id, rate_per_km, total_amount)
  values (new.id, new.rate_per_km, new.total_amount)
  on conflict (request_id) do update
    set rate_per_km = coalesce(excluded.rate_per_km, b.rate_per_km),
        total_amount = coalesce(excluded.total_amount, b.total_amount);
  new.rate_per_km := null;
  new.total_amount := null;
  return new;
end;
$$;

-- Emptied without the other triggers: this is no change of the request itself
alter table public.transport_requests disable trigger user;
do $$
begin
  if exists (
    select 1 from public.transport_requests r left join public.request_bills b on b.request_id = r.id
     where (r.rate_per_km, r.total_amount) is distinct from (b.rate_per_km, b.total_amount)
       and (r.rate_per_km is not null or r.total_amount is not null)
  ) then
    raise exception 'A bill in request_bills differs from its request. Nothing was changed.';
  end if;
  update public.transport_requests set rate_per_km = null, total_amount = null
   where rate_per_km is not null or total_amount is not null;
end;
$$;
alter table public.transport_requests enable trigger user;

comment on column public.transport_requests.rate_per_km is 'Always empty: written here, kept in request_bills (only the Admin can read it)';
comment on column public.transport_requests.total_amount is 'Always empty: written here, kept in request_bills (only the Admin can read it)';
