/* ZoneRuns web — sign in / sign up, then show the signed-in player's real data from the app's Supabase.
 *
 * Mostly read-only: tables are read through RLS with the player's own session, and the reads are `stable` RPCs.
 * The writes are Supabase Auth itself (sign-up / sign-in) and the coin-spending actions the player triggers by hand
 * — fortify a hex, place or cancel a bounty (js/hexmap.js), unlock or evolve a hero. Deliberately NOT called:
 * get_my_heroes() (grants a starter hero on first call) and claim_daily_login() (awards coins).
 *
 * Everything that originates in the database is rendered with textContent, never innerHTML.
 */
(() => {
  'use strict';

  const cfg = window.ZONERUNS_CONFIG || {};
  const root = document.documentElement;
  const $ = (sel, r = document) => r.querySelector(sel);
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ───────────── Config guard ───────────── */
  const keyProblem = (key) => {
    if (/^sb_secret_/i.test(key)) return 'a secret key';
    const parts = key.split('.');
    if (parts.length === 3) {
      try {
        const p = JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/')));
        if (p.role && p.role !== 'anon') return `a "${p.role}" key`;
      } catch { /* not decodable — let it through */ }
    }
    return null;
  };
  const isConfigured = () => {
    const { supabaseUrl: url, supabaseAnonKey: key } = cfg;
    if (!url || !key) return false;
    try { if (new URL(url).protocol !== 'https:') return false; } catch { return false; }
    const bad = keyProblem(key);
    if (bad) {
      console.error(`ZoneRuns: js/config.js holds ${bad}. Only the public anon key belongs on a website, so account features are disabled.`);
      return false;
    }
    return true;
  };

  const btn = $('#accountBtn'), dlg = $('#authDialog'), section = $('#account');
  if (!btn || !dlg || !section || !isConfigured()) { root.classList.add('no-account'); return; }
  btn.hidden = false;

  /* ───────────── Tiny safe DOM helpers ───────────── */
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const h = (tag, props = {}, ...kids) => {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? '' : String(v));
    }
    kids.flat().forEach((c) => { if (c != null && c !== false) el.append(c.nodeType ? c : document.createTextNode(String(c))); });
    return el;
  };
  const s = (tag, attrs = {}, parent) => {
    const el = document.createElementNS(SVG_NS, tag);
    for (const k in attrs) el.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(el);
    return el;
  };
  const icon = (id) => { const svg = s('svg', { class: 'ico', 'aria-hidden': 'true' }); s('use', { href: `#i-${id}` }, svg); return svg; };
  const safeImg = (url) => { try { const u = new URL(url, location.href); return u.protocol === 'https:' ? u.href : null; } catch { return null; } };

  /* ───────────── Formatting ───────────── */
  const nf = new Intl.NumberFormat('en-US');
  const pad2 = (n) => String(n).padStart(2, '0');
  const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
  const fmtArea = (m2) => (m2 >= 1e6 ? [(m2 / 1e6).toFixed(2), 'km²'] : m2 >= 1e4 ? [(m2 / 1e4).toFixed(1), 'ha'] : [nf.format(Math.round(m2)), 'm²']);
  const intervalSeconds = (iv) => {
    if (!iv) return 0;
    const m = /(\d+):(\d+):(\d+)/.exec(iv);
    return m ? (+m[1]) * 3600 + (+m[2]) * 60 + (+m[3]) : 0;
  };
  const fmtDuration = (sec) => {
    if (!sec) return '—';
    const hh = Math.floor(sec / 3600), mm = Math.floor((sec % 3600) / 60), ss = sec % 60;
    return hh ? `${hh}:${pad2(mm)}:${pad2(ss)}` : `${mm}:${pad2(ss)}`;
  };
  const parseDay = (v) => {
    if (!v) return null;
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v);
    return m ? new Date(+m[1], +m[2] - 1, +m[3]) : new Date(v);
  };
  const fmtDay = (d) => (d && !Number.isNaN(+d) ? d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : '');
  const fmtMonthYear = (v) => { const d = new Date(v); return Number.isNaN(+d) ? '' : d.toLocaleDateString('en-GB', { month: 'short', year: 'numeric' }); };
  const mondayISO = () => {
    const d = new Date(); const day = (d.getDay() + 6) % 7;
    d.setDate(d.getDate() - day);
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  };
  const daysAgoISO = (n) => {
    const d = new Date(); d.setDate(d.getDate() - n);
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  };
  const dayKey = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  const coinLabel = (t) => ({
    login: 'Daily reward', fortify: 'Hex fortified', bounty_place: 'Bounty placed', bounty_payout: 'Bounty payout', bounty_refund: 'Bounty refunded',
  }[t.kind] || `${num(t.distance_km).toFixed(1)} km run`);

  /* ───────────── Supabase client (self-hosted build, loaded on demand) ───────────── */
  const VENDOR_SRC = 'assets/vendor/supabase-js-2.93.3.min.js';
  const STORAGE_KEY = 'zoneruns-web-auth';
  let libPromise = null, clientPromise = null;
  const loadLib = () => libPromise || (libPromise = new Promise((resolve, reject) => {
    if (window.supabase && window.supabase.createClient) return resolve(window.supabase);
    const el = document.createElement('script');
    el.src = VENDOR_SRC; el.async = true;
    el.onload = () => resolve(window.supabase);
    el.onerror = () => { libPromise = null; reject(new Error('Could not load the sign-in library. Check your connection.')); };
    document.head.appendChild(el);
  }));
  const getClient = () => clientPromise || (clientPromise = loadLib().then((lib) => {
    const client = lib.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storageKey: STORAGE_KEY },
    });
    // never call supabase methods synchronously inside this callback (deadlock risk) — defer a tick
    client.auth.onAuthStateChange((event, sess) => setTimeout(() => onAuth(event, sess), 0));
    return client;
  }).catch((e) => { clientPromise = null; throw e; }));

  /* ───────────── State ───────────── */
  let mode = 'in', session = null, busy = false, pendingScroll = false, lastTrigger = null;
  let loaded = { uid: null, at: 0 };

  /* ───────────── Auth dialog ───────────── */
  const form = $('#authForm'), msg = $('#authMsg'), submit = $('#authSubmit');
  const fUser = $('#fUser'), fEmail = $('#fEmail'), fPass = $('#fPass');
  const tabs = { in: $('#tabIn'), up: $('#tabUp') };
  const userRow = $('#rowUser');

  const showMsg = (text, kind = 'err') => { msg.textContent = text; msg.dataset.kind = kind; };
  const setMode = (m) => {
    mode = m;
    Object.entries(tabs).forEach(([k, el]) => { el.setAttribute('aria-selected', String(k === m)); el.tabIndex = k === m ? 0 : -1; });
    userRow.hidden = m !== 'up';
    fUser.required = m === 'up';
    fPass.autocomplete = m === 'up' ? 'new-password' : 'current-password';
    $('#authTitle').textContent = m === 'up' ? 'Create your account.' : 'Welcome back.';
    $('#authTag').textContent = m === 'up' ? 'Create account' : 'Sign in';
    $('#authSub').textContent = m === 'up'
      ? 'One account for the app and the web. Continue with Google or Apple, or use email and pick a username — it’s what other runners see.'
      : 'Use the same account as the ZoneRuns app — Google, Apple, or email and password — to see your coins, hero and territory.';
    submit.textContent = m === 'up' ? 'Create account' : 'Sign in';
    form.hidden = false; $('#authDone').hidden = true;
    showMsg('');
  };
  const openDialog = (m = 'in') => {
    lastTrigger = document.activeElement;
    setMode(m);
    if (!dlg.open) dlg.showModal();
    (m === 'up' ? fUser : fEmail).focus();
  };
  dlg.addEventListener('close', () => { fPass.value = ''; if (lastTrigger && lastTrigger.focus) lastTrigger.focus(); });
  dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });   // backdrop (dialog has no padding of its own)
  $('#authClose').addEventListener('click', () => dlg.close());
  Object.entries(tabs).forEach(([k, el]) => el.addEventListener('click', () => { setMode(k); (k === 'up' ? fUser : fEmail).focus(); }));
  [tabs.in, tabs.up].forEach((el) => el.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { const next = mode === 'in' ? 'up' : 'in'; setMode(next); tabs[next].focus(); }
  }));

  const friendly = (err) => {
    const m = String((err && err.message) || err || '');
    if (/invalid login credentials/i.test(m)) return 'That email and password don’t match.';
    if (/email not confirmed/i.test(m)) return 'Confirm your email first — check your inbox for the link.';
    if (/already (been )?registered/i.test(m)) return 'An account with this email already exists. Sign in instead.';
    if (/password should be at least/i.test(m)) return 'Password must be at least 6 characters.';
    if (/rate limit|too many/i.test(m)) return 'Too many attempts. Give it a minute and try again.';
    if (/database error saving new user/i.test(m)) return 'That username is probably taken. Try another one.';
    if (/failed to fetch|networkerror|load failed/i.test(m)) return 'Can’t reach the server. Check your connection and try again.';
    return m || 'Something went wrong. Please try again.';
  };
  const validate = ({ email, password, username }) => {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return ['Enter a valid email address.', fEmail];
    if (mode === 'up' && !/^[A-Za-z0-9_.-]{3,24}$/.test(username)) return ['Username: 3–24 characters — letters, numbers, _ . -', fUser];
    if (mode === 'up' && password.length < 6) return ['Password must be at least 6 characters.', fPass];
    if (!password) return ['Enter your password.', fPass];
    return null;
  };
  const oauthBtns = $$('[data-oauth]');
  const setBusy = (v) => {
    busy = v; submit.disabled = v; submit.dataset.busy = String(v); form.setAttribute('aria-busy', String(v));
    oauthBtns.forEach((b) => { b.disabled = v; });
  };

  /* ───────────── Google / Apple ─────────────
     One flow for both sign-in and sign-up: the first time a provider account is used, Supabase creates the ZoneRuns
     account (same auth.users the app writes to); every time after, it signs that account in. The browser leaves for
     the provider, then comes back here with a session in the URL, which supabase-js (detectSessionInUrl) picks up and
     onAuth() turns into the account sheet.
     Supabase answers a provider that isn't fully set up with a bare JSON error page. We ask first with a request that
     doesn't follow redirects: a working provider answers with a redirect (response type "opaqueredirect"), a broken
     one with a 4xx — so we can show a message in the dialog instead of stranding the visitor on JSON. */
  const PROVIDER_NAME = { google: 'Google', apple: 'Apple' };
  const OAUTH_FLAG = 'zoneruns-oauth-pending';
  const oauth = async (provider) => {
    if (busy) return;
    showMsg(''); setBusy(true);
    try {
      const client = await getClient();
      const options = { skipBrowserRedirect: true };
      if (/^https?:$/.test(location.protocol)) options.redirectTo = location.origin + location.pathname;
      const { data, error } = await client.auth.signInWithOAuth({ provider, options });
      if (error) throw error;
      if (!data || !data.url) throw new Error('no redirect url');
      let broken = false;
      try { const probe = await fetch(data.url, { redirect: 'manual', cache: 'no-store' }); broken = probe.type !== 'opaqueredirect' && probe.status >= 400; } catch { /* offline or blocked — just try the real thing */ }
      if (broken) {
        console.warn(`ZoneRuns: Supabase refused to start ${provider} sign-in (provider not fully configured for web OAuth).`);
        throw new Error(`${PROVIDER_NAME[provider]} sign-in isn’t available on the website yet. Please use ${provider === 'google' ? 'Apple' : 'Google'} or email for now.`);
      }
      try { sessionStorage.setItem(OAUTH_FLAG, '1'); } catch { /* private mode: the sheet just won't auto-scroll */ }
      location.assign(data.url);
      return;                                                     // page is navigating away — leave the buttons disabled
    } catch (err) { showMsg(friendly(err)); }
    setBusy(false);
  };
  oauthBtns.forEach((b) => b.addEventListener('click', () => oauth(b.dataset.oauth)));

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (busy) return;
    [fUser, fEmail, fPass].forEach((i) => i.removeAttribute('aria-invalid'));
    const email = fEmail.value.trim(), password = fPass.value, username = fUser.value.trim();
    const bad = validate({ email, password, username });
    if (bad) { showMsg(bad[0]); bad[1].setAttribute('aria-invalid', 'true'); bad[1].focus(); return; }
    setBusy(true); showMsg('');
    try {
      const client = await getClient();
      if (mode === 'in') {
        const { error } = await client.auth.signInWithPassword({ email, password });
        if (error) throw error;
        pendingScroll = true;
        dlg.close();
      } else {
        const options = { data: { username, display_name: username } };
        if (/^https?:$/.test(location.protocol)) options.emailRedirectTo = location.origin + location.pathname;
        const { data, error } = await client.auth.signUp({ email, password, options });
        if (error) throw error;
        // With email confirmation on, an existing address comes back as a user with no identities
        if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) throw new Error('already registered');
        if (data.session) { pendingScroll = true; dlg.close(); }
        else { form.hidden = true; $('#authDone').hidden = false; $('#authDoneEmail').textContent = email; }
      }
    } catch (err) { showMsg(friendly(err)); }
    finally { setBusy(false); }
  });

  btn.addEventListener('click', () => { if (session) section.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' }); else openDialog('in'); });
  $$('[data-open-auth]').forEach((el) => el.addEventListener('click', (e) => { e.preventDefault(); openDialog(el.dataset.openAuth || 'in'); }));
  function $$(sel, r = document) { return [...r.querySelectorAll(sel)]; }

  /* ───────────── Header chip ───────────── */
  const setChip = (coins, username) => {
    btn.classList.add('is-chip');
    btn.replaceChildren(icon('coin'), h('b', { text: coins == null ? '—' : nf.format(coins) }), username ? h('span', { class: 'chip__name', text: `@${username}` }) : null);
    btn.setAttribute('aria-label', `Your account${coins == null ? '' : `, ${coins} coins`}`);
  };
  const resetChip = () => { btn.classList.remove('is-chip'); btn.replaceChildren(document.createTextNode('Sign in')); btn.removeAttribute('aria-label'); };

  /* ───────────── Auth state ───────────── */
  function onAuth(event, sess) {
    session = sess;
    root.classList.toggle('is-signed-in', !!sess);   // signed in: the marketing/demo sections step aside for the real sheet
    if (!sess) { loaded = { uid: null, at: 0 }; dropMap(); section.hidden = true; $('#acctBody').replaceChildren(); resetChip(); return; }
    if (event === 'TOKEN_REFRESHED' || event === 'USER_UPDATED') return;
    if (loaded.uid === sess.user.id && Date.now() - loaded.at < 60000) return;   // SIGNED_IN also fires on tab refocus
    load();
  }

  /* ───────────── Data (read-only) ───────────── */
  const ok = (r) => (r.status === 'fulfilled' && r.value && !r.value.error ? r.value.data : null);
  const status = (r) => (r.status === 'fulfilled' && r.value && r.value.error ? r.value.status : 0);

  const fetchAll = async (client, uid) => {
    const entries = {
      profile: client.from('profiles').select('id,username,display_name,avatar_url,active_hero_id,active_group_id,created_at').eq('id', uid).maybeSingle(),
      stats: client.from('user_stats').select('*').eq('user_id', uid).maybeSingle(),
      heroes: client.from('heroes').select('id,slug,name,rarity,unlock_cost,sort_order').order('sort_order'),
      owned: client.from('user_heroes').select('hero_id,tier').eq('user_id', uid),
      terr: client.rpc('get_my_territory_stats'),
      board: client.rpc('get_territory_leaderboard', { p_limit: 100 }),
      weekly: client.rpc('get_weekly_leaderboard', { p_limit: 100 }),
      runs: client.from('runs').select('id,title,run_date,distance_km,duration,pace').eq('user_id', uid).order('run_date', { ascending: false }).order('created_at', { ascending: false }).limit(5),
      weekRuns: client.from('runs').select('distance_km').eq('user_id', uid).gte('run_date', mondayISO()),
      yearRuns: client.from('runs').select('run_date,distance_km,duration').eq('user_id', uid).gte('run_date', daysAgoISO(370)).order('run_date'),
      badges: client.from('user_achievements').select('earned_at, achievements(title,category)').eq('user_id', uid).order('earned_at', { ascending: false }).limit(6),
      badgeCount: client.from('user_achievements').select('id', { count: 'exact', head: true }).eq('user_id', uid),
      badgeTotal: client.from('achievements').select('id', { count: 'exact', head: true }),
      coins: client.from('coin_transactions').select('id,amount,distance_km,kind,created_at').eq('user_id', uid).order('created_at', { ascending: false }).limit(8),
    };
    const keys = Object.keys(entries);
    const results = await Promise.allSettled(Object.values(entries));
    const out = {};
    keys.forEach((k, i) => { out[k] = ok(results[i]); });
    out.badgeCountN = results[keys.indexOf('badgeCount')].value && results[keys.indexOf('badgeCount')].value.count;
    out.badgeTotalN = results[keys.indexOf('badgeTotal')].value && results[keys.indexOf('badgeTotal')].value.count;
    out.unauthorized = [status(results[0]), status(results[1])].includes(401);
    return out;
  };

  async function load() {
    const sess = session;
    if (!sess) return;
    const uid = sess.user.id;
    loaded = { uid, at: Date.now() };
    section.hidden = false;
    section.setAttribute('aria-busy', 'true');
    if (!$('#acctBody').children.length) $('#acctBody').append(h('p', { class: 'acct__loading', text: 'Loading your sheet…' }));
    setChip(null, null);
    try {
      const client = await getClient();
      const data = await fetchAll(client, uid);
      if (!session || session.user.id !== uid) return;
      if (data.unauthorized) { await client.auth.signOut(); return; }
      render(data, client);
      loaded.at = Date.now();
      if (pendingScroll) { pendingScroll = false; section.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' }); }
    } catch (e) {
      $('#acctBody').replaceChildren(h('p', { class: 'acct__loading', text: 'Couldn’t load your data right now. Try Refresh in a moment.' }));
    } finally { section.removeAttribute('aria-busy'); }
  }

  /* ───────────── Rendering ───────────── */
  const card = (label, note, ...children) => h('article', { class: 'acct__card' },
    h('header', { class: 'acct__card-head' }, h('span', { text: label }), note ? h('span', { text: note }) : null), ...children);
  const empty = (text) => h('p', { class: 'acct__empty', text });
  const statCell = (label, value, unit, desc) => h('div', { class: 'spec__cell' },
    h('p', { class: 'spec__label', text: label }),
    h('p', { class: 'spec__num' }, value, unit ? h('small', { text: unit }) : null),
    h('p', { class: 'spec__desc', text: desc }));

  /* ───────────── Leaderboard card: real territory / weekly rankings, already fetched for the stat row ───────────── */
  const buildLeaderboardCard = (d, profile) => {
    let mode = 'territory';
    const btnTerritory = h('button', { type: 'button', 'aria-pressed': 'true', text: 'Territory' });
    const btnWeekly = h('button', { type: 'button', 'aria-pressed': 'false', text: 'This week' });
    const list = h('ol', { class: 'acct__rows' });
    const note = empty('No leaderboard data yet.');
    note.hidden = true;
    const rowName = (r) => (r.username ? `@${r.username}` : r.display_name || 'Runner');
    const rowValue = (r) => (mode === 'territory' ? fmtArea(num(r.area_m2)).join(' ') : `${num(r.net_m2) >= 0 ? '+' : '−'}${fmtArea(Math.abs(num(r.net_m2))).join(' ')}`);

    const paint = () => {
      const rows = (mode === 'territory' ? d.board : d.weekly) || [];
      list.replaceChildren();
      note.hidden = !!rows.length;
      if (!rows.length) return;
      const top = rows.slice(0, 10);
      const mineInTop = top.some((r) => r.user_id === profile.id);
      const mineRow = !mineInTop && rows.find((r) => r.user_id === profile.id);
      [...top, ...(mineRow ? [mineRow] : [])].forEach((r) => {
        const mine = r.user_id === profile.id;
        list.appendChild(h('li', { class: mine ? 'is-mine' : null },
          h('div', {}, h('b', { text: mine ? 'You' : rowName(r) }), h('span', { text: `Rank #${r.rank}` })),
          h('div', { class: 'acct__right' }, h('b', { text: rowValue(r) }))));
      });
    };
    const setMode = (m) => {
      if (m === mode) return;
      mode = m;
      btnTerritory.setAttribute('aria-pressed', String(m === 'territory'));
      btnWeekly.setAttribute('aria-pressed', String(m === 'weekly'));
      paint();
    };
    btnTerritory.addEventListener('click', () => setMode('territory'));
    btnWeekly.addEventListener('click', () => setMode('weekly'));
    paint();

    return h('article', { class: 'acct__card' },
      h('header', { class: 'acct__card-head' }, h('span', { text: 'Leaderboard' }), h('div', { class: 'seg', role: 'group', 'aria-label': 'Leaderboard range' }, btnTerritory, btnWeekly)),
      list, note);
  };

  /* ───────────── Clan card: your group's roster, if you're in one ─────────────
     profiles.active_group_id is the only clan field this page already knows exists (used to tell a clan hex
     from a rival one). The group/member table and column names below are a best guess at Supabase convention
     ("groups" / "group_members") — a wrong guess just fails this one query and the card says so. */
  const buildClanCard = (d, profile, client) => {
    const panel = h('div', { class: 'acct__clan-body' }, empty('Loading your clan…'));
    const cardEl = h('article', { class: 'acct__card' }, h('header', { class: 'acct__card-head' }, h('span', { text: 'Clan' })), panel);
    const gid = profile.active_group_id;
    if (!gid) { panel.replaceChildren(empty('You’re not in a clan yet. Join one in the app to raid and fortify together.')); return cardEl; }
    (async () => {
      try {
        const [groupR, membersR] = await Promise.allSettled([
          client.from('groups').select('id,name,tag,description').eq('id', gid).maybeSingle(),
          client.from('group_members').select('user_id,role,profiles(username,display_name,avatar_url)').eq('group_id', gid).limit(12),
        ]);
        const group = groupR.status === 'fulfilled' && !groupR.value.error ? groupR.value.data : null;
        const members = membersR.status === 'fulfilled' && !membersR.value.error ? membersR.value.data : null;
        if (!group && !members) throw new Error('clan tables unavailable');
        const roster = (members || []).map((m) => {
          const p = m.profiles || {};
          const av = safeImg(p.avatar_url);
          const label = p.username ? `@${p.username}` : (p.display_name || 'Member');
          return h('li', {},
            h('span', { class: 'acct__clan-avatar' }, av ? h('img', { src: av, alt: '', width: 32, height: 32, referrerpolicy: 'no-referrer' }) : h('b', { text: label.replace('@', '').charAt(0).toUpperCase() || '?' })),
            h('span', { text: label }),
            m.user_id === profile.id ? h('small', { text: 'you' }) : m.role ? h('small', { text: m.role }) : null);
        });
        panel.replaceChildren(
          h('div', { class: 'acct__clan-head' },
            h('h3', { text: (group && (group.name || group.tag)) || 'Your clan' }),
            group && group.description ? h('p', { text: group.description }) : null),
          roster.length ? h('ul', { class: 'acct__clan-roster' }, roster) : empty('No members found.'));
      } catch {
        panel.replaceChildren(empty('Couldn’t load clan info right now.'));
      }
    })();
    return cardEl;
  };

  /* ───────────── Activity card: a real GitHub-style calendar, month or year, shareable as an image ───────────── */
  const roundRectPath = (ctx, x, y, w, hh, r) => {
    ctx.beginPath(); ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + hh, r); ctx.arcTo(x + w, y + hh, x, y + hh, r);
    ctx.arcTo(x, y + hh, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  };
  const HEAT_COLORS = ['rgba(255,255,255,0.06)', 'rgba(20, 184, 166,0.2)', 'rgba(20, 184, 166,0.42)', 'rgba(20, 184, 166,0.7)', '#14b8a6'];

  const buildActivityCard = (d, profile) => {
    const dayMap = new Map();
    (d.yearRuns || []).forEach((r) => {
      const day = parseDay(r.run_date); if (!day) return;
      const key = dayKey(day);
      const cur = dayMap.get(key) || { km: 0, sec: 0, n: 0 };
      cur.km += num(r.distance_km); cur.sec += intervalSeconds(r.duration); cur.n += 1;
      dayMap.set(key, cur);
    });
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const lvOf = (km, maxKm) => (km <= 0 || maxKm <= 0 ? 0 : km / maxKm < 0.25 ? 1 : km / maxKm < 0.5 ? 2 : km / maxKm < 0.75 ? 3 : 4);
    const yearRange = () => {
      const endDow = (today.getDay() + 6) % 7;                         // Mon=0..Sun=6
      const start = new Date(today); start.setDate(start.getDate() - endDow - 7 * 51);
      const days = []; const cur = new Date(start);
      while (cur <= today) { days.push(new Date(cur)); cur.setDate(cur.getDate() + 1); }
      return days;
    };
    const monthRange = () => {
      const first = new Date(today.getFullYear(), today.getMonth(), 1);
      const days = []; const cur = new Date(first);
      while (cur.getMonth() === first.getMonth()) { days.push(new Date(cur)); cur.setDate(cur.getDate() + 1); }
      return days;
    };

    let heatViewMode = 'year';
    const btnMonth = h('button', { type: 'button', 'aria-pressed': 'false', text: 'Month' });
    const btnYear = h('button', { type: 'button', 'aria-pressed': 'true', text: 'Year' });
    const statA = h('b', { text: '0.0' }), statB = h('b', { text: '—' }), statC = h('b', { text: '0' });
    const statCLabel = h('span', { text: 'runs this year' });
    const activityStats = h('div', { class: 'statbar statbar--flat acct__activity-stats' },
      h('div', { class: 'stat' }, statA, h('span', { text: 'longest run km' })),
      h('div', { class: 'stat' }, statB, h('span', { text: 'longest time' })),
      h('div', { class: 'stat' }, statC, statCLabel));
    const heatGrid = h('div', { class: 'heat' });
    const heatCap = h('em', {});
    const legend = h('div', { class: 'heat__legend' },
      h('span', { text: 'Less' }), h('i', { class: 'l0' }), h('i', { class: 'l1' }), h('i', { class: 'l2' }), h('i', { class: 'l3' }), h('i', { class: 'l4' }), h('span', { text: 'More' }), heatCap);
    const exportNote = h('p', { class: 'acct__activity-note', hidden: true });
    const exportBtn = h('button', { type: 'button', class: 'gbtn gbtn--primary' }, icon('share'), 'Share recap');

    const paint = () => {
      const days = heatViewMode === 'year' ? yearRange() : monthRange();
      const maxKm = days.reduce((m, dd) => Math.max(m, (dayMap.get(dayKey(dd)) || { km: 0 }).km), 0);
      const rows = (d.yearRuns || []).filter((r) => { const dd = parseDay(r.run_date); return dd && days.some((x) => dayKey(x) === dayKey(dd)); });
      statA.textContent = rows.reduce((m, r) => Math.max(m, num(r.distance_km)), 0).toFixed(1);
      const longestSec = rows.reduce((m, r) => Math.max(m, intervalSeconds(r.duration)), 0);
      statB.textContent = longestSec ? fmtDuration(longestSec) : '—';
      statC.textContent = String(rows.length);
      statCLabel.textContent = heatViewMode === 'year' ? 'runs this year' : 'runs this month';

      heatGrid.replaceChildren();
      if (heatViewMode === 'year') {
        heatGrid.className = 'heat';
        days.forEach((dd) => {
          const rec = dayMap.get(dayKey(dd)), lv = lvOf(rec ? rec.km : 0, maxKm);
          const c = document.createElement('i');
          if (lv) c.className = `l${lv}`;
          c.title = `${dd.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}${rec ? ` · ${rec.km.toFixed(1)} km` : ' · no run'}`;
          heatGrid.appendChild(c);
        });
        heatCap.textContent = 'Activity calendar · full year';
      } else {
        heatGrid.className = 'heat-month';
        ['M', 'T', 'W', 'T', 'F', 'S', 'S'].forEach((w) => heatGrid.appendChild(h('span', { class: 'hd', text: w })));
        const pad = (days[0].getDay() + 6) % 7;
        for (let i = 0; i < pad; i++) heatGrid.appendChild(h('span', { class: 'dc is-pad' }));
        days.forEach((dd) => {
          const rec = dayMap.get(dayKey(dd)), lv = lvOf(rec ? rec.km : 0, maxKm);
          heatGrid.appendChild(h('span', { class: `dc${lv ? ` l${lv}` : ''}`, title: rec ? `${rec.km.toFixed(1)} km` : 'No run', text: String(dd.getDate()) }));
        });
        heatCap.textContent = `Activity calendar · ${today.toLocaleDateString('en-GB', { month: 'long' })}`;
      }
    };
    const setView = (v) => {
      if (v === heatViewMode) return;
      heatViewMode = v;
      btnMonth.setAttribute('aria-pressed', String(v === 'month'));
      btnYear.setAttribute('aria-pressed', String(v === 'year'));
      exportNote.hidden = true;
      paint();
    };
    btnMonth.addEventListener('click', () => setView('month'));
    btnYear.addEventListener('click', () => setView('year'));

    const buildRecapCanvas = () => {
      const W = 1080, H = 1080;
      const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#0c0c0d'; ctx.fillRect(0, 0, W, H);
      ctx.strokeStyle = 'rgba(234, 234, 236,0.14)'; ctx.lineWidth = 2; ctx.strokeRect(20, 20, W - 40, H - 40);
      ctx.fillStyle = '#14b8a6'; ctx.font = '700 34px Arial, sans-serif'; ctx.fillText('ZoneRuns', 64, 108);
      ctx.fillStyle = 'rgba(234, 234, 236,0.6)'; ctx.font = '500 22px monospace';
      ctx.fillText(heatViewMode === 'year' ? `${today.getFullYear()} recap` : today.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }), 64, 142);
      ctx.fillStyle = '#ececec'; ctx.font = '700 42px Arial, sans-serif';
      ctx.fillText(`@${profile.username || profile.display_name || 'runner'}`, 64, 200);

      const statsY = 300, colW = (W - 128) / 3;
      [[statA.textContent, 'LONGEST RUN KM'], [statB.textContent, 'LONGEST TIME'], [statC.textContent, statCLabel.textContent.toUpperCase()]]
        .forEach(([val, lab], i) => {
          const x = 64 + colW * i + colW / 2;
          ctx.textAlign = 'center';
          ctx.fillStyle = '#ececec'; ctx.font = '700 54px Arial, sans-serif'; ctx.fillText(val, x, statsY);
          ctx.fillStyle = 'rgba(234, 234, 236,0.45)'; ctx.font = '600 16px monospace'; ctx.fillText(lab, x, statsY + 32);
        });
      ctx.textAlign = 'left';

      const days = heatViewMode === 'year' ? yearRange() : monthRange();
      const maxKm = days.reduce((m, dd) => Math.max(m, (dayMap.get(dayKey(dd)) || { km: 0 }).km), 0);
      const gridX = 64, gridY = 400, gridW = W - 128;
      if (heatViewMode === 'year') {
        const cols = Math.ceil(days.length / 7), gap = 6;
        const cell = Math.min((gridW - gap * (cols - 1)) / cols, 26);
        days.forEach((dd, i) => {
          const col = Math.floor(i / 7), row = i % 7, lv = lvOf((dayMap.get(dayKey(dd)) || { km: 0 }).km, maxKm);
          ctx.fillStyle = HEAT_COLORS[lv];
          roundRectPath(ctx, gridX + col * (cell + gap), gridY + row * (cell + gap), cell, cell, 4); ctx.fill();
        });
      } else {
        const pad = (days[0].getDay() + 6) % 7, gap = 10, cols = 7;
        const cell = (gridW - gap * (cols - 1)) / cols;
        days.forEach((dd, i) => {
          const idx = i + pad, col = idx % 7, row = Math.floor(idx / 7), lv = lvOf((dayMap.get(dayKey(dd)) || { km: 0 }).km, maxKm);
          ctx.fillStyle = HEAT_COLORS[lv];
          roundRectPath(ctx, gridX + col * (cell + gap), gridY + row * (cell + gap), cell, cell, 8); ctx.fill();
          ctx.fillStyle = lv >= 3 ? '#062420' : 'rgba(234, 234, 236,0.6)'; ctx.font = '600 16px monospace'; ctx.textAlign = 'center';
          ctx.fillText(String(dd.getDate()), gridX + col * (cell + gap) + cell / 2, gridY + row * (cell + gap) + cell / 2 + 6);
          ctx.textAlign = 'left';
        });
      }
      ctx.fillStyle = 'rgba(234, 234, 236,0.4)'; ctx.font = '500 20px monospace';
      ctx.fillText(location.host || 'zoneruns.app', 64, H - 56);
      return canvas;
    };

    exportBtn.addEventListener('click', () => {
      exportNote.hidden = true;
      const canvas = buildRecapCanvas();
      canvas.toBlob(async (blob) => {
        if (!blob) return;
        const file = new File([blob], `zoneruns-${heatViewMode}-recap.png`, { type: 'image/png' });
        try {
          if (navigator.canShare && navigator.canShare({ files: [file] })) {
            await navigator.share({ files: [file], title: 'My ZoneRuns recap', text: 'My ZoneRuns activity, captured in the app.' });
            return;
          }
        } catch (e) { if (e && e.name === 'AbortError') return; }
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a'); a.href = url; a.download = file.name; a.click();
        URL.revokeObjectURL(url);
        exportNote.hidden = false;
        exportNote.textContent = navigator.share
          ? 'Saved as an image — open it from your downloads to share.'
          : 'Saved as an image — open Instagram and share it from your gallery.';
      }, 'image/png');
    });

    paint();
    return h('article', { class: 'acct__card acct__activity' },
      h('header', { class: 'acct__card-head' }, h('span', { text: 'Activity' }), h('div', { class: 'seg', role: 'group', 'aria-label': 'Activity range' }, btnMonth, btnYear)),
      activityStats, heatGrid, legend,
      h('div', { class: 'acct__activity-export' }, exportBtn, exportNote));
  };

  const render = (d, client) => {
    const body = $('#acctBody');
    const profile = d.profile || {}, stats = d.stats || {};
    let coins = num(stats.coins);
    const display = profile.display_name || profile.username || 'Runner';
    setChip(coins, profile.username || null);

    /* identity + coins */
    const coinsNEl = h('p', { class: 'acct__coins-n', text: nf.format(coins) });
    const setCoins = (n) => { coins = n; coinsNEl.textContent = nf.format(n); setChip(n, profile.username || null); };
    const avatarUrl = profile.avatar_url ? safeImg(profile.avatar_url) : null;
    const avatar = h('span', { class: 'acct__avatar' }, h('span', {},
      avatarUrl ? h('img', { src: avatarUrl, alt: '', width: 104, height: 104, referrerpolicy: 'no-referrer', decoding: 'async' }) : h('b', { text: display.trim().charAt(0).toUpperCase() || 'Z' })));
    const head = h('div', { class: 'acct__head' },
      avatar,
      h('div', { class: 'acct__who' },
        h('h2', { class: 'acct__name', text: display }),
        h('p', { class: 'acct__meta' },
          profile.username ? h('span', { text: `@${profile.username}` }) : null,
          profile.created_at ? h('span', { text: `Member since ${fmtMonthYear(profile.created_at)}` }) : null)),
      h('div', { class: 'acct__coins' },
        coinsNEl,
        h('p', { class: 'acct__coins-l' }, icon('coin'), 'Coins'),
        stats.login_streak ? h('p', { class: 'acct__coins-s', text: `Login streak · ${stats.login_streak} day${stats.login_streak === 1 ? '' : 's'}` }) : null));

    /* stats table */
    const rankIdx = (d.board || []).findIndex((r) => r.user_id === profile.id);
    const [areaV, areaU] = fmtArea(num(d.terr && d.terr.area_m2));
    const stat = h('div', { class: 'acct__stats' },
      statCell('Runs', nf.format(num(stats.total_runs)), '', 'Logged in the app'),
      statCell('Distance', num(stats.total_distance_km).toFixed(1), 'km', 'Total, all time'),
      statCell('Best pace', stats.best_pace || '—', stats.best_pace ? '/km' : '', 'Fastest run average'),
      statCell('Streak', String(num(stats.current_streak)), 'days', `Longest ${num(stats.longest_streak)}`),
      statCell('Longest run', num(stats.longest_run_km).toFixed(1), 'km', 'Single run'),
      statCell('Territory', areaV, areaU, rankIdx >= 0 ? `Rank #${d.board[rankIdx].rank} of the top ${d.board.length}` : 'Not in the top 100 yet'));

    /* weekly goal */
    const weekKm = (d.weekRuns || []).reduce((a, r) => a + num(r.distance_km), 0);
    const goal = num(stats.weekly_goal_km);
    const goalRow = goal > 0 ? h('div', { class: 'acct__goal' },
      h('p', {}, h('span', { text: 'This week' }), h('b', { text: `${weekKm.toFixed(1)} / ${goal} km` })),
      h('i', { style: `--w:${Math.min(100, (weekKm / goal) * 100).toFixed(1)}%` })) : null;
    const wk = (d.weekly || []).find((r) => r.user_id === profile.id);

    /* hero + collection: tap any hero in the roster to preview it here — an owned one can be evolved to its
       next form, a locked one can be unlocked — both spend coins through RPCs on the app's own tables.
       Both RPCs exist in the database as unlock_hero(p_hero_id) and upgrade_hero(p_hero_id). */
    const HERO_RPC = { unlock: 'unlock_hero', upgrade: 'upgrade_hero' };
    const heroes = d.heroes || [], ownedMap = new Map((d.owned || []).map((o) => [o.hero_id, num(o.tier) || 1]));
    const sprite = (slug, tier) => (/^[a-z-]+$/.test(slug) ? `assets/heroes/${slug}/tier-${pad2(Math.min(15, Math.max(1, tier)))}.png` : '');
    const RARITY = { common: '#9fa0a6', rare: '#5B9FE8', epic: '#B35BE8', legendary: '#E8C23C' };
    const upgradeCost = (tier) => 10 + tier * 2;   // mirrors the app's own evolve cost — same kind of guess FORTIFY_COST makes for hexes

    let heroBusy = false;
    let viewedHeroId = (profile.active_hero_id && ownedMap.has(profile.active_hero_id)) ? profile.active_hero_id
      : ([...heroes].filter((x) => ownedMap.has(x.id)).sort((a, b) => ownedMap.get(b.id) - ownedMap.get(a.id))[0] || {}).id || null;

    const heroImg = h('img', { width: 320, height: 320, alt: '' });
    const heroRarity = h('span', { class: 'rarity' });
    const heroName = h('h3', {});
    const heroStage = h('p', { class: 'stage__unlock' });
    const heroCostLine = h('p', { class: 'stage__cost' });
    const heroMsg = h('p', { class: 'acct__hp-msg', hidden: true });
    const heroBtn = h('button', { type: 'button', class: 'btn btn--primary btn--sm acct__hp-btn' });
    const heroWrap = h('div', { class: 'acct__hero' },
      h('div', { class: 'acct__hero-art' }, heroImg),
      h('div', { class: 'acct__hero-meta' }, heroRarity, heroName, heroStage, heroCostLine, heroMsg, heroBtn));
    const heroEmpty = empty('No hero yet — open the app once and you’ll receive your starter hero.');
    const roster = h('div', { class: 'acct__roster' });
    const heroCard = card('Your hero', `${ownedMap.size} of ${heroes.length || 25} collected`, heroWrap, heroEmpty, heroes.length ? roster : null);

    const paintHeroes = () => {
      const x = heroes.find((hh) => hh.id === viewedHeroId);
      heroMsg.hidden = true; heroMsg.textContent = '';
      heroWrap.hidden = !x; heroEmpty.hidden = !!x;
      if (x) {
        const owned = ownedMap.has(x.id), tier = owned ? ownedMap.get(x.id) : 15;
        heroWrap.style.setProperty('--rc', RARITY[x.rarity] || '#9fa0a6');
        heroImg.src = sprite(x.slug, tier);
        heroImg.alt = owned ? `${x.name}, form ${tier} of 15` : `${x.name}, locked`;
        heroRarity.textContent = x.rarity;
        heroName.textContent = x.name;
        heroStage.textContent = owned ? `Form ${pad2(tier)} / 15` : 'Locked';
        if (owned && tier < 15) {
          const cost = upgradeCost(tier);
          heroCostLine.textContent = `Next form · ${cost} coins`;
          heroBtn.hidden = false; heroBtn.textContent = `Evolve · ${cost} coins`;
          heroBtn.dataset.action = 'upgrade'; heroBtn.disabled = heroBusy || coins < cost;
        } else if (owned) {
          heroCostLine.textContent = 'Fully evolved'; heroBtn.hidden = true;
        } else {
          const cost = num(x.unlock_cost);
          heroCostLine.textContent = `${nf.format(cost)} coins to unlock`;
          heroBtn.hidden = false; heroBtn.textContent = `Unlock · ${nf.format(cost)} coins`;
          heroBtn.dataset.action = 'unlock'; heroBtn.disabled = heroBusy || coins < cost;
        }
      }
      roster.replaceChildren(...heroes.map((hh) => {
        const t = ownedMap.get(hh.id);
        const chip = h('button', {
          type: 'button',
          class: `acct__chip${t ? '' : ' is-locked'}${hh.id === viewedHeroId ? ' is-viewed' : ''}${hh.id === profile.active_hero_id ? ' is-active' : ''}`,
          title: t ? `${hh.name} · form ${t}` : `${hh.name} · ${nf.format(num(hh.unlock_cost))} coins to unlock`,
          style: `--rc:${RARITY[hh.rarity] || '#9fa0a6'}`, 'aria-pressed': String(hh.id === viewedHeroId),
        }, h('img', { src: sprite(hh.slug, t || 15), alt: '', width: 80, height: 80, loading: 'lazy', decoding: 'async' }));
        chip.addEventListener('click', () => { viewedHeroId = hh.id; paintHeroes(); });
        return chip;
      }));
    };
    heroBtn.addEventListener('click', async () => {
      const x = heroes.find((hh) => hh.id === viewedHeroId);
      if (!x || heroBusy) return;
      const action = heroBtn.dataset.action;
      const owned = ownedMap.has(x.id), tier = ownedMap.get(x.id) || 0;
      const cost = action === 'upgrade' ? upgradeCost(tier) : num(x.unlock_cost);
      if (coins < cost || (action === 'upgrade' && (!owned || tier >= 15)) || (action === 'unlock' && owned)) return;
      heroBusy = true; paintHeroes();
      try {
        const { error } = await client.rpc(action === 'upgrade' ? HERO_RPC.upgrade : HERO_RPC.unlock, { p_hero_id: x.id });
        if (error) throw error;
        ownedMap.set(x.id, action === 'upgrade' ? tier + 1 : 1);
        await refreshCoins();
      } catch (err) { heroMsg.hidden = false; heroMsg.textContent = friendly(err); }
      finally { heroBusy = false; paintHeroes(); }
    });
    paintHeroes();

    /* recent runs, badges, coin ledger */
    const runsCard = card('Recent runs', d.runs && d.runs.length ? `Last ${d.runs.length}` : '',
      d.runs && d.runs.length
        ? h('ol', { class: 'acct__rows' }, d.runs.map((r) => h('li', {},
            h('div', {}, h('b', { text: r.title || 'Run' }), h('span', { text: fmtDay(parseDay(r.run_date)) })),
            h('div', { class: 'acct__right' }, h('b', { text: `${num(r.distance_km).toFixed(2)} km` }), h('span', { text: `${fmtDuration(intervalSeconds(r.duration))} · ${r.pace || '—'}/km` })))))
        : empty('No runs yet. Record one in the app and it shows up here.'));
    const badgeN = d.badgeCountN != null ? d.badgeCountN : (d.badges || []).length;
    const badgesCard = card('Badges', d.badgeTotalN ? `${badgeN} of ${d.badgeTotalN}` : String(badgeN),
      d.badges && d.badges.length
        ? h('ol', { class: 'acct__rows' }, d.badges.map((b) => h('li', {},
            h('div', {}, h('b', { text: (b.achievements && b.achievements.title) || 'Badge' }), h('span', { text: (b.achievements && b.achievements.category) || '' })),
            h('div', { class: 'acct__right' }, h('span', { text: fmtDay(new Date(b.earned_at)) })))))
        : empty('None yet — your first run earns your first badge.'));
    const coinsCard = card('Coin ledger', 'Latest', d.coins && d.coins.length
      ? h('ol', { class: 'acct__rows' }, d.coins.map((t) => {
          const a = num(t.amount);
          return h('li', {}, h('div', {}, h('b', { text: coinLabel(t) }), h('span', { text: fmtDay(new Date(t.created_at)) })),
            h('div', { class: 'acct__right' }, h('b', { class: a < 0 ? 'neg' : 'pos', text: `${a < 0 ? '−' : '+'}${nf.format(Math.abs(a))}` })));
        }))
      : empty('No coin activity yet.'));

    /* activity card: a real GitHub-style calendar (month/year) built from your own runs, shareable as an image */
    const activityCard = buildActivityCard(d, profile);
    const leaderboardCard = buildLeaderboardCard(d, profile);
    const clanCard = buildClanCard(d, profile, client);

    dropMap();
    /* The map card lives in js/hexmap.js (shared with the public demo); this just hands it the real database, the
       player's coin balance and a way to read their run routes. */
    const refreshCoins = async () => {                                // fortify/bounty costs are server-computed, so re-read the real balance after
      try {
        const { data } = await client.from('user_stats').select('coins').eq('user_id', session.user.id).maybeSingle();
        if (data) setCoins(num(data.coins));
      } catch { /* chip just keeps its last known value */ }
    };

    const ALL_RUNS = 30;                                              // route_data is heavy — only the newest runs go on the map
    const simplify = (coords, max = 400) => {
      const step = Math.max(1, Math.ceil(coords.length / max));
      return coords.filter((_, i) => i % step === 0 || i === coords.length - 1).map((q) => [q.longitude, q.latitude]);
    };
    const toRoute = (meta, routeData) => {
      const raw = ((routeData && routeData.coordinates) || []).filter((q) => Number.isFinite(q.latitude) && Number.isFinite(q.longitude));
      const coords = raw.length >= 2 ? simplify(raw) : [];
      let w = 180, s = 90, e = -180, n = -90;
      coords.forEach(([lng, lat]) => { w = Math.min(w, lng); e = Math.max(e, lng); s = Math.min(s, lat); n = Math.max(n, lat); });
      return {
        title: meta.title || 'Run', km: num(meta.distance_km), coords, center: coords.length ? [(w + e) / 2, (s + n) / 2] : null,
        sub: [fmtDay(parseDay(meta.run_date)), `${num(meta.distance_km).toFixed(2)} km`].join(' · '),
      };
    };
    let latestP = null, allList = null;
    const routes = {
      latest: () => latestP || (latestP = (async () => {
        const meta = (d.runs || [])[0];
        if (!meta) return null;
        const { data: row } = await client.from('runs').select('route_data').eq('id', meta.id).maybeSingle();
        return toRoute(meta, row && row.route_data);
      })()),
      // newest first; calls onBatch with everything loaded so far each time a few more routes arrive
      all: async (onBatch, isStale = () => false) => {
        if (allList) { onBatch(allList); return; }
        const { data: metas } = await client.from('runs').select('id,title,run_date,distance_km').eq('user_id', session.user.id)
          .order('run_date', { ascending: false }).order('created_at', { ascending: false }).limit(ALL_RUNS);
        const list = metas || [], out = new Array(list.length).fill(null), CHUNK = 5, jobs = [];
        for (let i = 0; i < list.length; i += CHUNK) jobs.push(list.slice(i, i + CHUNK).map((m, j) => [i + j, m]));
        let next = 0, failed = false;
        const worker = async () => {
          while (next < jobs.length && !isStale()) {
            const job = jobs[next++];
            const { data, error } = await client.from('runs').select('id,route_data').in('id', job.map(([, m]) => m.id));
            if (error) failed = true;
            const byId = new Map((data || []).map((r) => [r.id, r.route_data]));
            job.forEach(([i, m]) => { out[i] = toRoute(m, byId.get(m.id)); });
            onBatch(out.filter(Boolean));
          }
        };
        await Promise.all([worker(), worker(), worker()]);
        if (!failed && !isStale()) allList = out.filter(Boolean);
      },
    };
    const mapCard = window.ZoneRunsMap
      ? window.ZoneRunsMap.createCard({
        client, profile, routes, friendly, views: ['all', 'run', 'here'], startView: 'all',
        wallet: { get: () => coins, refresh: refreshCoins },
      })
      : null;
    mapHandle = mapCard;

    body.replaceChildren(...[
      head, stat, goalRow,
      wk ? h('p', { class: 'acct__week', text: `This week’s net area: ${wk.net_m2 >= 0 ? '+' : '−'}${fmtArea(Math.abs(num(wk.net_m2))).join(' ')}  ·  rank #${wk.rank}` }) : null,
      h('div', { class: 'acct__grid' }, mapCard && mapCard.el, heroCard),
      activityCard,
      h('div', { class: 'acct__grid' }, leaderboardCard, clanCard),
      h('div', { class: 'acct__cols' }, runsCard, badgesCard, coinsCard),
      h('p', { class: 'acct__foot', text: 'Run in the app and it all updates here — territory, coins and hero forms are the same data.' }),
    ].filter(Boolean));

    if (mapCard) mapCard.start();
  };

  /* ───────────── Map card handle (the map itself lives in js/hexmap.js) ───────────── */
  let mapHandle = null;
  const dropMap = () => { if (mapHandle) { mapHandle.destroy(); mapHandle = null; } };

  /* ───────────── Tools: refresh / sign out / refocus ───────────── */
  $('#acctRefresh').addEventListener('click', async (e) => {
    const b = e.currentTarget; b.disabled = true;
    try { await load(); } finally { b.disabled = false; }
  });
  $('#acctSignOut').addEventListener('click', async () => {
    try { const client = await getClient(); await client.auth.signOut(); } catch { /* onAuth handles UI */ }
  });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && session && Date.now() - loaded.at > 60000) load(); });

  /* ───────────── Boot: restore a stored session, or finish an email-confirmation redirect ───────────── */
  const hasStored = () => { try { return !!localStorage.getItem(STORAGE_KEY); } catch { return false; } };
  if (hasStored()) root.classList.add('is-signed-in');   // guess early so returning players don't see the marketing sections flash in
  const fromEmailLink = /[#&?](access_token|refresh_token|error_description|code)=/.test(location.hash + location.search);
  try { if (sessionStorage.getItem(OAUTH_FLAG)) { sessionStorage.removeItem(OAUTH_FLAG); pendingScroll = true; } } catch { /* ignore */ }   // back from Google/Apple: scroll to the sheet
  if (hasStored() || fromEmailLink) {
    const start = () => getClient().then(() => {
      const err = /error_description=([^&]+)/.exec(location.hash + location.search);    // implicit flow puts it in the hash, PKCE in the query
      if (err) {
        const text = decodeURIComponent(err[1].replace(/\+/g, ' '));
        openDialog('in');
        showMsg(/database error saving new user/i.test(text) ? 'We couldn’t set up your account from that sign-in. Create an account with your email once, then try again.' : text);
        history.replaceState(null, '', location.pathname);                                // don't show the same error again on reload
      }
    }).catch(() => {});
    if ('requestIdleCallback' in window) requestIdleCallback(start, { timeout: 1500 }); else setTimeout(start, 300);
  }
})();
