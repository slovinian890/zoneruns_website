/* The territory map: MapLibre with OpenFreeMap streets, drawn flat or in 3D.
   In 3D a tile is as tall as its level. Every owner gets one colour and one outline. */
import { h, mix, reduceMotion, store as saved } from './util.js';
import { boundsOf, center, gridLines, middleTile, outlines, patches, ring, tileColor } from './tiles.js';

const LIB = { js: 'assets/vendor/maplibre-gl-csp-4.7.1.js', css: 'assets/vendor/maplibre-gl-4.7.1.css', worker: 'assets/vendor/maplibre-gl-csp-worker-4.7.1.js' };
const STREETS = 'https://tiles.openfreemap.org/styles/dark';
const EMPTY = { type: 'FeatureCollection', features: [] };
const fc = (features) => ({ type: 'FeatureCollection', features });

let libPromise = null, stylePromise = null;
export const loadLib = () => libPromise || (libPromise = new Promise((resolve, reject) => {
  if (window.maplibregl) { resolve(window.maplibregl); return; }
  document.head.append(h('link', { rel: 'stylesheet', href: LIB.css }));
  const el = h('script', { src: LIB.js });
  el.onload = () => { window.maplibregl.setWorkerUrl(LIB.worker); resolve(window.maplibregl); };
  el.onerror = () => { libPromise = null; reject(new Error('The map could not be loaded.')); };
  document.head.append(el);
}));

/* The stock dark style hides its streets. Same layers, colours you can read. */
const PAINT = {
  background: { 'background-color': '#0c0d0f' }, water: { 'fill-color': '#13222b' }, waterway: { 'line-color': '#13222b' },
  landcover_wood: { 'fill-color': '#101a14', 'fill-opacity': 0.9 }, landuse_park: { 'fill-color': '#111c15' }, landuse_residential: { 'fill-color': '#0e0f11' }, building: { 'fill-color': '#121417' },
  highway_path: { 'line-color': '#1f2428' }, highway_minor: { 'line-color': '#24282d' }, highway_major_casing: { 'line-color': '#1a1d21' }, highway_major_inner: { 'line-color': '#30353c' }, highway_major_subtle: { 'line-color': '#2b3036' },
  highway_motorway_casing: { 'line-color': '#1a1d21' }, highway_motorway_inner: { 'line-color': '#3a4048' }, highway_motorway_subtle: { 'line-color': '#30353c' }, railway: { 'line-color': '#1f2327' }, railway_minor: { 'line-color': '#1f2327' }, railway_transit: { 'line-color': '#1f2327' },
};
const readableStyle = () => stylePromise || (stylePromise = fetch(STREETS).then((r) => { if (!r.ok) throw new Error('streets'); return r.json(); }).then((style) => {
  const kept = style.layers.filter((l) => !/oneway|boundary/.test(l.id)), names = (l) => l.type === 'symbol';
  style.layers = [...kept.filter((l) => !names(l)), ...kept.filter(names)];       // names last, so land goes over streets but under their names
  style.layers.forEach((l) => {
    if (PAINT[l.id]) l.paint = { ...l.paint, ...PAINT[l.id] };
    if (l.type === 'symbol') l.paint = { ...l.paint, 'text-color': l.id.startsWith('place') ? '#b4b9bf' : '#7d848c', 'text-halo-color': l.id.startsWith('place') ? 'rgba(10, 11, 13, 0.85)' : 'rgba(10, 11, 13, 0.35)', 'text-halo-width': 1 };
  });
  return style;
}).catch((e) => { stylePromise = null; throw e; }));
const NO_STREETS = { version: 8, sources: {}, layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#0f1012' } }] };

/** Slow phones keep the flat map. Settings can overrule this. */
export const use3d = () => {
  const choice = saved.get('3d');
  if (choice != null) return !!choice;
  const phone = window.matchMedia('(pointer: coarse)').matches;
  return !(phone && ((navigator.deviceMemory || 8) <= 3 || (navigator.hardwareConcurrency || 8) <= 4));
};
const heightOf = (lv) => 14 + (Math.max(1, lv) - 1) * 26;

const addLayers = (map, { threeD }) => {
  ['grid', 'tiles', 'edges', 'heat', 'claim', 'route', 'plan', 'pick', 'points'].forEach((id) => map.addSource(id, { type: 'geojson', data: EMPTY }));
  const L = (o) => map.addLayer(o), line = { 'line-join': 'round', 'line-cap': 'round' };
  const names = map.getStyle().layers.find((l) => l.type === 'symbol');
  const under = names && !threeD ? names.id : undefined;          // flat: street names stay readable on top of the land
  map.addLayer({ id: 'grid', type: 'line', source: 'grid', paint: { 'line-color': '#ffffff', 'line-opacity': ['interpolate', ['linear'], ['zoom'], 13, 0, 14.5, 0.07], 'line-width': 1 } }, names && names.id);
  if (threeD) {
    L({ id: 'tiles', type: 'fill-extrusion', source: 'tiles', paint: { 'fill-extrusion-color': ['get', 'col'], 'fill-extrusion-height': ['get', 'h'], 'fill-extrusion-opacity': 0.96, 'fill-extrusion-vertical-gradient': true } });
    map.setLight({ anchor: 'viewport', color: '#ffffff', intensity: 0.5, position: [1.3, 215, 42] });
  } else {
    map.addLayer({ id: 'tiles', type: 'fill', source: 'tiles', paint: { 'fill-color': ['get', 'col'], 'fill-opacity': ['+', 0.34, ['*', 0.045, ['get', 'lv']]] } }, under);
    map.addLayer({ id: 'tiles-line', type: 'line', source: 'tiles', paint: { 'line-color': ['get', 'col'], 'line-opacity': ['interpolate', ['linear'], ['zoom'], 12.5, 0, 14.5, 0.42], 'line-width': 1 } }, under);
    L({ id: 'edges', type: 'line', source: 'edges', layout: line, paint: { 'line-color': ['get', 'col'], 'line-width': ['interpolate', ['linear'], ['zoom'], 11, 1, 15, 2.8] } });
  }
  L({ id: 'bounty', type: 'line', source: 'tiles', filter: ['>', ['get', 'b'], 0], layout: line, paint: { 'line-color': '#F2CE4B', 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 0, 15, 2.4] } });
  L({ id: 'heat', type: 'fill', source: 'heat', paint: { 'fill-color': ['get', 'col'], 'fill-opacity': ['get', 'o'] } });
  L({ id: 'claim', type: 'fill', source: 'claim', paint: { 'fill-color': ['get', 'col'], 'fill-opacity': 0.55 } });
  L({ id: 'claim-line', type: 'line', source: 'claim', paint: { 'line-color': ['get', 'col'], 'line-opacity': 0.7, 'line-width': 1 } });
  L({ id: 'route-under', type: 'line', source: 'route', layout: line, paint: { 'line-color': '#0c0d0f', 'line-width': ['+', ['get', 'w'], 3], 'line-opacity': ['*', 0.6, ['get', 'o']] } });
  L({ id: 'route', type: 'line', source: 'route', layout: line, paint: { 'line-color': ['get', 'col'], 'line-width': ['get', 'w'], 'line-opacity': ['get', 'o'] } });
  L({ id: 'plan-fill', type: 'fill', source: 'plan', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': ['get', 'col'], 'fill-opacity': ['get', 'o'] } });
  L({ id: 'plan-under', type: 'line', source: 'plan', filter: ['==', ['geometry-type'], 'LineString'], layout: line, paint: { 'line-color': '#0c0d0f', 'line-width': 8, 'line-opacity': 0.75 } });
  L({ id: 'plan-line', type: 'line', source: 'plan', filter: ['==', ['geometry-type'], 'LineString'], layout: { 'line-join': 'round' }, paint: { 'line-color': '#ffffff', 'line-width': 3.6, 'line-dasharray': [2.2, 1.1] } });
  L({ id: 'pick', type: 'line', source: 'pick', layout: line, paint: { 'line-color': '#ffffff', 'line-width': 3 } });
  L({ id: 'points', type: 'circle', source: 'points', paint: { 'circle-radius': ['get', 'r'], 'circle-color': ['get', 'col'], 'circle-stroke-color': ['get', 'stroke'], 'circle-stroke-width': 3 } });
  if (!threeD) L({ id: 'levels', type: 'symbol', source: 'tiles', minzoom: 16, layout: { 'text-field': ['to-string', ['get', 'lv']], 'text-font': ['Noto Sans Regular'], 'text-size': 13 }, paint: { 'text-color': '#ffffff', 'text-halo-color': 'rgba(0, 0, 0, 0.7)', 'text-halo-width': 1.4 } });
};

/**
 * opts: { threeD, streets = true, interactive = true, center, zoom, bearing, keepPixels }
 * Resolves once the streets are ready. Call destroy() when the page goes away.
 */
export const createMap = async (el, opts = {}) => {
  const { threeD = false, streets = true, interactive = true, bearing = threeD ? -14 : 0 } = opts;
  const [lib, style] = await Promise.all([loadLib(), streets ? readableStyle() : NO_STREETS]);
  const map = new lib.Map({
    container: el, style: structuredClone(style), center: opts.center || [14.5058, 46.0511], zoom: opts.zoom ?? 13, minZoom: 8.5, maxZoom: 17.5, pitch: threeD ? 50 : 0, bearing, interactive,
    attributionControl: false, dragRotate: false, pitchWithRotate: false, preserveDrawingBuffer: !!opts.keepPixels, fadeDuration: opts.keepPixels ? 0 : 200, maxPitch: 60,
  });
  if (interactive) map.touchZoomRotate.disableRotation();
  if (streets) map.addControl(new lib.AttributionControl({ compact: true, customAttribution: '© OpenFreeMap © OpenMapTiles © OpenStreetMap' }), opts.creditAt || 'bottom-right');
  map.on('styleimagemissing', (e) => { if (!map.hasImage(e.id)) map.addImage(e.id, { width: 1, height: 1, data: new Uint8Array(4) }); });
  await new Promise((ok, no) => { map.once('load', ok); map.once('error', (e) => { if (!map.isStyleLoaded()) no(e.error || new Error('map')); }); });
  addLayers(map, { threeD });
  el.querySelectorAll('.maplibregl-compact-show').forEach((a) => a.classList.remove('maplibregl-compact-show'));

  let tiles = [], shown = [], pills = [], hero = null, dead = false;
  const set = (id, features) => { if (!dead) map.getSource(id).setData(fc(features)); };
  const polygon = (q, scale) => ({ type: 'Polygon', coordinates: [ring(q.c, q.r, scale)] });

  const setTiles = (next, filter = () => true) => {
    tiles = next; shown = tiles.filter(filter);
    set('tiles', shown.map((q) => ({ type: 'Feature', geometry: polygon(q, threeD ? 0.95 : 1), properties: { c: q.c, r: q.r, lv: q.lv, b: q.bounty || 0, col: threeD ? mix(tileColor(q), '#071311', 0.2) : tileColor(q), h: heightOf(q.lv) } })));
    if (!threeD) set('edges', outlines(shown));
  };
  /** A name on every bigger piece of land. */
  const setPills = (max = 6) => {
    pills.forEach((m) => m.remove()); pills = [];
    const owners = new Map();
    shown.forEach((q) => { if (!owners.has(q.key)) owners.set(q.key, []); owners.get(q.key).push([q.c, q.r, q]); });
    [...owners.values()].map((list) => patches(list)[0]).sort((a, b) => b.length - a.length).filter((p) => p.length >= 4 && p[0][2].name && !(threeD && p[0][2].kind === 'mine')).slice(0, max).forEach((p) => {
      const q = p[0][2], mid = middleTile(p);
      const pill = h('span', { class: 'pill-name' }, h('i', { style: { '--c': q.color } }), q.name);
      pills.push(new lib.Marker({ element: pill, anchor: 'center', offset: threeD ? [0, -34] : [0, 0] }).setLngLat(center(mid[0], mid[1])).addTo(map));
    });
  };
  const setHero = (element, tile) => {
    if (hero) hero.remove();
    const lat = center(tile ? tile[0] : 0, tile ? tile[1] : 0)[1], metre = 2 ** map.getZoom() / (78271.5 * Math.cos((lat * Math.PI) / 180));       // stand on top of the tile, not inside it
    hero = element ? new lib.Marker({ element, anchor: 'bottom', offset: [0, threeD ? Math.round(-4 - heightOf(tile[2] || 2) * metre * Math.sin((50 * Math.PI) / 180)) : -4] }).setLngLat(center(tile[0], tile[1])).addTo(map) : null;
  };
  const setGrid = () => {
    const b = map.getBounds();
    const lines = map.getZoom() < 13 ? [] : gridLines([[b.getWest(), b.getSouth()], [b.getEast(), b.getNorth()]]);
    set('grid', lines.length ? [{ type: 'Feature', geometry: { type: 'MultiLineString', coordinates: lines }, properties: {} }] : []);
  };
  const line = (coords, { color = '#ffffff', width = 3.5, opacity = 1 } = {}) => ({ type: 'Feature', geometry: { type: 'LineString', coordinates: coords }, properties: { col: color, w: width, o: opacity } });
  const point = (lngLat, { color = '#ffffff', stroke = '#0c0d0f', radius = 6 } = {}) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: lngLat }, properties: { col: color, stroke, r: radius } });
  const cells = (list, color, opacity = 0.5) => list.map((q) => ({ type: 'Feature', geometry: { type: 'Polygon', coordinates: [ring(q[0], q[1])] }, properties: { col: color, o: opacity } }));

  const fit = (bounds, { padding = 40, maxZoom = 15.6, animate = false } = {}) => {
    const cam = map.cameraForBounds(bounds, { padding, maxZoom, bearing, pitch: map.getPitch() });
    if (cam) map[animate && !reduceMotion() ? 'easeTo' : 'jumpTo']({ center: cam.center, zoom: cam.zoom, bearing, ...(animate ? { duration: 700 } : {}) });
  };
  const viewBounds = (margin = 0) => {
    const b = map.getBounds(), dx = (b.getEast() - b.getWest()) * margin, dy = (b.getNorth() - b.getSouth()) * margin;
    return [[b.getWest() - dx, b.getSouth() - dy], [b.getEast() + dx, b.getNorth() + dy]];
  };
  const watcher = 'ResizeObserver' in window ? new ResizeObserver(() => { if (!dead) map.resize(); }) : null;
  if (watcher) watcher.observe(el);
  const settled = () => new Promise((ok) => { if (map.loaded() && !map.isMoving()) ok(); else map.once('idle', ok); });

  return {
    map, lib, threeD, setTiles, setPills, setHero, setGrid, set, line, point, cells, fit, viewBounds, settled,
    fitTiles: (list, o) => { if (list.length) fit(boundsOf(list), o); },
    get tiles() { return tiles; },
    destroy: () => { if (dead) return; dead = true; if (watcher) watcher.disconnect(); map.remove(); },
  };
};

/** Nearest named part of town to a point, read from the street data already on the map. */
export const placeNear = (map, [lng, lat]) => {
  if (!map.getSource('openmaptiles')) return null;
  let best = null, bd = Infinity;
  const weight = { suburb: 1, quarter: 0.9, neighbourhood: 0.9, village: 1, town: 1.6, hamlet: 1.2, city: 3 };
  map.querySourceFeatures('openmaptiles', { sourceLayer: 'place' }).forEach((f) => {
    const w = weight[f.properties.class]; if (!w || !f.properties.name) return;
    const [x, y] = f.geometry.coordinates, d = Math.hypot((x - lng) * Math.cos(lat * Math.PI / 180), y - lat) * w;
    if (d < bd) { bd = d; best = f.properties.name; }
  });
  return bd < 0.06 ? best : null;
};
