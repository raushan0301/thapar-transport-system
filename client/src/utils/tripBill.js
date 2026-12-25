// The bill of a planned trip is the whole drive by the car's meter, and it is one bill for the
// trip however many requests rode in the car.

export const money = (n) => `₹${(Number(n) || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

/** The meter km of a request's car trips, each counted once; null until every one has a reading. */
export const tripsKm = (trips) => {
  const once = [...new Map(trips.map((t) => [t.trip_number, t])).values()];
  return once.length && once.every((t) => t.meter_km != null)
    ? once.reduce((sum, t) => sum + Number(t.meter_km), 0) : null;
};
