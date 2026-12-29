// The bill of a request (rate per km and amount) is in a table of its own that only the Admin can
// read (database/migrations/018). Anyone else who asks for it gets none.
export const BILL = 'bill:request_bills(rate_per_km, total_amount)';

/** A request loaded with BILL, with its rate and amount as fields of its own. */
export const withBill = ({ bill, ...request }) => ({
  ...request, rate_per_km: bill?.rate_per_km ?? null, total_amount: bill?.total_amount ?? null,
});
