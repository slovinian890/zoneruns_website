/* Home: your land first, then what changed, today, rivals, hero, running, and three quiet cards. */
import { count, t } from './i18n.js';
import { addDays, dayKey, dayName, either, fmtArea, fmtClock, fmtDate, fmtKm, fmtTime, h, icon, mondayOf, nf, num, placeWord, reduceMotion, signed, today } from './util.js';
import { costToFinal, MAX_FORM, RARITY } from './data.js';
import { accentOf, avatar, bars, bones, btn, busy, card, coinRows, groupCoins, heatLegend, heatYear, hexMark, medal, note, pedestal, ring, runCard, sprite, toast, weeksChart } from './ui.js';
import { createMap, use3d } from './map.js';
import { boundsOf, tileArea } from './tiles.js';

/* ───────── What happened ───────── */
export const attackTiles = (d, a) => num(a.zones_lost) || d.toTiles(a.area_m2);
export const attackRow = (d, a) => {
  const who = { id: a.attacker_id, name: a.attacker_display_name || a.attacker_username || t('Someone'), color: d.colorOf(a.attacker_id) }, at = new Date(a.created_at);
  return { person: who, title: t('{name} took {tiles}', { name: who.name, tiles: count(attackTiles(d, a), 'tileAcc') }), sub: [a.place_label, fmtClock(at)].filter(Boolean).join(', '), at };
};
const sinceYesterday = (d) => {
  const from = addDays(today(), -1), rows = d.S.attacks.filter((a) => new Date(a.created_at) >= from).map((a) => ({ ...attackRow(d, a), attack: true }));
  const paid = d.S.coinsLog.filter((c) => c.kind === 'bounty_payout' && new Date(c.created_at) >= from);
  if (paid.length) rows.push({ coin: true, title: paid.length > 1 ? t('You collected {n}', { n: count(paid.length, 'bounty') }) : t('You collected a bounty'), sub: count(paid.reduce((a, c) => a + num(c.amount), 0), 'coin'), at: new Date(paid[0].created_at) });
  return rows.sort((a, b) => !!a.coin - !!b.coin || b.at - a.at);
};
const eventRow = (x) => h('li', {}, x.coin ? h('span', { class: 'since__coin' }, icon('coin')) : avatar(x.person), h('div', {}, h('b', { text: x.title }), h('span', { class: 'note', text: x.sub })));
const sinceCard = (rows) => h('aside', { class: 'since' }, h('h2', { text: t('Since yesterday') }),
  rows.length ? h('ul', { class: 'since__list' }, rows.slice(0, 3).map(eventRow)) : note(t('Quiet. Nobody touched your tiles.')),
  btn(rows.some((r) => r.attack) ? t('See them on the map') : t('Open the map'), { href: rows.some((r) => r.attack) ? '#/map/attacks' : '#/map', cls: 'b--wide' }));

/* ───────── The land on top ───────── */
const place = (d) => { const i = d.S.board.findIndex((r) => r.user_id === d.uid); return i < 0 ? null : num(d.S.board[i].rank) || i + 1; };
const landMap = async (ctx, box, home) => {
  const { d } = ctx, hero = d.activeHero(), flat = !use3d(), phone = window.innerWidth < 760;
  const m = await createMap(box, { threeD: !flat, interactive: false, creditAt: 'top-left', bearing: flat ? 0 : -14 });
  ctx.cleanup(m.destroy); if (!ctx.alive()) return;
  const around = boundsOf(home.patch), w = around[1][0] - around[0][0], tall = around[1][1] - around[0][1];
  const pad = phone ? { top: 70, bottom: 120, left: 0, right: 0 } : { top: 60, bottom: 130, left: 260, right: 260 };
  m.fit(around, { padding: pad, maxZoom: 15 });
  if (!flat) m.map.jumpTo({ zoom: Math.min(15, m.map.getZoom() + (phone ? 0.3 : 0.45)) });   // tilting makes the land smaller
  if (!flat) m.map.jumpTo({ pitch: reduceMotion() ? 50 : 26 });
  const wide = [[around[0][0] - w * 1.1, around[0][1] - tall * 0.8], [around[1][0] + w * 1.1, around[1][1] + tall * 1.3]];
  const own = home.patch.map((q) => d.cellTile(q, d.myColor(), d.mySkin())).map((q) => ({ ...q, key: d.uid, name: t('You') }));
  m.setTiles(own);                                                     // yours at once, the neighbours when they arrive
  if (hero) m.setHero(h('span', { class: 'land__hero' }, sprite(hero.slug, hero.form, { lazy: false })), home.tile);
  box.classList.add('is-ready');
  if (!flat && !reduceMotion()) m.map.easeTo({ pitch: 50, duration: 1400, easing: (x) => 1 - (1 - x) ** 3 });
  const got = await d.tilesIn(wide, { isStale: () => !ctx.alive() }).catch(() => null);
  if (!got || !ctx.alive()) return;
  if (got.tiles.length) m.setTiles(got.tiles);
  m.setPills(phone ? 2 : 5);
};
const landSection = (ctx, home, rows) => {
  const { d } = ctx, me = d.S.profile, title = d.S.card && d.S.card.title, at = place(d), box = h('div', { class: 'land__map' });
  if (home) landMap(ctx, box, home).catch(() => box.classList.add('is-ready'));
  return h('section', { class: 'land' }, box, h('div', { class: 'land__fade', 'aria-hidden': 'true' }), home ? h('a', { class: 'land__link', href: '#/map', 'aria-label': t('Open the map') }) : null,
    h('div', { class: 'wrap land__in' },
      h('div', { class: 'land__me' }, avatar({ full: d.nameOf(me), avatar: me.avatar_url, color: d.myColor() }, 'av--xl'), h('div', {},
        title ? h('p', { class: 'land__title', style: { color: title.color }, text: title.name }) : null, h('h1', { text: d.nameOf(me) }),
        h('p', { class: 'land__nums' }, h('b', { text: count(d.myTiles(), 'tile') }), h('span', { class: 'only-wide', text: ` ${fmtArea(d.myArea())}` }), at ? either(`, ${t('{place} overall', { place: placeWord(at) })}`, ` ${placeWord(at)}`) : ''))),
      sinceCard(rows)));
};

/* ───────── Today ───────── */
export const rewardCell = (d) => {
  const cell = h('div', { class: 'today__c today__reward' });
  const paint = () => {
    const r = d.reward();
    const go = r.claimed ? null : btn(t('Claim'), { onclick: () => busy(go, async () => { const got = await d.claimReward(); toast(t('+{coins}. Day {day} of your daily reward.', { coins: count(num(got.coins_awarded) || r.coins, 'coin'), day: r.day })); paint(); }) });
    cell.replaceChildren(h('div', {}, h('b', {}, r.claimed ? either(t('Day {n} reward claimed', { n: r.day }), t('Claimed')) : either(t('Day {n} reward', { n: r.day }), count(r.coins, 'coin'))), h('span', { class: 'note' }, r.claimed ? t('{coins} tomorrow', { coins: count(r.next, 'coin') }) : either(t('{coins} waiting', { coins: count(r.coins, 'coin') }), t('day {n}', { n: r.day })))), go || hexMark('done'));
  };
  paint();
  return cell;
};
const todayStrip = (d) => {
  const goal = num(d.S.stats.weekly_goal_km), km = d.weekKm(), days = d.streak(), monday = mondayOf(today()), ran = new Set(d.S.runs.map((r) => r.run_date)), a = d.S.allowance;
  const left = a ? Math.max(0, num(a.daily_limit) - num(a.used)) : 0, plainGoal = fmtKm(goal).replace(/[.,]0$/, '');
  return h('section', { class: 'today', 'aria-label': t('Today') },
    h('div', { class: 'today__c' }, ring(goal > 0 ? km / goal : 0, null, 80), h('div', {}, h('b', { class: 'lead' }, goal > 0 ? either(t('{km} of {goal} km', { km: fmtKm(km), goal: plainGoal }), t('{km} of {goal}', { km: fmtKm(km), goal: plainGoal })) : t('{km} km this week', { km: fmtKm(km) })),
      goal > 0 ? h('span', { class: 'note' }, km >= goal ? t('Weekly goal reached') : either(t('{km} km left this week', { km: fmtKm(goal - km) }), t('km this week'))) : h('a', { class: 'link', href: '#/settings', text: t('Set a weekly goal') }))),
    h('div', { class: 'today__c today__days' }, icon('flame', 'only-phone'), h('div', {}, h('b', {}, either(t('{days} in a row', { days: count(days, 'day') }), count(days, 'day'))), h('span', { class: 'note only-phone', text: t('in a row') }),
      h('ol', { class: 'only-wide' }, Array.from({ length: 7 }, (_, i) => { const day = addDays(monday, i), done = ran.has(dayKey(day)); return h('li', { class: done ? 'is-done' : null }, hexMark(done ? 'done' : 'empty'), h('span', { text: fmtDate(day, { weekday: 'short' }) }), done ? h('span', { class: 'sr', text: t('run') }) : null); })))),
    a ? h('div', { class: 'today__c' }, a.unlimited ? hexMark('full') : h('span', { class: 'today__hexes' }, Array.from({ length: num(a.daily_limit) }, (_, i) => hexMark(i < left ? 'full' : 'empty'))),
      h('div', {}, h('b', { text: a.unlimited ? t('No limit') : t('{left} of {all} left', { left, all: a.daily_limit }) }), h('span', { class: 'note' }, either(t('competitive runs today'), t('competitive'))))) : null,
    d.S.stats.coins == null ? null : rewardCell(d));
};

/* ───────── Rivals ───────── */
/** A round loop of this many tiles, as a length on real streets. The edge touches a few tiles more than its area holds. */
export const loopKmFor = (tiles, size) => { const area = tiles * size, k = 26, r = (-2 * Math.PI * k + Math.sqrt((2 * Math.PI * k) ** 2 + 4 * Math.PI * area)) / (2 * Math.PI); return (2 * Math.PI * Math.max(r, 60) * 1.25) / 1000; };
export const exactTiles = async (d, rows) => Promise.all(rows.map(async (r) => {
  if (r.user_id === d.uid) return d.myTiles();
  const v = await d.rivalry(r.user_id).catch(() => null);
  return v && v.them ? num(v.them.tiles) : d.toTiles(r.area_m2);
}));
const rivalsSection = (ctx) => {
  const { d } = ctx, board = d.S.board, mineAt = board.findIndex((r) => r.user_id === d.uid);
  if (board.length < 2) return null;
  const from = Math.max(0, Math.min(mineAt < 0 ? 0 : mineAt - 1, board.length - 5)), rows = board.slice(from, from + 5), week = new Map(d.S.weekly.map((r) => [r.user_id, r]));
  const left = h('div', { class: 'rivals__say' }, bones(40, 40, 44)), right = h('div', {}, bones(40, 40, 40, 40, 40));
  exactTiles(d, rows).then((tiles) => {
    if (!ctx.alive()) return;
    const list = rows.map((r, i) => ({ row: r, person: d.person(r), value: tiles[i], rank: num(r.rank) || from + i + 1, extra: week.has(r.user_id) ? signed(d.toTiles(week.get(r.user_id).net_m2)) : '' }));
    right.replaceChildren(h('p', { class: 'rivals__cols' }, h('span', { text: t('Tiles held now') }), h('span', { text: t('This week') })), bars(list, { ranks: true, extra: true }));
    const me = list.findIndex((x) => x.person.me), ahead = me > 0 ? list[me - 1] : null, behind = me >= 0 ? list[me + 1] : null;
    if (ahead) {
      const gap = Math.max(1, ahead.value - list[me].value), need = Math.round(gap * 1.15) + 5, km = loopKmFor(need, d.tileSize() || tileArea(46));
      left.replaceChildren(h('h2', { text: t('{tiles} behind {name}', { tiles: count(gap, 'tile'), name: ahead.person.name }) }),
        note(km <= 30 ? t('A loop of about {km} km over new ground takes around {tiles}. That is enough for {place}.', { km: fmtKm(km), tiles: count(need, 'tileAcc'), place: placeWord(ahead.rank) }) : t('That is more than one run. Start with a loop over ground you don’t own yet.')),
        btn(t('Plan this loop'), { ico: 'route', href: `#/map/plan/${km <= 30 ? need : 300}` }));
    } else if (me === 0) {
      left.replaceChildren(h('h2', { text: behind ? t('{tiles} ahead of {name}', { tiles: count(Math.max(0, list[0].value - behind.value), 'tile'), name: behind.person.name }) : t('You hold the most tiles') }), note(t('You are in first place. A run through your own land repairs it.')), btn(t('Plan a loop'), { ico: 'route', href: '#/map/plan/200' }));
    } else left.replaceChildren(h('h2', { text: t('Not on the list yet') }), note(t('Close a loop and every tile inside is yours.')), btn(t('Plan a loop'), { ico: 'route', href: '#/map/plan/60' }));
    left.append(h('a', { class: 'link', href: '#/ranks', text: t('Full ranking') }));
  });
  return h('section', { class: 'wrap rivals' }, left, right);
};

/* ───────── Hero ───────── */
export const formRow = (hero) => h('ol', { class: 'forms', 'aria-label': t('All {n} forms', { n: MAX_FORM }) }, Array.from({ length: MAX_FORM }, (_, i) => { const f = i + 1, state = f === hero.form ? 'is-now' : f === hero.form + 1 ? 'is-next' : f > hero.form ? 'is-later' : ''; return h('li', { class: state, title: t('Form {n}', { n: f }) }, sprite(hero.slug, f, { shape: f > hero.form + 1 })); }));
export const heroStage = (ctx, { compact = true } = {}) => {
  const { d } = ctx, box = h('section', { class: 'stg' });
  const paint = (jump) => {
    const hero = d.activeHero();
    if (!hero) {
      const go = btn(t('Meet your first hero'), { onclick: () => busy(go, async () => { await d.starterHero(); paint(true); }) });
      box.replaceChildren(h('div', { class: 'stage__none' }, h('h2', { text: t('Your hero is waiting') }), note(t('Every runner starts with one. It stands on your land and grows with your coins.')), go)); return;
    }
    const last = hero.form >= MAX_FORM, more = MAX_FORM - hero.form, short = hero.cost - d.coins();
    box.style.setProperty('--c', accentOf(hero.slug));
    const go = last ? null : btn(either(t('Evolve for {coins}', { coins: count(hero.cost, 'coin') }), t('Evolve, {coins}', { coins: count(hero.cost, 'coin') })), { disabled: short > 0, onclick: () => busy(go, async () => { await d.evolve(hero); paint(true); toast(t('{name} is now form {n}.', { name: hero.name, n: hero.form + 1 })); }) });
    box.replaceChildren(h('div', { class: 'stage__show' }, pedestal(accentOf(hero.slug)), h('div', { class: `stage__hero${jump ? ' is-jump' : ''}` }, sprite(hero.slug, hero.form, { alt: hero.name, lazy: false }))),
      h('div', { class: 'stage__say' }, h('p', { class: 'stage__rank', style: { color: RARITY[hero.rarity] }, }, either(t('{rarity}, form {n} of {all}', { rarity: t(hero.rarity.charAt(0).toUpperCase() + hero.rarity.slice(1)), n: hero.form, all: MAX_FORM }), t('Form {n} of {all}', { n: hero.form, all: MAX_FORM }))), h('h2', { text: hero.name }),
        h('div', { class: 'stage__next' }, sprite(hero.slug, Math.min(MAX_FORM, hero.form + 1)), h('div', {}, h('b', { text: last ? t('Final form') : t('Next: form {n}', { n: hero.form + 1 }) }), note(last ? t('It doesn’t get stronger than this.') : t('{forms} and {coins} to the final one', { forms: t('{n} more', { n: count(more, 'form') }), coins: count(costToFinal(hero.form), 'coin') })))),
        h('div', { class: 'row' }, go, compact ? btn(t('All heroes'), { kind: 'line', href: '#/heroes' }) : null), short > 0 && !last ? note(t('{coins} short. Runs and the daily reward bring more.', { coins: count(short, 'coin') })) : null),
      formRow(hero));
  };
  paint();
  ctx.cleanup(d.on('coins', () => paint()));
  return box;
};

/* ───────── Your running ───────── */
const runningSection = (ctx) => {
  const { d } = ctx, runs = d.S.runs.filter((r) => !r.duplicate_of), top = runs.slice(0, 4), grid = h('div', { class: 'rcs' }, top.map(() => h('div', { class: 'rc is-bone' })));
  const bests = (d.S.card && d.S.card.bests) || {}, longest = num(bests.longest_run && bests.longest_run.km) || num(d.S.stats.longest_run_km), pace = num(bests.best_pace && bests.best_pace.seconds_per_km) || Math.min(...runs.filter((r) => r.km >= 1 && r.pace > 150).map((r) => r.pace)), streak = Math.max(num(d.S.stats.longest_streak), d.streak());
  const cell = (value, label) => h('div', {}, h('b', { text: value }), h('span', { class: 'note', text: label }));
  if (top.length) d.runCards(top.map((r) => r.id)).catch(() => new Map()).then((cards) => { if (ctx.alive()) grid.replaceChildren(...top.map((r) => runCard(r, cards.get(r.id), { color: d.myColor(), photos: ctx.photos, href: `#/runs/${r.id}` }))); });
  const share = btn(t('Share'), { kind: 'line', small: true, ico: 'share', onclick: () => busy(share, async () => { const { yearPicture } = await import('./pictures.js'); if ((await yearPicture(d)) === 'saved') toast(t('Saved to your downloads.')); }) });
  return h('section', { class: 'wrap running' }, h('header', { class: 'sec' }, h('h2', { text: t('Your running') }), btn(t('All {runs}', { runs: count(d.S.runCount || runs.length, 'run') }), { kind: 'line', small: true, href: '#/runs' })),
    top.length ? grid : card(null, note(t('No runs yet. Your first one shows up here right after you save it in the app.'))),
    h('div', { class: 'running__two' }, h('section', { class: 'card only-wide-block' }, h('h2', { class: 'card__t', text: t('Last 12 weeks') }), weeksChart(runs, num(d.S.stats.weekly_goal_km))),
      h('section', { class: 'card year' }, h('header', { class: 'sec' }, h('h2', { class: 'card__t' }, h('span', { class: 'only-wide', text: t('Your year') }), h('span', { class: 'only-phone', text: t('Last 12 weeks') })), h('div', { class: 'row' }, heatLegend(), share)), heatYear(runs),
        h('div', { class: 'trio' }, longest >= 0.05 ? cell(`${fmtKm(longest)} km`, t('Longest run')) : null, Number.isFinite(pace) && pace > 0 ? cell(`${fmtTime(pace)} /km`, t('Best pace')) : null, streak > 0 ? cell(count(streak, 'day'), t('Longest streak')) : null))));
};

/* ───────── Clan, badges, coins ───────── */
const clanCard = (ctx) => {
  const { d } = ctx, g = d.S.group, body = h('div', { class: 'card__fill' });
  if (!g) return h('section', { class: 'card' }, h('h2', { class: 'card__t', text: t('Clan') }), note(t('Hold tiles together with friends and climb the weekly clan list.')), h('div', { class: 'card__fill' }), btn(t('Find a clan'), { kind: 'line', cls: 'b--wide', href: '#/clan' }));
  body.append(bones(30, 30, 30, 30));
  const sub = note('\u00a0');
  Promise.all([d.clanStats(g.id), d.clanBoard().catch(() => [])]).then(([members, week]) => {
    if (!ctx.alive()) return;
    const total = members.reduce((a, m) => a + m.tiles, 0), rank = num((week.find((w) => w.group_id === g.id) || {}).rank), color = d.clanColor(g.color);
    sub.textContent = rank ? t('Your clan holds {tiles}, {place} this week', { tiles: count(total, 'tileAcc'), place: placeWord(rank) }) : t('Your clan holds {tiles}', { tiles: count(total, 'tileAcc') });
    body.replaceChildren(bars([...members].sort((a, b) => b.tiles - a.tiles).slice(0, 4).map((m) => ({ person: m, value: m.tiles, color, avatarColor: m.me ? null : d.shade(color, '#000000', 0.45) }))));
  }).catch(() => body.replaceChildren(note(t('Clan numbers aren’t available right now.'))));
  return h('section', { class: 'card' }, h('h2', { class: 'card__t', text: g.name }), sub, body, btn(t('Open clan'), { kind: 'line', cls: 'b--wide', href: '#/clan' }));
};
export const nextBadge = (next) => {
  const left = next.need - next.have, whole = next.requirement_type === 'total_runs' ? 'run' : next.requirement_type === 'streak_days' ? 'day' : null;
  return h('div', { class: 'nextbadge' }, ring(next.have / next.need, medal(next, { locked: true, label: false }), 58), h('div', {}, h('b', { text: t('Next: {name}', { name: next.title }) }), note(whole ? t('{have} of {need}, {left} to go', { have: nf(next.have), need: count(next.need, whole), left: nf(left) }) : next.description)));
};
const badgeCard = (ctx) => {
  const body = h('div', { class: 'card__fill' }, bones(80, 80)), sub = note('\u00a0');
  ctx.d.badges().then(({ list, earned, next }) => {
    if (!ctx.alive()) return;
    sub.textContent = t('{n} of {all} earned', { n: earned.length, all: list.length });
    body.replaceChildren(h('div', { class: 'medals' }, earned.slice(0, 8).map((b) => medal(b))), next ? nextBadge(next) : '');
    if (!earned.length) body.prepend(note(t('Your first badge comes with your first run.')));
  }).catch(() => body.replaceChildren(note(t('Badges aren’t available right now.'))));
  return h('section', { class: 'card' }, h('h2', { class: 'card__t' }, h('a', { href: '#/badges', text: t('Badges') })), sub, body, btn(t('All badges'), { kind: 'line', cls: 'b--wide', href: '#/badges' }));
};
const coinCard = (ctx) => {
  const { d } = ctx, box = h('section', { class: 'card' });
  const paint = () => {
    const from = mondayOf(today()), week = d.S.coinsLog.filter((c) => new Date(c.created_at) >= from).map((c) => num(c.amount)), plus = week.filter((v) => v > 0).reduce((a, b) => a + b, 0), minus = -week.filter((v) => v < 0).reduce((a, b) => a + b, 0), groups = groupCoins(d.S.coinsLog);
    box.replaceChildren(h('h2', { class: 'card__t', text: t('Coins') }), h('p', { class: 'note' }, h('b', { text: nf(d.coins()) }), ' ', t('now.'), plus || minus ? ` ${t('This week')}${plus ? ` +${nf(plus)}` : ''}${plus && minus ? ` ${t('and')}` : ''}${minus ? ` −${nf(minus)}` : ''}.` : ''),
      h('div', { class: 'card__fill' }, groups.length ? coinRows(groups.slice(0, 5)) : note(t('Runs, bounties and the daily reward bring coins.'))), btn(t('All coin activity'), { kind: 'line', cls: 'b--wide', href: '#/coins' }));
  };
  paint(); ctx.cleanup(d.on('coins', paint));
  return box;
};

/* ───────── The first week ───────── */
const firstWeek = async (ctx, home) => {
  const { d } = ctx, has = d.S.runs.length > 0, tiles = d.myTiles(), hero = d.activeHero(), size = nf(Math.round(tileArea(46.05))), box = h('div', { class: 'land__map' });
  const step = (n, done, next, title, text, href) => h(href && !done ? 'a' : 'div', { class: `wk__s${done ? ' is-done' : next ? ' is-next' : ''}`, href: href && !done ? href : null }, hexMark(done ? 'done' : next ? 'next' : 'later', n), h('div', {}, h('b', { text: title }), note(text)));
  const list = [[has, t('First run saved'), has ? t('You did this on {day}.', { day: dayName(d.S.runs[d.S.runs.length - 1].day) }) : t('Record it with the ZoneRuns app.'), null], [tiles >= 5, t('Close a loop'), t('End near where you started. A 1 km loop takes about 25 tiles.'), '#/map/plan/25'],
    [d.S.following > 0, t('Follow a runner'), t('Their runs show up in your feed.'), '#/feed'], [d.S.groups.length > 0, t('Join a clan'), t('Hold tiles together.'), '#/clan']], next = list.findIndex((x) => !x[0]);
  if (home) createMap(box, { threeD: use3d(), interactive: false, zoom: 16.8, creditAt: 'top-left' }).then((m) => {
    ctx.cleanup(m.destroy); if (!ctx.alive()) return;
    m.setTiles(home.patch.map((q) => d.cellTile([q[0], q[1], Math.max(2, q[2] || 1)], d.myColor(), d.mySkin()))); m.fitTiles(home.patch, { padding: window.innerWidth < 760 ? { top: 150, bottom: 330, left: 60, right: 60 } : { top: 240, bottom: 220, left: Math.round(window.innerWidth * 0.5), right: 120 }, maxZoom: 16.8 }); m.setGrid();
    if (hero) m.setHero(h('span', { class: 'land__hero' }, sprite(hero.slug, hero.form, { lazy: false })), home.tile);
    box.classList.add('is-ready');
  }).catch(() => {});
  return h('div', { class: 'home' }, h('section', { class: 'land land--first' }, box, h('div', { class: 'land__fade' }), h('div', { class: 'wrap land__in' }, h('div', { class: 'first__say' }, h('h1', { text: tiles > 0 ? (tiles === 1 ? t('Your first tile') : t('Your first {tiles}', { tiles: count(tiles, 'tile') })) : t('Take your first tile') }),
    h('p', { text: tiles > 0 ? t('One tile is {size} m² and it is yours until someone runs through it. Close a loop to take everything inside.', { size }) : t('One tile is {size} m². Run through it and it is yours. Close a loop to take everything inside.', { size }) }), btn(t('Show me a 1 km loop'), { ico: 'route', href: '#/map/plan/25' })))),
  h('div', { class: 'wrap' }, h('section', { class: 'wk' }, list.map(([done, title, text, href], i) => step(i + 1, done, i === next, title, text, href)))),
  h('div', { class: 'wrap' }, heroStage(ctx)));
};

export const page = async (ctx) => {
  const { d } = ctx, home = await d.findHome();
  if (d.myTiles() < 5 && num(d.S.stats.total_distance_km) < 5) return firstWeek(ctx, home);
  await d.loadPeople(d.S.attacks.slice(0, 6).map((a) => a.attacker_id));
  const rows = sinceYesterday(d), attack = rows.find((r) => r.attack);
  return h('div', { class: 'home' }, landSection(ctx, home, rows),
    h('div', { class: 'wrap home__today' }, attack ? h('a', { class: 'attack only-phone', href: '#/map/attacks' }, avatar(attack.person), h('div', {}, h('b', { text: attack.title }), h('span', { class: 'note', text: attack.sub })), h('span', { class: 'link', text: t('Show') })) : null, todayStrip(d)),
    rivalsSection(ctx), h('div', { class: 'wrap' }, heroStage(ctx)), runningSection(ctx),
    h('div', { class: 'wrap trio-cards' }, clanCard(ctx), badgeCard(ctx), coinCard(ctx)));
};
