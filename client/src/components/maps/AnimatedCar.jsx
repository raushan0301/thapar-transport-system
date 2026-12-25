import { useEffect, useRef } from 'react';
import L from 'leaflet';
import { useMap } from 'react-leaflet';
import { carIcon, bearing } from './mapBasics';
import { metresBetween } from '../../utils/geo';

const easeInOut = (t) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);

/**
 * A car marker that glides smoothly to each new position instead of jumping,
 * and turns to face the way it is going. Optionally keeps the map following it.
 *
 * position: { lat, lng, heading? }  duration: ms the glide takes (about the update interval)
 */
const AnimatedCar = ({ position, color, follow = false, duration = 2500, onClick }) => {
  const map = useMap();
  const marker = useRef(null);
  const frame = useRef(null);
  const angle = useRef(0);

  // Create the marker once
  useEffect(() => {
    if (!position) return undefined;
    const m = L.marker([position.lat, position.lng], { icon: carIcon(color), zIndexOffset: 1000 }).addTo(map);
    if (onClick) m.on('click', onClick);
    marker.current = m;
    return () => {
      cancelAnimationFrame(frame.current);
      m.remove();
      marker.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, !!position, color]);

  const turn = (deg) => {
    const el = marker.current?.getElement()?.querySelector('.ttms-car-body');
    if (!el) return;
    // Take the short way round (350° -> 10° turns 20°, not 340°)
    let delta = ((deg - angle.current + 540) % 360) - 180;
    angle.current += delta;
    el.style.transform = `rotate(${angle.current}deg)`;
  };

  // Glide to each new position
  useEffect(() => {
    const m = marker.current;
    if (!m || !position) return;
    const from = m.getLatLng();
    const to = L.latLng(position.lat, position.lng);
    const moved = metresBetween({ lat: from.lat, lng: from.lng }, position);

    if (moved > 1) turn(bearing({ lat: from.lat, lng: from.lng }, position));
    else if (position.heading != null) turn(position.heading);

    cancelAnimationFrame(frame.current);
    // Far jumps (first fix, after a gap) move at once
    if (duration <= 0 || moved < 2 || moved > 2000) {
      m.setLatLng(to);
      if (follow) map.panTo(to, { animate: true });
      return;
    }
    const start = performance.now();
    const step = (now) => {
      const t = Math.min(1, (now - start) / duration);
      const k = easeInOut(t);
      const here = L.latLng(from.lat + (to.lat - from.lat) * k, from.lng + (to.lng - from.lng) * k);
      m.setLatLng(here);
      if (follow) map.panTo(here, { animate: false });
      if (t < 1) frame.current = requestAnimationFrame(step);
    };
    frame.current = requestAnimationFrame(step);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [position?.lat, position?.lng, position?.heading]);

  return null;
};

export default AnimatedCar;
