-- 018: the bill of a request (rate per km and amount) is for the Admin only, also in the data a
-- browser receives. It gets a table of its own that only the Admin can read.
-- Step 1 of 2: nothing is taken away yet, so the website and server work the same before and
-- after it. Step 2 is 019, once the website and server that read the new table are live.
-- To undo: drop the trigger and function keep_bill_apart, the table request_bills and the two
-- policies "... for the Admin only", and make "Anyone can read rate settings" again.

create table public.request_bills (
  request_id uuid primary key references public.transport_requests (id) on delete cascade,
  rate_per_km numeric(10,2),
  total_amount numeric(10,2)
);
comment on table public.request_bills is 'The bill of a request. Only the Admin can read it; filled by the trigger keep_bill_apart.';
alter table public.request_bills enable row level security;
revoke all on public.request_bills from anon, authenticated;
grant select on public.request_bills to authenticated;
grant all on public.request_bills to service_role;
create policy "Bills are for the Admin only" on public.request_bills
  for select to authenticated using ((select public.is_admin()));

insert into public.request_bills (request_id, rate_per_km, total_amount)
select id, rate_per_km, total_amount from public.transport_requests
 where rate_per_km is not null or total_amount is not null;

-- A bill is still written with its request, so that both are saved or neither
create function public.keep_bill_apart() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.request_bills as b (request_id, rate_per_km, total_amount)
  values (new.id, new.rate_per_km, new.total_amount)
  on conflict (request_id) do update
    set rate_per_km = coalesce(excluded.rate_per_km, b.rate_per_km),
        total_amount = coalesce(excluded.total_amount, b.total_amount);
  return new;
end;
$$;
revoke all on function public.keep_bill_apart() from public, anon, authenticated;
-- After guard_request_change (triggers run by name), which refuses a bill from anyone but the office
create trigger keep_bill_apart before update of rate_per_km, total_amount on public.transport_requests
  for each row when (new.rate_per_km is not null or new.total_amount is not null)
  execute function public.keep_bill_apart();

-- The rate itself: with the km it would give the amount
drop policy "Anyone can read rate settings" on public.rate_settings;
create policy "Rates are for the Admin only" on public.rate_settings
  for select to authenticated using ((select public.is_admin()));

-- The Admin's note on a trip they completed says "Total Amount: ₹…"
create policy "Completion notes for the Admin only" on public.approvals
  as restrictive for select to anon, authenticated
  using (action <> 'travel_completed' or (select public.is_admin()));

-- An older table, empty and no longer used, with an amount of its own
create policy "Travel details for the Admin only" on public.travel_details
  as restrictive for select to anon, authenticated using ((select public.is_admin()));
