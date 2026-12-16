-- Give the driver's trip log its own columns instead of adding it to the purpose text.
-- Safe to run more than once, and changes no existing rows: trips finished earlier
-- keep their log in the purpose text, and the app reads both.

ALTER TABLE public.transport_requests
ADD COLUMN IF NOT EXISTS fuel_consumed NUMERIC(10,2),
ADD COLUMN IF NOT EXISTS tolls_parking NUMERIC(10,2),
ADD COLUMN IF NOT EXISTS driver_remarks TEXT;

COMMENT ON COLUMN public.transport_requests.fuel_consumed IS 'Fuel used on the trip in litres, reported by the driver';
COMMENT ON COLUMN public.transport_requests.tolls_parking IS 'Tolls and parking paid in rupees, reported by the driver';
COMMENT ON COLUMN public.transport_requests.driver_remarks IS 'Remarks from the driver on completing the trip';

-- Let the API see the new columns straight away
NOTIFY pgrst, 'reload schema';
