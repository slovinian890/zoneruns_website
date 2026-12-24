/* Feed: what the runners you follow did, with reactions and comments. */
import { count, t } from './i18n.js';
import { dayName, fmtClock, h, icon, nf, safeImg } from './util.js';
import { friendly } from './data.js';
import { avatar, bones, btn, busy, card, isAutoTitle, note, pageHead, runCard, tabs, toast } from './ui.js';

const REACTIONS = [['fire', 'flame', 'Fire'], ['crown', 'crown', 'Crown'], ['swords', 'swords', 'Challenge'], ['skull', 'skull', 'Brutal']];
const REASONS = ['Spam', 'Harassment or hate', 'Nudity or sexual content', 'Something else'];
const when = (iso) => { const d = new Date(iso); return `${dayName(new Date(d.getFullYear(), d.getMonth(), d.getDate()))}, ${fmtClock(d)}`; };

/** The small menu on other people's posts, comments and profiles. */
export const moreMenu = (d, { type, id, userId, name, done }) => {
  const box = h('details', { class: 'more' }, h('summary', { 'aria-label': t('More') }, '···'));
  const pop = h('div', { class: 'more__pop' });
  const first = () => pop.replaceChildren(h('button', { type: 'button', text: t('Report'), onclick: why }), h('button', { type: 'button', text: t('Block {name}', { name }), onclick: (e) => busy(e.currentTarget, async () => { await d.block(userId); toast(t('{name} is blocked. You won’t see each other’s posts.', { name })); box.open = false; done(); }) }));
  const why = () => pop.replaceChildren(h('p', { class: 'note', text: t('What is wrong with it?') }), ...REASONS.map((r) => h('button', { type: 'button', text: t(r), onclick: (e) => busy(e.currentTarget, async () => { await d.report(type, id, userId, r); toast(t('Thanks. We’ll look at it.')); box.open = false; first(); }) })));
  first(); box.append(pop);
  return box;
};

const comments = (ctx, post, onCount) => {
  const { d } = ctx, list = h('div', { class: 'cms' }, bones(30)), field = h('input', { class: 'inp', type: 'text', maxlength: 500, autocomplete: 'off', placeholder: t('Write a comment'), 'aria-label': t('Write a comment') });
  const load = async () => {
    const rows = await d.comments(post.id); if (!ctx.alive()) return; onCount(rows.length);
    list.replaceChildren(...rows.map((c) => { const p = d.person(c.profiles || {}, c.user_id); return h('div', { class: 'cm' }, avatar(p, 'av--s'), h('div', {}, h('b', { text: p.name }), ' ', h('span', { text: c.content })), c.user_id === d.uid ? h('button', { type: 'button', class: 'x', 'aria-label': t('Delete comment'), onclick: (e) => busy(e.currentTarget, async () => { await d.deleteComment(c.id); await load(); }) }, icon('x')) : moreMenu(d, { type: 'comment', id: c.id, userId: c.user_id, name: p.full, done: load })); }));
  };
  load().catch((e) => list.replaceChildren(note(friendly(e))));
  return h('div', { class: 'post__cms' }, list, h('form', { onsubmit: async (e) => { e.preventDefault(); const v = field.value.trim(); if (!v || field.disabled) return; field.disabled = true; try { await d.addComment(post.id, v); field.value = ''; await load(); } catch (x) { toast(friendly(x), 'bad'); } field.disabled = false; field.focus(); } }, field));
};

const postCard = (ctx, p, runInfo) => {
  const { d } = ctx, who = d.person(p.profiles || {}, p.user_id), color = d.colorOf(p.user_id, p.profiles && p.profiles.trail_color), foot = h('div', { class: 'post__do' }), el = h('article', { class: 'card post' });
  const talk = h('button', { type: 'button', class: 'react', 'aria-expanded': 'false', onclick: () => { const open = el.querySelector('.post__cms'); if (open) open.remove(); else el.append(comments(ctx, p, (n) => { p.comments = n; paint(); })); talk.setAttribute('aria-expanded', String(!open)); } });
  const paint = () => {
    talk.replaceChildren(icon('chat'), h('span', { text: p.comments ? count(p.comments, 'comment') : t('Comment') }));
    foot.replaceChildren(...REACTIONS.map(([key, ico, label]) => h('button', { type: 'button', class: `react react--${key}`, 'aria-pressed': String(p.reaction === key), title: t(label), 'aria-label': `${t(label)}, ${nf(p.counts[key] || 0)}`, onclick: (e) => busy(e.currentTarget, async () => {
      const was = p.reaction, next = was === key ? null : key; await d.react(p.id, next); if (was) p.counts[was] -= 1; if (next) p.counts[next] = (p.counts[next] || 0) + 1; p.reaction = next; paint(); }) }, icon(ico), p.counts[key] ? h('span', { text: nf(p.counts[key]) }) : null)), talk);
  };
  paint();
  let run = null;
  if (runInfo && runInfo.numbers) { run = runCard({ ...runInfo.numbers, title: isAutoTitle(p.title) ? null : p.title }, runInfo, { color, photos: ctx.photos, href: `#/runs/${p.run_id}` }); run.classList.add('rc--wide'); }
  const img = safeImg(p.image_url), text = [!run && p.title ? h('h2', { text: p.title }) : null, p.content ? h('p', { text: p.content }) : null].filter(Boolean);
  el.append(h('header', { class: 'post__head' }, avatar(who), h('div', {}, who.me ? h('b', { text: who.name }) : h('a', { href: `#/u/${p.user_id}` }, h('b', { text: who.name })), h('span', { class: 'note', text: when(p.created_at) })), who.me ? null : moreMenu(d, { type: 'post', id: p.id, userId: p.user_id, name: who.full, done: () => el.remove() })), ...text, img ? h('img', { class: 'post__img', src: img, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' }) : '', run || '', foot);
  return el;
};

export const page = async (ctx) => {
  const { d } = ctx, list = h('div', { class: 'feed__list' }), more = btn(t('Show more'), { kind: 'line', onclick: () => busy(more, () => load()) }); let who = d.S.following > 0 ? 'following' : 'all', at = 0;
  const load = async () => {
    const mine = who, got = await d.feed(who, at), cards = await d.runCards(got.posts.map((p) => p.run_id).filter(Boolean)).catch(() => new Map()); if (!ctx.alive() || mine !== who) return;
    if (!at) list.replaceChildren(); at += 1; list.append(...got.posts.map((p) => postCard(ctx, p, cards.get(p.run_id)))); more.hidden = !got.more;
    if (!list.children.length) list.append(card(null, note(who === 'following' ? t('Nothing here yet. Follow a runner and their runs show up.') : t('No posts yet.'))));
  };
  const search = h('input', { class: 'inp', type: 'search', placeholder: t('Name'), 'aria-label': t('Find a runner') }), found = h('div', { class: 'stack' }); let wait = null;
  const look = async () => {
    const q = search.value; let rows = (await d.searchRunners(q).catch(() => [])).map((r) => ({ ...r, id: r.id })); if (!ctx.alive() || q !== search.value) return;
    if (q.trim().length < 2) { rows = await d.toFollow().catch(() => []); if (!rows.length) rows = d.S.board.filter((r) => r.user_id !== d.uid).slice(0, 5).map((r) => ({ ...r, id: r.user_id })); if (!ctx.alive() || q !== search.value) return; }
    found.replaceChildren(...(rows.length ? rows.map((r) => { const p = d.person(r, r.id); return h('a', { class: 'listrow', href: `#/u/${r.id}` }, avatar(p, 'av--s'), h('b', { text: p.full })); }) : [note(t('Nobody with that name.'))]));
  };
  search.addEventListener('input', () => { clearTimeout(wait); wait = setTimeout(look, 300); }); look(); list.append(bones(240, 240)); more.hidden = true; load().catch((e) => list.replaceChildren(note(friendly(e))));
  return h('div', { class: 'wrap page' }, pageHead(t('Feed'), null, tabs([['following', t('Following')], ['all', t('Everyone')]], who, (v) => { who = v; at = 0; more.hidden = true; list.replaceChildren(bones(240, 240)); load().catch((e) => list.replaceChildren(note(friendly(e)))); }, t('Whose posts'))),
    h('div', { class: 'feed' }, h('div', {}, list, h('p', { class: 'center' }, more)), h('aside', {}, card(t('Find a runner'), search, found))));
};
