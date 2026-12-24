/* Pictures to share: a year, a month or one run. Drawn on the player's own device. */
import { t } from './i18n.js';
import { addDays, alpha, dayKey, fileName, fmtDate, fmtKm, fmtTime, mondayOf, nf, num, sharePicture, today } from './util.js';
import { heatLevelOf } from './ui.js';
import { RARITY } from './data.js';

const W = 1080, SERIF = 'Newsreader, Georgia, serif', SANS = 'Archivo, system-ui, sans-serif', LEVELS = ['#1a1d20', '#134e48', '#14786c', '#14b8a6', '#5eead4'];
const fonts = () => Promise.all([`64px ${SERIF}`, `400 30px ${SANS}`, `600 30px ${SANS}`].map((x) => document.fonts.load(x))).catch(() => {});
const loadImg = (src) => new Promise((ok) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => ok(null); i.src = src; });
const sheet = (H, color) => {
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H; const c = cv.getContext('2d');
  c.fillStyle = '#0c0d0f'; c.fillRect(0, 0, W, H);
  const g = c.createRadialGradient(W * 0.2, 0, 0, W * 0.2, 0, W); g.addColorStop(0, alpha(color, 0.22)); g.addColorStop(1, alpha(color, 0)); c.fillStyle = g; c.fillRect(0, 0, W, H);
  const text = (str, x, y, font, fill = '#ececec', align = 'left', max) => { c.font = font; c.fillStyle = fill; c.textAlign = align; c.fillText(str, x, y, max); };
  return { cv, c, text };
};
const hex = (c, x, y, r) => { c.beginPath(); for (let i = 0; i < 6; i++) { const a = ((60 * i - 90) * Math.PI) / 180; c[i ? 'lineTo' : 'moveTo'](x + r * Math.cos(a), y + r * Math.sin(a)); } c.closePath(); };
const sign = ({ c, text }, y) => { c.fillStyle = '#14b8a6'; hex(c, 88, y - 11, 20); c.fill(); text('ZoneRuns', 122, y, `40px ${SERIF}`); };
const stat = ({ text }, x, y, value, label) => { text(value, x, y, `66px ${SERIF}`); text(label, x, y + 42, `400 28px ${SANS}`, '#a3a3a8'); };

export const yearPicture = async (d) => {
  await fonts();
  const runs = d.S.runs.filter((r) => !r.duplicate_of && r.day >= addDays(today(), -364)), p = sheet(860, d.myColor()), { c, text } = p, days = new Map();
  runs.forEach((r) => days.set(r.run_date, (days.get(r.run_date) || 0) + r.km));
  const first = addDays(mondayOf(today()), -364), size = 14, gap = 3.6;
  text(d.nameOf(d.S.profile), 68, 130, `82px ${SERIF}`, '#ececec', 'left', 940); text(t('The last 12 months'), 68, 184, `400 32px ${SANS}`, '#a3a3a8');
  let month = -1;
  for (let w = 0; w < 53; w++) for (let i = 0; i < 7; i++) {
    const day = addDays(first, w * 7 + i); if (day > today()) continue;
    if (!i && day.getMonth() !== month && w < 51) { month = day.getMonth(); if (w || day.getDate() < 15) text(fmtDate(day, { month: 'short' }), 68 + w * (size + gap), 256, `400 20px ${SANS}`, '#86868c'); }
    c.fillStyle = LEVELS[heatLevelOf(days.has(dayKey(day)) ? { km: days.get(dayKey(day)) } : null)]; c.beginPath(); c.roundRect(68 + w * (size + gap), 274 + i * (size + gap), size, size, 3); c.fill();
  }
  stat(p, 68, 520, nf(runs.length), t('runs')); stat(p, 320, 520, fmtKm(runs.reduce((a, r) => a + r.km, 0)), 'km'); stat(p, 620, 520, nf(d.myTiles()), t('tiles held'));
  const longest = Math.max(0, ...runs.map((r) => r.km)); if (longest > 0.05) text(t('Longest run {km} km', { km: fmtKm(longest) }), 68, 656, `400 32px ${SANS}`, '#a3a3a8');
  sign(p, 790);
  return sharePicture(p.cv, `zoneruns-12-months-${dayKey(today())}.png`, 'ZoneRuns');
};

export const runPicture = async (d, run, title, info, mapCanvas) => {
  await fonts();
  const p = sheet(1350, d.myColor()), { c, text } = p, box = { x: 0, y: 0, w: W, h: 860 };
  if (mapCanvas) { const k = Math.max(box.w / mapCanvas.width, box.h / mapCanvas.height), w = mapCanvas.width * k, hh = mapCanvas.height * k; c.save(); c.beginPath(); c.rect(0, 0, W, box.h); c.clip(); c.drawImage(mapCanvas, (W - w) / 2, (box.h - hh) / 2, w, hh); c.restore(); }
  const g = c.createLinearGradient(0, 640, 0, 862); g.addColorStop(0, 'rgba(12,13,15,0)'); g.addColorStop(1, '#0c0d0f'); c.fillStyle = g; c.fillRect(0, 640, W, 224);
  text(title, 68, 940, `76px ${SERIF}`, '#ececec', 'left', 940); text(fmtDate(run.day || new Date(), { day: 'numeric', month: 'long', year: 'numeric' }), 68, 990, `400 30px ${SANS}`, '#a3a3a8');
  let x = 68; [[run.km >= 0.05 && fmtKm(run.km), 'km'], [run.sec > 0 && fmtTime(run.sec), t('time')], [run.pace && fmtTime(run.pace), t('per km')], [info.captured > 0 && `+${nf(info.captured)}`, t('new tiles')]].filter((v) => v[0]).forEach(([v, l]) => { stat(p, x, 1120, v, l); x += 245; });
  sign(p, 1288);
  text('© OpenStreetMap', 1012, 1286, `400 20px ${SANS}`, '#6d7175', 'right');
  return sharePicture(p.cv, `zoneruns-${fileName(title)}.png`, title);
};

export const monthPicture = async (d, m, monthName) => {
  await fonts();
  const p = sheet(1350, d.myColor()), { c, text } = p;
  text(d.nameOf(d.S.profile), 68, 120, `600 34px ${SANS}`, '#a3a3a8'); text(monthName, 68, 236, `120px ${SERIF}`, '#ececec', 'left', 940);
  stat(p, 68, 390, fmtKm(num(m.km)), 'km'); stat(p, 390, 390, nf(num(m.runs)), t('runs')); stat(p, 712, 390, nf(num(m.active_days)), t('days out'));
  let y = 560; const row = (label, value, color) => { c.fillStyle = 'rgba(255,255,255,.1)'; c.fillRect(68, y - 52, 944, 1.5); text(label, 68, y, `400 32px ${SANS}`, '#a3a3a8'); text(value, 1012, y, `600 34px ${SANS}`, color || '#ececec', 'right', 620); y += 92; };
  if (num(m.new_tiles)) row(t('New tiles'), `+${nf(num(m.new_tiles))}`, '#2dd4bf');
  if (m.best_run) row(t('Longest run'), `${fmtKm(num(m.best_run.km))} km`);
  if (m.rival) row(t('You and {name}', { name: d.nameOf(m.rival) }), `${nf(num(m.rival.i_took))} : ${nf(num(m.rival.they_took))}`);
  if ((m.badges || []).length) row(t('New badges'), nf(m.badges.length));
  const heroes = (m.heroes || []).slice(0, 4), imgs = await Promise.all(heroes.map((x) => loadImg(`assets/heroes-cut/${x.slug}/tier-${String(num(x.tier) || 1).padStart(2, '0')}.png`)));
  c.imageSmoothingEnabled = false;
  imgs.forEach((img, i) => { if (!img) return; const k = Math.min(200 / img.width, 200 / img.height), x = 68 + i * 236; c.drawImage(img, x + (200 - img.width * k) / 2, 1010 - 20 + (200 - img.height * k), img.width * k, img.height * k); text(heroes[i].name, x + 100, 1224, `400 24px ${SANS}`, RARITY[heroes[i].rarity] || '#a3a3a8', 'center', 210); });
  sign(p, 1298);
  return sharePicture(p.cv, `zoneruns-${String(m.month).slice(0, 7)}.png`, monthName);
};
