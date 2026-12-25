import React from 'react';
import SharedTripCard from './SharedTripCard';

/** The driver's trips with a stop list (from useDriverTrips), one card each. */
const SharedTripList = ({ trips, onChanged }) => (trips.length ? (
  <div className="space-y-3 mb-6">
    {trips.map((t) => <SharedTripCard key={t.id} trip={t} onChanged={onChanged} />)}
  </div>
) : null);

export default SharedTripList;
