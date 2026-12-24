/* The tile lattice, with the same maths as the database (hex_polygon and lonlat_to_hex):
   flat-top hexagons with a 43.2 m radius, measured in Web-Mercator metres. */
import { mix } from './util.js';

export const R = 43.2;
const SQ3 = Math.sqrt(3), EARTH = 6378137;
const DIRS = [[1, 0], [0, 1], [-1, 1], [-1, 0], [0, -1], [1, -1]];   // neighbour across edge i (between corner i and i + 1)

export const mercX = (lng) => (lng * Math.PI / 180) * EARTH;
export const mercY = (lat) => Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) * EARTH;
export const lngOf = (x) => ((x / EARTH) * 180) / Math.PI;
export const latOf = (y) => ((2 * Math.atan(Math.exp(y / EARTH)) - Math.PI / 2) * 180) / Math.PI;

export const keyOf = (c, r) => `${c}:${r}`;
export const centerXY = (c, r) => [1.5 * R * c, R * SQ3 * (r + c / 2)];
export const center = (c, r) => { const [x, y] = centerXY(c, r); return [lngOf(x), latOf(y)]; };
export const neighbours = (c, r) => DIRS.map(([dc, dr]) => [c + dc, r + dr]);
const cornerXY = (c, r, i, size = R) => { const [x, y] = centerXY(c, r), a = (Math.PI / 3) * i; return [x + size * Math.cos(a), y + size * Math.sin(a)]; };
const corner = (c, r, i, size) => { const [x, y] = cornerXY(c, r, i, size); return [lngOf(x), latOf(y)]; };
/** Closed ring of a tile. scale < 1 leaves a thin gap between tiles. */
export const ring = (c, r, scale = 1) => { const out = []; for (let i = 0; i < 6; i++) out.push(corner(c, r, i, R * scale)); out.push(out[0]); return out; };

export const tileAt = (lng, lat) => tileAtXY(mercX(lng), mercY(lat));
export const tileAtXY = (x, y) => {
  const q = ((2 / 3) * x) / R, r = y / (R * SQ3) - q / 2, z = -q - r;
  let rq = Math.round(q), rr = Math.round(r); const rz = Math.round(z);
  const dq = Math.abs(rq - q), dr = Math.abs(rr - r), dz = Math.abs(rz - z);
  if (dq > dr && dq > dz) rq = -rr - rz; else if (dr > dz) rr = -rq - rz;
  return [rq, rr];
};
/** Real size of one tile on the ground. Mercator stretches it by 1 / cos²(latitude). */
export const tileArea = (lat) => ((3 * SQ3) / 2) * R * R * Math.cos((lat * Math.PI) / 180) ** 2;

/** Groups of touching tiles, biggest first. tiles: [[c, r, …]] */
export const patches = (tiles) => {
  const left = new Map(tiles.map((q) => [keyOf(q[0], q[1]), q])), out = [];
  for (const [k, first] of left) {
    if (!left.has(k)) continue;
    left.delete(k);
    const group = [first], queue = [first];
    while (queue.length) {
      const [c, r] = queue.pop();
      neighbours(c, r).forEach(([nc, nr]) => { const nk = keyOf(nc, nr), q = left.get(nk); if (q) { left.delete(nk); group.push(q); queue.push(q); } });
    }
    out.push(group);
  }
  return out.sort((a, b) => b.length - a.length);
};
/** The tile nearest to the middle of a patch: always one of its own, also for a ring or a long line. */
export const middleTile = (patch) => {
  const pts = patch.map((q) => centerXY(q[0], q[1]));
  const mx = pts.reduce((a, p) => a + p[0], 0) / pts.length, my = pts.reduce((a, p) => a + p[1], 0) / pts.length;
  let best = 0, bd = Infinity;
  pts.forEach((p, i) => { const d = (p[0] - mx) ** 2 + (p[1] - my) ** 2; if (d < bd) { bd = d; best = i; } });
  return patch[best];
};
export const boundsOf = (tiles) => {
  let w = Infinity, e = -Infinity, so = Infinity, n = -Infinity;
  tiles.forEach((q) => { const [x, y] = centerXY(q[0], q[1]); w = Math.min(w, x); e = Math.max(e, x); so = Math.min(so, y); n = Math.max(n, y); });
  return [[lngOf(w - R), latOf(so - R)], [lngOf(e + R), latOf(n + R)]];
};
export const boundsOfLine = (coords) => {
  let w = 180, so = 90, e = -180, n = -90;
  coords.forEach(([x, y]) => { w = Math.min(w, x); e = Math.max(e, x); so = Math.min(so, y); n = Math.max(n, y); });
  return [[w, so], [e, n]];
};

/** One outline per owner: only the edges where the neighbour belongs to somebody else. */
export const outlines = (tiles) => {
  const owner = new Map(tiles.map((q) => [keyOf(q.c, q.r), q.key])), lines = new Map();
  tiles.forEach((q) => {
    neighbours(q.c, q.r).forEach(([nc, nr], i) => {
      if (owner.get(keyOf(nc, nr)) === q.key) return;
      if (!lines.has(q.key)) lines.set(q.key, { color: q.color, mine: q.mine, segs: [] });
      lines.get(q.key).segs.push([corner(q.c, q.r, i), corner(q.c, q.r, (i + 1) % 6)]);
    });
  });
  return [...lines.values()].map((o) => ({ type: 'Feature', geometry: { type: 'MultiLineString', coordinates: o.segs }, properties: { col: o.color, mine: o.mine ? 1 : 0 } }));
};
/** The quiet empty grid for a view. Three edges per tile, so no edge is drawn twice. */
export const gridLines = ([[w, so], [e, n]], cap = 14000) => {
  const x0 = mercX(w), x1 = mercX(e), y0 = mercY(so), y1 = mercY(n), segs = [];
  const c0 = Math.floor(x0 / (1.5 * R)) - 1, c1 = Math.ceil(x1 / (1.5 * R)) + 1;
  if ((c1 - c0) * ((y1 - y0) / (R * SQ3)) > cap) return [];
  for (let c = c0; c <= c1; c++) {
    for (let r = Math.floor(y0 / (R * SQ3) - c / 2) - 1; r <= Math.ceil(y1 / (R * SQ3) - c / 2) + 1; r++) segs.push([corner(c, r, 0), corner(c, r, 1), corner(c, r, 2), corner(c, r, 3)]);
  }
  return segs;
};

/** Every tile a closed loop touches: its middle is inside, or the line itself runs through it. Same rule as the server. */
export const tilesInLoop = (coords) => {
  const pts = coords.map(([lng, lat]) => [mercX(lng), mercY(lat)]), found = new Map();
  if (pts.length < 3) return [];
  const add = (c, r) => found.set(keyOf(c, r), [c, r]);
  pts.forEach((p, i) => {
    const q = pts[(i + 1) % pts.length], steps = Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / 8));
    for (let k = 0; k < steps; k++) add(...tileAtXY(p[0] + ((q[0] - p[0]) * k) / steps, p[1] + ((q[1] - p[1]) * k) / steps));
  });
  const ys = pts.map((p) => p[1]), xs = pts.map((p) => p[0]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  for (let c = Math.floor(x0 / (1.5 * R)); c <= Math.ceil(x1 / (1.5 * R)); c++) {
    const x = 1.5 * R * c, cross = [];
    pts.forEach((p, i) => { const q = pts[(i + 1) % pts.length]; if ((p[0] > x) !== (q[0] > x)) cross.push(p[1] + ((x - p[0]) / (q[0] - p[0])) * (q[1] - p[1])); });
    cross.sort((a, b) => a - b);
    for (let r = Math.floor(y0 / (R * SQ3) - c / 2); r <= Math.ceil(y1 / (R * SQ3) - c / 2); r++) {
      const y = R * SQ3 * (r + c / 2);
      let below = 0; while (below < cross.length && cross[below] < y) below += 1;
      if (below % 2) add(c, r);
    }
  }
  return [...found.values()];
};
const metres = (a, b) => { const k = Math.PI / 180, x = (b[0] - a[0]) * k * Math.cos(((a[1] + b[1]) / 2) * k), y = (b[1] - a[1]) * k; return Math.hypot(x, y) * 6371008; };
export const lengthOf = (coords) => coords.reduce((sum, p, i) => (i ? sum + metres(coords[i - 1], p) : 0), 0);
export const distance = metres;

/* ───────── Tile colours ───────── */
const RAINBOW = ['#FF3B30', '#FF9500', '#FFE000', '#34C759', '#0A84FF', '#AF52DE'];
const GOLD = ['#B98A00', '#FFD700', '#FFE98A', '#E6BE1E'];
const SPARKLE = ['#5BA3C9', '#BFE9FF', '#8CCBEA', '#EAF8FF'];
const pick = (list, c, r) => list[(((c * 7 + r * 13) % list.length) + list.length) % list.length];
/** Trail colour or bought skin, lighter the higher the tile's level. */
export const tileColor = (q) => {
  const base = q.skin === 'rainbow' ? RAINBOW[(((q.c + q.r) % 6) + 6) % 6] : q.skin === 'gold' ? pick(GOLD, q.c, q.r) : q.skin === 'sparkle' ? pick(SPARKLE, q.c, q.r) : q.color;
  return mix(base, '#ffffff', Math.min(0.62, (Math.max(1, q.lv) - 1) * 0.085));
};
