/* ZoneRuns web — the interactive hex map (MapLibre + OpenFreeMap, the app's own stack and style).
 *
 * One map card, two backends:
 *   - the signed-in account sheet (js/account.js) hands it the real Supabase client, so the hexes, fortify and
 *     bounty buttons talk to the app's own database;
 *   - the public "Live map" demo on the landing page hands it a fake in-memory world (makeDemo, below) that
 *     answers the very same function calls, so anyone can try it without an account and nothing is ever saved.
 *
 * Everything that originates in the database is rendered with textContent, never innerHTML.
 */
(() => {
  'use strict';

  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ───────────── Tiny safe DOM + format helpers ───────────── */
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const h = (tag, props = {}, ...kids) => {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? '' : String(v));
    }
    kids.flat().forEach((c) => { if (c != null && c !== false) el.append(c.nodeType ? c : document.createTextNode(String(c))); });
    return el;
  };
  const icon = (id) => {
    const svg = document.createElementNS(SVG_NS, 'svg'); svg.setAttribute('class', 'ico'); svg.setAttribute('aria-hidden', 'true');
    const use = document.createElementNS(SVG_NS, 'use'); use.setAttribute('href', `#i-${id}`); svg.appendChild(use);
    return svg;
  };
  const nf = new Intl.NumberFormat('en-US');
  const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  /* ───────────── Constants ─────────────
     The app runs Leaflet (256 px tiles) at zoom 16 on top of maplibre-gl 4.7.1 (512 px tiles); that is MapLibre
     zoom 15, so hexes here are exactly the app's size on screen at APP_ZOOM. Unlike the app (which only ever shows
     a phone-sized box of hexes), the web map lets you pull back to MIN_Z — roughly a hundred kilometres across. */
  const ML = { js: 'assets/vendor/maplibre-gl-csp-4.7.1.js', css: 'assets/vendor/maplibre-gl-4.7.1.css', worker: 'assets/vendor/maplibre-gl-csp-worker-4.7.1.js' };
  const MAP_STYLE = 'https://tiles.openfreemap.org/styles/dark';
  const APP_ZOOM = 15, MIN_Z = 9, MAX_Z = 17, LABEL_Z = 17, BOUNTY_Z = 14.5, TAP_Z = 12.5;
  const BOUNTY_STEP = 50;    // coins per tap — mirrors the Compete demo board
  const MAX_LEVEL = 10;
  const FORTIFY_COST = { 3: 15, 4: 30, 5: 60, 6: 120, 7: 240, 8: 480, 9: 960, 10: 1920 };   // price of raising a hex's ceiling to level N
  const EMPTY = { type: 'FeatureCollection', features: [] };
  const HEX_S = 43.2;        // hex radius in Web-Mercator metres — the database's lattice
  const SQ3 = Math.sqrt(3);

  let mlPromise = null;
  const loadMaplibre = () => mlPromise || (mlPromise = new Promise((resolve, reject) => {
    if (window.maplibregl) return resolve(window.maplibregl);
    const link = document.createElement('link'); link.rel = 'stylesheet'; link.href = ML.css; document.head.appendChild(link);
    const el = document.createElement('script'); el.src = ML.js; el.async = true;
    el.onload = () => { window.maplibregl.setWorkerUrl(ML.worker); resolve(window.maplibregl); };
    el.onerror = () => { mlPromise = null; reject(new Error('map library failed to load')); };
    document.head.appendChild(el);
  }));

  /* ───────────── Map layers ───────────── */
  const colorOk = (c) => (typeof c === 'string' && /^#[0-9a-f]{3,8}$/i.test(c) ? c : null);
  const lvFrac = ['/', ['-', ['to-number', ['get', 'lv']], 1], 9];
  const kindIs = (k) => ['==', ['get', 'k'], k];
  const fade = (lo, hi, a, b) => ['interpolate', ['linear'], ['zoom'], lo, a, hi, b];   // thin outlines out when hexes shrink to specks

  const addMapLayers = (map) => {
    ['hexes', 'route', 'you', 'sel'].forEach((id) => map.addSource(id, { type: 'geojson', data: EMPTY }));
    const L = (o) => map.addLayer(o);
    // everyone else first …
    L({ id: 'hx-n', type: 'line', source: 'hexes', filter: kindIs('n'), paint: { 'line-color': 'rgba(234, 234, 236,0.2)', 'line-width': fade(11, 14, 0, 1) } });
    L({ id: 'hx-o-fill', type: 'fill', source: 'hexes', filter: kindIs('o'), paint: { 'fill-color': ['get', 'col'], 'fill-opacity': ['+', 0.16, ['*', 0.3, lvFrac]] } });
    L({ id: 'hx-o-line', type: 'line', source: 'hexes', filter: kindIs('o'), paint: { 'line-color': ['get', 'col'], 'line-width': fade(11, 14, 0, 1.1), 'line-opacity': 0.6 } });
    L({ id: 'hx-c-fill', type: 'fill', source: 'hexes', filter: kindIs('c'), paint: { 'fill-color': '#E8C23C', 'fill-opacity': ['+', 0.16, ['*', 0.3, lvFrac]] } });
    L({ id: 'hx-c-line', type: 'line', source: 'hexes', filter: kindIs('c'), paint: { 'line-color': '#E8C23C', 'line-width': fade(11, 14, 0, 1.3), 'line-dasharray': [5, 3], 'line-opacity': 0.8 } });
    // … then yours on top: a glow, a bright fill and a near-white outline, so they can't be missed
    L({ id: 'hx-m-halo', type: 'line', source: 'hexes', filter: kindIs('m'), layout: { 'line-join': 'round' }, paint: { 'line-color': '#14b8a6', 'line-width': fade(11, 14, 0, 9), 'line-opacity': 0.3, 'line-blur': 3 } });
    L({ id: 'hx-m-fill', type: 'fill', source: 'hexes', filter: kindIs('m'), paint: { 'fill-color': '#5eead4', 'fill-opacity': ['+', 0.5, ['*', 0.45, lvFrac]] } });
    L({ id: 'hx-m-line', type: 'line', source: 'hexes', filter: kindIs('m'), layout: { 'line-join': 'round' }, paint: { 'line-color': '#cffff4', 'line-width': fade(11, 14, 0, 2.4) } });
    // a bounty reads as a gold outline once hexes are big enough to see, and as a coin tag once they can carry text
    L({ id: 'hx-bounty-ring', type: 'line', source: 'hexes', filter: ['>', ['to-number', ['get', 'b']], 0], layout: { 'line-join': 'round' }, paint: { 'line-color': '#E8C23C', 'line-width': fade(11.5, 15, 0, 2.6) } });
    L({ id: 'route-line', type: 'line', source: 'route', filter: ['==', ['geometry-type'], 'LineString'], layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#14b8a6', 'line-width': ['case', ['==', ['get', 'latest'], 1], 3.2, 2], 'line-opacity': ['coalesce', ['get', 'o'], 1] } });
    L({ id: 'route-start', type: 'circle', source: 'route', filter: ['==', ['geometry-type'], 'Point'],
      paint: { 'circle-radius': ['case', ['==', ['get', 'latest'], 1], 6, 3.5], 'circle-color': '#0e0e0f', 'circle-stroke-color': '#14b8a6', 'circle-stroke-width': ['case', ['==', ['get', 'latest'], 1], 2.5, 1.8] } });
    L({ id: 'you-acc', type: 'fill', source: 'you', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': '#14b8a6', 'fill-opacity': 0.1 } });
    L({ id: 'you-halo', type: 'circle', source: 'you', filter: ['==', ['geometry-type'], 'Point'], paint: { 'circle-radius': 17, 'circle-color': '#14b8a6', 'circle-opacity': 0.28 } });
    L({ id: 'you-dot', type: 'circle', source: 'you', filter: ['==', ['geometry-type'], 'Point'], paint: { 'circle-radius': 7, 'circle-color': '#14b8a6', 'circle-stroke-color': '#0a0a0a', 'circle-stroke-width': 2.5 } });
    // defense level: every captured hex (mine, clan or rival), nudged up when a bounty tag sits below it
    L({ id: 'hx-level', type: 'symbol', source: 'hexes', minzoom: LABEL_Z, filter: ['!=', ['get', 'k'], 'n'],
      layout: {
        'text-field': ['to-string', ['get', 'lv']], 'text-font': ['Noto Sans Bold'], 'text-size': 13, 'text-allow-overlap': true,
        'text-offset': ['case', ['>', ['get', 'b'], 0], ['literal', [0, -0.75]], ['literal', [0, 0]]],
      },
      paint: { 'text-color': '#ffffff', 'text-halo-color': 'rgba(0,0,0,0.85)', 'text-halo-width': 1.6 } });
    L({ id: 'hx-bounty', type: 'symbol', source: 'hexes', minzoom: BOUNTY_Z, filter: ['>', ['get', 'b'], 0],
      layout: { 'text-field': ['concat', '◎ ', ['to-string', ['get', 'b']]], 'text-font': ['Noto Sans Bold'], 'text-size': 11.5, 'text-allow-overlap': true, 'text-offset': ['literal', [0, 0.85]] },
      paint: { 'text-color': '#062420', 'text-halo-color': '#E8C23C', 'text-halo-width': 4 } });
    // selection outline — the hex a tap just picked
    L({ id: 'sel-line', type: 'line', source: 'sel', layout: { 'line-join': 'round' }, paint: { 'line-color': '#ffffff', 'line-width': 3, 'line-dasharray': [2, 1.4], 'line-opacity': 0.95 } });
  };

  /* ───────────── Loading hexes for a big view ─────────────
     Supabase's API returns at most 1000 rows per request, and get_hexes_in_bounds answers with every hex in the box
     (unordered), so a big view gets silently cut off at a straight edge unless a full page is treated as "look
     closer". So: ask for the whole view in one request; if the answer is a full page (or the box was too big and the
     request failed), split the box on its longer side and ask again, recursively. Quiet country → one request.
     A dense city → as many as it takes, run through a small pool so a burst can't trip a rate limit, up to a
     per-view budget so a huge, dense view degrades to "showing part of this area" instead of hanging. */
  const HEX_CAP = 1000, HEX_POOL = 6, HEX_MAX_DEPTH = 12, HEX_REQ_BUDGET = 220, HEX_RENDER_CAP = 60000;
  const mercY = (lat) => Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) * 6378137;
  const boxSize = (b) => [((b.east - b.west) * Math.PI / 180) * 6378137, mercY(b.north) - mercY(b.south)];
  const isAuthError = (e) => !!e && (e.status === 401 || e.status === 403 || e.code === '42501' || /jwt|permission denied/i.test(String(e.message || '')));

  const rpcHexesInBounds = async (client, b, attempts = 2) => {
    for (let i = 0; ; i++) {
      try {
        const { data, error } = await client.rpc('get_hexes_in_bounds', { min_lat: b.south, min_lng: b.west, max_lat: b.north, max_lng: b.east });
        if (error) throw error;
        return Array.isArray(data) ? data : [];
      } catch (e) {
        if (isAuthError(e) || i >= attempts - 1) throw e;
        await sleep(250 * (i + 1));   // transient network/rate-limit hiccup — back off and retry
      }
    }
  };
  const halve = (b) => {
    const [w, hgt] = boxSize(b);
    const mx = (b.west + b.east) / 2, my = (b.south + b.north) / 2;
    return w >= hgt ? [{ ...b, east: mx }, { ...b, west: mx }] : [{ ...b, north: my }, { ...b, south: my }];
  };
  /** → { rows, partial } or null when superseded (isStale). Throws only when nothing at all could be loaded. */
  const fetchHexes = async (client, view, { isStale = () => false, onPartial = null } = {}) => {
    const seen = new Map(), st = { used: 0, cut: false, failed: 0, error: null };
    let active = 0, lastFlush = Date.now();
    const waiters = [];
    const acquire = () => (active < HEX_POOL ? (active += 1, Promise.resolve()) : new Promise((r) => waiters.push(r)));
    const release = () => { const next = waiters.shift(); if (next) next(); else active -= 1; };
    const flush = () => { if (onPartial && Date.now() - lastFlush > 900) { lastFlush = Date.now(); onPartial([...seen.values()]); } };

    const visit = async (box, depth) => {
      if (isStale()) return;
      if (st.used >= HEX_REQ_BUDGET || seen.size >= HEX_RENDER_CAP) { st.cut = true; return; }
      st.used += 1;
      let rows = null, err = null;
      await acquire();
      try { rows = isStale() ? null : await rpcHexesInBounds(client, box); } catch (e) { err = e; } finally { release(); }
      if (isStale()) return;
      if (rows) rows.forEach((r) => seen.set(`${r.hex_col}:${r.hex_row}`, r));
      if (rows && rows.length < HEX_CAP) { flush(); return; }
      if (err && (isAuthError(err) || depth >= 3)) { st.failed += 1; st.error = st.error || err; return; }   // not a size problem — stop splitting
      if (depth >= HEX_MAX_DEPTH) { st.cut = true; return; }
      const [a, c] = halve(box);
      await Promise.all([visit(a, depth + 1), visit(c, depth + 1)]);
    };
    await visit(view, 0);
    if (isStale()) return null;
    if (!seen.size && st.failed) throw st.error || new Error('could not load hexes');
    return { rows: [...seen.values()], partial: st.cut || st.failed > 0 };
  };

  /** database rows → GeoJSON. The polygons are the database's own, so their shape is the app's by construction. */
  const hexCollection = (rows, me, sessionMb) => {
    let mine = 0; const features = [];
    rows.forEach((r) => {
      let g; try { g = JSON.parse(r.geojson); } catch { return; }
      g = (g && g.geometry) || g;
      if (!g || (g.type !== 'Polygon' && g.type !== 'MultiPolygon')) return;
      const ally = r.user_id && (r.owner_group_id ? r.owner_group_id === me.active_group_id : r.user_id === me.id);
      if (ally) mine += 1;
      const lv = num(r.level) || 1;
      features.push({ type: 'Feature', geometry: g, properties: {
        k: ally ? 'm' : r.owner_group_id ? 'c' : r.user_id ? 'o' : 'n', lv, ml: num(r.max_level) || lv, b: num(r.bounty_total),
        mb: r.my_bounty !== undefined ? num(r.my_bounty) : (sessionMb.get(`${r.hex_col},${r.hex_row}`) || 0),   // older databases don't report it — fall back to what this session placed
        col: colorOk(r.trail_color) || '#C8572D', who: (r.owner_group_id ? r.group_name : r.username) || '', hc: r.hex_col, hr: r.hex_row } });
    });
    return { fc: { type: 'FeatureCollection', features }, mine };
  };
  const circlePoly = (lat, lng, meters) => {
    const dLat = meters / 110540, dLng = meters / (111320 * Math.cos((lat * Math.PI) / 180)), ring = [];
    for (let i = 0; i <= 48; i++) { const a = (i / 48) * 2 * Math.PI; ring.push([lng + Math.cos(a) * dLng, lat + Math.sin(a) * dLat]); }
    return { type: 'Feature', geometry: { type: 'Polygon', coordinates: [ring] }, properties: {} };
  };

  /* The database reports business failures ("not enough coins", "not an enemy hex") as a normal 200 reply with
     {success:false, reason}. Treat that as a failure instead of showing success and moving coins on screen. */
  const REASONS = {
    not_owner: 'This hex isn’t yours.', max_level: 'This hex is already fully fortified.', not_claimed: 'Nobody owns this hex yet.',
    insufficient_coins: 'You don’t have enough coins.', invalid_target: 'You can only place a bounty on hexes claimed by opponents.',
    amount_too_small: 'The amount is too small for the number of hexes selected.', invalid_hex_count: 'That’s not a valid number of hexes.',
    no_bounty: 'You don’t have a bounty on this hex.', not_authenticated: 'Please sign in again.',
  };
  const rpcResult = async (client, name, args) => {
    const { data, error } = await client.rpc(name, args);
    if (error) throw error;
    if (data && data.success === false) throw new Error(REASONS[data.reason] || 'Something went wrong.');
    return data || {};
  };

  /* ═════════════════════════ The map card ═════════════════════════
     opts.client    anything with rpc(name, args) → { data, error }   (the real Supabase client, or the demo's fake one)
     opts.profile   { id, active_group_id } — tells your hexes from everyone else's
     opts.wallet    { get(), refresh() } — the coin balance; refresh() re-reads it after anything that costs coins
     opts.friendly  error → readable text
     opts.routes    { latest(): route|null, all(onBatch, isStale): void } — route = { title, sub, coords:[[lng,lat]], center }
     opts.demo      the demo world, if this is the public demo (adds the DEMO badge and the "run through it" button)
     opts.views     which of 'all' | 'run' | 'here' to offer          opts.startView  which one opens first */
  const VIEW_LABEL = { all: 'All runs', run: 'Last claim', here: 'My location' };

  const createCard = (opts) => {
    const { client, profile = {}, wallet, routes = null, demo = null } = opts;
    const friendly = opts.friendly || ((e) => String((e && e.message) || e || 'Something went wrong.'));
    const views = opts.views || ['all', 'run', 'here'];
    const startView = opts.startView && views.includes(opts.startView) ? opts.startView : views[0];

    let map = null, mapP = null, dead = false, hexTimer = 0, hexToken = 0, viewToken = 0, touched = false;
    let currentFc = EMPTY, selected = null, busy = false, viewNote = '', hexNote = '', loadingHexes = false;
    const sessionMb = new Map();                                       // "col,row" -> coins placed this session
    const mv = { kind: startView, title: '', sub: '', mine: 0 };

    /* ── elements ── */
    const glEl = h('div', { class: 'acct__gl', role: 'region', 'aria-label': 'Interactive map of your hexes' });
    const zIn = h('button', { type: 'button', 'aria-label': 'Zoom in', text: '+' }), zOut = h('button', { type: 'button', 'aria-label': 'Zoom out', text: '−' });
    const note = h('p', { class: 'acct__map-note', hidden: true }), capB = h('b'), capS = h('span');
    const hpTitle = h('b'), hpSub = h('span');
    const hpMsg = h('p', { class: 'acct__hp-msg', hidden: true });
    const hpPlace = h('button', { type: 'button', class: 'btn btn--primary btn--sm acct__hp-btn' }, icon('bounty'), `Place bounty · ${BOUNTY_STEP} coins`);
    const hpCancel = h('button', { type: 'button', class: 'textbtn', hidden: true, text: 'Cancel my bounty' });
    const hpFortify = h('button', { type: 'button', class: 'btn btn--primary btn--sm acct__hp-btn', hidden: true }, icon('shield'), 'Fortify');
    const hpStrike = h('button', { type: 'button', class: 'textbtn acct__hp-strike', hidden: true });
    const hpClose = h('button', { type: 'button', class: 'acct__hp-close', 'aria-label': 'Close hex info', text: '×' });
    const hexPanel = h('div', { class: 'acct__hexpanel', hidden: true },
      h('div', { class: 'acct__hp-head' }, h('div', {}, hpTitle, hpSub), hpClose),
      hpMsg,
      h('div', { class: 'acct__hp-actions' }, hpPlace, hpFortify, hpCancel, hpStrike));
    const demoCoins = h('b', { text: '0' });
    const demoTag = demo ? h('div', { class: 'acct__demo' }, h('strong', { text: 'DEMO' }), h('span', { text: 'fake world · nothing is saved · demo coins ' }), demoCoins) : null;
    const mapHost = h('div', { class: 'acct__map' }, h('div', { class: 'acct__mapview' }, glEl, h('div', { class: 'acct__zoom' }, zIn, zOut), demoTag, hexPanel), note, h('p', { class: 'acct__map-cap' }, capB, capS));
    const segBtns = {};
    views.forEach((k) => { segBtns[k] = h('button', { type: 'button', 'aria-pressed': String(k === startView), text: VIEW_LABEL[k] }); });
    const hint = h('p', { class: 'acct__hp-hint', text: 'Tap a hex: fortify your own, or put a bounty on someone else’s. Zoom out to see the whole region.' });
    const el = h('article', { class: 'acct__card' },
      h('header', { class: 'acct__card-head' }, h('span', { text: 'Map' }), h('div', { class: 'seg', role: 'group', 'aria-label': 'Map view' }, Object.values(segBtns))),
      mapHost,
      h('ul', { class: 'legend legend--inline' }, [['mine', 'You'], ['rival', 'Others'], ['clan', 'Clan'], ['neutral', 'Neutral']].map(([c, l]) => h('li', {}, h('i', { class: `sw sw--${c}` }), l))),
      hint);

    const paintNote = () => { const t = viewNote || hexNote; note.textContent = t; note.hidden = !t; };
    const setViewNote = (t) => { viewNote = t || ''; paintNote(); };
    const setHexNote = (t) => { hexNote = t || ''; paintNote(); };
    const say = (text, kind = 'err') => { hpMsg.hidden = !text; hpMsg.textContent = text || ''; hpMsg.dataset.kind = kind; };
    const paintWallet = () => { if (demo) demoCoins.textContent = nf.format(demo.coins); };
    const have = () => (wallet ? num(wallet.get()) : 0);
    const refreshWallet = async () => { try { if (wallet) await wallet.refresh(); } catch { /* keeps its last known value */ } paintWallet(); };
    paintWallet();

    /* ── hex panel ── */
    const ownerLabel = (k) => (k === 'm' ? 'Your hex' : k === 'c' ? 'Clan hex' : 'Rival hex');
    const fortifyCost = (ml) => FORTIFY_COST[Math.min(MAX_LEVEL, ml) + 1];            // price of raising the CEILING one level
    const renderPanel = () => {
      if (!selected) { hexPanel.hidden = true; return; }
      const { k, lv, ml, b, mb, who } = selected, coins = have();
      hpTitle.textContent = who && k !== 'm' ? `${ownerLabel(k)} · ${who}` : ownerLabel(k);
      hpPlace.hidden = k === 'm'; hpFortify.hidden = k !== 'm'; hpStrike.hidden = !demo;
      if (k === 'm') {
        const cost = fortifyCost(ml);
        hpSub.textContent = `Level ${lv} / ${MAX_LEVEL} · ceiling ${ml}`;
        hpFortify.disabled = busy || !cost || coins < cost;
        hpFortify.lastChild.textContent = cost ? `Fortify to level ${ml + 1} · ${nf.format(cost)} coins` : 'Fully fortified';
        hpCancel.hidden = true;
        hpStrike.textContent = 'Demo: a rival runs through it';
      } else {
        hpSub.textContent = `Level ${lv} · ${b > 0 ? `${nf.format(b)} coins riding on it` : 'no bounty yet'}${mb > 0 ? ` (${nf.format(mb)} yours)` : ''}`;
        hpPlace.disabled = busy || coins < BOUNTY_STEP;
        hpCancel.hidden = !(mb > 0); hpCancel.disabled = busy;
        hpStrike.textContent = lv > 1 ? 'Demo: you run through it (−1 level)' : 'Demo: you land the finishing hit';
      }
      hpStrike.disabled = busy;
      hexPanel.hidden = false;
    };
    const deselectHex = () => { selected = null; if (map) map.getSource('sel').setData(EMPTY); renderPanel(); };
    const selectHex = (feature) => {
      const p = feature.properties;
      selected = { hc: p.hc, hr: p.hr, k: p.k, lv: num(p.lv), ml: num(p.ml) || num(p.lv), b: num(p.b), mb: num(p.mb), who: p.who || '' };
      say('');
      if (map) map.getSource('sel').setData({ type: 'FeatureCollection', features: [{ type: 'Feature', geometry: feature.geometry, properties: {} }] });
      renderPanel();
    };
    const patchFeature = (hc, hr, patch) => {
      const f = currentFc.features.find((x) => x.properties.hc === hc && x.properties.hr === hr);
      if (f) Object.assign(f.properties, patch);
      if (map) map.getSource('hexes').setData(currentFc);
    };
    const wireHexClicks = (m) => {
      const layers = ['hx-o-fill', 'hx-c-fill', 'hx-m-fill'];
      m.on('click', (e) => {
        const feats = m.queryRenderedFeatures(e.point, { layers });
        if (feats.length) selectHex(feats[0]); else deselectHex();
      });
      m.on('mousemove', (e) => { m.getCanvas().style.cursor = m.queryRenderedFeatures(e.point, { layers }).length ? 'pointer' : ''; });
    };
    hpClose.addEventListener('click', deselectHex);

    hpPlace.addEventListener('click', async () => {
      if (!selected || busy || have() < BOUNTY_STEP) return;
      const { hc, hr } = selected;
      busy = true; say(''); renderPanel();
      try {
        await rpcResult(client, 'place_bounty', { p_hexes: [{ col: hc, row: hr }], p_total_amount: BOUNTY_STEP });
        sessionMb.set(`${hc},${hr}`, (sessionMb.get(`${hc},${hr}`) || 0) + BOUNTY_STEP);
        selected.b += BOUNTY_STEP; selected.mb += BOUNTY_STEP;
        patchFeature(hc, hr, { b: selected.b, mb: selected.mb });
        await refreshWallet();
        say(`Bounty placed: ${BOUNTY_STEP} coins on this hex.`, 'ok');
      } catch (err) { say(friendly(err)); }
      finally { busy = false; renderPanel(); }
    });
    hpCancel.addEventListener('click', async () => {
      if (!selected || busy || !(selected.mb > 0)) return;
      const { hc, hr } = selected;
      busy = true; say(''); renderPanel();
      try {
        const res = await rpcResult(client, 'cancel_my_bounty', { p_hex_col: hc, p_hex_row: hr });
        const refunded = num(res.refunded) || selected.mb;
        sessionMb.delete(`${hc},${hr}`);
        selected.b = Math.max(0, selected.b - refunded); selected.mb = 0;
        patchFeature(hc, hr, { b: selected.b, mb: 0 });
        await refreshWallet();
        say(`Bounty cancelled: ${nf.format(refunded)} coins refunded.`, 'ok');
      } catch (err) { say(friendly(err)); }
      finally { busy = false; renderPanel(); }
    });
    hpFortify.addEventListener('click', async () => {
      if (!selected || selected.k !== 'm' || busy) return;
      const cost = fortifyCost(selected.ml);
      if (!cost || have() < cost) return;
      const { hc, hr } = selected;
      busy = true; say(''); renderPanel();
      try {
        await rpcResult(client, 'fortify_hex', { p_hex_col: hc, p_hex_row: hr });
        selected.ml = Math.min(MAX_LEVEL, selected.ml + 1); selected.lv = selected.ml;   // raises the ceiling and heals to full
        patchFeature(hc, hr, { lv: selected.lv, ml: selected.ml });
        await refreshWallet();
        say(`Fortified to level ${selected.ml}.`, 'ok');
      } catch (err) { say(friendly(err)); }
      finally { busy = false; renderPanel(); }
    });
    // demo only: simulate a run through the selected hex, so a bounty can actually pay out
    hpStrike.addEventListener('click', () => {
      if (!demo || !selected || busy) return;
      const { hc, hr, k } = selected, res = demo.strike(hc, hr);
      paintWallet();
      if (res.event === 'cleared' || res.event === 'lost') {
        deselectHex();
        setViewNote(res.event === 'cleared'
          ? `Demo: finishing hit! The hex went neutral${res.paid ? ` and the ${nf.format(res.paid)}-coin bounty was paid to you` : ' (no bounty on it)'}.`
          : 'Demo: a rival landed the finishing hit — you lost that hex.');
        setTimeout(() => { if (viewNote.startsWith('Demo:')) setViewNote(''); }, 7000);
      } else if (res.event === 'hit') {
        selected.lv = res.level; patchFeature(hc, hr, { lv: res.level });
        say(k === 'm' ? `Demo: a rival ran through it. Level ${res.level}.` : `Demo: you ran through it. Level ${res.level}.`, 'ok');
        renderPanel();
      }
      if (map) refreshHexes(map);
    });

    /* ── caption + hexes ── */
    const updateCaption = (m) => {
      const z = m.getZoom(), scale = 2 ** (z - APP_ZOOM);
      capB.textContent = mv.title;
      capS.textContent = [mv.sub,
        loadingHexes ? 'loading hexes…' : mv.mine ? `${nf.format(mv.mine)} of your hexes in view` : 'none of your hexes in view',
        z < TAP_Z ? 'zoom in to tap a hex' : '',
        Math.abs(z - APP_ZOOM) < 0.05 ? 'app scale' : `${scale < 1 ? scale.toFixed(2) : scale.toFixed(1)}× app scale`].filter(Boolean).join(' · ');
      zIn.disabled = z >= MAX_Z - 0.01; zOut.disabled = z <= MIN_Z + 0.01;
    };
    const showHexes = (rows, m) => {
      const { fc, mine } = hexCollection(rows, profile, sessionMb);
      currentFc = fc;
      m.getSource('hexes').setData(fc); glEl.dataset.hexes = String(fc.features.length); mv.mine = mine; updateCaption(m);
    };
    function refreshHexes(m) {
      clearTimeout(hexTimer);
      hexTimer = setTimeout(async () => {
        if (dead || m !== map || m.getZoom() < MIN_Z - 0.01) return;
        const my = ++hexToken, b = m.getBounds();
        const isStale = () => dead || my !== hexToken || m !== map;
        loadingHexes = true; updateCaption(m);
        let result;
        try {
          result = await fetchHexes(client, { south: b.getSouth(), north: b.getNorth(), west: b.getWest(), east: b.getEast() },
            { isStale, onPartial: (rows) => { if (!isStale()) showHexes(rows, m); } });
        } catch (e) {
          if (!isStale()) { loadingHexes = false; updateCaption(m); setHexNote('Couldn’t load the hexes for this area. Pan the map to try again.'); }
          return;
        }
        if (!result || isStale()) return;
        loadingHexes = false;
        setHexNote(result.partial ? 'That’s a lot of ground — showing part of it. Zoom in a little to see every hex.' : '');
        showHexes(result.rows, m);
        if (selected) {
          const match = currentFc.features.find((x) => x.properties.hc === selected.hc && x.properties.hr === selected.hr);
          if (match) { Object.assign(selected, { lv: num(match.properties.lv), ml: num(match.properties.ml) || num(match.properties.lv), b: num(match.properties.b), mb: num(match.properties.mb) }); renderPanel(); }
          else deselectHex();
        }
      }, 220);
    }

    /* ── the map itself ── */
    const ensureMap = (center) => mapP || (mapP = (async () => {
      const ml = await loadMaplibre();
      if (dead) throw new Error('card removed');
      const m = new ml.Map({
        container: glEl, style: MAP_STYLE, center, zoom: APP_ZOOM, minZoom: MIN_Z, maxZoom: MAX_Z,
        attributionControl: false, cooperativeGestures: true, dragRotate: false, pitchWithRotate: false,
      });
      m.touchZoomRotate.disableRotation();
      m.addControl(new ml.AttributionControl({ compact: true, customAttribution: '© OpenFreeMap © OpenStreetMap contributors' }));
      m.on('styleimagemissing', (e) => { if (!m.hasImage(e.id)) m.addImage(e.id, { width: 1, height: 1, data: new Uint8Array(4) }); });   // the style references a few sprites we don't need
      map = m; glEl.__map = m;
      await new Promise((ok, no) => { m.once('load', ok); m.once('error', (e) => { if (!m.loaded()) no(e && e.error); }); });
      addMapLayers(m);
      wireHexClicks(m);
      if (glEl.clientWidth < 600) { const a = glEl.querySelector('.maplibregl-ctrl-attrib'); if (a) a.classList.remove('maplibregl-compact-show'); }   // small screens: credit starts collapsed behind the (i)
      m.on('moveend', () => refreshHexes(m));
      m.on('resize', () => refreshHexes(m));
      if ('ResizeObserver' in window) new ResizeObserver(() => m.resize()).observe(glEl);
      m.on('zoom', () => updateCaption(m));
      return m;
    })().catch((e) => { mapP = null; throw e; }));
    zIn.addEventListener('click', () => map && map.zoomIn({ duration: 250 }));
    zOut.addEventListener('click', () => map && map.zoomOut({ duration: 250 }));
    ['pointerdown', 'wheel', 'keydown'].forEach((t) => glEl.addEventListener(t, () => { touched = true; }, { passive: true }));

    /* ── routes: one run, or every run ── */
    const routeFeatures = (list) => {
      const out = [];
      list.forEach((r, i) => {
        const o = list.length > 1 ? Math.max(0.4, 1 - (i * 0.6) / (list.length - 1)) : 1;     // newest brightest
        const latest = i === 0 ? 1 : 0;
        out.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: r.coords }, properties: { o, latest } });
        out.push({ type: 'Feature', geometry: { type: 'Point', coordinates: r.coords[0] }, properties: { latest } });
      });
      return { type: 'FeatureCollection', features: out };
    };
    const bboxOf = (list) => {
      let w = 180, s = 90, e = -180, n = -90;
      list.forEach((r) => r.coords.forEach(([lng, lat]) => { w = Math.min(w, lng); e = Math.max(e, lng); s = Math.min(s, lat); n = Math.max(n, lat); }));
      return [[w, s], [e, n]];
    };
    const fitAll = (m, list, fallback) => {
      if (touched || !list.length) return;
      const cam = m.cameraForBounds(bboxOf(list), { padding: 48, maxZoom: APP_ZOOM });
      // runs scattered across half a continent: stay on the newest one rather than fly over empty ground
      const target = cam && cam.zoom >= MIN_Z + 0.25 ? { center: cam.center, zoom: cam.zoom } : fallback;
      if (target) m.easeTo({ ...target, duration: reduceMotion ? 0 : 700 });
    };
    const totalKm = (list) => list.reduce((a, r) => a + num(r.km), 0);

    async function showView(kind) {
      const my = ++viewToken;
      mv.kind = kind; mv.mine = 0; touched = false;
      deselectHex();
      Object.entries(segBtns).forEach(([k, b]) => b.setAttribute('aria-pressed', String(k === kind)));
      setViewNote(kind === 'here' ? 'Finding you… allow location access when your browser asks.' : '');
      try {
        if (kind === 'here') {
          if (!navigator.geolocation) { setViewNote('Your browser can’t share its location.'); return; }
          const pos = await new Promise((ok, no) => navigator.geolocation.getCurrentPosition(ok, no, { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 }));
          if (my !== viewToken) return;
          const { latitude: lat, longitude: lng, accuracy } = pos.coords, center = [lng, lat];
          mv.title = 'You are here'; mv.sub = accuracy ? `±${Math.round(accuracy)} m` : '';
          const m = await ensureMap(center);
          if (my !== viewToken) return;
          m.getSource('route').setData(EMPTY);
          m.getSource('you').setData({ type: 'FeatureCollection', features: [{ type: 'Feature', geometry: { type: 'Point', coordinates: center }, properties: {} }, ...(accuracy && accuracy < 400 ? [circlePoly(lat, lng, accuracy)] : [])] });
          m.jumpTo({ center, zoom: APP_ZOOM });
          setViewNote(''); updateCaption(m); refreshHexes(m);
          return;
        }
        if (!routes) { setViewNote('No runs to show.'); return; }
        const latest = await routes.latest();
        if (my !== viewToken) return;
        if (!latest) { setViewNote('Close a loop in the app and your claim appears here.'); return; }
        if (!latest.coords.length) { setViewNote('Your latest run has no saved route yet.'); return; }

        if (kind === 'run') {
          mv.title = latest.title || 'Latest run'; mv.sub = latest.sub || '';
          const m = await ensureMap(latest.center);
          if (my !== viewToken) return;
          m.getSource('you').setData(EMPTY);
          m.getSource('route').setData(routeFeatures([latest]));
          m.jumpTo({ center: latest.center, zoom: APP_ZOOM });
          setViewNote(''); updateCaption(m); refreshHexes(m);
          return;
        }

        // 'all': draw the newest run straight away, then fill in the rest as they arrive
        const m = await ensureMap(latest.center);
        if (my !== viewToken) return;
        m.getSource('you').setData(EMPTY);
        m.jumpTo({ center: latest.center, zoom: APP_ZOOM });
        const fallback = { center: latest.center, zoom: APP_ZOOM };
        let drawn = [latest], loading = true;
        const caption = () => {
          mv.title = 'All runs';
          mv.sub = [`${drawn.length} run${drawn.length === 1 ? '' : 's'}`, totalKm(drawn) ? `${totalKm(drawn).toFixed(1)} km` : '', loading ? 'loading…' : ''].filter(Boolean).join(' · ');
          updateCaption(m);
        };
        m.getSource('route').setData(routeFeatures(drawn));
        setViewNote(''); caption(); refreshHexes(m);
        await routes.all((list) => {
          if (my !== viewToken) return;
          const geo = list.filter((r) => r.coords.length > 1);
          if (!geo.length) return;
          drawn = geo; m.getSource('route').setData(routeFeatures(geo)); caption();
        }, () => my !== viewToken);
        if (my !== viewToken) return;
        loading = false; caption();
        fitAll(m, drawn, fallback);
      } catch (e) {
        if (my !== viewToken) return;
        const denied = e && e.code === 1;
        setViewNote(denied ? 'Location access was blocked. Allow it for this site in your browser settings to see where you are.'
          : kind === 'here' && e && e.code ? 'Couldn’t get your location. Try again outdoors or with Wi-Fi on.'
          : 'Couldn’t draw the interactive map here — your browser may have WebGL turned off.');
      }
    }
    Object.entries(segBtns).forEach(([k, b]) => b.addEventListener('click', () => showView(k)));

    return {
      el,
      show: showView,
      start: () => showView(startView),
      destroy: () => {
        dead = true; clearTimeout(hexTimer);
        if (map) { try { map.remove(); } catch { /* already gone */ } map = null; }
      },
    };
  };

  /* ═════════════════════════ Demo world ═════════════════════════
     A fake region around Ljubljana, behind a fake server. Same lattice maths as the database (flat-top hexes, Web-Mercator
     metres, radius 43.2 m) and the same function signatures, argument checks and reply shapes — so a wrong call fails
     here the way it would in production. Nothing is stored: reload, or press Reset, and it's all back.
     The world is generated, not listed: loops of rival land are scattered over the whole map by a hash of the coarse
     grid cell they sit in, so you can zoom out over a hundred kilometres and it just keeps going. */
  const ORIGIN = { lng: 14.5058, lat: 46.0511 };
  const mxm = (lng) => (lng * Math.PI / 180) * 6378137;
  const unx = (x) => ((x / 6378137) * 180) / Math.PI;
  const uny = (y) => ((2 * Math.atan(Math.exp(y / 6378137)) - Math.PI / 2) * 180) / Math.PI;
  const OX = mxm(ORIGIN.lng), OY = mercY(ORIGIN.lat);
  const hash = (a, b, c = 0) => {
    let x = Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263) ^ Math.imul(c | 0, 1274126177);
    x = Math.imul(x ^ (x >>> 13), 1274126177); x ^= x >>> 16;
    return (x >>> 0) / 4294967296;
  };
  const RIVALS = [
    { user: 'demo-r1', name: 'mia_runs', color: '#5B9FE8' }, { user: 'demo-r2', name: 'jan.k', color: '#C8572D' },
    { user: 'demo-r3', name: 'ana_z', color: '#B35BE8' }, { user: 'demo-r4', name: 'luka.t', color: '#E8825B' },
    { user: 'demo-r5', name: 'sara_v', color: '#5BE8A6' }, { user: 'demo-r6', name: 'matej_r', color: '#E85B8A' },
    { user: 'demo-r7', name: 'nina.h', color: '#8AE85B' }, { user: 'demo-r8', name: 'rok_s', color: '#5BC9E8' },
  ];
  const CLANS = [{ id: 'demo-g1', name: 'Night Owls', user: 'demo-r9' }, { id: 'demo-g2', name: 'Hex Hunters', user: 'demo-r10' }];
  const DEMO_ME = 'demo-me';
  // [dx, dy] metres from ORIGIN, radius, owner, title (mine only)
  const HOME = [
    { x: 0, y: 0, R: 380, own: 'm', pri: 5, title: 'Morning loop', ago: 0 },
    { x: 780, y: 120, R: 300, own: 'm', pri: 5, title: 'Riverside 5K', ago: 2 },
    { x: -720, y: -260, R: 330, own: 'm', pri: 5, title: 'Castle hill', ago: 4 },
    { x: 60, y: -820, R: 270, own: 'm', pri: 5, title: 'Park lap', ago: 7 },
    { x: 1500, y: -380, R: 420, own: 'o', who: 0, pri: 4, lowLevels: true },
    { x: -1550, y: 520, R: 380, own: 'o', who: 1, pri: 4, lowLevels: true },
    { x: 700, y: 1000, R: 340, own: 'o', who: 2, pri: 4, lowLevels: true },
    { x: -800, y: 1100, R: 400, own: 'c', who: 0, pri: 4 },
  ];
  const CELL = 1900, HOME_CLEAR = 3200;

  const makeDemo = (startCoins = 500) => {
    const edits = new Map();                                            // "col:row" -> { dead } | { level, max, bounty, mine }
    const state = { coins: startCoins };
    const procLoops = new Map();                                        // coarse cell -> loop | null
    const homeLoops = HOME.map((d, i) => ({ ...d, id: `home${i}`, cx: OX + d.x, cy: OY + d.y, seed: 100 + i, p1: hash(i, 1) * 6.28, p2: hash(i, 2) * 6.28, p3: hash(i, 3) * 6.28 }));

    const radiusAt = (L, th) => L.R * (1 + 0.16 * Math.sin(2 * th + L.p1) + 0.09 * Math.sin(3 * th + L.p2) + 0.05 * Math.sin(5 * th + L.p3));
    const ownerOf = (L) => {
      if (L.own === 'm') return { k: 'm', user: DEMO_ME, name: 'you', color: '#14b8a6' };
      if (L.own === 'c') { const c = CLANS[L.who % CLANS.length]; return { k: 'c', user: c.user, name: c.name, group: c.id, color: '#E8C23C' }; }
      const r = RIVALS[L.who % RIVALS.length]; return { k: 'o', user: r.user, name: r.name, color: r.color };
    };
    const procLoop = (gx, gy) => {
      const key = `${gx}:${gy}`;
      if (procLoops.has(key)) return procLoops.get(key);
      let L = null;
      const cx = (gx + 0.2 + 0.6 * hash(gx, gy, 1)) * CELL, cy = (gy + 0.2 + 0.6 * hash(gx, gy, 2)) * CELL;
      if (hash(gx, gy, 3) < 0.11 && Math.hypot(cx - OX, cy - OY) > HOME_CLEAR) {
        const clan = hash(gx, gy, 4) < 0.06;
        L = { id: `p${key}`, cx, cy, R: 160 + hash(gx, gy, 5) * 330, own: clan ? 'c' : 'o', who: Math.floor(hash(gx, gy, 6) * 16), pri: hash(gx, gy, 7),
          seed: gx * 977 + gy, p1: hash(gx, gy, 8) * 6.28, p2: hash(gx, gy, 9) * 6.28, p3: hash(gx, gy, 10) * 6.28 };
      }
      procLoops.set(key, L);
      return L;
    };
    const loopsIn = (minX, maxX, minY, maxY) => {
      const out = homeLoops.filter((L) => L.cx + L.R * 1.4 >= minX && L.cx - L.R * 1.4 <= maxX && L.cy + L.R * 1.4 >= minY && L.cy - L.R * 1.4 <= maxY);
      for (let gx = Math.floor(minX / CELL) - 1; gx <= Math.floor(maxX / CELL) + 1; gx++) {
        for (let gy = Math.floor(minY / CELL) - 1; gy <= Math.floor(maxY / CELL) + 1; gy++) { const L = procLoop(gx, gy); if (L) out.push(L); }
      }
      return out;
    };
    /** every hex inside a loop, with the state it starts in — computed once, then reused */
    const cellsOf = (L) => {
      if (L.cells) return L.cells;
      const rmax = L.R * 1.4, out = [], mine = L.own === 'm', soft = !!L.lowLevels;
      for (let col = Math.floor((L.cx - rmax) / (1.5 * HEX_S)) - 1; col <= Math.ceil((L.cx + rmax) / (1.5 * HEX_S)) + 1; col++) {
        const x = 1.5 * HEX_S * col;
        for (let row = Math.floor((L.cy - rmax) / (HEX_S * SQ3) - col / 2) - 1; row <= Math.ceil((L.cy + rmax) / (HEX_S * SQ3) - col / 2) + 1; row++) {
          const y = HEX_S * SQ3 * (row + col / 2), dx = x - L.cx, dy = y - L.cy;
          if (Math.hypot(dx, dy) > radiusAt(L, Math.atan2(dy, dx))) continue;
          const a = hash(col, row, L.seed), b = hash(col, row, L.seed + 1), c = hash(col, row, L.seed + 2), d = hash(col, row, L.seed + 3);
          const level = mine ? 2 + Math.floor(a * 3) : soft ? 1 + Math.floor(a * 2) : 1 + Math.floor(a * 4);
          out.push({ col, row, x, y, level, max: Math.min(MAX_LEVEL, Math.max(level, mine ? 3 + Math.floor(b * 3) : 2 + Math.floor(b * 3))),
            bounty: !mine && (soft ? c < 0.22 : c < 0.06) ? BOUNTY_STEP * (1 + Math.floor(d * 5)) : 0, mine: 0 });
        }
      }
      return (L.cells = out);
    };
    const ring = (col, row) => {
      const cx = 1.5 * HEX_S * col, cy = HEX_S * SQ3 * (row + col / 2);
      return Array.from({ length: 7 }, (_, i) => { const a = (Math.PI / 3) * (i % 6); return [unx(cx + HEX_S * Math.cos(a)), uny(cy + HEX_S * Math.sin(a))]; });
    };
    const keyOf = (c, r) => `${c}:${r}`;
    /** the hex at (col,row) as it stands now, or null if it's neutral */
    const lookup = (col, row) => {
      const x = 1.5 * HEX_S * col, y = HEX_S * SQ3 * (row + col / 2);
      let best = null;
      for (const L of loopsIn(x, x, y, y)) { const c = cellsOf(L).find((q) => q.col === col && q.row === row); if (c && (!best || L.pri > best.L.pri)) best = { L, c }; }
      return resolve(best, col, row);
    };
    const resolve = (best, col, row) => {
      if (!best) return null;
      const e = edits.get(keyOf(col, row));
      if (e && e.dead) return null;
      return { owner: ownerOf(best.L), cell: best.c, level: e && e.level != null ? e.level : best.c.level, max: e && e.max != null ? e.max : best.c.max,
        bounty: e && e.bounty != null ? e.bounty : best.c.bounty, mine: e && e.mine != null ? e.mine : best.c.mine };
    };
    const edit = (col, row, patch) => edits.set(keyOf(col, row), { ...(edits.get(keyOf(col, row)) || {}), ...patch });

    const rowsIn = (a) => {
      const minX = mxm(a.min_lng), maxX = mxm(a.max_lng), minY = mercY(a.min_lat), maxY = mercY(a.max_lat), best = new Map();
      for (const L of loopsIn(minX, maxX, minY, maxY)) {
        for (const c of cellsOf(L)) {
          if (c.x < minX || c.x > maxX || c.y < minY || c.y > maxY) continue;
          const k = keyOf(c.col, c.row), cur = best.get(k);
          if (!cur || L.pri > cur.L.pri) best.set(k, { L, c });
        }
      }
      const rows = [];
      best.forEach(({ L, c }) => {
        const s = resolve({ L, c }, c.col, c.row);
        if (!s) return;
        const o = s.owner;
        rows.push({
          hex_col: c.col, hex_row: c.row, user_id: o.user, username: o.k === 'c' ? null : o.name, trail_color: o.color,
          level: s.level, max_level: s.max, bounty_total: s.bounty, my_bounty: s.mine,
          owner_group_id: o.group || null, group_name: o.group ? o.name : null, group_color: o.group ? o.color : null,
          geojson: c.geo || (c.geo = JSON.stringify({ type: 'Polygon', coordinates: [ring(c.col, c.row)] })),
        });
      });
      rows.sort((p, q) => p.hex_col - q.hex_col || p.hex_row - q.hex_row);
      return rows.slice(0, HEX_CAP);                                    // the API's row cap, like production
    };

    const ok = (data) => ({ data, error: null });
    const fail = (reason, extra = {}) => ok({ success: false, reason, ...extra });
    const noFn = (name, a) => ({ data: null, error: { code: 'PGRST202', message: `Could not find the function public.${name}(${Object.keys(a).sort().join(', ')}) in the schema cache` } });
    const client = {
      rpc: async (name, a = {}) => {
        await sleep(70);
        if (name === 'get_hexes_in_bounds') return ok(rowsIn(a));
        if (name === 'place_bounty') {
          if (!Array.isArray(a.p_hexes) || !Number.isInteger(a.p_total_amount)) return noFn(name, a);
          if (a.p_hexes.length < 1 || a.p_hexes.length > 50) return fail('invalid_hex_count');
          if (a.p_total_amount < a.p_hexes.length) return fail('amount_too_small');
          const cells = a.p_hexes.map((x) => ({ x, s: lookup(x.col, x.row) }));
          if (cells.some(({ s }) => !s || s.owner.k === 'm')) return fail('invalid_target');
          if (a.p_total_amount > state.coins) return fail('insufficient_coins', { coins: state.coins, cost: a.p_total_amount });
          const per = Math.floor(a.p_total_amount / a.p_hexes.length);
          state.coins -= a.p_total_amount;
          cells.forEach(({ x, s }) => edit(x.col, x.row, { bounty: s.bounty + per, mine: s.mine + per }));
          return ok({ success: true, cost: a.p_total_amount, coins: state.coins });
        }
        if (name === 'cancel_my_bounty') {
          if (!Number.isInteger(a.p_hex_col) || !Number.isInteger(a.p_hex_row)) return noFn(name, a);
          const s = lookup(a.p_hex_col, a.p_hex_row);
          if (!s || s.mine <= 0) return fail('no_bounty');
          state.coins += s.mine; edit(a.p_hex_col, a.p_hex_row, { bounty: s.bounty - s.mine, mine: 0 });
          return ok({ success: true, refunded: s.mine });
        }
        if (name === 'fortify_hex') {
          if (!Number.isInteger(a.p_hex_col) || !Number.isInteger(a.p_hex_row)) return noFn(name, a);
          const s = lookup(a.p_hex_col, a.p_hex_row);
          if (!s) return fail('not_claimed');
          if (s.owner.k !== 'm') return fail('not_owner');
          if (s.max >= MAX_LEVEL) return fail('max_level');
          const cost = FORTIFY_COST[s.max + 1];
          if (state.coins < cost) return fail('insufficient_coins', { coins: state.coins, cost });
          state.coins -= cost; edit(a.p_hex_col, a.p_hex_row, { max: s.max + 1, level: s.max + 1 });
          return ok({ success: true, cost, coins: state.coins });
        }
        return { data: null, error: { code: 'PGRST202', message: `demo: ${name} is not available in the demo` } };
      },
    };

    /* my runs: the outlines of my home loops, so "All runs" shows exactly the land they took */
    const routeOf = (L) => {
      const coords = Array.from({ length: 97 }, (_, i) => {
        const th = (i / 96) * 2 * Math.PI, r = radiusAt(L, th) * (1 + 0.012 * Math.sin(th * 11 + L.seed));
        return [unx(L.cx + Math.cos(th) * r), uny(L.cy + Math.sin(th) * r)];
      });
      const km = (2 * Math.PI * L.R * 1.02 * Math.cos((ORIGIN.lat * Math.PI) / 180)) / 1000;   // Mercator metres overstate the ground by 1/cos(lat)
      const d = new Date(); d.setDate(d.getDate() - L.ago);
      return { title: L.title, km, coords, center: [unx(L.cx), uny(L.cy)],
        sub: `${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} · ${km.toFixed(2)} km` };
    };
    const myRoutes = homeLoops.filter((L) => L.own === 'm').map(routeOf);
    const routes = {
      latest: async () => myRoutes[0],
      all: async (onBatch) => { await sleep(250); onBatch(myRoutes.slice(0, 2)); await sleep(350); onBatch(myRoutes); },
    };

    return {
      client, routes, center: [ORIGIN.lng, ORIGIN.lat], profile: { id: DEMO_ME, active_group_id: null },
      get coins() { return state.coins; },
      // not an RPC: simulates a run through the hex. -1 level; at level 1 it goes neutral and (if it wasn't yours) the bounty pays out to you
      strike: (col, row) => {
        const s = lookup(col, row);
        if (!s) return { event: 'none' };
        const wasMine = s.owner.k === 'm';
        if (s.level > 1) { edit(col, row, { level: s.level - 1 }); return { event: 'hit', level: s.level - 1 }; }
        const paid = wasMine ? 0 : s.bounty;
        edit(col, row, { dead: true });
        if (paid) state.coins += paid;
        return { event: wasMine ? 'lost' : 'cleared', paid };
      },
    };
  };

  /* ───────────── The public demo on the landing page ───────────── */
  const initDemo = () => {
    const mount = document.getElementById('demoMap');
    if (!mount) return;
    let card = null;
    const build = () => {
      if (card) card.destroy();
      const demo = makeDemo(500);
      card = createCard({
        client: demo.client, profile: demo.profile, demo, routes: demo.routes, views: ['all', 'run'], startView: 'all',
        wallet: { get: () => demo.coins, refresh: async () => {} },
      });
      mount.replaceChildren(card.el);
      card.start();
    };
    const reset = document.getElementById('demoReset');
    if (reset) reset.addEventListener('click', build);
    // the map library and tiles are heavy — only fetch them once the section is about to be seen
    if ('IntersectionObserver' in window) {
      const io = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting)) { io.disconnect(); build(); } }, { rootMargin: '500px 0px' });
      io.observe(mount);
    } else build();
  };

  window.ZoneRunsMap = { createCard, makeDemo, rpcResult, constants: { BOUNTY_STEP, MAX_LEVEL, FORTIFY_COST, APP_ZOOM, MIN_Z, MAX_Z } };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initDemo); else initDemo();
})();
