import React, { useEffect, useState } from 'react';
import { MapContainer, TileLayer, Marker, Polyline, Popup, useMap } from 'react-leaflet';
import { Map as MapIcon } from 'lucide-react';
import { TILE_URL, TILE_ATTRIBUTION, DEFAULT_CENTER, pickupIcon, destinationIcon } from './mapBasics';
import { roadRoute, formatEta, formatKm } from '../../services/trackingApi';
import { fieldsToPins } from '../../utils/tripPins';
import LiveTripMap from './LiveTripMap';
import TripReplay from './TripReplay';

const Fit = ({ points }) => {
  const map = useMap();
  useEffect(() => {
    if (points.length > 1) map.fitBounds(points, { padding: [40, 40], maxZoom: 15 });
    else if (points.length === 1) map.setView(points[0], 15);
  }, [map, points]);
  return null;
};

// The planned route of a request that has no driver yet
const PlannedRoute = ({ request }) => {
  const { pickup, destination } = fieldsToPins(request);
  const [route, setRoute] = useState(null);
  useEffect(() => {
    let alive = true;
    if (pickup && destination) roadRoute(pickup, destination).then((r) => alive && setRoute(r));
    return () => { alive = false; };
  }, [request.id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!pickup && !destination) return null;
  const points = route?.coordinates || [pickup, destination].filter(Boolean).map((p) => [p.lat, p.lng]);
  return (
    <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
      <div className="p-4 flex items-center justify-between gap-3 border-b border-gray-100">
        <div className="flex items-center gap-3">
          <MapIcon className="w-5 h-5 text-blue-600" />
          <h2 className="text-lg font-bold text-gray-900">Trip Route</h2>
        </div>
        {route && <p className="text-sm text-gray-600">{formatKm(route.distance_m)} · about {formatEta(route.duration_s)}</p>}
      </div>
      <div className="h-64 relative z-0">
        <MapContainer center={DEFAULT_CENTER} zoom={13} className="h-full w-full" scrollWheelZoom={false}>
          <TileLayer url={TILE_URL} attribution={TILE_ATTRIBUTION} />
          {route?.coordinates && <Polyline positions={route.coordinates} pathOptions={{ color: '#2563eb', weight: 5, opacity: 0.8 }} />}
          {pickup && <Marker position={[pickup.lat, pickup.lng]} icon={pickupIcon}><Popup><b>Pickup</b><br />{pickup.address}</Popup></Marker>}
          {destination && <Marker position={[destination.lat, destination.lng]} icon={destinationIcon}><Popup><b>Destination</b><br />{destination.address}</Popup></Marker>}
          <Fit points={points} />
        </MapContainer>
      </div>
    </div>
  );
};

/**
 * The map on a request page, by stage:
 *   vehicle assigned / trip started  -> live map
 *   finished                         -> replay with the GPS check
 *   before that                      -> planned route from the pins
 */
const TripMapSection = ({ request, onStatusChange }) => {
  if (!request) return null;
  const status = request.current_status;
  let body;
  if (['vehicle_assigned', 'in_progress'].includes(status)) body = <LiveTripMap requestId={request.id} onStatusChange={onStatusChange} />;
  else if (['travel_completed', 'trip_disputed', 'completed'].includes(status)) body = <TripReplay requestId={request.id} />;
  else body = <PlannedRoute request={request} />;
  return <div className="mb-6">{body}</div>;
};

export default TripMapSection;
