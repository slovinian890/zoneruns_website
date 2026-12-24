/* Pieces used on more than one page. */
import { count, t } from './i18n.js';
import { addDays, alpha, clamp, dayKey, dayName, fmtClock, fmtDate, fmtKm, fmtTime, h, icon, iconShapes, isHex, mix, mondayOf, nf, num, reduceMotion, s, safeImg, today } from './util.js';
import { friendly, MAX_FORM } from './data.js';
import { lengthOf } from './tiles.js';

/* ───────── Words and buttons ───────── */
export const btn = (label, { kind = 'primary', ico, small, href, onclick, disabled, cls = '', ...rest } = {}) => {
  const props = { class: `b b--${kind}${small ? ' b--sm' : ''} ${cls}`.trim(), ...rest };
  if (onclick) props.onclick = onclick;
  const el = href ? h('a', { ...props, href }) : h('button', { type: 'button', ...props, disabled });
  el.append(...[ico && icon(ico), Array.isArray(label) ? h('span', {}, label) : h('span', { text: label })].filter(Boolean));
  return el;
};
/** Runs a job from a button: one click at a time, and problems become a message. */
export const busy = async (button, job) => {
  if (button.disabled) return undefined;
  button.disabled = true; button.classList.add('is-busy');
  try { return await job(); } catch (e) { toast(friendly(e), 'bad'); return undefined; } finally { button.disabled = false; button.classList.remove('is-busy'); }
};
export const card = (title, ...kids) => h('section', { class: 'card' }, title ? h('h2', { class: 'card__t', text: title }) : null, kids);
export const note = (text, cls = '') => h('p', { class: `note ${cls}`.trim(), text });
export const pageHead = (title, sub, ...right) => h('header', { class: 'page__head' }, h('div', {}, h('h1', { text: title }), sub ? h('p', { class: 'note', text: sub }) : null), right.length ? h('div', { class: 'page__tools' }, right) : null);
export const tabs = (items, value, onpick, label) => {
  const el = h('div', { class: 'tabset', role: 'group', 'aria-label': label });
  const paint = (v) => [...el.children].forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === String(v))));
  items.forEach(([v, text]) => el.append(h('button', { type: 'button', 'data-v': v, text, onclick: () => { paint(v); onpick(v); } })));
  paint(value);
  return el;
};
export const toggle = (label, on, onchange, { color, locked } = {}) => {
  const input = h('input', { type: 'checkbox', role: 'switch', checked: on, disabled: locked });
  input.addEventListener('change', () => onchange(input.checked, input));
  return h('label', { class: `toggle${locked ? ' is-locked' : ''}` }, color ? h('i', { class: 'dot', style: { '--c': color } }) : null, h('span', {}, label, locked ? h('small', {}, icon('lock'), t('Premium')) : null), input, h('b', { 'aria-hidden': 'true' }));
};
export const bones = (...sizes) => h('div', { class: 'bones', 'aria-hidden': 'true' }, sizes.map((x) => h('i', { style: { height: `${x}px` } })));

let toastBox = null;
export const toast = (text, kind = 'good', action = null) => {
  if (!toastBox || !toastBox.isConnected) { toastBox = h('div', { class: 'toasts', role: 'status' }); (document.getElementById('app') || document.body).append(toastBox); }
  const el = h('div', { class: `tst tst--${kind}` }, h('span', { text }), action ? h('button', { type: 'button', text: action.label, onclick: () => { el.remove(); action.run(); } }) : null);
  toastBox.append(el);
  setTimeout(() => { el.classList.add('is-out'); setTimeout(() => el.remove(), 300); }, action ? 9000 : 4500);
};
/** A dialog with one question. Resolves to true only when the confirm button is pressed. */
export const ask = ({ title, text, yes, danger, typed }) => new Promise((done) => {
  const input = typed ? h('input', { class: 'inp', type: 'text', autocomplete: 'off', 'aria-label': t('Type {word} to confirm', { word: typed }) }) : null;
  const ok = btn(yes, { kind: danger ? 'danger' : 'primary', disabled: !!typed });
  const el = h('dialog', { class: 'ask' }, h('h2', { text: title }), h('p', { class: 'note', text }), typed ? h('p', { class: 'note', text: t('Type {word} to confirm', { word: typed }) }) : null, input, h('div', { class: 'row' }, ok, btn(t('Cancel'), { kind: 'line', onclick: () => el.close() })));
  let answer = false;
  if (input) input.addEventListener('input', () => { ok.disabled = input.value.trim() !== typed; });
  ok.addEventListener('click', () => { answer = true; el.close(); });
  el.addEventListener('click', (e) => { if (e.target === el) el.close(); });
  el.addEventListener('close', () => { el.remove(); done(answer); });
  document.body.append(el); el.showModal();
});
/** Counts a number up or down to its new value. */
export const rollTo = (el, to, from = num(el.dataset.n)) => {
  el.dataset.n = to;
  if (reduceMotion() || from === to) { el.textContent = nf(to); return; }
  const start = performance.now(), step = (now) => {
    if (num(el.dataset.n) !== to) return;
    const k = clamp((now - start) / 700, 0, 1);
    el.textContent = nf(from + (to - from) * (1 - (1 - k) ** 3));
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
};

/* ───────── People ───────── */
export const avatar = (p, size = '') => {
  const src = safeImg(p.avatar), first = (p.full || p.name || '?').trim().charAt(0).toUpperCase() || '?';
  const el = h('span', { class: `av ${size}`.trim(), style: { '--c': isHex(p.color) ? p.color : '#14b8a6' }, 'aria-hidden': 'true' }, h('b', { text: first }));
  if (src) { const img = h('img', { src, alt: '', referrerpolicy: 'no-referrer', decoding: 'async', onerror: () => img.remove() }); el.append(img); }
  return el;
};
/** rows: [{ person, value, extra, rank, color }] */
export const bars = (rows, { ranks = false, extra = false, link = true } = {}) => {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return h('ol', { class: `bars${ranks ? ' bars--rank' : ''}${extra ? ' bars--extra' : ''}` }, rows.map((r) => h('li', { class: r.person.me ? 'is-me' : null },
    ranks ? h('span', { class: 'bars__rank', text: r.rank }) : null, avatar({ ...r.person, color: r.avatarColor || r.person.color }),
    link && !r.person.me ? h('a', { class: 'bars__name', href: `#/u/${r.person.id}`, text: r.person.name }) : h('span', { class: 'bars__name', text: r.person.name }),
    h('span', { class: 'bars__track', 'aria-hidden': 'true' }, h('i', { style: { '--w': `${Math.max(1.5, (r.value / max) * 100)}%`, '--c': r.color || r.person.color } })),
    h('b', { class: 'bars__n', text: nf(r.value) }), extra ? h('span', { class: 'bars__x', text: r.extra || '' }) : null)));
};
export const ring = (share, inner = null, size = 80) => {
  const c = 2 * Math.PI * 34;
  return h('span', { class: 'ring', style: { '--s': `${size}px` } }, s('svg', { viewBox: '0 0 80 80', 'aria-hidden': 'true' }, s('circle', { cx: 40, cy: 40, r: 34, class: 'ring__bg' }),
    s('circle', { cx: 40, cy: 40, r: 34, class: 'ring__on', 'stroke-dasharray': `${clamp(share, 0, 1) * c} ${c}`, transform: 'rotate(-90 40 40)', opacity: share > 0 ? 1 : 0 })), inner);
};
export const hexMark = (state, text) => h('i', { class: `hexmark is-${state}`, 'aria-hidden': 'true' }, state === 'done' ? icon('check') : text ? h('b', { text }) : null);

/* ───────── Heroes ───────── */
const ACCENT = { angel: '#F2CE6B', paladin: '#F0B44A', cherub: '#FF6F96', 'fallen-angel': '#9A7BFF', cleric: '#4FD9B4', 'frost-mage': '#6FC4FF', 'sun-king': '#FFA63C', 'demon-king': '#FF5038', oracle: '#57B6FF', 'shadow-sovereign': '#3F9BFF',
  enchantress: '#F284C4', 'grim-reaper': '#5FEFA0', 'guardian-teddy': '#F0B848', 'feral-bear': '#E89A48', 'king-slime': '#74E058', 'rock-golem': '#6FBCFF', kitsune: '#FF9442', 'fire-dragon': '#FF6A2A', 'lich-king': '#A66BFF',
  'pirate-captain': '#3FD0B0', mech: '#4FE0FF', 'world-tree': '#62D873', 'mushroom-king': '#B06CFF', phoenix: '#FF8430', 'sir-whiskers': '#9DB8FF' };
export const accentOf = (slug) => ACCENT[slug] || '#14b8a6';
export const sprite = (slug, form, { shape = false, alt = '', lazy = true } = {}) => {
  const f = String(clamp(form, 1, MAX_FORM)).padStart(2, '0');
  return h('img', { class: `sprite${shape ? ' is-shape' : ''}`, src: /^[a-z-]+$/.test(slug || '') ? `assets/heroes-cut/${slug}/tier-${f}.png` : null, alt, loading: lazy ? 'lazy' : null, decoding: 'async', draggable: 'false' });
};
export const pedestal = (color) => {
  const top = mix(color, '#000000', 0.45), left = mix(color, '#000000', 0.68), front = mix(color, '#000000', 0.6);
  return s('svg', { class: 'pedestal', viewBox: '0 0 260 64', preserveAspectRatio: 'none', 'aria-hidden': 'true' }, s('path', { d: 'M0 20v22l60 22h140l60-22V20l-60 22H60z', fill: left }), s('path', { d: 'M60 42h140v22H60z', fill: front }), s('path', { d: 'M60 0h140l60 20-60 22H60L0 20z', fill: top }));
};

/* ───────── Medals (the app's own colours) ───────── */
const MEDALS = { bronze: ['#E3A368', '#8C4A1F', '#F0C994'], silver: ['#F1F4F8', '#9AA3AF', '#FFFFFF'], gold: ['#F6DD8B', '#B8860B', '#FFEFC2'], platinum: ['#E3FBF4', '#5FB8A0', '#FFFFFF'], emerald: ['#92EFB7', '#1F8A4D', '#D6FFE6'], legendary: ['#F3F8B8', '#F2F2F4', '#FFFFFF'], base: ['#F0CE7A', '#E0716E', '#FFE4B8'] };
const medalKind = (b) => (b.category !== 'Runner Rank' ? 'base' : [[1000, 'legendary'], [500, 'emerald'], [365, 'platinum'], [300, 'gold'], [200, 'silver']].reduce((k, [n, name]) => k || (num(b.requirement_value) >= n ? name : null), null) || 'bronze');
const GLYPH = { faPersonRunning: 'run', faMedal: 'medal', faTrophy: 'trophy', faChartLine: 'chart', faStar: 'star', faBolt: 'bolt', faStopwatch: 'stopwatch', faFire: 'flame', faClock: 'clock', faMountain: 'mountain', faHeart: 'heart' };
const hexPath = (r) => `M${Array.from({ length: 6 }, (_, i) => { const a = ((60 * i - 90) * Math.PI) / 180; return `${(50 + r * Math.cos(a)).toFixed(1)} ${(50 + r * Math.sin(a)).toFixed(1)}`; }).join('L')}z`;
let medalId = 0;
export const medal = (b, { locked = false, label = true } = {}) => {
  const [from, to, rim] = locked ? ['#2c3134', '#202427', '#3a4044'] : MEDALS[medalKind(b)], id = `m${medalId += 1}`;
  return s('svg', { class: 'medal', viewBox: '0 0 100 100', role: label ? 'img' : null, 'aria-label': label ? b.title : null, 'aria-hidden': label ? null : 'true' }, s('title', {}, label ? `${b.title}. ${b.description || ''}` : ''),
    s('defs', {}, s('linearGradient', { id, x1: 0, y1: 0, x2: 0, y2: 1 }, s('stop', { offset: 0, 'stop-color': from }), s('stop', { offset: 1, 'stop-color': to }))),
    s('path', { d: hexPath(48), fill: mix(to, '#000000', 0.18) }), s('path', { d: hexPath(48), fill: 'none', stroke: rim, 'stroke-opacity': 0.55, 'stroke-width': 1.5 }), s('path', { d: hexPath(41), fill: `url(#${id})` }),
    s('circle', { cx: 50, cy: 50, r: 21, fill: locked ? '#1a1d1f' : mix(to, '#000000', 0.38), 'fill-opacity': locked ? 1 : 0.62 }), s('g', { transform: 'translate(35.6 35.6) scale(1.2)', class: 'medal__glyph', color: locked ? '#6b7276' : mix(from, '#ffffff', 0.55) }, iconShapes(GLYPH[b.icon] || 'star')));
};

/* ───────── Runs ───────── */
/** The app names runs "Run – Wed, Dec 23". That says nothing, so say when it was instead. */
export const isAutoTitle = (title) => !title || /^run\s*[–-]/i.test(title) || title.trim().toLowerCase() === 'run';
const partOfDay = (d) => { const hh = d ? d.getHours() : 12; return hh < 5 ? t('Night run') : hh < 11 ? t('Morning run') : hh < 14 ? t('Midday run') : hh < 18 ? t('Afternoon run') : hh < 22 ? t('Evening run') : t('Night run'); };
export const runTitle = (r, place) => (!isAutoTitle(r.title) ? r.title : place ? (r.closed ? t('{place} loop', { place }) : t('{place} run', { place })) : r.started ? partOfDay(r.started) : t('Run'));
export const runWhen = (r) => [r.day ? dayName(r.day) : '', r.started ? fmtClock(r.started) : ''].filter(Boolean).join(', ');
export const closes = (route) => { if (!route || route.length < 8) return false; const [a, b] = [route[0], route[route.length - 1]]; return Math.hypot((a[0] - b[0]) * 77, (a[1] - b[1]) * 111) < 0.12; };

/** Other people's routes come without their first and last 200 m, so a loop shows by holding far more tiles than its line crosses. */
export const isLoop = (c) => !!(c && c.route) && (closes(c.route) || c.tiles.length > 12 + (lengthOf(c.route) / 65) * 1.7);

/** The run's own shape, drawn straight away and kept when a street picture can't be made. */
export const runShape = (c, color) => {
  const route = c && c.route; if (!route) return s('svg', { class: 'shape', viewBox: '0 0 100 60', 'aria-hidden': 'true' }, s('path', { d: hexPath(16), transform: 'translate(0 -20)', fill: 'none', stroke: 'rgba(255,255,255,.12)', 'stroke-dasharray': '3 3' }));
  const k = Math.cos((route[0][1] * Math.PI) / 180), xs = route.map((p) => p[0] * k), ys = route.map((p) => -p[1]);
  const x0 = Math.min(...xs), y0 = Math.min(...ys), w = Math.max(...xs) - x0 || 1e-6, hh = Math.max(...ys) - y0 || 1e-6, z = Math.min(84 / w, 46 / hh), ox = (100 - w * z) / 2, oy = (60 - hh * z) / 2;
  const d = route.map((_, i) => `${i ? 'L' : 'M'}${(ox + (xs[i] - x0) * z).toFixed(1)} ${(oy + (ys[i] - y0) * z).toFixed(1)}`).join('');
  return s('svg', { class: 'shape', viewBox: '0 0 100 60', 'aria-hidden': 'true' }, s('path', { d, fill: isLoop(c) ? alpha(color, 0.35) : 'none', stroke: '#ffffff', 'stroke-width': 1.1, 'stroke-linejoin': 'round' }));
};
export const runCard = (r, c, { color, photos, href }) => {
  const info = { ...r, closed: isLoop(c) };
  const title = h('b', { class: 'rc__t', text: runTitle(info) }), pic = h('span', { class: 'rc__pic' }, runShape(c, color));
  if (photos && c && (c.route || c.tiles.length)) photos.shoot(r.id, c, color).then((shot) => { if (!shot) return; pic.replaceChildren(h('img', { src: shot.url, alt: '' })); if (isAutoTitle(r.title) && shot.place) title.textContent = runTitle(info, shot.place); }).catch(() => {});
  return h('a', { class: 'rc', href }, pic, h('span', { class: 'rc__body' }, title, h('span', { class: 'note', text: runWhen(r) }),
    h('span', { class: 'rc__nums' }, r.km >= 0.05 ? h('b', { class: 'serif' }, `${fmtKm(r.km)} km`) : h('b', { class: 'note', text: t('Too short to count') }), r.pace ? h('span', { class: 'note', text: `${fmtTime(r.pace)} /km` }) : null,
      c && c.captured > 0 ? h('span', { class: 'plus', text: `+${count(c.captured, 'tile')}` }) : null)));
};

/* ───────── Time views ───────── */
export const weeks12 = (runs) => {
  const start = addDays(mondayOf(today()), -77), list = Array.from({ length: 12 }, (_, i) => ({ from: addDays(start, i * 7), km: 0, runs: 0 }));
  runs.forEach((r) => { if (!r.day || r.duplicate_of) return; const i = Math.floor((r.day - start) / 6048e5 + 0.02); if (i >= 0 && i < 12) { list[i].km += r.km; list[i].runs += 1; } });
  return list;
};
export const weeksChart = (runs, goal) => {
  const list = weeks12(runs), top = Math.max(goal || 0, ...list.map((w) => w.km), 5), step = top > 60 ? 20 : top > 24 ? 10 : 5, max = Math.ceil((top * 1.08) / step) * step;
  const ticks = []; for (let v = 0; v <= max; v += step) ticks.push(v);
  return h('div', { class: 'weeks' }, h('div', { class: 'weeks__plot' },
    ticks.map((v) => h('span', { class: 'weeks__tick', style: { bottom: `${(v / max) * 100}%` } }, h('small', { text: v }))),
    goal > 0 ? h('span', { class: 'weeks__goal', style: { bottom: `${(goal / max) * 100}%` } }, h('small', { text: t('Goal {km} km', { km: fmtKm(goal).replace(/[.,]0$/, '') }) })) : null,
    h('ol', { class: 'weeks__bars' }, list.map((w, i) => { const label = `${fmtDate(w.from)} – ${fmtDate(addDays(w.from, 6))}: ${fmtKm(w.km)} km, ${count(w.runs, 'run')}`; return h('li', { class: i === 11 ? 'is-now' : null, title: label, 'aria-label': label }, h('i', { style: { height: `${(w.km / max) * 100}%` } })); }))),
  h('p', { class: 'weeks__x' }, h('span', { text: fmtDate(list[0].from) }), h('span', { text: t('Now') })));
};
export const heatLevelOf = (day) => (!day ? 0 : day.km >= 10 ? 4 : day.km >= 6 ? 3 : day.km >= 3 ? 2 : 1);     // any run shows, also a very short one
export const heatLegend = () => h('p', { class: 'cal__legend' }, t('Rest'), [0, 1, 2, 3, 4].map((l) => h('i', { class: `l${l}` })), '10+ km');
/** Weeks as columns, Monday on top. Phones get the last 12 weeks through CSS. */
export const heatYear = (runs, weeks = 53) => {
  const days = new Map();
  runs.forEach((r) => { if (r.duplicate_of) return; const d = days.get(r.run_date) || { km: 0, n: 0 }; d.km += r.km; d.n += 1; days.set(r.run_date, d); });
  const end = today(), first = addDays(mondayOf(end), -7 * (weeks - 1)), cols = []; let month = -1, gap = 9;
  for (let w = 0; w < weeks; w++) {
    const monday = addDays(first, w * 7), col = h('div', { class: `cal__w${w >= weeks - 12 ? ' is-recent' : ''}` }); gap += 1;
    const show = monday.getMonth() !== month && gap >= 3; if (show) { month = monday.getMonth(); gap = 0; }
    col.append(h('span', { class: 'cal__m', text: show ? fmtDate(monday, { month: 'short' }) : '' }));
    for (let i = 0; i < 7; i++) { const d = addDays(monday, i), rec = days.get(dayKey(d)); col.append(h('i', { class: d > end ? 'is-ahead' : `l${heatLevelOf(rec)}`, title: d > end ? null : `${fmtDate(d)}: ${rec ? (rec.km >= 0.05 ? `${fmtKm(rec.km)} km` : count(rec.n, 'run')) : t('rest')}` })); }
    cols.push(col);
  }
  return h('div', { class: 'cal', role: 'img', 'aria-label': t('{runs} in the last 12 months', { runs: count(runs.length, 'run') }) }, cols);
};

/* ───────── Coins ───────── */
const KINDS = { login: 'reward', bounty_place: 'bounty', bounty_payout: 'payout', bounty_refund: 'refund', fortify: 'fortify', run: 'run' };
const KIND_TEXT = { purchase: 'Coins bought', purchase_refund: 'Purchase refunded', banner: 'Profile banner', frame: 'Photo frame', hero_unlock: 'New hero', hero_upgrade: 'Hero evolved' };
/** Same kind, days next to each other: one line, "3 bounties, Tue, −150". */
const sameDayWord = (x) => dayKey(x) >= dayKey(addDays(today(), -1));
export const groupCoins = (log) => {
  const out = [];
  log.forEach((x) => {
    const at = new Date(x.created_at), last = out.find((g) => g.kind === x.kind && g.from - at < 36 * 36e5);
    if (last) { last.n += 1; last.sum += num(x.amount); last.from = at; } else out.push({ kind: x.kind, n: 1, sum: num(x.amount), from: at, to: at });
  });
  return out.map((g) => {
    const d = (x) => { const name = dayName(new Date(x.getFullYear(), x.getMonth(), x.getDate())); return /^\d/.test(name) || [t('Today'), t('Yesterday')].includes(name) ? name : fmtDate(x, { weekday: 'short' }); };
    const text = KINDS[g.kind] ? (g.n > 1 ? count(g.n, KINDS[g.kind]) : count(1, KINDS[g.kind]).replace(/^1 /, '')) : t(KIND_TEXT[g.kind] || 'Coins');
    return { ...g, text: text.charAt(0).toUpperCase() + text.slice(1), when: dayKey(g.from) === dayKey(g.to) ? d(g.to) : t('{from} to {to}', { from: d(g.from), to: sameDayWord(g.to) ? d(g.to).toLowerCase() : d(g.to) }) };
  });
};
export const coinRows = (groups) => h('ul', { class: 'coins' }, groups.map((g) => h('li', {}, h('span', {}, g.text, ' ', h('small', { text: g.when })), h('b', { class: g.sum > 0 ? 'plus' : null, text: `${g.sum < 0 ? '−' : '+'}${nf(Math.abs(g.sum))}` }))));
