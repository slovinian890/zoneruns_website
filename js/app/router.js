/* Walking routes for the loop planner, from the public OpenStreetMap router run by FOSSGIS.
   Its rules: one request a second at most, and credit on the page. Only the points of a loop are sent, never who you are. */
import { sleep } from './util.js';

const HOST = 'https://routing.openstreetmap.de/routed-foot/route/v1/foot/';
let last = 0;
/** points: [[lng, lat], …], already closed. → { coords, km } or null when there is no answer. */
export const walk = async (points, isStale = () => false) => {
  const wait = last + 1100 - Date.now();
  if (wait > 0) await sleep(wait);
  if (isStale()) return null;
  last = Date.now();
  try {
    const stop = new AbortController(), timer = setTimeout(() => stop.abort(), 9000);
    const res = await fetch(`${HOST}${points.map((p) => p.map((v) => v.toFixed(5)).join(',')).join(';')}?overview=full&geometries=geojson&steps=false&continue_straight=false`, { signal: stop.signal, referrerPolicy: 'strict-origin-when-cross-origin', credentials: 'omit' });
    clearTimeout(timer);
    const data = await res.json(), route = data.routes && data.routes[0];
    return route ? { coords: route.geometry.coordinates, km: route.distance / 1000 } : null;
  } catch { return null; }
};
