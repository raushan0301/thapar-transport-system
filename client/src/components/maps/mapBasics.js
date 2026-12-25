import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

// Free OpenStreetMap-based map tiles (CARTO "Voyager": clean, ride-app look).
// Change REACT_APP_MAP_TILES to switch provider (for example Amazon Location on AWS).
export const TILE_URL = process.env.REACT_APP_MAP_TILES
  // Standard OpenStreetMap tiles: free, no key, fine for this app's traffic.
  // (CARTO's free tiles now need an API key.) Set REACT_APP_MAP_TILES to use another
  // provider or self-hosted tiles, for example after the move to AWS.
  || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
export const TILE_ATTRIBUTION = process.env.REACT_APP_MAP_ATTRIBUTION
  || '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';

// Thapar Institute, Patiala: where maps open when there is nothing to show yet
export const DEFAULT_CENTER = [30.3545, 76.3658];

const pin = (color, letter) => L.divIcon({
  className: 'ttms-pin',
  html: `<div style="position:relative;width:30px;height:40px">
    <svg width="30" height="40" viewBox="0 0 30 40"><path d="M15 0C6.7 0 0 6.7 0 15c0 11 15 25 15 25s15-14 15-25C30 6.7 23.3 0 15 0z" fill="${color}"/><circle cx="15" cy="15" r="9" fill="white"/></svg>
    <span style="position:absolute;top:6px;left:0;width:30px;text-align:center;font:700 12px system-ui;color:${color}">${letter}</span>
  </div>`,
  iconSize: [30, 40],
  iconAnchor: [15, 40],
  popupAnchor: [0, -36],
});

export const pickupIcon = pin('#16a34a', 'P');
export const destinationIcon = pin('#dc2626', 'D');

/** Top-down car, drawn pointing north; rotated by the marker to face its heading. */
export const carIcon = (color = '#111827') => L.divIcon({
  className: 'ttms-car',
  html: `<div class="ttms-car-body" style="width:36px;height:36px;display:flex;align-items:center;justify-content:center;transition:transform .4s linear">
    <svg width="22" height="36" viewBox="0 0 22 36">
      <rect x="1" y="2" width="20" height="32" rx="7" fill="${color}" stroke="white" stroke-width="2"/>
      <rect x="4.5" y="8" width="13" height="7" rx="2" fill="#bfdbfe"/>
      <rect x="4.5" y="24" width="13" height="5" rx="2" fill="#bfdbfe"/>
    </svg>
  </div>`,
  iconSize: [36, 36],
  iconAnchor: [18, 18],
});

/** Heading in degrees from point a to point b (0 = north). */
export const bearing = (a, b) => {
  const rad = (d) => (d * Math.PI) / 180;
  const y = Math.sin(rad(b.lng - a.lng)) * Math.cos(rad(b.lat));
  const x = Math.cos(rad(a.lat)) * Math.sin(rad(b.lat))
    - Math.sin(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.cos(rad(b.lng - a.lng));
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
};

export const metresBetween = (a, b) => {
  const R = 6371000;
  const rad = (d) => (d * Math.PI) / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2
    + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
};

// Smaller moves are GPS drift; faster ones are glitches (same limits as the server)
const MIN_STEP_M = 10;
const MAX_SPEED_MS = 50;

/** Metres driven along GPS points, by the same rules as the server's trip summary. */
export const metresDriven = (points) => {
  let metres = 0;
  let prev = null;
  points.forEach((p) => {
    if (p.accuracy != null && p.accuracy > 50) return;
    if (prev) {
      const d = metresBetween(prev, p);
      const secs = (new Date(p.recorded_at) - new Date(prev.recorded_at)) / 1000;
      if (secs <= 0 || d / secs > MAX_SPEED_MS || d < MIN_STEP_M) return;
      metres += d;
    }
    prev = p;
  });
  return metres;
};
