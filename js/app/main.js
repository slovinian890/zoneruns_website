/* The signed-in site: header, menu, pages. Loaded by js/account.js once there is a session. */
import { count, getLang, setLang, t } from './i18n.js';
import { fmtClock, dayName, h, icon, nf, num, s } from './util.js';
import { createStore, friendly } from './data.js';
import { avatar, bones, btn, note, rollTo, toast } from './ui.js';
import { createPhotos } from './photos.js';
import { attackRow, attackTiles } from './home.js';
import { tell } from './alerts.js';

const MENU = [['', 'Home', 'hex'], ['map', 'Map', 'route'], ['runs', 'Runs', 'run'], ['heroes', 'Heroes', 'shield'], ['clan', 'Clan', 'people'], ['feed', 'Feed', 'feed']];
const PAGES = {
  '': () => import('./home.js').then((m) => m.page), map: () => import('./mappage.js').then((m) => m.page), runs: (args) => import('./runs.js').then((m) => (args.length ? m.runPage : m.page)), month: () => import('./runs.js').then((m) => m.monthPage),
  heroes: () => import('./heroes.js').then((m) => m.page), clan: () => import('./clan.js').then((m) => m.page), feed: () => import('./feed.js').then((m) => m.page), settings: () => import('./settings.js').then((m) => m.page),
  profile: () => import('./profile.js').then((m) => m.page), u: () => import('./profile.js').then((m) => m.otherPage), ranks: () => import('./profile.js').then((m) => m.ranksPage), badges: () => import('./profile.js').then((m) => m.badgesPage), coins: () => import('./profile.js').then((m) => m.coinsPage),
};
const logo = () => s('svg', { class: 'logo', viewBox: '0 0 32 32', 'aria-hidden': 'true' },
  s('defs', {}, s('linearGradient', { id: 'appLogo', x1: 0, y1: 0, x2: 1, y2: 1 }, s('stop', { offset: 0, 'stop-color': '#14b8a6' }), s('stop', { offset: 1, 'stop-color': '#E8C23C' }))),
  s('path', { fill: 'url(#appLogo)', 'fill-rule': 'evenodd', d: 'M16 2l12.12 7v14L16 30 3.88 23V9L16 2zm0 6.6L9.6 12.3v7.4l6.4 3.7 6.4-3.7v-7.4L16 8.6z' }), s('circle', { cx: 16, cy: 16, r: 2.3, fill: '#E8C23C' }));
const PARENT = { month: 'runs', ranks: '', badges: '', coins: '' }, FULL = new Set(['map']);
const parse = () => { const m = /^#\/([a-z]*)(?:\/(.*))?$/.exec(location.hash); return m && PAGES[m[1]] ? { name: m[1], args: m[2] ? m[2].split('/').map(decodeURIComponent) : [] } : { name: '', args: [] }; };

export const start = async ({ client, session, root }) => {
  const d = createStore({ client, session }), title = document.title;
  let turn = 0, cleanups = [], photos = createPhotos(), stopped = false, away = 0; const offs = [];
  setLang(getLang());

  const view = h('main', { class: 'view', id: 'appMain', tabindex: '-1' }), skeleton = () => h('div', { class: 'wrap page' }, bones(56, 180, 220, 220));
  root.replaceChildren(h('header', { class: 'top' }, h('a', { class: 'top__brand', href: '#/' }, logo(), h('span', { text: 'ZoneRuns' }))), view); view.append(skeleton()); root.hidden = false;
  const leave = () => { cleanups.forEach((fn) => { try { fn(); } catch (e) { console.warn('ZoneRuns:', e); } }); cleanups = []; };
  const stop = () => { stopped = true; turn += 1; leave(); offs.forEach((fn) => fn()); photos.destroy(); root.replaceChildren(); root.hidden = true; document.title = title; document.documentElement.lang = 'en'; document.documentElement.classList.remove('is-mappage', 'is-home'); };

  try { await d.load(); } catch (e) {
    if (stopped) return { stop };
    if (e.expired) { await client.auth.signOut({ scope: 'local' }); return { stop }; }
    view.replaceChildren(h('div', { class: 'wrap page' }, h('h1', { text: t('Your land didn’t load') }), note(friendly(e.message === 'unavailable' ? '' : e)), h('div', { class: 'row' }, btn(t('Try again'), { onclick: () => location.reload() }), btn(t('Sign out'), { kind: 'line', onclick: () => d.signOut() })))); return { stop };
  }
  if (stopped) return { stop };

  /* ── header and menu ── */
  const pop = (button, box) => {
    const close = () => { box.hidden = true; button.setAttribute('aria-expanded', 'false'); };
    button.setAttribute('aria-expanded', 'false'); box.hidden = true;
    button.addEventListener('click', (e) => { e.stopPropagation(); const open = box.hidden; document.dispatchEvent(new CustomEvent('zr-close')); if (open) { box.hidden = false; button.setAttribute('aria-expanded', 'true'); box.dispatchEvent(new CustomEvent('open')); } });
    const outside = (e) => { if (!box.hidden && !box.contains(e.target)) close(); }, esc = (e) => { if (e.key === 'Escape' && !box.hidden) { close(); button.focus(); } };
    document.addEventListener('click', outside); document.addEventListener('keydown', esc); document.addEventListener('zr-close', close); window.addEventListener('hashchange', close);
    offs.push(() => { document.removeEventListener('click', outside); document.removeEventListener('keydown', esc); document.removeEventListener('zr-close', close); window.removeEventListener('hashchange', close); });
    return h('div', { class: 'ppo' }, button, box);
  };
  const badge = h('b', { class: 'bell__n' }), bell = h('button', { type: 'button', class: 'bell' }, icon('bell'), badge), bellBox = h('div', { class: 'pop__box pop__box--bell' }), coinN = h('b'), who = h('button', { type: 'button', class: 'top__me', 'aria-label': t('Your account') });
  const drawBell = () => { const n = d.unread(); badge.textContent = n > 9 ? '9+' : n; badge.hidden = !n; bell.setAttribute('aria-label', n ? t('Alerts, {n} new', { n }) : t('Alerts')); };
  bellBox.addEventListener('open', async () => {
    const list = d.S.attacks.slice(0, 8), fresh = new Set(list.filter((a) => !a.read_at).map((a) => a.id)); await d.loadPeople(list.map((a) => a.attacker_id));
    bellBox.replaceChildren(h('h2', { text: t('Alerts') }), list.length ? h('ul', { class: 'since__list' }, list.map((a) => { const x = attackRow(d, a); return h('li', { class: fresh.has(a.id) ? 'is-new' : null }, avatar(x.person), h('div', {}, h('b', { text: x.title }), h('span', { class: 'note', text: [a.place_label, `${dayName(new Date(x.at.getFullYear(), x.at.getMonth(), x.at.getDate()))}, ${fmtClock(x.at)}`].filter(Boolean).join('. ') }))); })) : note(t('Quiet. Nobody touched your tiles.')), list.length ? btn(t('See them on the map'), { kind: 'line', small: true, cls: 'b--wide', href: '#/map/attacks' }) : '');
    d.markRead().catch(() => {});
  });
  const drawMe = () => who.replaceChildren(avatar({ full: d.nameOf(d.S.profile), avatar: d.S.profile.avatar_url, color: d.myColor() }));
  const meBox = h('nav', { class: 'pop__box pop__box--me', 'aria-label': t('Your account') }, h('a', { href: '#/profile', text: t('Your profile') }), h('a', { href: '#/ranks', text: t('Ranking') }), h('a', { class: 'only-phone', href: '#/feed', text: t('Feed') }), h('a', { href: '#/badges', text: t('Badges') }), h('a', { href: '#/settings', text: t('Settings') }), h('button', { type: 'button', text: t('Sign out'), onclick: () => d.signOut() }));
  const links = (cls, items, icons) => h('nav', { class: cls, 'aria-label': t('Menu') }, items.map(([k, label, ico]) => h('a', { href: `#/${k}`, 'data-k': k }, icons ? icon(ico) : null, h('span', { text: t(label) })))), top = links('top__nav', MENU, false), tabsBar = links('tabbar', MENU.slice(0, 5), true);
  drawBell(); drawMe(); coinN.textContent = nf(d.coins()); coinN.dataset.n = d.coins();
  root.replaceChildren(h('a', { class: 'skiplink', href: '#appMain', text: t('Skip to content'), onclick: (e) => { e.preventDefault(); view.focus(); } }), h('header', { class: 'top' }, h('a', { class: 'top__brand', href: '#/' }, logo(), h('span', { text: 'ZoneRuns' })), top,
    h('div', { class: 'top__right' }, pop(bell, bellBox), h('a', { class: 'top__coins', href: '#/coins', 'aria-label': t('Coins') }, icon('coin'), coinN), pop(who, meBox))), view, h('footer', { class: 'foot' }, h('div', { class: 'wrap' }, h('span', { text: '© 2026 ZoneRuns' }), h('a', { href: '/privacy', text: t('Privacy Policy') }), h('a', { href: '/terms', text: t('Terms of Use') }))), tabsBar);
  offs.push(d.on('coins', (n) => rollTo(coinN, n)), d.on('attacks', drawBell), d.on('profile', drawMe), d.on('look', drawMe));

  /* ── pages ── */
  const show = async (focus = true) => {
    const { name, args } = parse(), mine = turn += 1, alive = () => mine === turn && !stopped; leave(); const own = cleanups;
    const at = name in PARENT ? PARENT[name] : name; root.querySelectorAll('.top__nav a, .tabbar a').forEach((a) => { if (a.dataset.k === at) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
    document.documentElement.classList.toggle('is-mappage', FULL.has(name)); document.documentElement.classList.toggle('is-home', !name); const item = MENU.find((x) => x[0] === name); document.title = item && item[0] ? `${t(item[1])} · ZoneRuns` : 'ZoneRuns';
    const wait = setTimeout(() => { if (alive()) view.replaceChildren(skeleton()); }, 120);
    const ctx = { d, photos, alive, cleanup: (fn) => { if (alive()) own.push(fn); else fn(); }, go: (hash, force) => { if (location.hash === hash || (force && hash === location.hash)) show(false); else location.hash = hash; } };
    try { const render = await PAGES[name](args), el = await render(ctx, args); clearTimeout(wait); if (!alive()) return; view.replaceChildren(el); if (focus) { window.scrollTo(0, 0); view.focus({ preventScroll: true }); } } catch (e) {
      clearTimeout(wait); if (!alive()) return; console.error('ZoneRuns:', e);
      view.replaceChildren(h('div', { class: 'wrap page' }, h('h1', { text: t('This page didn’t load') }), note(friendly(e)), h('p', {}, btn(t('Try again'), { onclick: () => show() }))));
    }
  };
  const onHash = () => show(); window.addEventListener('hashchange', onHash); offs.push(() => window.removeEventListener('hashchange', onHash));
  const back = async () => { if (document.hidden) { away = Date.now(); return; } if (!away || Date.now() - away < 3e5) return; away = 0; const at = parse().name; await d.load().catch(() => {}); drawBell(); rollTo(coinN, d.coins()); if (!at && !stopped) show(false); };
  document.addEventListener('visibilitychange', back); offs.push(() => document.removeEventListener('visibilitychange', back));
  offs.push(d.watchAttacks((a) => { const x = attackRow(d, a), n = num(attackTiles(d, a)); toast(x.title, 'bad', { label: t('Show'), run: () => { location.hash = '#/map/attacks'; } }); tell(x.title, a.place_label || count(n, 'tile'), () => { location.hash = '#/map/attacks'; }); }));
  await show();
  return { stop };
};
