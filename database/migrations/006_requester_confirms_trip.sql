-- 006: The requester confirms a finished trip.
--   vehicle_assigned  -> travel_completed  (driver, or admin for a driver without the app)
--   travel_completed  -> completed         (requester confirms, through the server;
--                                           the bill is worked out from Rate Settings and
--                                           the driver and vehicle become available)
--   travel_completed  -> trip_disputed     (requester reports a problem, through the server)
--   trip_disputed     -> completed         (admin resolves it)
-- Only additions: the old website keeps working until the new one is live.

alter table public.transport_requests
  drop constraint if exists transport_requests_current_status_check;
alter table public.transport_requests
  add constraint transport_requests_current_status_check check (current_status = any (array[
    'draft', 'pending_head', 'pending_admin', 'pending_authority', 'pending_registrar',
    'pending_vehicle', 'approved_awaiting_vehicle', 'vehicle_assigned', 'in_progress',
    'travel_completed', 'trip_disputed', 'completed', 'rejected', 'cancelled']));

-- What the requester said was wrong with the trip
alter table public.transport_requests add column if not exists completion_issue text;
