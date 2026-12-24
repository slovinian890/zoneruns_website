/* The full-screen map: who owns what, what you can do with a tile, loops, bounties and time. */
import { count, t } from './i18n.js';
import { clamp, fmtDate, h, icon, isTouch, nf, num, store as saved } from './util.js';
import { FORTIFY_COST, friendly, MAX_BOUNTY_TILES, MAX_LEVEL } from './data.js';
import { avatar, btn, busy, note, toast, toggle } from './ui.js';
import { createMap } from './map.js';
import { boundsOf, boundsOfLine, center, keyOf, outlines, tileAt } from './tiles.js';
import { createPlanner } from './planner.js';
import { attackRow } from './home.js';

const HEAT = ['#2b6f73', '#1c9c8f', '#5eead4', '#fff3b0'];

export const page = async (ctx, [mode, arg]) => {
  const { d } = ctx, home = await d.findHome(), box = h('div', { class: 'mapfull__map' }), side = h('aside', { class: 'panel panel--side' }), show = h('aside', { class: 'panel panel--show' }), state = h('p', { class: 'mapfull__state', role: 'status' }), foot = h('div', { class: 'mapfull__foot' });
  const root = h('div', { class: 'mapfull' }, box, show, side, state, foot);
  const wide = window.innerWidth > 900;

  createMap(box, { zoom: 14, creditAt: 'bottom-left' }).then((m) => { ctx.cleanup(m.destroy); if (ctx.alive()) start(m); }).catch((e) => { state.textContent = /WebGL/i.test(String(e && e.message)) ? t('This browser can’t draw the map.') : friendly(e); });
  side.append(note(t('Loading the map…')));

  const start = (m) => {
    const { map } = m, layers = { mine: true, rivals: true, clans: true, runs: false, hot: false, heat: false, time: false, ...saved.get('layers', {}), time: false };
    let tiles = new Map(), loaded = null, turn = 0, picked = null, planner = null, basket = null, timer = null;
    map.addControl(new m.lib.NavigationControl({ showCompass: false }), 'bottom-right');
    if (home) m.fitTiles(home.patch, { padding: wide ? { top: 60, bottom: 60, left: 300, right: 420 } : { top: 60, bottom: Math.round(window.innerHeight * 0.36), left: 24, right: 24 }, maxZoom: 15.4 });

    /* ── tiles ── */
    const visible = (q) => (q.kind === 'mine' ? layers.mine : q.kind === 'clan' ? layers.clans : layers.rivals);
    const paint = () => { m.setTiles([...tiles.values()], visible); m.setPills(8); };
    const load = async (force = false) => {
      m.setGrid();
      const view = m.viewBounds(), inside = loaded && loaded[0][0] <= view[0][0] && loaded[0][1] <= view[0][1] && loaded[1][0] >= view[1][0] && loaded[1][1] >= view[1][1];
      if (inside && !force) return;
      if (map.getZoom() < 10.5) { state.textContent = t('Zoom in to see tiles.'); return; }
      const mine = turn += 1, area = m.viewBounds(0.25); state.textContent = t('Loading tiles…');
      try {
        const got = await d.tilesIn(area, { isStale: () => mine !== turn || !ctx.alive() }); if (!got || mine !== turn || !ctx.alive()) return;
        loaded = area; tiles = new Map(got.tiles.map((q) => [keyOf(q.c, q.r), q])); paint();
        state.textContent = got.partial ? t('Too many tiles for one view. Zoom in to see them all.') : '';
      } catch (e) { if (mine === turn) state.textContent = friendly(e); }
    };
    let pause = null; map.on('moveend', () => { clearTimeout(pause); pause = setTimeout(() => { if (ctx.alive()) { load(); if (layers.hot) hot(true); } }, 250); });

    /* ── the Show panel ── */
    const runs = async (on) => {
      if (!on) { m.set('route', []); return; }
      const ids = d.S.runs.slice(0, 150).map((r) => r.id), cards = await d.runCards(ids); if (!ctx.alive() || !layers.runs) return;
      m.set('route', [...cards.values()].filter((c) => c && c.route).map((c) => m.line(c.route, { width: 2, opacity: 0.55 })));
    };
    const heatCells = (list, id) => { const max = Math.max(1, ...list.map((x) => x[2])); return HEAT.flatMap((col, i) => m.cells(list.filter((x) => Math.min(3, Math.floor((Math.log(x[2] + 1) / Math.log(max + 1)) * 3.999)) === i), id === 'hot' ? ['#5c2a20', '#a8412a', '#f0603a', '#ffd08a'][i] : col, 0.72)); };
    const heat = async (on) => { const list = on ? await d.runHeat() : []; if (ctx.alive()) m.set('heat', on && layers.heat ? heatCells(list, 'mine') : []); };
    const hot = async (on) => { const list = on ? await d.hotZones(m.viewBounds()) : []; if (ctx.alive()) m.set('heat', on && layers.hot ? heatCells(list.map((x) => [x.hex_col, x.hex_row, num(x.flip_count)]), 'hot') : []); };
    const later = { runs, heat, hot, time: (on) => time(on) };
    const flip = (key) => async (on, input) => {
      layers[key] = on;
      if (on && key === 'heat') layers.hot = false; if (on && key === 'hot') layers.heat = false;
      saved.set('layers', { ...layers, time: false });
      try { if (later[key]) await later[key](on); else paint(); } catch (e) { layers[key] = false; input.checked = false; toast(friendly(e), 'bad'); }
      if (key === 'heat' || key === 'hot') drawShow();
    };
    const drawShow = () => {
      const row = (key, label, color, o = {}) => toggle(label, layers[key], flip(key), { color, ...o }), premium = !!d.S.profile.is_premium;
      show.replaceChildren(h('details', { open: wide }, h('summary', { text: t('Show') }), row('mine', t('Your tiles'), d.myColor()), row('rivals', t('Rivals'), '#E2673A'), row('clans', t('Clans'), d.S.group ? d.clanColor(d.S.group.color) : '#E8C23C'), row('runs', t('Your runs'), '#ffffff'),
        row('heat', t('Where you run most'), '#5eead4'), row('hot', t('Hot zones'), '#FF5A43', { locked: !premium }), row('time', t('Your land over time'), '#9aa0a6')));
    };
    drawShow();
    if (layers.runs) runs(true).catch(() => {}); if (layers.heat) heat(true).catch(() => {}); if (layers.hot && d.S.profile.is_premium) hot(true).catch(() => {});

    /* ── over time ── */
    const time = async (on) => {
      clearInterval(timer); foot.replaceChildren(); m.set('claim', []);
      if (!on) { paint(); return; }
      const claims = (await d.myClaims()).filter((c) => (c.tiles || []).length); if (!ctx.alive() || !layers.time) return;
      if (!claims.length) { foot.append(h('div', { class: 'player' }, note(t('No saved claims yet.')))); return; }
      m.setTiles([]); m.setPills(0);
      const range = h('input', { type: 'range', min: 1, max: claims.length, value: claims.length, 'aria-label': t('Your land over time') }), label = h('b', {}), sum = h('span', { class: 'note' });
      const draw = () => { const n = +range.value, held = new Map(); claims.slice(0, n).forEach((c) => c.tiles.forEach((q) => held.set(keyOf(q[0], q[1]), q))); m.set('claim', m.cells([...held.values()], d.myColor())); label.textContent = fmtDate(new Date(claims[n - 1].created_at), { day: 'numeric', month: 'short', year: 'numeric' }); sum.textContent = t('{tiles} taken so far', { tiles: count(held.size, 'tile') }); range.style.setProperty('--p', `${((n - 1) / Math.max(1, claims.length - 1)) * 100}%`); };
      const play = h('button', { type: 'button', class: 'player__go', 'aria-label': t('Play'), onclick: () => { clearInterval(timer); if (play.classList.toggle('is-on')) { if (+range.value >= claims.length) range.value = 1; timer = setInterval(() => { if (+range.value >= claims.length) { clearInterval(timer); play.classList.remove('is-on'); return; } range.value = +range.value + 1; draw(); }, clamp(6000 / claims.length, 60, 500)); } } }, icon('play'), icon('pause'));
      range.addEventListener('input', draw);
      foot.append(h('div', { class: 'player player--time' }, play, label, range, sum), h('p', { class: 'player__note', text: t('Shows every tile you took. Tiles you lost since then aren’t subtracted.') })); draw();
    };
    ctx.cleanup(() => clearInterval(timer));

    /* ── one tile ── */
    const choose = (q) => { picked = q; m.set('pick', q ? m.cells([[q.c, q.r]], '#ffffff') : []); };
    const idle = () => {
      choose(null);
      side.replaceChildren(h('h2', { text: t('Your land') }), h('p', { class: 'note', text: isTouch() ? t('Tap a tile to see who holds it, how strong it is and what you can do with it.') : t('Click a tile to see who holds it, how strong it is and what you can do with it.') }),
        h('div', { class: 'stack' }, btn(t('Plan a loop'), { ico: 'route', cls: 'b--wide', onclick: () => plan() }), btn(t('Place bounties'), { kind: 'line', ico: 'target', cls: 'b--wide', onclick: () => bounties() }), home ? btn(t('Back to your land'), { kind: 'line', ico: 'pin', cls: 'b--wide', onclick: () => m.fitTiles(home.patch, { padding: wide ? { top: 60, bottom: 60, left: 300, right: 420 } : 30, maxZoom: 15.4, animate: true }) }) : null));
    };
    const again = async (c, r) => { await load(true); const q = tiles.get(keyOf(c, r)); if (q) tile(q); else idle(); };
    const tile = (q) => {
      choose(q);
      const head = h('header', { class: 'panel__head' }, h('h2', { text: !q.key ? t('Free tile') : q.kind === 'mine' ? t('Your tile') : q.kind === 'clan' ? q.name : t('{name}’s tile', { name: q.name }) }), h('button', { type: 'button', class: 'x', 'aria-label': t('Close'), onclick: idle }, icon('x')));
      if (!q.key) { side.replaceChildren(head, note(t('Nobody owns this tile yet. Run through it, or close a loop around it.')), btn(t('Plan a loop'), { ico: 'route', cls: 'b--wide', onclick: () => plan() })); return; }
      const levels = h('div', { class: 'levels', style: { '--c': q.color }, 'aria-hidden': 'true' }, Array.from({ length: MAX_LEVEL }, (_, i) => h('i', { class: i < q.lv ? 'is-on' : i < q.ml ? 'is-cap' : null })));
      const kids = [head, levels, h('p', { class: 'note' }, t('Level {n} of {max}.', { n: q.lv, max: q.ml }), ' ', q.lv > 1 ? t('It takes {runs} to free it.', { runs: count(q.lv, 'run') }) : t('One rival run frees it.')), q.bounty > 0 ? h('p', { class: 'bountyline' }, icon('coin'), t('{coins} for whoever takes it', { coins: count(q.bounty, 'coin') })) : null];
      if (q.friendly) {
        const cost = FORTIFY_COST[q.ml + 1], short = cost - d.coins();
        if (cost) { const go = btn(t('Strengthen to level {n} for {coins}', { n: q.ml + 1, coins: count(cost, 'coin') }), { ico: 'shield', cls: 'b--wide', disabled: short > 0, onclick: () => busy(go, async () => { await d.fortify(q); toast(t('This tile is level {n} now.', { n: q.ml + 1 })); await again(q.c, q.r); }) }); kids.push(go, short > 0 ? note(t('{coins} short.', { coins: count(short, 'coin') })) : null); } else kids.push(note(t('This tile is as strong as it gets.')));
      } else {
        kids.push(btn(t('Put a bounty on it'), { ico: 'target', cls: 'b--wide', onclick: () => bounties(q) }));
        if (q.kind === 'rival') kids.push(btn(t('See {name}’s profile', { name: q.name }), { kind: 'line', cls: 'b--wide', href: `#/u/${q.user}` }));
      }
      if (q.myBounty > 0) { const back = btn(t('Take back your {coins}', { coins: count(q.myBounty, 'coin') }), { kind: 'line', ico: 'undo', cls: 'b--wide', onclick: () => busy(back, async () => { const n = await d.cancelBounty(q); toast(t('{coins} are back.', { coins: count(n || q.myBounty, 'coin') })); await again(q.c, q.r); }) }); kids.push(back); }
      side.replaceChildren(...kids.filter(Boolean));
    };

    /* ── bounties on many tiles ── */
    const leave = () => { if (planner) { planner.destroy(); planner = null; } if (basket) { basket = null; map.dragPan.enable(); box.classList.remove('is-paint'); } m.set('pick', []); if (layers.runs) runs(true).catch(() => {}); };
    const bounties = (first) => {
      leave(); basket = new Map(); let paintMode = wide, amount = null;
      const list = h('b', {}), field = h('input', { class: 'inp', type: 'number', inputmode: 'numeric', min: 1, step: 1, 'aria-label': t('Coins in total') }), say = note(''), go = btn(t('Place the bounty'), { ico: 'target', cls: 'b--wide', disabled: true });
      const each = () => Math.floor(amount / Math.max(1, basket.size)), cost = () => each() * basket.size;
      const draw = () => {
        m.set('pick', m.cells([...basket.values()].map((q) => [q.c, q.r]), '#ffffff')); list.textContent = t('{n} of {max} tiles', { n: basket.size, max: MAX_BOUNTY_TILES }); amount = Math.max(0, Math.floor(num(field.value)));
        const ok = basket.size > 0 && each() >= 1 && cost() <= d.coins(); go.disabled = !ok; go.lastChild.textContent = ok ? t('Place {coins}', { coins: count(cost(), 'coin') }) : t('Place the bounty');
        say.textContent = !basket.size ? t('Pick rivals’ tiles on the map.') : cost() > d.coins() || amount > d.coins() ? t('You have {coins}.', { coins: count(d.coins(), 'coin') }) : each() < 1 ? t('Put at least one coin on every tile.') : t('{each} on every tile. Whoever takes one gets them.', { each: count(each(), 'coin') });
      };
      basket.add = (q) => { const k = keyOf(q.c, q.r); if (!q.key || q.friendly) return false; if (basket.size >= MAX_BOUNTY_TILES && !basket.has(k)) return null; basket.set(k, q); return true; };
      basket.draw = draw; basket.painting = () => paintMode;
      const setMode = (v) => { paintMode = v; map.dragPan[v ? 'disable' : 'enable'](); box.classList.toggle('is-paint', v); };
      if (first) { basket.add(first); } field.value = 50; field.addEventListener('input', draw);
      go.addEventListener('click', () => busy(go, async () => { const n = basket.size, sum = cost(); await d.placeBounty([...basket.values()], sum); toast(t('{coins} on {tiles}.', { coins: count(sum, 'coin'), tiles: count(n, 'tile') })); leave(); idle(); await load(true); }).then(() => { if (basket) draw(); }));
      side.replaceChildren(h('header', { class: 'panel__head' }, h('h2', { text: t('Place bounties') }), h('button', { type: 'button', class: 'x', 'aria-label': t('Close'), onclick: () => { leave(); idle(); } }, icon('x'))),
        note(wide ? t('Drag over rivals’ tiles to pick them. Click one again to drop it.') : t('Tap rivals’ tiles to pick them. Tap one again to drop it.')),
        wide ? toggle(t('Drag picks tiles'), paintMode, setMode) : null, h('p', { class: 'row row--split' }, list, h('button', { type: 'button', class: 'link', text: t('Clear'), onclick: () => { basket.clear(); draw(); } })),
        h('label', { class: 'fieldrow' }, h('span', { text: t('Coins in total') }), field), say, go);
      setMode(paintMode); draw();
    };
    let brushing = false, moved = false;
    const under = (e) => { const [c, r] = tileAt(e.lngLat.lng, e.lngLat.lat); return tiles.get(keyOf(c, r)) || { c, r }; };
    map.on('mousedown', () => { if (basket && basket.painting()) { brushing = true; moved = false; } });
    map.on('mousemove', (e) => { if (!brushing || !basket) return; const got = basket.add(under(e)); moved = true; if (got) basket.draw(); });
    const drop = () => { brushing = false; }; window.addEventListener('mouseup', drop); ctx.cleanup(() => window.removeEventListener('mouseup', drop));
    map.on('click', (e) => {
      if (planner) { planner.click(e.lngLat); return; }
      const q = under(e);
      if (basket) { if (moved) { moved = false; return; } const k = keyOf(q.c, q.r); if (basket.has(k)) basket.delete(k); else { const got = basket.add(q); if (got === false) toast(q.key ? t('That tile is on your side.') : t('Nobody owns this tile yet.'), 'bad'); else if (got === null) toast(t('{max} tiles is the most for one bounty.', { max: MAX_BOUNTY_TILES }), 'bad'); } basket.draw(); return; }
      tile(q);
    });

    /* ── loops and attacks ── */
    const plan = (need) => { leave(); choose(null); m.set('route', []); planner = createPlanner({ d, m, box: side, ctx, home: home || { patch: [tileAt(map.getCenter().lng, map.getCenter().lat)] }, onclose: () => { leave(); idle(); } }); if (need && home) planner.suggest(need); };
    const attacks = async () => {
      leave(); const list = d.S.attacks.slice(0, 12);
      const look = async (a, button) => {
        side.querySelectorAll('.pickrow').forEach((b) => b.classList.toggle('is-on', b === button));
        const c = (await d.runCards([a.run_id])).get(a.run_id); if (!ctx.alive()) return;
        if (!c || (!c.route && !c.tiles.length)) { toast(t('This run isn’t shared, so its route stays hidden.'), 'bad'); return; }
        m.set('route', c.route ? [m.line(c.route)] : []); m.set('claim', m.cells(c.tiles, 'rgba(255, 255, 255, 0.2)')); m.set('pick', outlines(c.tiles.map(([x, y]) => ({ c: x, r: y, key: 'run', color: '#ffffff' }))));
        m.fit(c.tiles.length ? boundsOf(c.tiles) : boundsOfLine(c.route), { padding: wide ? { top: 80, bottom: 80, left: 300, right: 420 } : { top: 60, bottom: side.offsetHeight + 24, left: 24, right: 24 }, maxZoom: 15.8, animate: true });
      };
      await d.loadPeople(list.map((a) => a.attacker_id));
      const rows = list.map((a) => { const x = attackRow(d, a), b = h('button', { type: 'button', class: 'pickrow', disabled: !a.run_id, onclick: () => busy(b, () => look(a, b)) }, avatar(x.person), h('span', {}, h('b', { text: x.title }), h('span', { class: 'note', text: `${fmtDate(x.at)}, ${x.sub}` }))); return b; });
      side.replaceChildren(h('header', { class: 'panel__head' }, h('h2', { text: t('Attacks on your land') }), h('button', { type: 'button', class: 'x', 'aria-label': t('Close'), onclick: () => { leave(); idle(); } }, icon('x'))), ...(rows.length ? [h('div', { class: 'picklist' }, rows), note(t('The white line is the attacker’s run. Its first and last 200 m stay hidden.'))] : [note(t('Quiet. Nobody touched your tiles.'))]));
      const first = list.findIndex((a) => a.run_id); if (first >= 0) look(list[first], rows[first]).catch(() => {});
    };

    load(true);
    if (mode === 'plan') plan(clamp(num(arg), 0, 1500)); else if (mode === 'attacks') attacks().catch((e) => toast(friendly(e), 'bad')); else if (mode === 'at' && arg) { const [c, r] = arg.split(',').map(Number); map.jumpTo({ center: center(c, r), zoom: 16 }); idle(); } else if (mode === 'bounty') bounties(); else idle();
    root.dataset.tiles = nf(d.myTiles());
  };
  return root;
};
