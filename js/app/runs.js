/* Runs: the list, one run, and a month in review. */
import { count, t } from './i18n.js';
import { clamp, dayKey, download, fileName, fmtDate, fmtKm, fmtTime, gpx, h, icon, nf, num, reduceMotion, safeImg, today } from './util.js';
import { avatar, btn, busy, card, closes, isLoop, medal, note, pageHead, runCard, runTitle, runWhen, sprite, tabs, toast } from './ui.js';
import { createMap, placeNear } from './map.js';
import { boundsOfLine, boundsOf, distance, keyOf, tileAt, tilesInLoop } from './tiles.js';
import { runPicture, monthPicture } from './pictures.js';

/* ───────── All runs ───────── */
export const page = async (ctx) => {
  const { d } = ctx, grid = h('div', { class: 'rcs' }), more = btn(t('Show more'), { kind: 'line', onclick: () => busy(more, () => show()) });
  let order = 'new', shown = 0, list = d.S.runs.filter((r) => !r.duplicate_of);
  const sorted = () => (order === 'long' ? [...list].sort((a, b) => b.km - a.km) : list);
  const show = async () => {
    if (shown + 12 > list.length && list.length < d.S.runCount) { const all = (await d.allRuns()).filter((r) => !r.duplicate_of); if (!ctx.alive()) return; if (all.length > list.length) list = all; }
    const part = sorted().slice(shown, shown + 12), cards = await d.runCards(part.map((r) => r.id)).catch(() => new Map()); if (!ctx.alive()) return;
    grid.append(...part.map((r) => runCard(r, cards.get(r.id), { color: d.myColor(), photos: ctx.photos, href: `#/runs/${r.id}` }))); shown += part.length; more.hidden = shown >= list.length && list.length >= d.S.runCount - 5;
  };
  const again = async (v) => { order = v; shown = 0; if (v === 'long' && list.length < d.S.runCount) list = (await d.allRuns()).filter((r) => !r.duplicate_of); grid.replaceChildren(); await show(); };
  await show().catch(() => {});
  const km = num(d.S.stats.total_distance_km), month = dayKey(today()).slice(0, 7);
  return h('div', { class: 'wrap page' }, pageHead(t('Runs'), [count(d.S.runCount || list.length, 'run'), km >= 0.05 ? `${fmtKm(km)} km` : ''].filter(Boolean).join(', '), ...(list.length ? [btn(t('{month} in review', { month: fmtDate(today(), { month: 'long' }) }), { kind: 'line', small: true, ico: 'calendar', href: `#/month/${month}` }), tabs([['new', t('Newest')], ['long', t('Longest')]], order, (v) => again(v).catch(() => {}), t('Order'))] : [])),
    list.length ? [grid, h('p', { class: 'center' }, more)] : card(null, note(t('No runs yet. Your first one shows up here right after you save it in the app.'))));
};

/* ───────── One run ───────── */
/** Seconds for every full kilometre, from the times saved with the GPS points. */
const splits = (pts) => {
  if (pts.length < 10 || !pts[0].time || !pts[pts.length - 1].time) return [];
  const out = []; let gone = 0, mark = pts[0].time;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], step = distance([a.lng, a.lat], [b.lng, b.lat]); if (!a.time || !b.time) continue;
    while (gone + step >= (out.length + 1) * 1000 && step > 0) { const k = ((out.length + 1) * 1000 - gone) / step, at = a.time + (b.time - a.time) * k; out.push((at - mark) / 1000); mark = at; }
    gone += step;
  }
  return out.filter((v) => v > 0);
};
const paceBars = (list) => {
  const fast = Math.min(...list), slow = Math.max(...list), best = list.indexOf(fast);
  return h('section', { class: 'splits' }, h('h2', { text: t('Pace per km') }), h('ol', {}, list.map((v, i) => h('li', { class: i === best ? 'is-best' : null }, h('span', { text: i + 1 }), h('i', { style: { '--w': `${slow === fast ? 100 : 100 - ((v - fast) / (slow - fast)) * 48}%` } }), h('b', { text: fmtTime(v) })))),
    note(t('Longer bar means faster. Kilometre {n} was the fastest.', { n: best + 1 })));
};
export const runPage = async (ctx, [id]) => {
  const { d } = ctx, [run, cards] = await Promise.all([d.run(id), d.runCards([id]).catch(() => new Map())]);
  if (!run) return h('div', { class: 'wrap page' }, pageHead(t('Run not found'), t('It was deleted, or its runner hasn’t shared it.')), btn(t('All runs'), { kind: 'line', href: '#/runs' }));
  const c = cards.get(id), mine = run.user_id === d.uid, pts = run.points.length > 1 && mine ? run.points : ((c && c.route) || []).map(([lng, lat]) => ({ lng, lat })), line = pts.map((p) => [p.lng, p.lat]), tiles = (c && c.tiles) || [], captured = c ? c.captured : 0, weak = c ? c.weakened : 0, closed = mine ? closes(line) : isLoop(c);
  const before = new Set(); if (mine && run.claim) (await d.myClaims().catch(() => [])).filter((x) => x.created_at < run.claim.created_at).forEach((x) => (x.tiles || []).forEach((q) => before.add(keyOf(q[0], q[1]))));
  const have = new Set(tiles.map((q) => keyOf(q[0], q[1]))), hit = mine && closed && weak > 0 ? tilesInLoop(line).filter((q) => !have.has(keyOf(q[0], q[1]))) : [];
  const from = ((run.claim && run.claim.stolen_from) || []).map((x) => x.user_id).filter(Boolean), people = await d.loadPeople(from), rival = new Set(from).size === 1 ? people.get(from[0]) : null, rivalColor = rival ? d.colorOf(rival.id, rival.trail_color) : '#8F7CF0';
  const info = { ...run, closed }, title = h('h1', { text: runTitle(info) }), repaired = closed ? Math.max(0, tiles.length - captured) : 0, color = mine ? d.myColor() : run.by.color;
  const box = h('div', { class: 'runpage__map' }), stage = h('div', { class: 'runpage__left' }, box), parts = splits(run.points);
  const fact = (v, l) => h('div', {}, h('b', { text: v }), h('span', { class: 'note', text: l })), row = (col, label, n) => h('li', {}, h('i', { class: 'dot', style: { '--c': col } }), h('span', { text: label }), h('b', { text: nf(n) }));
  let map = null;
  const share = btn(t('Share as picture'), { ico: 'share', onclick: () => busy(share, async () => { if ((await runPicture(d, run, title.textContent, { captured }, map ? map.map.getCanvas() : null)) === 'saved') toast(t('Saved to your downloads.')); }) });
  if (line.length > 1 || tiles.length) createMap(box, { keepPixels: true, creditAt: 'top-left' }).then((m) => {
    ctx.cleanup(m.destroy); if (!ctx.alive()) return; map = m;
    m.fit(line.length > 1 ? boundsOfLine(line) : boundsOf(tiles), { padding: { top: 50, left: 50, right: 50, bottom: 110 }, maxZoom: 16.2 }); m.setGrid(); m.map.on('moveend', m.setGrid);
    m.settled().then(() => { const mid = m.map.getCenter(), place = placeNear(m.map, [mid.lng, mid.lat]); if (ctx.alive() && place) title.textContent = runTitle(info, place); });
    const kind = (q) => (before.has(keyOf(q[0], q[1])) ? 'old' : 'new'), feats = (list) => [...m.cells(list.filter((q) => kind(q) === 'new'), color), ...m.cells(list.filter((q) => kind(q) === 'old'), d.shade(color, '#000000', 0.5))];
    const total = run.sec || (pts.length > 1 && pts[0].time ? (pts[pts.length - 1].time - pts[0].time) / 1000 : 0), timed = pts.length > 1 && pts[0].time && pts[pts.length - 1].time > pts[0].time;
    const steps = [0]; for (let i = 1; i < line.length; i++) steps.push(steps[i - 1] + distance(line[i - 1], line[i])); const all = steps[steps.length - 1] || 1;
    const share01 = (i) => (timed && pts[i].time ? (pts[i].time - pts[0].time) / (pts[pts.length - 1].time - pts[0].time) : steps[i] / all), at = line.map((_, i) => share01(i)), firstHit = new Map(), end = line[line.length - 1];
    line.forEach((p, i) => { const k = keyOf(...tileAt(p[0], p[1])); if (!firstHit.has(k)) firstHit.set(k, at[i]); });
    const inside = [...tiles.map((q) => [q, false]), ...hit.map((q) => [q, true])].filter(([q]) => !firstHit.has(keyOf(q[0], q[1])));
    let lastN = -1;
    /** k: how far into the run, 0 to 1. fill: how much of the loop has changed colour once it closed. */
    const draw = (k, fill = k >= 1 ? 1 : 0) => {
      let i = at.findIndex((v) => v > k); if (i < 0) i = line.length;
      const part = line.slice(0, Math.max(1, i)); if (i < line.length && i > 0) { const a = at[i - 1], b = at[i], f = b > a ? (k - a) / (b - a) : 0; part.push([line[i - 1][0] + (line[i][0] - line[i - 1][0]) * f, line[i - 1][1] + (line[i][1] - line[i - 1][1]) * f]); }
      if (line.length > 1) { m.set('route', part.length > 1 ? [m.line(part, { width: 4.5 })] : []); m.set('points', [m.point(line[0], { color, radius: 7 }), m.point(part[part.length - 1], { radius: 7 })]); }
      const on = tiles.filter((q) => (firstHit.get(keyOf(q[0], q[1])) ?? 2) <= k), hits = hit.filter((q) => (firstHit.get(keyOf(q[0], q[1])) ?? 2) <= k), more = Math.round(inside.length * fill), n = on.length + hits.length + more;
      if (n === lastN) return; lastN = n;
      m.set('claim', [...feats([...on, ...inside.slice(0, more).filter((x) => !x[1]).map((x) => x[0])]), ...m.cells([...hits, ...inside.slice(0, more).filter((x) => x[1]).map((x) => x[0])], rivalColor)]);
    };
    if (end) inside.sort((a, b) => { const c0 = tileAt(end[0], end[1]), far = ([q]) => { const dq = q[0] - c0[0], dr = q[1] - c0[1]; return (Math.abs(dq) + Math.abs(dr) + Math.abs(dq + dr)) / 2; }; return far(a) - far(b); });   // the colour spreads from where the loop closed
    draw(1);
    if (line.length > 2) {
      const now = h('b', { text: fmtTime(total) }), range = h('input', { type: 'range', min: 0, max: 1000, value: 1000, 'aria-label': t('Time in the run') }); let raf = 0, playing = false;
      const put = (k, fill) => { range.value = Math.round(k * 1000); range.style.setProperty('--p', `${k * 100}%`); now.textContent = fmtTime(total * k); draw(k, fill); }, stop = () => { playing = false; cancelAnimationFrame(raf); play.classList.remove('is-on'); play.setAttribute('aria-label', t('Play')); };
      const go = () => { let k = +range.value / 1000; if (k >= 1) k = 0; const long = clamp(all / 500, 5, 16) * 1000; let prev = performance.now(), fill = 0; playing = true; play.classList.add('is-on'); play.setAttribute('aria-label', t('Pause'));
        const tick = (ts) => { if (!playing) return; const dt = ts - prev; prev = ts; if (k < 1) k = Math.min(1, k + dt / long); else fill = reduceMotion() ? 1 : Math.min(1, fill + dt / 900); put(k, k < 1 ? 0 : fill); if (k >= 1 && fill >= 1) stop(); else raf = requestAnimationFrame(tick); }; raf = requestAnimationFrame(tick); };
      const play = h('button', { type: 'button', class: 'player__go', 'aria-label': t('Play'), onclick: () => (playing ? stop() : go()) }, icon('play'), icon('pause'));
      range.addEventListener('input', () => { stop(); put(+range.value / 1000); }); range.style.setProperty('--p', '100%'); ctx.cleanup(stop);
      stage.append(h('div', { class: 'player' }, play, now, range, h('span', { class: 'note', text: fmtTime(total) })));
    }
  }).catch(() => box.append(note(t('The map isn’t available right now.')))); else box.append(h('div', { class: 'runpage__none' }, icon('route'), note(t('This run has no saved route.'))));
  const real = [captured > 0 && row(color, t('New tiles'), captured), repaired > 0 && row(d.shade(color, '#000000', 0.4), mine ? t('Your tiles repaired') : t('Own tiles repaired'), repaired), weak > 0 && row(rivalColor, rival ? t('{name}’s tiles weakened', { name: d.nameOf(rival) }) : t('Rivals’ tiles weakened'), weak)].filter(Boolean);
  return h('div', { class: 'runpage' }, stage, h('div', { class: 'runpage__say' }, mine ? null : h('a', { class: 'listrow', href: `#/u/${run.user_id}` }, avatar(run.by), h('b', { text: run.by.name })), h('p', { class: 'note', text: runWhen(run) }), title,
    h('div', { class: 'runpage__nums' }, run.km >= 0.05 ? fact(fmtKm(run.km), 'km') : null, run.sec > 0 ? fact(fmtTime(run.sec), t('time')) : null, run.pace ? fact(fmtTime(run.pace), t('per km')) : null, num(run.elevation_m) >= 1 ? fact(nf(run.elevation_m), t('m up')) : null, num(run.avg_heart_rate) ? fact(nf(run.avg_heart_rate), t('bpm')) : null),
    real.length ? h('ul', { class: 'inset plan__list' }, real) : h('div', { class: 'inset' }, note(run.is_ghost ? t('A ghost run. It stays off the map.') : t('This run didn’t change any tiles.'))),
    parts.length > 1 ? paceBars(parts) : run.points.length > 1 && !run.points[0].time ? note(t('This run was saved without times, so there is no pace per km.')) : null,
    h('div', { class: 'row' }, share, run.points.length > 1 && mine ? btn('GPX', { kind: 'line', ico: 'download', onclick: () => { download(`${fileName(title.textContent)}-${run.run_date}.gpx`, gpx(title.textContent, run.points)); toast(t('Saved. Open it in Strava or Garmin.')); } }) : null), mine ? h('a', { class: 'link', href: '#/runs', text: t('All runs') }) : note(t('The first and last 200 m of other runners’ routes stay hidden.'))));
};

/* ───────── A month ───────── */
export const monthPage = async (ctx, [key]) => {
  const { d } = ctx, ok = /^\d{4}-(0[1-9]|1[0-2])$/.test(key || ''), [y, mo] = (ok ? key : dayKey(today())).split('-').map(Number), first = new Date(y, mo - 1, 1), at = (n) => dayKey(new Date(y, mo - 1 + n, 1)).slice(0, 7), name = fmtDate(first, { month: 'long', year: 'numeric' });
  const m = await d.monthReview(dayKey(first)), nav = [btn(fmtDate(new Date(y, mo - 2, 1), { month: 'long' }), { kind: 'line', small: true, ico: 'left', href: `#/month/${at(-1)}` }), first < new Date(today().getFullYear(), today().getMonth(), 1) ? btn(fmtDate(new Date(y, mo, 1), { month: 'long' }), { kind: 'line', small: true, href: `#/month/${at(1)}` }) : null].filter(Boolean);
  if (!m || !num(m.runs)) return h('div', { class: 'wrap page' }, pageHead(name, t('No runs in this month.'), ...nav));
  const km = num(m.km), was = num(m.km_before), best = m.best_run, fact = (v, l) => h('div', {}, h('b', { text: v }), h('span', { class: 'note', text: l }));
  const share = btn(t('Share as picture'), { ico: 'share', onclick: () => busy(share, async () => { if ((await monthPicture(d, m, fmtDate(first, { month: 'long' }))) === 'saved') toast(t('Saved to your downloads.')); }) });
  const bestCard = best ? (await d.runCards([best.run_id]).catch(() => new Map())).get(best.run_id) : null, bestRun = best && { id: best.run_id, title: best.title, km: num(best.km), day: new Date(`${best.date}T12:00`), pace: num(best.seconds) && num(best.km) ? num(best.seconds) / num(best.km) : null };
  return h('div', { class: 'wrap page month' }, h('header', { class: 'month__top' }, h('div', {}, h('p', { class: 'note', text: d.nameOf(d.S.profile) }), h('h1', { text: name })), h('div', { class: 'row' }, nav, share)),
    h('div', { class: 'month__nums' }, fact(fmtKm(km), 'km'), fact(nf(num(m.runs)), t('runs')), fact(nf(num(m.active_days)), t('days out')), num(m.seconds) ? fact(fmtTime(num(m.seconds)), t('running time')) : null, num(m.new_tiles) ? fact(`+${nf(num(m.new_tiles))}`, t('new tiles')) : null),
    was > 0.5 ? h('p', { class: 'month__say', text: km >= was ? t('{km} km more than the month before.', { km: fmtKm(km - was) }) : t('{km} km less than the month before.', { km: fmtKm(was - km) }) }) : null,
    h('div', { class: 'month__grid' }, bestRun ? h('section', { class: 'card' }, h('h2', { class: 'card__t', text: t('Longest run') }), runCard(bestRun, bestCard, { color: d.myColor(), photos: ctx.photos, href: `#/runs/${best.run_id}` })) : null,
      m.rival ? h('section', { class: 'card' }, h('h2', { class: 'card__t', text: t('Biggest rival') }), h('a', { class: 'versus', href: `#/u/${m.rival.id}` }, avatar({ full: d.nameOf(m.rival), avatar: safeImg(m.rival.avatar_url), color: d.colorOf(m.rival.id) }, 'av--l'), h('b', { text: d.nameOf(m.rival) })), h('ul', { class: 'plan__list' }, h('li', {}, h('span', { text: t('You took') }), h('b', { text: count(num(m.rival.i_took), 'tileAcc') })), h('li', {}, h('span', { text: t('They took') }), h('b', { text: count(num(m.rival.they_took), 'tileAcc') })))) : null,
      (m.badges || []).length ? h('section', { class: 'card' }, h('h2', { class: 'card__t', text: t('New badges') }), h('div', { class: 'medals' }, m.badges.map((b) => medal(b)))) : null,
      (m.heroes || []).length ? h('section', { class: 'card' }, h('h2', { class: 'card__t', text: t('New heroes') }), h('div', { class: 'month__heroes' }, m.heroes.map((x) => h('figure', {}, sprite(x.slug, num(x.tier) || 1), h('figcaption', { text: x.name }))))) : null));
};
