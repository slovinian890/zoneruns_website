/* Clan: its land, who holds what, the weekly fight, and the chat. */
import { count, t } from './i18n.js';
import { dayKey, fmtArea, fmtClock, fmtDate, h, isHex, num, placeWord, signed } from './util.js';
import { friendly, TRAIL_COLORS } from './data.js';
import { ask, bars, bones, btn, busy, card, note, pageHead, sprite, tabs, toast } from './ui.js';
import { createMap, use3d } from './map.js';
import { boundsOf, keyOf, middleTile, patches } from './tiles.js';

const reload = (ctx) => ctx.go('#/clan', true);

const without = (ctx) => {
  const { d } = ctx, code = h('input', { class: 'inp', type: 'text', autocomplete: 'off', maxlength: 24, placeholder: t('Invite code'), 'aria-label': t('Invite code') }), name = h('input', { class: 'inp', type: 'text', maxlength: 40, 'aria-label': t('Clan name') }), about = h('input', { class: 'inp', type: 'text', maxlength: 140, 'aria-label': t('One line about it') }), open = h('input', { type: 'checkbox', checked: true }), found = h('div', { class: 'stack' }), search = h('input', { class: 'inp', type: 'search', placeholder: t('Clan name'), 'aria-label': t('Find a clan') }); let color = TRAIL_COLORS[6];
  const join = btn(t('Join'), { onclick: () => busy(join, async () => { if (!code.value.trim()) return; await d.joinClan(code.value.trim()); toast(t('Welcome to {name}.', { name: d.S.group.name })); reload(ctx); }) });
  const make = btn(t('Start the clan'), { onclick: () => busy(make, async () => { if (name.value.trim().length < 2) { toast(t('Give the clan a name first.'), 'bad'); return; } await d.createClan({ p_name: name.value.trim(), p_description: about.value.trim() || null, p_color: color, p_is_public: open.checked }); toast(t('{name} is ready. Invite people with its code.', { name: name.value.trim() })); reload(ctx); }) });
  const look = async () => {
    const list = await d.publicClans(search.value).catch(() => []); if (!ctx.alive()) return;
    found.replaceChildren(...(list.length ? list.map((g) => { const full = num(g.member_count) >= num(g.member_limit || 30), b = btn(full ? t('Full') : t('Join'), { small: true, kind: 'line', disabled: full || !g.invite_code, onclick: () => busy(b, async () => { await d.joinClan(g.invite_code); toast(t('Welcome to {name}.', { name: g.name })); reload(ctx); }) }); return h('div', { class: 'listrow' }, h('i', { class: 'dot', style: { '--c': isHex(g.color) ? g.color : '#E8C23C' } }), h('div', {}, h('b', { text: g.name }), h('span', { class: 'note', text: [count(num(g.member_count), 'member'), g.description].filter(Boolean).join('. ') })), b); }) : [note(t('No open clan with that name.'))]));
  };
  let wait = null; search.addEventListener('input', () => { clearTimeout(wait); wait = setTimeout(look, 300); }); look();
  const swatches = h('div', { class: 'swatches', role: 'group', 'aria-label': t('Clan colour') }, TRAIL_COLORS.map((c) => h('button', { type: 'button', style: { '--c': c }, 'aria-label': c, 'aria-pressed': String(c === color), onclick: (e) => { color = c; [...swatches.children].forEach((b) => b.setAttribute('aria-pressed', String(b === e.currentTarget))); } })));
  return h('div', { class: 'wrap page' }, pageHead(t('Clan'), t('Hold tiles together with friends and climb the weekly clan list.')), h('div', { class: 'trio-cards' }, card(t('Open clans'), search, found), card(t('Join with a code'), note(t('Ask someone in the clan for it.')), code, join),
    card(t('Start your own'), h('label', { class: 'fieldcol' }, t('Clan name'), name), h('label', { class: 'fieldcol' }, t('One line about it'), about), swatches, h('label', { class: 'checkrow' }, open, h('span', { text: t('Anyone can find and join it') })), make)));
};

const chat = (ctx, g, color) => {
  const { d } = ctx, list = h('div', { class: 'chat__list', role: 'log', tabindex: '0', 'aria-label': t('Clan chat') }, bones(44, 34, 44)), field = h('input', { class: 'inp', type: 'text', maxlength: 2000, autocomplete: 'off', placeholder: t('Write to {name}', { name: g.name }), 'aria-label': t('Write to {name}', { name: g.name }) }), seen = new Set(); let lastDay = '';
  const add = (m) => {
    if (seen.has(m.id)) return; seen.add(m.id); const mine = m.sender_id === d.uid, at = new Date(m.created_at), day = dayKey(at);
    if (day !== lastDay) { lastDay = day; list.append(h('p', { class: 'chat__day', text: fmtDate(at, { weekday: 'short', day: 'numeric', month: 'short' }) })); }
    list.append(h('div', { class: `msg${mine ? ' is-mine' : ''}`, title: fmtClock(at) }, mine ? null : h('b', { style: { color }, text: d.nameOf(m.profiles) }), h('span', { text: m.content }))); list.scrollTop = list.scrollHeight;
  };
  d.messages(g.id).then((rows) => { if (!ctx.alive()) return; list.replaceChildren(); if (!rows.length) list.append(note(t('No messages yet. Say when you run next.'))); rows.forEach(add); }).catch((e) => list.replaceChildren(note(friendly(e))));
  ctx.cleanup(d.listen(`web-chat:${g.id}`, 'group_messages', `group_id=eq.${g.id}`, async (m) => { const p = (await d.loadPeople([m.sender_id])).get(m.sender_id); if (ctx.alive()) add({ ...m, profiles: p }); }));
  const form = h('form', { class: 'chat__form', onsubmit: async (e) => { e.preventDefault(); const text = field.value.trim(); if (!text || field.disabled) return; field.disabled = true; try { const m = await d.sendMessage(g.id, text); field.value = ''; add(m); } catch (x) { toast(friendly(x), 'bad'); } field.disabled = false; field.focus(); } }, field);
  return h('section', { class: 'card chat' }, h('h2', { class: 'card__t', text: t('Clan chat') }), list, form);
};

export const page = async (ctx) => {
  const { d } = ctx; if (!d.S.group) return without(ctx);
  const g = d.S.group, color = d.clanColor(g.color), box = h('div', { class: 'land__map' }), [members, week, cells] = await Promise.all([d.clanStats(g.id).catch(() => []), d.clanBoard().catch(() => []), d.clanTiles(g.id).catch(() => [])]);
  members.sort((a, b) => b.tiles - a.tiles); const total = members.reduce((a, m) => a + m.tiles, 0), holding = members.filter((m) => m.tiles > 0), at = week.findIndex((w) => w.group_id === g.id), rank = at < 0 ? 0 : num(week[at].rank) || at + 1;
  if (cells.length) (async () => {
    const m = await createMap(box, { threeD: use3d(), interactive: false, creditAt: 'top-left' }); ctx.cleanup(m.destroy); if (!ctx.alive()) return;
    const patch = patches(cells)[0], around = boundsOf(patch), w = around[1][0] - around[0][0], tall = around[1][1] - around[0][1]; m.fit(around, { padding: window.innerWidth < 760 ? { top: 150, bottom: 60, left: 0, right: 0 } : { top: 40, bottom: 130, left: 330, right: 270 }, maxZoom: 15 }); if (m.threeD && window.innerWidth >= 760) m.map.jumpTo({ zoom: Math.min(15.2, m.map.getZoom() + 0.85) });
    m.setTiles(cells.map((q) => ({ ...d.cellTile(q, color), key: `g:${g.id}`, kind: 'clan', mine: false, name: g.name }))); box.classList.add('is-ready');
    const lead = holding[0] ? await d.profileCard(holding[0].id).catch(() => null) : null; if (!ctx.alive()) return; if (lead && lead.hero) m.setHero(h('span', { class: 'land__hero land__hero--s' }, sprite(lead.hero.slug, num(lead.hero.tier), { lazy: false })), middleTile(patch));
    const got = await d.tilesIn([[around[0][0] - w, around[0][1] - tall], [around[1][0] + w, around[1][1] + tall * 1.4]], { isStale: () => !ctx.alive() }).catch(() => null); if (got && ctx.alive()) { const have = new Set(got.tiles.map((q) => keyOf(q.c, q.r))); m.setTiles([...got.tiles, ...m.tiles.filter((q) => !have.has(keyOf(q.c, q.r)))]); }
  })().catch(() => {});
  const side = tabs([['me', t('You')], ['clan', g.name]], d.S.profile.active_group_id === g.id ? 'clan' : 'me', async (v) => { try { await d.setTilesFor(v === 'clan' ? g.id : null); toast(v === 'clan' ? t('Your next tiles go to {name}.', { name: g.name }) : t('Your next tiles go to you.')); } catch (e) { toast(friendly(e), 'bad'); reload(ctx); } }, t('Your next tiles go to')); side.style.setProperty('--on', color);
  const first = week[0], gap = first && rank > 1 ? d.toTiles(first.net_m2) - d.toTiles(week[at].net_m2) : 0, rows = week.slice(0, 4); if (rank > 4) rows.splice(3, 1, week[at]);
  const code = g.invite_code ? btn(t('Copy invite code'), { kind: 'line', small: true, ico: 'link', onclick: async () => { try { await navigator.clipboard.writeText(g.invite_code); toast(t('Copied. Send it to a friend.')); } catch { toast(g.invite_code); } } }) : null;
  const leave = g.role === 'owner' ? null : btn(t('Leave clan'), { kind: 'line', small: true, onclick: async () => { if (await ask({ title: t('Leave {name}?', { name: g.name }), text: t('Your tiles stay with whoever holds them now. You need the code to come back.'), yes: t('Leave clan'), danger: true })) busy(leave, async () => { await d.leaveClan(g.id); reload(ctx); }); } });
  const others = d.S.groups.length > 1 ? tabs(d.S.groups.map((x) => [x.id, x.name]), g.id, (id) => { d.S.group = d.S.groups.find((x) => x.id === id); reload(ctx); }, t('Your clans')) : null;
  return h('div', { class: 'clan' }, h('section', { class: `land land--clan${cells.length ? '' : ' land--bare'}` }, box, h('div', { class: 'land__fade' }), h('div', { class: 'wrap land__in' }, h('div', { class: 'clan__say' }, h('p', { style: { color }, text: t('{n} of {all} members', { n: num(g.member_count) || members.length, all: num(g.member_limit) || 30 }) }), h('h1', { text: g.name }),
      h('p', { class: 'land__nums' }, h('b', { text: count(total, 'tile') }), total ? ` ${fmtArea(total * d.tileSize())}` : '', rank ? `, ${t('{place} this week', { place: placeWord(rank) })}` : ''), others), h('div', { class: 'clan__switch' }, h('p', { class: 'note', text: t('Your next tiles go to') }), side))),
    h('div', { class: 'wrap trio-cards clan__cards' }, h('section', { class: 'card' }, h('h2', { class: 'card__t', text: t('Who holds what') }), holding.length ? bars(holding.slice(0, 8).map((m) => ({ person: m, value: m.tiles, color, avatarColor: m.me ? null : d.shade(color, '#000000', 0.45) }))) : note(t('Nobody has tiles for the clan yet.')), members.length > holding.length && holding.length ? note(t('{members} without tiles yet', { members: count(members.length - holding.length, 'member') })) : null),
      h('section', { class: 'card' }, h('h2', { class: 'card__t', text: t('Clans this week') }), rows.length ? h('ol', { class: 'clanrows' }, rows.map((w) => { const me = w.group_id === g.id; return h('li', { class: me ? 'is-me' : null }, h('span', { text: num(w.rank) || week.indexOf(w) + 1 }), h('b', { style: { color: me ? color : null }, text: w.name }), h('span', { text: `${signed(d.toTiles(w.net_m2))} ${count(d.toTiles(w.net_m2), 'tile').replace(/^\S+ /, '')}` })); })) : note(t('No clan has taken tiles in the last 7 days.')),
        note(!g.is_public ? t('Private clans aren’t on this list.') : gap > 0 ? t('{tiles} behind first, counted over the last 7 days', { tiles: count(gap, 'tile') }) : rank === 1 ? t('You lead, counted over the last 7 days') : t('Counted over the last 7 days'))),
      chat(ctx, g, color)), h('div', { class: 'wrap row clan__foot' }, code, leave));
};
