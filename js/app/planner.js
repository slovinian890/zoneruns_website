/* Plan a loop: click the streets, see what the run would do before you run it. */
import { t } from './i18n.js';
import { clamp, download, fmtKm, fmtTime, gpx, h, icon, isHex, isTouch, nf, num, ordinal } from './util.js';
import { btn, busy, toast } from './ui.js';
import { TEAL } from './data.js';
import { boundsOf, center, distance, keyOf, lengthOf, mercX, mercY, middleTile, ring, tilesInLoop } from './tiles.js';
import { exactTiles, loopKmFor } from './home.js';
import { walk } from './router.js';

const areaM2 = (coords) => { const pts = coords.map(([x, y]) => [mercX(x), mercY(y)]), k = Math.cos((coords[0][1] * Math.PI) / 180) ** 2; let a = 0; pts.forEach((p, i) => { const q = pts[(i + 1) % pts.length]; a += p[0] * q[1] - q[0] * p[1]; }); return (Math.abs(a) / 2) * k; };
const circle = ([lng, lat], r, n, turn = 0) => Array.from({ length: n }, (_, i) => { const a = turn + (i / n) * 2 * Math.PI; return [lng + (Math.cos(a) * r) / (111320 * Math.cos((lat * Math.PI) / 180)), lat + (Math.sin(a) * r) / 111320]; });

/** The router walks into dead ends to touch a point and straight out again. Those bits add distance and no tiles. */
const withoutSpurs = (coords) => {
  const same = (a, b) => a && b && a[0] === b[0] && a[1] === b[1], out = [];
  coords.forEach((p) => { if (same(p, out[out.length - 1])) return; if (same(p, out[out.length - 2])) out.pop(); else out.push(p); });
  while (out.length > 4 && same(out[1], out[out.length - 2])) { out.shift(); out.pop(); }
  return out;
};

/** Your usual pace: the middle one of your last 20 real runs. */
const usualPace = (d) => { const p = d.S.runs.filter((r) => r.km >= 1 && r.pace > 150 && r.pace < 1200).slice(0, 20).map((r) => r.pace).sort((a, b) => a - b); return p.length ? p[Math.floor(p.length / 2)] : null; };

export const createPlanner = ({ d, m, box, ctx, onclose, home }) => {
  let points = [], markers = [], route = null, turn = 0, canSend = null, sent = false, result = null, thinking = false, straight = false;
  const alive = () => ctx.alive() && box.isConnected, pace = usualPace(d);
  d.S.rankTiles = d.S.rankTiles || exactTiles(d, d.S.board.slice(0, 12));
  d.publicPlan = d.publicPlan || d.plansReady();

  const line = (color, label, value) => h('li', {}, h('i', { class: 'dot', style: { '--c': color } }), h('span', { text: label }), h('b', { text: value }));
  const paint = () => {
    const head = h('header', { class: 'panel__head' }, h('h2', { text: t('Plan a loop') }), h('button', { type: 'button', class: 'x', 'aria-label': t('Close'), onclick: onclose }, icon('x')));
    const kids = [head, h('p', { class: 'note', text: points.length < 2 ? (isTouch() ? t('Tap the streets. The route follows them back to your start.') : t('Click the streets. The route follows them back to your start.')) : isTouch() ? t('Tap to add a point, or drag one to move it.') : t('Click to add a point, or drag one to move it.') })];
    if (route) {
      const sec = route.km * (pace || 360);
      kids.push(h('div', { class: 'plan__big' }, h('div', {}, h('b', { text: `${fmtKm(route.km)} km` })), h('div', {}, h('b', { text: sec >= 3600 ? fmtTime(sec).replace(/:\d\d$/, ' h') : `${Math.round(sec / 60)} min` }), h('span', { class: 'note', text: pace ? t('at your {pace} pace', { pace: fmtTime(pace) }) : t('at a {pace} pace', { pace: '6:00' }) }))));
      if (result) kids.push(h('ul', { class: 'plan__list' }, line('#ffffff', t('New tiles'), nf(result.fresh)), result.mine ? line(d.myColor(), t('Your tiles repaired'), nf(result.mine)) : null,
        result.rivals.slice(0, 3).map((r) => line(r.color, t('{name}’s tiles, one level down', { name: r.name }), nf(r.n))), result.rank ? line(d.myColor(), t('Your rank after the run'), ordinal(result.rank)) : null));
      if (result) kids.push(h('p', { class: `plan__ok${result.closed ? '' : ' is-bad'}` }, icon(result.closed ? 'checkRing' : 'route'), result.closed ? t('The loop closes, so it counts') : t('This goes there and back, so only the tiles you cross count.')));
      if (straight) kids.push(h('p', { class: 'note', text: t('The street router didn’t answer, so these are straight lines.') }));
    }
    if (thinking && !route) kids.push(h('p', { class: 'note', text: t('Finding a loop…') }));
    const save = btn(canSend === false ? t('Save as GPX') : 'GPX', { kind: canSend === false ? 'primary' : 'line', ico: 'download', cls: canSend === false ? 'b--wide' : '', disabled: !route, onclick: () => { download(`zoneruns-loop-${fmtKm(route.km).replace(',', '.')}km.gpx`, gpx('ZoneRuns loop', route.coords.map(([lng, lat]) => ({ lng, lat })), 'rte')); toast(t('Saved. Open it in your watch or running app.')); } });
    const undo = btn(t('Undo'), { kind: 'line', ico: 'undo', disabled: !points.length, onclick: () => { points = points.slice(0, -1); change(); } });
    const send = canSend === false ? null : btn(sent ? t('Sent to your phone') : t('Send to my phone'), { ico: sent ? 'check' : 'phone', cls: 'b--wide', disabled: !route || !result || sent || canSend == null, onclick: () => busy(send, async () => {
      await d.sendLoop({ name: t('{km} km loop', { km: fmtKm(route.km) }), distance_km: Math.round(route.km * 100) / 100, new_tiles: result.fresh, route: route.coords.map((p) => p.map((v) => Math.round(v * 1e5) / 1e5)) }); sent = true; paint(); toast(t('Sent. It waits for you in the app.')); }) });
    kids.push(h('div', { class: 'plan__do' }, send, canSend === false ? [save, undo] : [undo, save]));
    if (points.length) kids.push(h('p', { class: 'credit' }, h('a', { href: 'https://www.openstreetmap.org/fixthemap', target: '_blank', rel: 'noopener', text: t('Fix the map') }), ' · ', h('a', { href: 'https://routing.openstreetmap.de/about.html', target: '_blank', rel: 'noopener', text: t('Routes by FOSSGIS') })));
    box.replaceChildren(...kids.filter(Boolean));
  };
  d.publicPlan.then((yes) => { canSend = yes; if (alive()) paint(); });

  const draw = () => {
    const feats = [];
    if (route) {
      const loop = route.coords;
      if (result && result.tiles) result.tiles.forEach((q) => { const o = result.owner.get(keyOf(q[0], q[1])); if (!o || !o.friendly) feats.push({ type: 'Feature', geometry: { type: 'Polygon', coordinates: [ring(q[0], q[1])] }, properties: { col: '#ffffff', o: 0.2 } }); });
      feats.push(m.line(loop));
    }
    m.set('plan', feats);
    m.set('claim', result && result.tiles ? result.tiles.filter((q) => { const o = result.owner.get(keyOf(q[0], q[1])); return !o || !o.friendly; }).map((q) => ({ type: 'Feature', geometry: { type: 'Polygon', coordinates: [ring(q[0], q[1])] }, properties: { col: 'rgba(255,255,255,.18)' } })) : []);
  };
  const place = () => {
    markers.forEach((x) => x.remove());
    markers = points.map((p, i) => {
      const el = h('span', { class: `wp${i ? '' : ' wp--start'}`, title: i ? t('Drag to move') : t('Start') });
      const mark = new m.lib.Marker({ element: el, draggable: true }).setLngLat(p).addTo(m.map);
      mark.on('dragend', () => { const at = mark.getLngLat(); points[i] = [at.lng, at.lat]; change(); });
      el.addEventListener('click', (e) => e.stopPropagation());
      return mark;
    });
  };
  const measure = async (r, mine) => {
    const tiles = tilesInLoop(r.coords), closed = areaM2(r.coords) >= 300 && distance(r.coords[0], r.coords[r.coords.length - 1]) <= 40;
    const got = await d.tilesIn(boundsOf(tiles.length ? tiles : [middleTile(home.patch)]), { isStale: () => mine !== turn || !alive() }).catch(() => null);
    if (!got) return null;
    const owner = new Map(got.tiles.map((q) => [keyOf(q.c, q.r), q])), rivals = new Map(); let fresh = 0, own = 0;
    tiles.forEach(([c, r2]) => { const q = owner.get(keyOf(c, r2)); if (!q) fresh += 1; else if (q.friendly) own += 1; else { const x = rivals.get(q.key) || { name: q.name, color: isHex(q.color) ? q.color : TEAL, n: 0 }; x.n += 1; rivals.set(q.key, x); } });
    const exact = await d.S.rankTiles, total = d.myTiles() + fresh, others = d.S.board.slice(0, 12).filter((b, i) => b.user_id !== d.uid && num(exact[i]) > total).length;
    const rank = others >= 12 ? null : others + 1;
    return { tiles, owner, fresh, mine: own, rivals: [...rivals.values()].sort((a, b) => b.n - a.n), rank: d.S.board.length > 1 ? rank : null, closed };
  };
  /** Follows the streets through every point and back to the start. */
  const change = async (tidy = false) => {
    const mine = turn += 1; sent = false; result = null; place();
    if (points.length < 2) { route = null; draw(); paint(); return null; }
    const loop = [...points, points[0]];
    route = { coords: loop, km: (lengthOf(loop) / 1000) * 1.2 }; straight = false; draw(); paint();
    const found = await walk(loop, () => mine !== turn || !alive());
    if (mine !== turn || !alive()) return null;
    if (found) { const c = found.coords; if (distance(c[0], c[c.length - 1]) > 1) c.push(c[0]); route = found; const short = tidy ? withoutSpurs(c) : c;
      if (short !== c && short.length > 8) { route = { coords: short, km: lengthOf(short) / 1000 }; points = points.map((p) => short.reduce((a, b) => (distance(b, p) < distance(a, p) ? b : a))); place(); } } else { route = { coords: loop, km: lengthOf(loop) / 1000 }; straight = true; }
    result = await measure(route, mine);
    if (mine !== turn || !alive()) return null;
    draw(); paint();
    return result;
  };
  /** A loop next to your land with about `need` new tiles. Tried on round shapes first, then on the real streets. */
  const suggest = async (need) => {
    thinking = true; paint();
    const [[w, s], [e, n]] = boundsOf(home.patch), size = d.tileSize(), radius = clamp(((loopKmFor(need, size) / 1.25) * 1000) / (2 * Math.PI), 120, 2500), dx = (radius * 2.4) / 77000, dy = (radius * 2.4) / 111000;
    const got = await d.tilesIn([[w - dx, s - dy], [e + dx, n + dy]], { isStale: () => !alive() }).catch(() => null); if (!alive()) return;
    const owner = new Map(((got && got.tiles) || []).map((q) => [keyOf(q.c, q.r), q])), own = new Set(home.patch.map((q) => keyOf(q[0], q[1])));
    const step = Math.max(1, Math.floor(home.patch.length / 60)), spots = home.patch.filter((_, i) => i % step === 0).map((q) => center(q[0], q[1])); let best = null;
    spots.forEach((p) => { for (let a = 0; a < 8; a++) {
      const mid = circle(p, radius * 0.92, 8)[a], tiles = tilesInLoop(circle(mid, radius, 24)); let fresh = 0, touch = 0;
      tiles.forEach(([c, r]) => { const k = keyOf(c, r); if (own.has(k)) touch += 1; else if (!owner.has(k)) fresh += 1; });
      const score = fresh + Math.min(touch, 12);
      if (!best || score > best.score) best = { score, mid, fresh };
    } });
    let r = radius * clamp(Math.sqrt(need / Math.max(1, best.fresh)), 1, 1.5);
    const show = () => m.fit([[Math.min(...route.coords.map((c) => c[0])), Math.min(...route.coords.map((c) => c[1]))], [Math.max(...route.coords.map((c) => c[0])), Math.max(...route.coords.map((c) => c[1]))]], { padding: window.innerWidth > 900 ? { top: 70, bottom: 70, left: 300, right: 430 } : { top: 60, bottom: box.offsetHeight + 24, left: 24, right: 24 }, maxZoom: 16, animate: true });
    let keep = null;
    for (let go = 0; go < 4; go++) {
      points = circle(best.mid, r, need < 60 ? 4 : 6, 0.4);
      const res = await change(true); if (!res || !alive()) break;
      if (go === 0) show();
      if (!keep || Math.abs(res.fresh - need) < Math.abs(keep.result.fresh - need)) keep = { points, route, result: res };
      if (res.fresh >= need * 0.95 || straight) break;
      r *= clamp(Math.sqrt(need / Math.max(1, res.fresh)), 1.05, 1.35);
    }
    thinking = false; if (!alive()) return;
    if (keep && result && keep.result !== result) { ({ points, route, result } = keep); place(); draw(); }
    paint(); show();
  };
  paint();
  return {
    click: (lngLat) => { if (points.length >= 20) { toast(t('20 points is the most a loop can have.'), 'bad'); return; } points.push([lngLat.lng, lngLat.lat]); change(); },
    suggest,
    destroy: () => { turn += 1; markers.forEach((x) => x.remove()); m.set('plan', []); m.set('claim', []); },
  };
};
