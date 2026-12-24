/* Everything the signed-in site reads from and writes to the app's own database.
   Reads go through the player's session, so row security decides what comes back. Anything that spends coins,
   claims a reward or posts something only runs from a click. get_my_heroes() is left alone on purpose except
   behind its own button: it hands out a starter hero the first time it is called. */
import { t } from './i18n.js';
import { addDays, dayKey, isHex, mix, mondayOf, num, paceOf, parseDay, seconds, today } from './util.js';
import { keyOf, patches, middleTile, tileArea, tileColor } from './tiles.js';

export const TEAL = '#14b8a6', CLAN_YELLOW = '#E8C23C', GREY = '#8b9096';
export const MAX_FORM = 15, MAX_LEVEL = 10, MAX_BOUNTY_TILES = 20;
export const RARITY = { legendary: '#E8C23C', epic: '#B98CF5', rare: '#6FAEF0', common: '#A9B0A0' };
export const TRAIL_COLORS = ['#4FC3F7', '#2196F3', '#00B0FF', '#009688', '#4CAF50', '#8BC34A', '#FF9800', '#FF6F61', '#E91E63', '#9C27B0', '#673AB7', '#F44336'];
/** Price of raising a tile's ceiling to level N, as in fortify_hex. */
export const FORTIFY_COST = { 3: 15, 4: 30, 5: 60, 6: 120, 7: 240, 8: 480, 9: 960, 10: 1920 };
export const evolveCost = (form) => 10 + form * 2;
export const costToFinal = (form) => { let sum = 0; for (let f = form; f < MAX_FORM; f++) sum += evolveCost(f); return sum; };

const UNPICKED = new Set(['#5b7ea4', '#4fc3f7']);           // what the database and the app start everyone with
const RIVAL_COLORS = ['#E2673A', '#8F7CF0', '#E0609C', '#4E9BEA', '#9CCB4A', '#D98C3C', '#5BC7D9'];
const REASONS = {
  not_enough_coins: 'You don’t have enough coins.', insufficient_coins: 'You don’t have enough coins.', already_owned: 'You already have this one.',
  not_owned: 'You don’t have this one yet.', max_tier: 'This hero is in its final form.', hero_not_found: 'This hero isn’t available.',
  already_claimed: 'You already claimed today’s reward.', not_authenticated: 'Please sign in again.', not_signed_in: 'Please sign in again.',
  not_member: 'You’re not in this clan.', premium_only: 'This one comes with Premium.', not_for_sale: 'This one isn’t for sale.', not_found: 'That isn’t available.',
  not_owner: 'This tile isn’t yours.', max_level: 'This tile is already at the highest level.', not_claimed: 'Nobody owns this tile yet.',
  invalid_target: 'A bounty only works on other runners’ tiles.', amount_too_small: 'Put at least one coin on every tile.', invalid_hex_count: 'Pick between 1 and 20 tiles.',
  no_bounty: 'You don’t have a bounty here.', invalid_code: 'That code doesn’t match a clan.', group_full: 'That clan is full.', already_member: 'You’re already in this clan.',
};

/** Turns any failure into one readable sentence. */
export const friendly = (e) => {
  const m = String((e && e.message) || e || '');
  if (/failed to fetch|networkerror|load failed/i.test(m)) return t('Can’t reach the server. Check your connection and try again.');
  if (/duplicate key|23505/i.test(m)) return t('That name is already taken.');
  if (/invalid invite code/i.test(m)) return t(REASONS.invalid_code);
  if (/already in this group/i.test(m)) return t(REASONS.already_member);
  if (/group is full/i.test(m)) return t(REASONS.group_full);
  return m && !/schema cache|syntax|column|function|JWT/i.test(m) ? m : t('Something went wrong. Please try again.');
};

export const createStore = ({ client, session, flags = {} }) => {
  const uid = session.user.id, cache = new Map(), listeners = new Map();
  const S = { uid, session, flags, profile: null, stats: null, card: null, terr: null, heroes: [], owned: new Map(), runs: [], runCount: 0, allowance: null, board: [], weekly: [], attacks: [], coinsLog: [], groups: [], group: null, following: 0 };

  const on = (name, fn) => { if (!listeners.has(name)) listeners.set(name, new Set()); listeners.get(name).add(fn); return () => listeners.get(name).delete(fn); };
  const emit = (name, value) => (listeners.get(name) || []).forEach((fn) => fn(value));
  const read = async (query) => { const { data, error, count, status } = await query; if (error) throw Object.assign(new Error(error.message), { code: error.code, status }); return count != null && data == null ? count : data; };
  const maybe = (query) => read(query).catch((e) => { if (e.status === 401) S.expired = true; return null; });
  const once = (key, fn) => { if (!cache.has(key)) cache.set(key, fn().catch((e) => { cache.delete(key); throw e; })); return cache.get(key); };
  /** A function that answers { success: false, reason } has failed, even though the request itself was fine. */
  const act = async (name, args = {}) => {
    const data = await read(client.rpc(name, args));
    if (data && data.success === false) throw new Error(t(REASONS[data.reason] || 'Something went wrong. Please try again.'));
    return data || {};
  };

  /* ───────── First load ───────── */
  const RUN_COLUMNS = 'id,title,run_date,run_time,started_at,created_at,distance_km,duration,elevation_m,calories,avg_heart_rate,device_name,is_ghost,duplicate_of,territory_claims(id)';
  const toRun = (r) => {
    const km = num(r.distance_km), sec = seconds(r.duration), day = parseDay(r.run_date);
    const started = r.started_at ? new Date(r.started_at) : r.run_time && day ? new Date(`${r.run_date}T${r.run_time}`) : null;
    return { ...r, km, sec, pace: paceOf(km, sec), day, started: started && !Number.isNaN(+started) ? started : null, competitive: !!(r.territory_claims && (Array.isArray(r.territory_claims) ? r.territory_claims.length : r.territory_claims.id)) };
  };
  const sortRuns = (list) => list.sort((a, b) => (b.run_date || '').localeCompare(a.run_date || '') || (b.created_at || '').localeCompare(a.created_at || ''));
  const profileColumns = 'id,username,display_name,avatar_url,bio,location,trail_color,active_hero_id,active_group_id,is_premium,premium_hex_skin,banner_theme,title_slug,showcase,created_at';

  const load = async () => {
    const day = dayKey(today());
    const jobs = {
      profile: maybe(client.from('profiles').select(profileColumns).eq('id', uid).maybeSingle()),
      stats: maybe(client.from('user_stats').select('coins,weekly_goal_km,total_runs,total_distance_km,total_elevation_m,total_calories,best_pace,longest_run_km,current_streak,longest_streak,last_login_date,login_streak').eq('user_id', uid).maybeSingle()),
      card: maybe(client.rpc('get_profile_card', { p_user_id: uid, p_today: day })),
      terr: maybe(client.rpc('get_my_territory_stats')),
      heroes: maybe(client.from('heroes').select('id,slug,name,rarity,unlock_cost,sort_order').order('sort_order')),
      owned: maybe(client.from('user_heroes').select('hero_id,tier').eq('user_id', uid)),
      runs: maybe(client.from('runs').select(RUN_COLUMNS).eq('user_id', uid).gte('run_date', dayKey(addDays(today(), -371))).order('run_date', { ascending: false }).limit(1000)),
      runCount: maybe(client.from('runs').select('id', { count: 'exact', head: true }).eq('user_id', uid)),
      allowance: maybe(client.rpc('get_competitive_allowance', { p_date: day })),
      board: maybe(client.rpc('get_territory_leaderboard', { p_limit: 100 })),
      weekly: maybe(client.rpc('get_weekly_leaderboard', { p_limit: 100 })),
      attacks: maybe(client.from('attack_notifications').select('id,attacker_id,attacker_username,attacker_display_name,run_id,area_m2,zones_lost,place_label,read_at,created_at').eq('victim_id', uid).order('created_at', { ascending: false }).limit(40)),
      coinsLog: maybe(client.from('coin_transactions').select('id,amount,distance_km,kind,created_at').eq('user_id', uid).order('created_at', { ascending: false }).limit(100)),
      members: maybe(client.from('group_members').select('group_id,role,joined_at').eq('user_id', uid).order('joined_at', { ascending: false })),
      following: maybe(client.from('followers').select('id', { count: 'exact', head: true }).eq('follower_id', uid)),
    };
    const keys = Object.keys(jobs), values = await Promise.all(Object.values(jobs)), got = Object.fromEntries(keys.map((k, i) => [k, values[i]]));
    if (S.expired) throw Object.assign(new Error('expired'), { expired: true });
    if (!got.profile && !got.stats) throw new Error('unavailable');
    Object.assign(S, {
      profile: got.profile || { id: uid }, stats: got.stats || {}, card: got.card, terr: got.terr, heroes: got.heroes || [], owned: new Map((got.owned || []).map((o) => [o.hero_id, num(o.tier) || 1])),
      runs: sortRuns((got.runs || []).map(toRun)), runCount: num(got.runCount), allowance: Array.isArray(got.allowance) ? got.allowance[0] : got.allowance, board: got.board || [], weekly: got.weekly || [],
      attacks: got.attacks || [], coinsLog: got.coinsLog || [], following: num(got.following),
    });
    S.groups = await loadGroups(got.members || []);
    S.group = S.groups.find((g) => g.id === S.profile.active_group_id) || S.groups[0] || null;
    paintRunners();
    S.loadedAt = Date.now();
    return S;
  };
  const loadGroups = async (members) => {
    if (!members.length) return [];
    const rows = await maybe(client.from('groups').select('id,name,description,color,is_public,invite_code,member_count,member_limit').in('id', members.map((m) => m.group_id)));
    return members.map((m) => { const g = (rows || []).find((x) => x.id === m.group_id); return g && { ...g, role: m.role }; }).filter(Boolean);
  };

  /* ───────── Who is who, and in which colour ─────────
     Every runner keeps one colour on the map, in the list and in alerts. Yours is your trail colour (teal until you
     pick one), rivals keep theirs, and runners far below you are grey. */
  const colors = new Map();
  const farApart = (a, b) => { const p = [1, 3, 5].map((i) => parseInt(a.slice(i, i + 2), 16) - parseInt(b.slice(i, i + 2), 16)); return Math.hypot(...p) > 95; };
  const picked = (c) => isHex(c) && !UNPICKED.has(c.toLowerCase());
  const pickedColor = (c) => (picked(c) ? c : TEAL);      // the app's starting colour stands for "nothing chosen", which is teal here
  const myColor = () => (S.profile && picked(S.profile.trail_color) ? S.profile.trail_color : TEAL);
  const clanColor = (c) => (isHex(c) && farApart(c, myColor()) ? c : farApart(CLAN_YELLOW, myColor()) ? CLAN_YELLOW : '#F2F2F4');
  const paintRunners = () => {
    colors.clear(); colors.set(uid, myColor());
    const mineAt = S.board.findIndex((r) => r.user_id === uid), myArea = mineAt >= 0 ? num(S.board[mineAt].area_m2) : 0, used = [myColor()];
    S.board.forEach((r, i) => {
      if (r.user_id === uid) return;
      const near = mineAt < 0 ? i < 5 : Math.abs(i - mineAt) <= 1 || i < 2;
      if (!near && num(r.area_m2) < myArea * 0.6) { colors.set(r.user_id, GREY); return; }
      let c = picked(r.trail_color) && used.every((u) => farApart(u, r.trail_color)) ? r.trail_color : null;
      if (!c) c = RIVAL_COLORS.find((x) => used.every((u) => farApart(u, x))) || RIVAL_COLORS[i % RIVAL_COLORS.length];
      if (used.length < 9) used.push(c);
      colors.set(r.user_id, c);
    });
  };
  const colorOf = (id, trail) => {
    if (colors.has(id)) return colors.get(id);
    const c = picked(trail) && farApart(trail, myColor()) ? trail : RIVAL_COLORS.filter((x) => farApart(x, myColor()))[[...String(id)].reduce((a, ch) => (a * 31 + ch.charCodeAt(0)) >>> 0, 7) % 5];
    colors.set(id, c);
    return c;
  };
  const nameOf = (p) => (p && (p.display_name || p.username)) || t('Runner');
  const person = (row, id = row.user_id || row.id) => ({ id, name: id === uid ? t('You') : nameOf(row), full: nameOf(row), avatar: row.avatar_url, color: colorOf(id, row.trail_color), me: id === uid });
  const people = new Map();
  const loadPeople = async (ids) => {
    const missing = [...new Set(ids)].filter((id) => id && !people.has(id));
    if (missing.length) ((await maybe(client.from('profiles').select('id,username,display_name,avatar_url,trail_color').in('id', missing.slice(0, 200)))) || []).forEach((p) => people.set(p.id, p));
    return people;
  };

  /* ───────── Tiles ───────── */
  const myCells = () => ((S.card && S.card.cells) || []).map(([c, r, lv]) => [c, r, lv]);
  const myTiles = () => num((S.terr && S.terr.hex_count) ?? (S.card && S.card.tiles));
  const myArea = () => num(S.terr && S.terr.area_m2);
  const tileSize = () => (myTiles() > 0 && myArea() > 0 ? myArea() / myTiles() : tileArea(46.05));
  const toTiles = (m2) => Math.round(num(m2) / tileSize());
  const toTile = (row) => {
    const mine = row.user_id === uid, clan = row.owner_group_id;
    const q = { c: row.hex_col, r: row.hex_row, user: row.user_id, group: clan || null, mine, friendly: mine || (!!clan && clan === S.profile.active_group_id), lv: num(row.level) || 1, ml: num(row.max_level) || num(row.level) || 1,
      bounty: num(row.bounty_total), myBounty: num(row.my_bounty), key: clan ? `g:${clan}` : row.user_id, name: clan ? row.group_name : mine ? t('You') : row.username, skin: clan ? null : row.hex_skin,
      kind: clan ? 'clan' : mine ? 'mine' : 'rival', color: clan ? clanColor(row.group_color) : mine ? myColor() : colorOf(row.user_id, row.trail_color) };
    if (!mine && q.color === GREY) q.skin = null;
    return q;
  };
  const cellTile = ([c, r, lv], color = myColor(), skin = null) => ({ c, r, lv: lv || 1, key: 'cells', color, skin, mine: true, kind: 'mine' });

  const TILE_COLUMNS = 'hex_col,hex_row,user_id,username,trail_color,hex_skin,level,max_level,bounty_total,my_bounty,owner_group_id,group_name,group_color';
  const PAGE = 1000, SERVER_CAP = 4000;
  /* The server hands out 1,000 rows at a time and stops at 4,000 tiles for one box. A fuller box is cut in two and asked again. */
  const tilesIn = async ([[w, s], [e, n]], { isStale = () => false } = {}) => {
    const found = new Map(); let requests = 0, partial = false;
    const box = async (b, depth) => {
      let rows = 0;
      for (let from = 0; from < SERVER_CAP; from += PAGE) {
        if (isStale()) return;
        if (requests >= 60) { partial = true; return; }
        requests += 1;
        const page = await read(client.rpc('get_hexes_in_bounds', { min_lat: b[1], min_lng: b[0], max_lat: b[3], max_lng: b[2] }).not('user_id', 'is', null).select(TILE_COLUMNS).range(from, from + PAGE - 1));
        page.forEach((row) => found.set(keyOf(row.hex_col, row.hex_row), row));
        rows += page.length;
        if (page.length < PAGE) return;
      }
      if (rows < SERVER_CAP) return;
      if (depth >= 5) { partial = true; return; }
      const wide = b[2] - b[0] >= (b[3] - b[1]) * 1.4, mid = wide ? (b[0] + b[2]) / 2 : (b[1] + b[3]) / 2;
      await box(wide ? [b[0], b[1], mid, b[3]] : [b[0], b[1], b[2], mid], depth + 1);
      await box(wide ? [mid, b[1], b[2], b[3]] : [b[0], mid, b[2], b[3]], depth + 1);
    };
    await box([w, s, e, n], 0);
    if (isStale()) return null;
    const rows = [...found.values()];
    await loadPeople(rows.filter((r) => !r.owner_group_id && r.user_id !== uid).map((r) => r.user_id));
    const tiles = rows.map(toTile);
    tiles.forEach((q) => { const p = people.get(q.user); if (q.kind === 'rival' && p) q.name = nameOf(p); });
    return { tiles, partial };
  };

  /* ───────── Runs ───────── */
  const cards = new Map();
  const runCards = async (ids) => {
    const missing = ids.filter((id) => id && !cards.has(id));
    for (let i = 0; i < missing.length; i += 50) {
      const part = missing.slice(i, i + 50);
      const rows = await read(client.rpc('get_run_cards', { p_run_ids: part }));
      part.forEach((id) => {
        const r = (rows || []).find((x) => x.run_id === id);
        cards.set(id, r ? { route: r.route && r.route.length > 1 ? r.route : null, center: r.center, tiles: r.tiles || [], captured: num(r.captured_count), weakened: num(r.weakened_count), cleared: num(r.cleared_count), group: r.group_name, rank: r.rank_runs,
          numbers: r.run_date ? toRun({ id, run_date: r.run_date, run_time: r.run_time, distance_km: r.distance_km, duration: r.duration }) : null } : null);
      });
    }
    return new Map(ids.map((id) => [id, cards.get(id) || null]));
  };
  const allRuns = () => once('allRuns', async () => {
    const out = [];
    for (let from = 0; ; from += 1000) {
      const page = await read(client.from('runs').select(RUN_COLUMNS).eq('user_id', uid).order('run_date', { ascending: false }).order('created_at', { ascending: false }).range(from, from + 999));
      out.push(...page.map(toRun));
      if (page.length < 1000) return sortRuns(out);
    }
  });
  /** Somebody else's run: only what its runner has posted. Their GPS points and times stay private. */
  const sharedRun = async (id) => {
    const [found, posts] = await Promise.all([runCards([id]), maybe(client.from('posts').select('user_id,title,profiles:user_id(username,display_name,avatar_url,trail_color)').eq('run_id', id).limit(1))]);
    const c = found.get(id), post = posts && posts[0];
    return c && c.numbers && post ? { ...c.numbers, title: post.title, user_id: post.user_id, by: person(post.profiles || {}, post.user_id), points: [], claim: null } : null;
  };
  const run = (id) => once(`run:${id}`, async () => {
    const [row, claims] = await Promise.all([
      read(client.from('runs').select(`user_id,route_data,${RUN_COLUMNS}`).eq('id', id).maybeSingle()),
      maybe(client.from('territory_claims').select('id,tiles,weakened_count,stolen_from,area_m2,created_at').eq('run_id', id).limit(1)),
    ]);
    if (!row) return sharedRun(id);
    const pts = ((row.route_data && row.route_data.coordinates) || []).filter((p) => Number.isFinite(p.latitude) && Number.isFinite(p.longitude));
    return { ...toRun(row), points: pts.map((p) => ({ lng: p.longitude, lat: p.latitude, ele: Number.isFinite(p.altitude) ? p.altitude : null, time: Number.isFinite(p.timestamp) ? p.timestamp : null })), claim: (claims && claims[0]) || null };
  });

  /* ───────── Coins, rewards, heroes ───────── */
  const coins = () => num(S.stats && S.stats.coins);
  const setCoins = (n) => { S.stats.coins = n; emit('coins', n); };
  const refreshCoins = async () => {
    const [row, log] = await Promise.all([maybe(client.from('user_stats').select('coins,last_login_date,login_streak').eq('user_id', uid).maybeSingle()),
      maybe(client.from('coin_transactions').select('id,amount,distance_km,kind,created_at').eq('user_id', uid).order('created_at', { ascending: false }).limit(100))]);
    if (log) S.coinsLog = log;
    if (row) { Object.assign(S.stats, row); setCoins(num(row.coins)); }
  };
  /** The server counts reward days in UTC, so this does too. */
  const reward = () => {
    const day = new Date().toISOString().slice(0, 10), before = new Date(Date.now() - 864e5).toISOString().slice(0, 10);
    const last = String(S.stats.last_login_date || '').slice(0, 10), streak = num(S.stats.login_streak);
    if (last === day) return { claimed: true, day: streak, next: Math.min(streak + 1, 7) };
    const next = last === before ? streak + 1 : 1;
    return { claimed: false, day: next, coins: Math.min(next, 7) };
  };
  const claimReward = async () => { const res = await act('claim_daily_login'); await refreshCoins(); emit('reward'); return res; };
  const heroList = () => S.heroes.map((x) => ({ ...x, form: S.owned.get(x.id) || 0, owned: S.owned.has(x.id), active: x.id === S.profile.active_hero_id, cost: S.owned.has(x.id) ? evolveCost(S.owned.get(x.id)) : num(x.unlock_cost) }));
  const activeHero = () => { const mine = heroList().filter((x) => x.owned); return mine.find((x) => x.active) || mine.sort((a, b) => b.form - a.form)[0] || null; };
  const evolve = async (hero) => { const res = await act('upgrade_hero', { p_hero_id: hero.id }); S.owned.set(hero.id, num(res.new_tier) || hero.form + 1); await refreshCoins(); emit('hero'); };
  const unlock = async (hero) => { await act('unlock_hero', { p_hero_id: hero.id }); S.owned.set(hero.id, 1); await refreshCoins(); emit('hero'); };
  const chooseHero = async (hero) => { await act('set_active_hero', { p_hero_id: hero.id }); S.profile.active_hero_id = hero.id; emit('hero'); };
  const starterHero = async () => {
    const rows = await read(client.rpc('get_my_heroes'));
    (rows || []).filter((x) => x.owned).forEach((x) => { S.owned.set(x.hero_id, num(x.tier) || 1); if (x.is_active) S.profile.active_hero_id = x.hero_id; });
    emit('hero');
  };
  const fortify = async (q) => { await act('fortify_hex', { p_hex_col: q.c, p_hex_row: q.r }); await refreshCoins(); };
  const placeBounty = async (tiles, total) => { const res = await act('place_bounty', { p_hexes: tiles.map((q) => ({ col: q.c, row: q.r })), p_total_amount: total }); await refreshCoins(); return res; };
  const cancelBounty = async (q) => { const res = await act('cancel_my_bounty', { p_hex_col: q.c, p_hex_row: q.r }); await refreshCoins(); return num(res.refunded); };

  /* ───────── Badges ───────── */
  const badges = () => once('badges', async () => {
    const [all, mine] = await Promise.all([
      read(client.from('achievements').select('id,title,description,icon,category,requirement_type,requirement_value')),
      read(client.from('user_achievements').select('achievement_id,earned_at').eq('user_id', uid).order('earned_at', { ascending: false })),
    ]);
    const when = new Map(mine.map((m) => [m.achievement_id, m.earned_at])), order = mine.map((m) => m.achievement_id), st = S.stats;
    const have = { total_runs: num(st.total_runs), total_distance: num(st.total_distance_km), streak_days: num(st.current_streak), total_elevation: num(st.total_elevation_m), total_calories: num(st.total_calories), single_run_distance: num(st.longest_run_km) };
    const list = all.map((a) => ({ ...a, need: num(a.requirement_value), have: have[a.requirement_type] ?? null, earned: when.get(a.id) || null }));
    const earned = order.map((id) => list.find((a) => a.id === id)).filter(Boolean);
    const open = list.filter((a) => !a.earned && a.have > 0 && a.need > 0 && a.have < a.need).sort((a, b) => b.have / b.need - a.have / a.need);
    return { list, earned, next: open[0] || null };
  });

  /* ───────── Rivals, profiles, looks ───────── */
  const rivalry = (id) => once(`rivalry:${id}`, () => read(client.rpc('get_rivalry', { p_user_id: id, p_today: dayKey(today()) })));
  const profileCard = (id) => once(`card:${id}`, () => read(client.rpc('get_profile_card', { p_user_id: id, p_today: dayKey(today()) })));
  const monthReview = (day) => once(`month:${day}`, () => read(client.rpc('get_month_review', { p_month: day })));
  const runHeat = () => once('heat', async () => (await read(client.rpc('get_my_run_heat'))) || []);
  const hotZones = async ([[w, s], [e, n]]) => ((await read(client.rpc('get_hex_heat_in_bounds', { min_lat: s, min_lng: w, max_lat: n, max_lng: e }).gt('flip_count', 0).select('hex_col,hex_row,flip_count').limit(1000))) || []);
  const myClaims = () => once('claims', async () => (await read(client.from('territory_claims').select('created_at,tiles').eq('user_id', uid).order('created_at').limit(1000))) || []);
  const nearby = (c, r, radius) => once(`near:${c}:${r}:${radius}`, () => read(client.rpc('get_nearby_leaderboard', { p_hex_col: c, p_hex_row: r, p_radius: radius })));
  const titles = () => once('titles', () => read(client.rpc('get_my_titles')));
  const banners = () => once('banners', async () => (await read(client.from('banner_themes').select('slug,name,coin_cost,premium_only,sort_order,user_banners(theme_slug)').order('sort_order'))).map((b) => ({ ...b, owned: (!b.coin_cost && !b.premium_only) || !!(b.user_banners || []).length })));
  const forget = (...keys) => keys.forEach((k) => cache.delete(k));
  const reloadCard = async () => { S.card = (await maybe(client.rpc('get_profile_card', { p_user_id: uid, p_today: dayKey(today()) }))) || S.card; forget(`card:${uid}`); };
  const setTitle = async (slug) => { if (!(await read(client.rpc('set_my_title', { p_slug: slug })))) throw new Error(t('You haven’t earned that title yet.')); await reloadCard(); };
  const saveLook = async (args) => {
    await act('save_profile_look', args);
    if (args.p_trail_color) S.profile.trail_color = args.p_trail_color;
    if (args.p_hex_skin) S.profile.premium_hex_skin = args.p_hex_skin;
    if (args.p_banner) S.profile.banner_theme = args.p_banner;
    paintRunners(); await reloadCard(); emit('look');
  };
  const buyBanner = async (slug) => { await act('buy_banner', { p_theme: slug }); forget('banners'); await refreshCoins(); };
  const saveShowcase = async (items) => { S.profile.showcase = await read(client.rpc('set_my_showcase', { p_items: items })); await reloadCard(); };
  const follow = async (id, yes) => {
    if (yes) await read(client.from('followers').insert({ follower_id: uid, following_id: id })); else await read(client.from('followers').delete().eq('follower_id', uid).eq('following_id', id));
    S.following += yes ? 1 : -1; forget(`card:${id}`, 'feed:following');
  };
  /** Same as in the app: a block also ends the follow, both ways. */
  const block = async (id) => {
    await read(client.from('blocked_users').upsert({ blocker_id: uid, blocked_id: id }, { ignoreDuplicates: true }));
    await maybe(client.from('followers').delete().or(`and(follower_id.eq.${uid},following_id.eq.${id}),and(follower_id.eq.${id},following_id.eq.${uid})`));
    forget(`card:${id}`, `rivalry:${id}`);
  };
  const report = (type, id, userId, reason) => read(client.from('content_reports').insert({ reporter_id: uid, reported_user_id: userId, content_type: type, content_id: id, reason }));
  const toFollow = () => once('toFollow', async () => (await read(client.rpc('get_runners_to_follow', { p_limit: 5 }))) || []);
  const searchRunners = async (text) => {
    const q = text.replace(/[%_,()*\\]/g, ' ').trim();
    return q.length < 2 ? [] : ((await read(client.from('profiles').select('id,username,display_name,avatar_url,trail_color').or(`username.ilike.%${q}%,display_name.ilike.%${q}%`).neq('id', uid).limit(12))) || []);
  };

  /* ───────── Clan ───────── */
  const clanBoard = () => once('clanBoard', () => read(client.rpc('get_weekly_group_leaderboard', { p_limit: 50 })));
  const clanStats = (id) => once(`clan:${id}`, async () => ((await read(client.rpc('get_group_stats', { p_group_id: id }))) || []).map((m) => ({ ...person(m), tiles: toTiles(m.area_m2) })));
  const clanTiles = async (id) => ((await maybe(client.from('hex_claims').select('hex_col,hex_row,level').eq('owner_group_id', id).limit(1000))) || []).map((x) => [x.hex_col, x.hex_row, num(x.level) || 1]);
  const createClan = async (args) => { await read(client.rpc('create_group', args)); await refreshGroups(); };
  const setTilesFor = async (groupId) => { await act('set_active_group', { p_group_id: groupId }); S.profile.active_group_id = groupId; };
  const messages = async (id) => ((await read(client.from('group_messages').select('id,sender_id,content,created_at,profiles:sender_id(username,display_name,avatar_url,trail_color)').eq('group_id', id).order('created_at', { ascending: false }).limit(60))) || []).reverse();
  const sendMessage = (id, content) => read(client.from('group_messages').insert({ group_id: id, sender_id: uid, content }).select('id,sender_id,content,created_at').single());
  const listen = (name, table, filter, fn) => { const ch = client.channel(name).on('postgres_changes', { event: 'INSERT', schema: 'public', table, filter }, (p) => fn(p.new)).subscribe(); return () => client.removeChannel(ch); };
  const refreshGroups = async () => {
    S.groups = await loadGroups((await maybe(client.from('group_members').select('group_id,role,joined_at').eq('user_id', uid).order('joined_at', { ascending: false }))) || []);
    S.group = S.groups.find((g) => g.id === S.profile.active_group_id) || S.groups[0] || null; forget('clanBoard');
  };
  const joinClan = async (code) => { await act('join_group_by_code', { p_code: code }); await refreshGroups(); };
  const publicClans = async (text) => (await read(client.from('groups').select('id,name,description,color,member_count,member_limit,invite_code').eq('is_public', true).ilike('name', `%${text.replace(/[%_\\]/g, ' ').trim()}%`).order('member_count', { ascending: false }).limit(8))) || [];
  const leaveClan = async (id) => {
    const gone = await read(client.from('group_members').delete({ count: 'exact' }).eq('group_id', id).eq('user_id', uid));
    if (gone === 0) throw new Error(t('Owners can’t leave their clan. Delete it in the app instead.'));
    if (S.profile.active_group_id === id) S.profile.active_group_id = null;
    await refreshGroups();
  };

  /* ───────── Feed ───────── */
  const POST = 'id,user_id,type,title,content,run_id,image_url,created_at,profiles:user_id(username,display_name,avatar_url,trail_color)';
  const feed = async (who, page = 0, size = 10) => {
    let q = client.from('posts').select(POST).order('created_at', { ascending: false }).range(page * size, page * size + size - 1);
    if (who === 'following') { const ids = ((await read(client.from('followers').select('following_id').eq('follower_id', uid))) || []).map((f) => f.following_id); q = q.in('user_id', [...ids, uid]); }
    const posts = (await read(q)) || [], ids = posts.map((p) => p.id);
    if (!ids.length) return { posts: [], more: false };
    const [likes, comments] = await Promise.all([maybe(client.from('post_likes').select('post_id,user_id,reaction').in('post_id', ids)), maybe(client.from('post_comments').select('id,post_id').in('post_id', ids))]);
    return { more: posts.length === size, posts: posts.map((p) => {
      const mine = (likes || []).filter((l) => l.post_id === p.id), counts = {};
      mine.forEach((l) => { const k = l.reaction || 'fire'; counts[k] = (counts[k] || 0) + 1; });
      return { ...p, counts, reaction: (mine.find((l) => l.user_id === uid) || {}).reaction || null, comments: (comments || []).filter((c) => c.post_id === p.id).length };
    }) };
  };
  const react = (postId, reaction) => (reaction ? read(client.from('post_likes').upsert({ post_id: postId, user_id: uid, reaction }, { onConflict: 'post_id,user_id' })) : read(client.from('post_likes').delete().eq('post_id', postId).eq('user_id', uid)));
  const comments = async (postId) => (await read(client.from('post_comments').select('id,user_id,content,created_at,profiles:user_id(username,display_name,avatar_url,trail_color)').eq('post_id', postId).order('created_at').limit(100))) || [];
  const addComment = (postId, content) => read(client.from('post_comments').insert({ post_id: postId, user_id: uid, content }));
  const deleteComment = (id) => read(client.from('post_comments').delete().eq('id', id).eq('user_id', uid));

  /* ───────── Alerts ───────── */
  const unread = () => S.attacks.filter((a) => !a.read_at).length;
  const markRead = async () => {
    const ids = S.attacks.filter((a) => !a.read_at).map((a) => a.id); if (!ids.length) return;
    const at = new Date().toISOString();
    await read(client.from('attack_notifications').update({ read_at: at }).in('id', ids));
    S.attacks.forEach((a) => { a.read_at = a.read_at || at; }); emit('attacks');
  };
  const watchAttacks = (fn) => listen(`web-attacks:${uid}`, 'attack_notifications', `victim_id=eq.${uid}`, (row) => { S.attacks.unshift(row); emit('attacks'); fn(row); });

  /* ───────── Settings ───────── */
  const saveProfile = async (patch) => { await read(client.from('profiles').update(patch).eq('id', uid)); Object.assign(S.profile, patch); await reloadCard(); emit('profile'); };
  const saveGoal = async (km) => { await read(client.from('user_stats').update({ weekly_goal_km: km }).eq('user_id', uid)); S.stats.weekly_goal_km = km; };
  const uploadPhoto = async (blob) => {
    const path = `${uid}/avatar.jpeg`, { error } = await client.storage.from('avatars').upload(path, blob, { upsert: true, contentType: 'image/jpeg' });
    if (error) throw error;
    await saveProfile({ avatar_url: `${client.storage.from('avatars').getPublicUrl(path).data.publicUrl}?t=${Date.now()}` });
  };
  const privacy = () => once('privacy', () => read(client.from('profile_settings').select('profile_visible,stats_visible,runs_visible,achievements_visible').eq('user_id', uid).maybeSingle()));
  const savePrivacy = async (patch) => { await read(client.from('profile_settings').update(patch).eq('user_id', uid)); forget('privacy'); };
  const publicLink = () => read(client.from('public_profiles').select('enabled').eq('user_id', uid).maybeSingle());
  const setPublicLink = (enabled) => read(client.from('public_profiles').upsert({ user_id: uid, enabled }, { onConflict: 'user_id' }));
  const sendLoop = (loop) => read(client.from('planned_loops').insert({ user_id: uid, ...loop }));
  /** The two tables from supabase/website.sql. Until that file has been run, the site hides what needs them. */
  const plansReady = () => client.from('planned_loops').select('id').limit(1).then(({ error }) => !error, () => false);
  const signOut = () => client.auth.signOut();
  const deleteAccount = async () => {
    await Promise.all(['avatars', 'post-images'].map(async (bucket) => {
      const { data } = await client.storage.from(bucket).list(uid, { limit: 1000 });
      if (data && data.length) await client.storage.from(bucket).remove(data.map((f) => `${uid}/${f.name}`));
    })).catch(() => {});                                      // a leftover picture must not stop the account from being deleted
    await read(client.rpc('delete_my_account'));
    await client.auth.signOut({ scope: 'local' });
  };

  /** Your biggest piece of land: where the maps look first. */
  const homeLand = () => { const p = patches(myCells())[0]; return p ? { patch: p, tile: middleTile(p) } : null; };
  /** Where to look first: your land, or the tiles of your latest runs if the profile card isn't there. */
  const findHome = async () => {
    const land = homeLand(); if (land) return land;
    const ids = S.runs.slice(0, 5).map((r) => r.id); if (!ids.length) return null;
    const found = await runCards(ids).catch(() => new Map());
    for (const id of ids) { const c = found.get(id); if (c && c.tiles.length) { const patch = patches(c.tiles)[0]; return { patch, tile: middleTile(patch) }; } }
    return null;
  };
  /** Days in a row with a run, ending today or yesterday. */
  const streak = () => {
    const days = new Set(S.runs.map((r) => r.run_date)); let d = today(), n = 0;
    if (!days.has(dayKey(d))) d = addDays(d, -1);
    while (days.has(dayKey(d))) { n += 1; d = addDays(d, -1); }
    return n;
  };
  const weekKm = () => { const from = dayKey(mondayOf(today())); return S.runs.filter((r) => r.run_date >= from && !r.duplicate_of).reduce((a, r) => a + r.km, 0); };
  const mySkin = () => (S.profile.is_premium && S.profile.premium_hex_skin !== 'solid' ? S.profile.premium_hex_skin : null);

  return { S, uid, on, load, coins, refreshCoins, reward, claimReward, myColor, pickedColor, mySkin, clanColor, colorOf, nameOf, person, loadPeople, myCells, myTiles, myArea, tileSize, toTiles, cellTile, tilesIn, homeLand, findHome, streak, weekKm, runCards, allRuns, run,
    heroList, activeHero, evolve, unlock, chooseHero, starterHero, fortify, placeBounty, cancelBounty, badges, rivalry, profileCard, monthReview, runHeat, hotZones, myClaims, nearby, titles, banners, setTitle, saveLook, buyBanner, saveShowcase,
    follow, block, report, searchRunners, toFollow, clanBoard, clanStats, clanTiles, createClan, setTilesFor, messages, sendMessage, listen, joinClan, publicClans, leaveClan, feed, react, comments, addComment, deleteComment, unread, markRead, watchAttacks,
    saveProfile, saveGoal, uploadPhoto, privacy, savePrivacy, publicLink, setPublicLink, sendLoop, plansReady, signOut, deleteAccount, tint: tileColor, shade: mix };
};
