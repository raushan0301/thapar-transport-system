-- 011: "Join a car already going"
--
-- On New Request the requester may pick a planned shared trip (a car already going
-- their way at about the same time). The request still goes through the usual
-- approvals; once approved the Transport Office sees "wants to join TP-…" at Vehicle
-- Assignment and adds it to that trip with one click. If the car leaves, is cancelled
-- or fills up first, the server clears the wish and the request is assigned as usual.
--
-- The wish is only a hint: setting it books nothing and changes no approval.

alter table public.transport_requests
    add column if not exists join_trip_id uuid references public.trips(id) on delete set null;

comment on column public.transport_requests.join_trip_id is
    'Planned shared trip the requester asked to join (a hint for the Transport Office; cleared when that car leaves, is cancelled or the request is added)';

create index if not exists transport_requests_join_trip_idx
    on public.transport_requests (join_trip_id) where join_trip_id is not null;
