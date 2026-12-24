/* ZoneRuns web — sign in and sign up. Once there is a session, js/app/main.js takes over the page.
 *
 * Reads go through the player's own session and row security. Coins are only spent, and rewards only claimed,
 * from a button the player presses. Everything from the database is put on the page as text, never as HTML.
 */
(() => {
  'use strict';

  const cfg = window.ZONERUNS_CONFIG || {};
  const root = document.documentElement;
  const $ = (sel, r = document) => r.querySelector(sel);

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

  const btn = $('#accountBtn'), dlg = $('#authDialog'), app = $('#app');
  if (!btn || !dlg || !app || !isConfigured()) { root.classList.add('no-account'); return; }
  btn.hidden = false;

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
  let mode = 'in', busy = false, lastTrigger = null;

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
     onAuth() turns into the signed-in site.
     Supabase answers a provider that isn't fully set up with a bare JSON error page. We ask first with a request that
     doesn't follow redirects: a working provider answers with a redirect (response type "opaqueredirect"), a broken
     one with a 4xx — so we can show a message in the dialog instead of stranding the visitor on JSON. */
  const PROVIDER_NAME = { google: 'Google', apple: 'Apple' };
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
        dlg.close();
      } else {
        const options = { data: { username, display_name: username } };
        if (/^https?:$/.test(location.protocol)) options.emailRedirectTo = location.origin + location.pathname;
        const { data, error } = await client.auth.signUp({ email, password, options });
        if (error) throw error;
        // With email confirmation on, an existing address comes back as a user with no identities
        if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) throw new Error('already registered');
        if (data.session) dlg.close();
        else { form.hidden = true; $('#authDone').hidden = false; $('#authDoneEmail').textContent = email; }
      }
    } catch (err) { showMsg(friendly(err)); }
    finally { setBusy(false); }
  });

  btn.addEventListener('click', () => openDialog('in'));
  $$('[data-open-auth]').forEach((el) => el.addEventListener('click', (e) => { e.preventDefault(); openDialog(el.dataset.openAuth || 'in'); }));
  function $$(sel, r = document) { return [...r.querySelectorAll(sel)]; }

  /* ───────────── Hand over to the signed-in site ───────────── */
  let running = null;                                             // { uid, stop }
  const loadStyles = () => new Promise((resolve) => {
    if ($('#appCss')) { resolve(); return; }
    const el = document.createElement('link');
    el.id = 'appCss'; el.rel = 'stylesheet'; el.href = 'css/app.css'; el.onload = resolve; el.onerror = resolve;
    document.head.append(el);
  });
  const leave = () => {
    if (running) running.stop();
    running = null; app.hidden = true; root.classList.remove('is-signed-in');
  };
  const onAuth = async (event, sess) => {
    if (!sess) { leave(); return; }
    if (running && running.uid === sess.user.id) return;          // a refreshed token, nothing else changed
    leave();
    root.classList.add('is-signed-in');
    const mine = { uid: sess.user.id, over: false, stop: () => { mine.over = true; } };
    running = mine;
    if (dlg.open) dlg.close();
    app.hidden = false;
    try {
      const [{ start }, client] = await Promise.all([import('./app/main.js'), getClient(), loadStyles()]);
      if (mine.over) return;
      const site = await start({ client, session: sess, root: app });
      if (mine.over) site.stop(); else mine.stop = () => { mine.over = true; site.stop(); };
    } catch (e) {
      console.error('ZoneRuns:', e);
      if (!mine.over) { leave(); openDialog('in'); showMsg('Your page didn’t load. Check your connection and reload.'); }
    }
  };

  /* ───────────── Boot: restore a stored session, or finish an email-confirmation redirect ───────────── */
  const hasStored = () => { try { return !!localStorage.getItem(STORAGE_KEY); } catch { return false; } };
  if (hasStored()) { root.classList.add('is-signed-in'); app.hidden = false; }   // guess early so returning players don't see the marketing page flash in
  const fromEmailLink = /[#&?](access_token|refresh_token|error_description|code)=/.test(location.hash + location.search);
  if (hasStored() || fromEmailLink) {
    getClient().then(() => {
      const err = /error_description=([^&]+)/.exec(location.hash + location.search);    // implicit flow puts it in the hash, PKCE in the query
      if (err) {
        const text = decodeURIComponent(err[1].replace(/\+/g, ' '));
        openDialog('in');
        showMsg(/database error saving new user/i.test(text) ? 'We couldn’t set up your account from that sign-in. Create an account with your email once, then try again.' : text);
        history.replaceState(null, '', location.pathname);                                // don't show the same error again on reload
      }
    }).catch(() => { if (!running) leave(); });
  } else if (location.hash === '#sign-in') openDialog('in');                              // the button on a shared profile page
})();
