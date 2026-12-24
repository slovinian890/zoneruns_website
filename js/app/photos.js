/* Street pictures for run cards. One hidden map is moved from run to run and photographed,
   which is far lighter than a live map in every card. */
import { h } from './util.js';
import { createMap, placeNear } from './map.js';
import { boundsOf, boundsOfLine } from './tiles.js';

const W = 480, H = 264, shots = new Map();

export const createPhotos = () => {
  let room = null, mapP = null, queue = Promise.resolve(), gone = false;
  const ready = () => mapP || (mapP = (async () => {
    room = h('div', { style: { position: 'fixed', left: '-9999px', top: '0', width: `${W}px`, height: `${H}px` }, 'aria-hidden': 'true' });
    (document.getElementById('app') || document.body).append(room);
    return createMap(room, { interactive: false, keepPixels: true, zoom: 13 });
  })());
  const wait = (m) => new Promise((ok) => { const timer = setTimeout(ok, 6000); m.map.once('idle', () => { clearTimeout(timer); ok(); }); m.map.triggerRepaint(); });

  const take = async (c, color) => {
    const m = await ready(); if (gone) return null;
    const line = c.route || [];
    m.set('claim', m.cells(c.tiles.slice(0, 4000), color));
    m.set('route', line.length > 1 ? [m.line(line, { width: 4 })] : []);
    m.fit(line.length > 1 ? boundsOfLine(line) : boundsOf(c.tiles), { padding: 26, maxZoom: 15.4 });
    m.setGrid();
    await wait(m); if (gone) return null;
    const mid = m.map.getCenter();
    return { url: m.map.getCanvas().toDataURL('image/jpeg', 0.86), place: placeNear(m.map, [mid.lng, mid.lat]) };
  };
  return {
    /** → { url, place } or null. Pictures are kept until the page is closed. */
    shoot: (id, c, color) => {
      const key = `${id}:${color}`;
      if (!shots.has(key)) { const job = queue.then(() => (gone ? null : take(c, color))); queue = job.catch(() => {}); shots.set(key, job); job.then((x) => { if (!x) shots.delete(key); }, () => shots.delete(key)); }
      return shots.get(key);
    },
    destroy: () => { gone = true; if (mapP) mapP.then((m) => m.destroy()).catch(() => {}); if (room) room.remove(); },
  };
};
