/* Small helpers shared by every page of the signed-in site.
   Everything that comes from the database goes on the page as text, never as HTML. */
import { formatNumber, getLang, locale, t } from './i18n.js';
import { ICONS } from './icons.js';

/* ───────── DOM ───────── */
const SVG_NS = 'http://www.w3.org/2000/svg';
const append = (el, kids) => { kids.flat(Infinity).forEach((c) => { if (c != null && c !== false) el.append(c.nodeType ? c : document.createTextNode(String(c))); }); return el; };
export const h = (tag, props = {}, ...kids) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k === 'style' && typeof v === 'object') Object.entries(v).forEach(([p, val]) => { if (val != null) el.style.setProperty(p, val); });
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  return append(el, kids);
};
export const s = (tag, attrs = {}, ...kids) => {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) el.setAttribute(k, v);
  return append(el, kids);
};
export const icon = (id, cls = '') => s('svg', { class: `gl ${cls}`.trim(), viewBox: '0 0 24 24', 'aria-hidden': 'true' }, iconShapes(id));
export const iconShapes = (id) => (ICONS[id] || []).map((d) => (d[0] === '*' ? s('path', { d: d.slice(1), fill: 'currentColor', stroke: 'none' }) : s('path', { d })));

/** Only real https pictures. An empty photo gives null, so the initial is shown instead of a broken image. */
export const safeImg = (url) => { if (!url) return null; try { const u = new URL(url); return u.protocol === 'https:' ? u.href : null; } catch { return null; } };
export const reduceMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const store = {
  get: (k, fallback = null) => { try { const v = localStorage.getItem(`zoneruns-${k}`); return v == null ? fallback : JSON.parse(v); } catch { return fallback; } },
  set: (k, v) => { try { localStorage.setItem(`zoneruns-${k}`, JSON.stringify(v)); } catch { /* private mode */ } },
};

/* ───────── Numbers ───────── */
export const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const nf = (n) => formatNumber(Math.round(n));
export const signed = (n) => `${n < 0 ? '−' : '+'}${nf(Math.abs(n))}`;
export const fmtKm = (km) => formatNumber(km, km >= 100 ? 0 : 1);
export const fmtArea = (m2) => (m2 >= 1e7 ? `${formatNumber(m2 / 1e6, 2)} km²` : m2 >= 1e4 ? `${formatNumber(m2 / 1e4, 1)} ha` : `${nf(m2)} m²`);
const ORDINAL_WORDS = ['', 'first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth'];
export const ordinal = (n) => { if (getLang() === 'sl') return `${n}.`; const m = n % 100, r = n % 10; return `${n}${m >= 11 && m <= 13 ? 'th' : r === 1 ? 'st' : r === 2 ? 'nd' : r === 3 ? 'rd' : 'th'}`; };
export const placeWord = (n) => (n <= 10 ? t(`${ORDINAL_WORDS[n]} place`) : t('place {n}', { n }));

/** Two wordings of one thing: the full one, and a shorter one for phones. */
export const either = (wide, phone) => [h('span', { class: 'only-wide', text: wide }), h('span', { class: 'only-phone', text: phone })];
export const isTouch = () => window.matchMedia('(pointer: coarse)').matches;

/* ───────── Time ───────── */
export const pad2 = (n) => String(n).padStart(2, '0');
export const dayKey = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
export const today = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };
export const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
export const mondayOf = (d) => addDays(d, -((d.getDay() + 6) % 7));
export const parseDay = (v) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v || ''); return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null; };
export const daysBetween = (a, b) => Math.round((Date.UTC(b.getFullYear(), b.getMonth(), b.getDate()) - Date.UTC(a.getFullYear(), a.getMonth(), a.getDate())) / 864e5);
export const fmtDate = (d, opts = { day: 'numeric', month: 'short' }) => d.toLocaleDateString(locale(), opts);
export const fmtClock = (d) => d.toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit', hour12: false });
export const dayName = (d) => {
  const diff = daysBetween(d, today());
  return diff === 0 ? t('Today') : diff === 1 ? t('Yesterday') : diff > 1 && diff < 7 ? fmtDate(d, { weekday: 'long' }) : fmtDate(d);
};
/** "00:38:21" from the database, as seconds */
export const seconds = (interval) => {
  const m = /(?:(\d+) days? )?(\d+):(\d+):(\d+)/.exec(interval || '');
  return m ? num(m[1]) * 86400 + +m[2] * 3600 + +m[3] * 60 + +m[4] : 0;
};
export const fmtTime = (sec) => {
  const v = Math.max(0, Math.round(sec)), hh = Math.floor(v / 3600), mm = Math.floor((v % 3600) / 60);
  return hh ? `${hh}:${pad2(mm)}:${pad2(v % 60)}` : `${mm}:${pad2(v % 60)}`;
};
/** Seconds per km, or null while a run is too short for a pace to mean anything. */
export const paceOf = (km, sec) => (km >= 0.1 && sec > 0 ? sec / km : null);

/* ───────── Colour ───────── */
export const isHex = (c) => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c);
const rgb = (c) => { const n = parseInt(c.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
export const mix = (a, b, amount) => { const x = rgb(a), y = rgb(b); return `#${x.map((v, i) => pad16(v + (y[i] - v) * amount)).join('')}`; };
const pad16 = (v) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0');
export const alpha = (c, a) => { const [r, g, b] = rgb(c); return `rgba(${r}, ${g}, ${b}, ${a})`; };
export const inkOn = (c) => { const [r, g, b] = rgb(c); return r * 0.299 + g * 0.587 + b * 0.114 > 150 ? '#10201d' : '#ffffff'; };

/* ───────── Files ───────── */
export const download = (name, blob) => {
  const url = URL.createObjectURL(blob), a = h('a', { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
};
/** Opens the share sheet where there is one, otherwise saves the picture. Returns 'shared', 'saved' or 'cancelled'. */
export const sharePicture = async (canvas, name, title) => {
  const blob = await new Promise((r) => canvas.toBlob(r, 'image/png'));
  if (!blob) throw new Error('no picture');
  const file = new File([blob], name, { type: 'image/png' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title }); return 'shared'; } catch (e) { if (e && e.name === 'AbortError') return 'cancelled'; }
  }
  download(name, blob);
  return 'saved';
};
const xml = (v) => String(v).replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c]));
/** points: [{ lng, lat, ele?, time? }] */
export const gpx = (name, points, type = 'trk') => {
  const body = points.map((p) => `<${type === 'trk' ? 'trkpt' : 'rtept'} lat="${p.lat.toFixed(6)}" lon="${p.lng.toFixed(6)}">${p.ele != null ? `<ele>${p.ele.toFixed(1)}</ele>` : ''}${p.time ? `<time>${new Date(p.time).toISOString()}</time>` : ''}</${type === 'trk' ? 'trkpt' : 'rtept'}>`).join('\n');
  const inner = type === 'trk' ? `<trk><name>${xml(name)}</name><type>running</type><trkseg>\n${body}\n</trkseg></trk>` : `<rte><name>${xml(name)}</name>\n${body}\n</rte>`;
  return new Blob([`<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="ZoneRuns" xmlns="http://www.topografix.com/GPX/1/1">\n${inner}\n</gpx>\n`], { type: 'application/gpx+xml' });
};
export const fileName = (text) => (text || 'run').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase() || 'run';
