// Pickup and destination pins <-> request columns

export const pinsToFields = ({ pickup, destination }) => ({
  pickup_address: pickup?.address || null,
  pickup_lat: pickup?.lat ?? null,
  pickup_lng: pickup?.lng ?? null,
  destination_address: destination?.address || null,
  destination_lat: destination?.lat ?? null,
  destination_lng: destination?.lng ?? null,
});

export const fieldsToPins = (request) => ({
  pickup: request?.pickup_lat != null
    ? { address: request.pickup_address, lat: request.pickup_lat, lng: request.pickup_lng } : null,
  destination: request?.destination_lat != null
    ? { address: request.destination_address, lat: request.destination_lat, lng: request.destination_lng } : null,
});
