/* Settings: name, photo, weekly goal, privacy, map, language, and the way out. */
import { getLang, setLang, t } from './i18n.js';
import { fmtKm, h, num, store as saved } from './util.js';
import { ask, avatar, btn, busy, card, note, pageHead, tabs, toast, toggle } from './ui.js';
import { use3d } from './map.js';
import { alertsOn, askForAlerts } from './alerts.js';

/** Cuts a photo to a square and makes it small. The original never leaves the computer. */
const squarePhoto = async (file) => {
  if (!/^image\//.test(file.type) || file.size > 25e6) throw new Error(t('Pick a picture smaller than 25 MB.'));
  const img = await createImageBitmap(file).catch(() => { throw new Error(t('This picture can’t be read. Try a JPG or PNG.')); }), side = Math.min(img.width, img.height), cv = h('canvas', { width: 512, height: 512 });
  cv.getContext('2d').drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, 512, 512);
  return new Promise((ok, no) => cv.toBlob((b) => (b ? ok(b) : no(new Error('photo'))), 'image/jpeg', 0.88));
};
const field = (label, input, hint) => h('label', { class: 'fieldcol' }, label, input, hint ? h('small', { text: hint }) : null);

export const page = async (ctx) => {
  const { d } = ctx, p = d.S.profile, [priv, link] = await Promise.all([d.privacy().catch(() => null), d.publicLink().then((x) => ({ on: !!(x && x.enabled) }), () => null)]);
  const name = h('input', { class: 'inp', type: 'text', maxlength: 40, autocomplete: 'off', value: p.display_name || '' }), user = h('input', { class: 'inp', type: 'text', maxlength: 30, autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', value: p.username || '' }), bio = h('textarea', { class: 'inp', maxlength: 200, rows: 3 }, p.bio || ''), pic = h('div', { class: 'photo' }), file = h('input', { type: 'file', accept: 'image/*', hidden: true });
  const face = () => pic.replaceChildren(avatar({ full: d.nameOf(d.S.profile), avatar: d.S.profile.avatar_url, color: d.myColor() }, 'av--l'), change, d.S.profile.avatar_url ? drop : '');
  const change = btn(t('Change photo'), { kind: 'line', small: true, ico: 'camera', onclick: () => file.click() }), drop = btn(t('Remove'), { kind: 'line', small: true, onclick: () => busy(drop, async () => { await d.saveProfile({ avatar_url: null }); face(); }) });
  file.addEventListener('change', () => { const f = file.files[0]; file.value = ''; if (f) busy(change, async () => { await d.uploadPhoto(await squarePhoto(f)); face(); toast(t('New photo saved.')); }); }); face();
  const save = btn(t('Save'), { onclick: () => busy(save, async () => {
    const u = user.value.trim(), patch = { display_name: name.value.trim() || null, bio: bio.value.trim() || null }; if (u !== p.username) { if (!/^[\p{L}\p{N}_.-]{3,30}$/u.test(u)) throw new Error(t('A username has 3 to 30 letters, numbers, dots or dashes.')); patch.username = u; }
    await d.saveProfile(patch); toast(t('Saved.')); }) });
  const goalOut = h('b', {}), goal = h('input', { type: 'range', min: 0, max: 100, step: 5, value: Math.min(100, num(d.S.stats.weekly_goal_km)), 'aria-label': t('Weekly goal') }), showGoal = () => { goalOut.textContent = +goal.value ? `${goal.value} km` : t('No goal'); goal.style.setProperty('--p', `${goal.value}%`); };
  goal.addEventListener('input', showGoal); goal.addEventListener('change', () => d.saveGoal(+goal.value).then(() => toast(t('Weekly goal saved.')), () => toast(t('Something went wrong. Please try again.'), 'bad'))); goalOut.textContent = `${fmtKm(num(d.S.stats.weekly_goal_km))} km`; showGoal();
  const flip = (key) => async (on, input) => { try { await d.savePrivacy({ [key]: on }); } catch { input.checked = !on; toast(t('Something went wrong. Please try again.'), 'bad'); } };
  const url = `${location.origin}/u?id=${d.uid}`, copy = btn(t('Copy link'), { kind: 'line', small: true, ico: 'link', disabled: !(link && link.on), onclick: async () => { try { await navigator.clipboard.writeText(url); toast(t('Copied. Send it to a friend.')); } catch { toast(url); } } });
  const wipe = btn(t('Delete account'), { kind: 'danger', small: true, ico: 'trash', onclick: async () => { if (await ask({ title: t('Delete your account?'), text: t('Your runs, tiles, heroes, coins, badges and posts are gone for good, in the app too. Nobody can bring them back.'), yes: t('Delete everything'), danger: true, typed: 'DELETE' })) busy(wipe, async () => { await d.deleteAccount(); location.hash = ''; location.reload(); }); } });
  const alerts = toggle(t('Tell me when someone takes my tiles'), alertsOn(), async (on, input) => { const ok = await askForAlerts(on); input.checked = ok; if (on && !ok) toast(t('Your browser blocks notifications from this site.'), 'bad'); });
  return h('div', { class: 'wrap page page--slim' }, pageHead(t('Settings')), card(t('Profile'), pic, file, field(t('Name'), name), field(t('Username'), user), field(t('About you'), bio), h('p', {}, save), h('a', { class: 'link', href: '#/profile', text: t('Title, banner, colour and showcase') })),
    card(t('Weekly goal'), h('div', { class: 'goalrow' }, goal, goalOut)),
    card(t('Alerts'), alerts, note(t('Works while ZoneRuns is open in a tab, also in the background. With every tab closed, only the app can tell you.'))),
    priv ? card(t('Who sees what'), toggle(t('My profile'), priv.profile_visible !== false, flip('profile_visible')), toggle(t('My numbers'), priv.stats_visible !== false, flip('stats_visible')), toggle(t('My runs'), priv.runs_visible !== false, flip('runs_visible')), toggle(t('My badges'), priv.achievements_visible !== false, flip('achievements_visible'))) : null,
    link ? card(t('Public page'), toggle(t('Anyone with the link can see my land'), link.on, async (on, input) => { try { await d.setPublicLink(on); link.on = on; copy.disabled = !on; } catch { input.checked = !on; toast(t('Something went wrong. Please try again.'), 'bad'); } }), note(t('It shows your name, photo, hero, badges and the shape of your land. No streets, no place names, no map position.')), h('p', {}, copy)) : null,
    card(t('This browser'), h('div', { class: 'fieldrow' }, h('span', { text: t('Language') }), tabs([['en', 'English'], ['sl', 'Slovenščina']], getLang(), (v) => { setLang(v); location.reload(); }, t('Language'))), toggle(t('Land in 3D'), use3d(), (on) => { saved.set('3d', on); toast(on ? t('Your land is in 3D.') : t('Your land is flat. Easier on slow phones.')); })),
    card(t('Account'), h('div', { class: 'row' }, btn(t('Sign out'), { kind: 'line', small: true, onclick: () => d.signOut() }), wipe)));
};
