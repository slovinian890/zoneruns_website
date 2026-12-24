/* The page behind a shared link (u.html?id=…). It works without an account and shows no streets: the database sends the
   tiles counted from the corner of the land, so only its shape is known here. */
import { count, setLang, t, getLang } from './i18n.js';
import { fmtKm, h, isHex, num, ordinal } from './util.js';
import { TEAL } from './data.js';
import { avatar, btn, medal, note, sprite } from './ui.js';
import { createMap, use3d } from './map.js';
import { boundsOf, middleTile, patches } from './tiles.js';

const main = document.getElementById('pubMain'), id = new URLSearchParams(location.search).get('id') || '';
const signedIn = (() => { try { return !!localStorage.getItem('zoneruns-web-auth'); } catch { return false; } })();
setLang(getLang());

const words = () => {
  const signIn = document.getElementById('pubSignIn'), get = document.getElementById('pubGet');
  signIn.textContent = signedIn ? t('Open ZoneRuns') : t('Sign in'); if (signedIn) signIn.href = '/#/';
  get.textContent = t('Get the app');
};
const closed = (title, text) => main.replaceChildren(h('div', { class: 'wrap page' }, h('h1', { text: title }), note(text), h('div', { class: 'row' }, btn(t('What is ZoneRuns?'), { href: '/' }))));

const load = async () => {
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) return null;
  const cfg = window.ZONERUNS_CONFIG || {}, client = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
  const { data, error } = await client.rpc('get_public_profile', { p_user_id: id });
  if (error && error.code !== 'PGRST202') throw error;
  return data || null;
};

const draw = async (box, p, color, cells) => {
  const phone = window.innerWidth < 760, m = await createMap(box, { threeD: use3d(), streets: false, interactive: false, center: [0, 0] });
  const patch = patches(cells)[0], skin = p.hex_skin && p.hex_skin !== 'solid' ? p.hex_skin : null, middle = middleTile(patch);
  const level = (cells.find((c) => c[0] === middle[0] && c[1] === middle[1]) || [])[2];
  m.setTiles(cells.map(([c, r, lv]) => ({ c, r, lv: num(lv) || 1, key: 'land', kind: 'mine', color, skin })));
  m.fit(boundsOf(patch), { padding: phone ? { top: 30, bottom: 30, left: 20, right: 20 } : { top: 50, bottom: 110, left: Math.round(window.innerWidth * 0.36), right: 60 }, maxZoom: 15.5 });
  if (m.threeD) m.map.jumpTo({ zoom: Math.min(15.6, m.map.getZoom() + 0.35) });
  m.setGrid();
  if (p.hero) m.setHero(h('span', { class: 'land__hero' }, sprite(p.hero.slug, num(p.hero.tier) || 1, { lazy: false })), [middle[0], middle[1], level]);
  box.classList.add('is-ready');
};

const show = (p) => {
  const name = p.display_name || p.username || t('A runner'), color = isHex(p.trail_color) && p.trail_color.toLowerCase() !== '#4fc3f7' ? p.trail_color : TEAL;
  const cells = (p.cells || []).filter((c) => Array.isArray(c) && Number.isInteger(c[0]) && Number.isInteger(c[1])), box = h('div', { class: 'land__map' });
  document.title = `${name} · ZoneRuns`;
  const figure = (value, label) => h('div', {}, h('b', { text: value }), h('span', { class: 'note', text: label }));
  main.replaceChildren(h('section', { class: 'land land--pub' }, box, h('div', { class: 'land__fade' }), h('div', { class: 'wrap land__in' }, h('div', { class: 'pub__say' },
    h('div', { class: 'pub__who' }, avatar({ full: name, avatar: p.avatar_url, color }, 'av--l'), h('div', {}, p.title ? h('p', { class: 'land__title', style: { color: isHex(p.title.color) ? p.title.color : null }, text: p.title.name }) : null, h('h1', { text: name }))),
    h('p', { class: 'pub__text' }, num(p.tiles) ? [t('Holds'), ' ', h('b', { text: count(num(p.tiles), 'tileAcc') }), ' ', t('in ZoneRuns.'), h('br'), t('Run a loop and take some of them.')] : t('Holds no tiles yet. Run a loop and be first.')),
    btn(t('Take on {name}', { name }), { href: signedIn ? `/#/u/${id}` : '/#early-access' })))),
  h('section', { class: 'wrap pub__foot' }, h('div', { class: 'pub__nums' }, num(p.week_km) >= 0.05 ? figure(`${fmtKm(num(p.week_km))} km`, t('this week')) : null, num(p.streak) ? figure(count(num(p.streak), 'day'), t('streak')) : null, num(p.badge_count) ? figure(String(num(p.badge_count)), count(num(p.badge_count), 'badge').replace(/^\S+\s/, '')) : null, num(p.rank) && num(p.tiles) ? figure(ordinal(num(p.rank)), t('overall')) : null),
    h('div', { class: 'pub__medals' }, (p.badges || []).map((b) => medal(b, { label: false })))));
  if (cells.length) draw(box, p, color, cells).catch(() => box.classList.add('is-ready'));
};

words();
load().then((p) => (p ? show(p) : closed(t('This page is private'), t('The runner hasn’t turned on their public page, or the link is wrong.'))))
  .catch(() => closed(t('This page didn’t load'), t('Check your connection and try again.')));
