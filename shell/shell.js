/*
 * Shell — the launcher. Owns the Senza SDK, the shared Player and key routing.
 * Era apps run full-screen in #app (iframe) and talk to window.Shell:
 *   Shell.routeKey(name, e)  every key press from the app document
 *   Shell.showDial()         app exits (Back at its root)
 *   Shell.player             shared Player (Core.play uses it)
 */
(function () {
  'use strict';

  const $ = s => document.querySelector(s);
  const NS = 'http://www.w3.org/2000/svg';
  const C = { x: 960, y: 1085 }, R_KNOB = 176, R1 = 198, R2 = 300, ARM = 230;

  const Shell = {
    cfg: null, eras: [], sel: 0, era: null, dialOpen: true, senza: null,
    player: window.Player,
    screen: null,        // 'source' | 'go' while a pre-dial screen is up
    source: null,        // 'mock' | 'go'
    catalogJSON: null    // live catalog for the eras (Core.loadCatalog reads it); null = bundled demo file
  };
  window.Shell = Shell;

  /* ---------------- Key routing ---------------- */
  Shell.routeKey = function (name, e) {
    if (restoring) return true;            // waking up after a UI release: the restore shows the right screen
    if (swallowUntil) {                    // the key that woke the app only brings the UI back (OK must not pause)
      const skip = Date.now() < swallowUntil;
      swallowUntil = 0;
      if (skip) return true;
    }
    wakeUp();                              // a key while in background must bring the UI back
    if (Player.active) return Player.key(name, e);
    if (Shell.screen === 'source') return sourceKey(name, e);
    if (Shell.screen === 'go') return goKey(name, e);
    if (Shell.dialOpen) return dialKey(name, e);
    const w = frameWin();
    if (w && w.Core) return w.Core.dispatch(name, e);
    return false;
  };
  // Keys arriving at the shell document itself (Core's listener calls onKey).
  Core.onKey = (name, e) => { Shell.routeKey(name, e); return true; };

  function frameWin() { try { return $('#app').contentWindow; } catch (e) { return null; } }

  function dialKey(name, e) {
    const n = Shell.eras.length;
    if (name === 'left' || name === 'down') select(Math.max(0, Shell.sel - 1));
    else if (name === 'right' || name === 'up') select(Math.min(n - 1, Shell.sel + 1));
    else if (name === 'digit') { const i = +e.key - 1; if (i >= 0 && i < n) { select(i); launch(Shell.eras[i]); } }
    else if (name === 'ok') launch(Shell.eras[Shell.sel]);
    else if (name === 'back') showSource();   // OK on the running era goes back into it
    return true;
  }

  /* ---------------- Step 1: content source ---------------- */
  const SOURCES = ['mock', 'go'];
  let srcSel = 0;
  function showSource() {
    cancelGo();
    Shell.screen = 'source';
    Shell.dialOpen = false;
    $('#dial').classList.remove('open');
    $('#go-screen').classList.add('hidden');
    $('#source').classList.remove('hidden');
    srcSel = Math.max(0, SOURCES.indexOf(Shell.source || Core.store.get('lastSource', 'mock')));
    $('.src-back').classList.toggle('hidden', !Shell.source);
    renderSource();
    if (window.GO) goConfig().then(renderSource, () => {});   // init drops a login from an old softwareId
  }
  /* Back on the source screen: return to the dial with the current source (the running era stays). */
  function closeSource() {
    Shell.screen = null;
    $('#source').classList.add('hidden');
    showDial();
  }
  Shell.showSource = showSource;
  function renderSource() {
    document.querySelectorAll('.src-card').forEach((c, i) => c.classList.toggle('sel', i === srcSel));
    const st = $('.src-status'), inGo = !!(window.GO && GO.isSignedIn());
    st.textContent = inGo ? '● Signed in  ·  hold ◀ ▶ 5 s to sign out' : 'Sign in with your phone';
    st.classList.toggle('out', !inGo);
  }
  function signOutGo() {
    srcSel = SOURCES.indexOf('go');
    $('.src-status').textContent = 'Signing out…';
    goConfig().then(() => GO.signOut()).finally(renderSource);
  }
  /* Sign-out gesture for remotes without digits: 5 s of continuous ◀ / ▶ activity using both directions
     (held together, held with key repeat, or alternated). A gap of more than ~1 s starts over. */
  const SIGNOUT_MS = 5000, WIGGLE_GAP_MS = 1000;
  let wiggle = null, wiggleTimer = 0;
  function signOutWiggle(name) {
    if (!(window.GO && GO.isSignedIn())) return;
    const now = Date.now();
    if (!wiggle || now - wiggle.last > WIGGLE_GAP_MS) wiggle = { start: now, last: now, left: false, right: false };
    wiggle.last = now;
    wiggle[name] = true;
    clearTimeout(wiggleTimer);
    wiggleTimer = setTimeout(() => { wiggle = null; renderSource(); }, WIGGLE_GAP_MS + 50);
    const held = now - wiggle.start;
    if (!(wiggle.left && wiggle.right) || held < 800) return;
    if (held >= SIGNOUT_MS) { clearTimeout(wiggleTimer); wiggle = null; signOutGo(); return; }
    const n = Math.round(held / SIGNOUT_MS * 10);
    $('.src-status').textContent = `Signing out  ${'▮'.repeat(n)}${'▯'.repeat(10 - n)}  keep going`;
  }
  function sourceKey(name, e) {
    if (name === 'left' || name === 'up') { srcSel = 0; renderSource(); }
    else if (name === 'right' || name === 'down') { srcSel = 1; renderSource(); }
    else if (name === 'digit') {
      const k = +e.key;
      if (k === 0 && SOURCES[srcSel] === 'go' && GO.isSignedIn()) signOutGo();   // keyboards: 0 still works
      else if (k >= 1 && k <= SOURCES.length) { srcSel = k - 1; renderSource(); chooseSource(SOURCES[srcSel]); }
    }
    else if (name === 'ok') chooseSource(SOURCES[srcSel]);
    else if (name === 'back' && Shell.source) closeSource();
    if (name === 'left' || name === 'right') signOutWiggle(name);   // after the redraw, so the progress shows
    return true;
  }
  function chooseSource(src) {
    if (src === 'go') {
      if (Shell.source === 'go' && Shell.catalogJSON) return useSource('go', Shell.catalogJSON);
      return startGo();
    }
    useSource('mock', null);
  }
  /* Switches the eras to a catalog. A different source unloads the running era. */
  function useSource(src, json) {
    if (Shell.source !== src || Shell.catalogJSON !== json) {
      if (Shell.era) {
        $('#app').src = 'about:blank';
        Shell.era = null;
        document.body.classList.remove('has-app');
        $('#attract').classList.remove('gone');
      }
    }
    Shell.source = src;
    Shell.catalogJSON = json;
    Core.store.set('lastSource', src);
    Shell.screen = null;
    $('#source').classList.add('hidden');
    $('#go-screen').classList.add('hidden');
    setVersion();
    showDial();
    if (pendingEra) { const era = pendingEra; pendingEra = null; launch(era); }
  }
  let pendingEra = null;
  function setVersion() {
    const v = Shell.cfg && Shell.cfg.version ? 'v' + Shell.cfg.version : '';
    const s = Shell.source === 'go' ? (goCfg && goCfg.label) || 'Synamedia GO' : Shell.source === 'mock' ? 'Demo library' : '';
    $('#version').textContent = [v, s].filter(Boolean).join('  ·  ');
  }

  /* ---------------- Step 1b: Synamedia GO sign-in + catalog ---------------- */
  let goCfg = null, goPoll = null, goTick = 0, goRun = 0;
  async function goConfig() {
    if (!goCfg) { goCfg = await Core.loadJSON('config/go.json'); GO.init(goCfg); }
    return goCfg;
  }
  function goState(st) { $('#go-screen').dataset.state = st; }
  function cancelGo() {
    goRun++;
    if (goPoll) { goPoll.cancel(); goPoll = null; }
    clearInterval(goTick);
  }
  async function startGo() {
    cancelGo();
    Shell.screen = 'go';
    $('#source').classList.add('hidden');
    $('#go-screen').classList.remove('hidden');
    goState('busy'); $('#go-busy').textContent = 'Connecting…';
    try { await goConfig(); } catch (e) { return goFail(e); }
    if (GO.isSignedIn()) goConnect(); else goState('intro');
  }
  async function goLogin() {
    const run = ++goRun;
    goState('busy'); $('#go-busy').textContent = 'Preparing sign-in…';
    try {
      const da = await GO.startDeviceLogin();
      if (run !== goRun) return;
      await showQr(da);
      if (run !== goRun) return;
      goPoll = GO.pollDeviceLogin(da);
      await goPoll.promise;
      goPoll = null; clearInterval(goTick);
      if (run === goRun) goConnect();
    } catch (e) { if (run === goRun) goFail(e); }
  }
  async function showQr(da) {
    const target = da.verification_uri_complete || da.verification_uri;
    try {
      if (!window.qrcode) await loadScript(goCfg.qrLib, 8000);
      const qr = qrcode(0, 'M');
      qr.addData(target); qr.make();
      $('#go-qr').innerHTML = `<img alt="Sign-in QR code" src="${qr.createDataURL(8, 0)}">`;
    } catch (e) { $('#go-qr').innerHTML = '<small style="color:#333">QR unavailable — use the code</small>'; }
    $('#go-uri').textContent = String(da.verification_uri || '').replace(/^https?:\/\//, '');
    $('#go-code').textContent = da.user_code || '';
    const until = Date.now() + (da.expires_in || 600) * 1000;
    const tick = () => {
      const s = Math.max(0, Math.round((until - Date.now()) / 1000));
      $('#go-left').textContent = `code valid for ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    };
    clearInterval(goTick); tick(); goTick = setInterval(tick, 1000);
    goState('qr');
  }
  async function goConnect() {
    const run = ++goRun;
    goState('busy');
    const progress = msg => { if (run === goRun) $('#go-busy').textContent = msg; };
    try {
      await GO.boot(progress);
      const base = await Core.loadJSON('config/catalog.json').catch(() => ({}));
      const cat = await GO.loadCatalog(progress, base);
      if (run !== goRun) return;
      if (!cat.vod.length && !cat.channels.length) throw new Error('The GO catalog came back empty.');
      console.info('[Shell] GO catalog:', cat.vod.length, 'titles,', cat.channels.length, 'channels,', cat.collections.length, 'rails');
      useSource('go', JSON.stringify(cat));
    } catch (e) {
      if (run !== goRun) return;
      console.warn('[Shell] GO', e);
      if (e.loginRequired) goState('intro'); else goFail(e);
    }
  }
  function goFail(e) {
    $('#go-error').textContent = (e && e.message) || String(e);
    goState('error');
  }
  function goKey(name) {
    const st = $('#go-screen').dataset.state;
    if (name === 'back') { showSource(); return true; }
    if (name === 'ok') {
      if (st === 'intro') goLogin();
      else if (st === 'error') { if (GO.isSignedIn()) goConnect(); else goState('intro'); }
    }
    return true;
  }

  /* ---------------- Dial ---------------- */
  function svg(tag, attrs, parent) {
    const el = document.createElementNS(NS, tag);
    for (const k in attrs) el.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(el);
    return el;
  }
  const polar = (deg, r) => ({ x: C.x + r * Math.sin(deg * Math.PI / 180), y: C.y - r * Math.cos(deg * Math.PI / 180) });

  function buildDial() {
    const root = $('#dial-svg');
    root.innerHTML = '';
    const defs = svg('defs', {}, root);
    defs.innerHTML = `
      <radialGradient id="knobFace" cx="50%" cy="30%" r="75%">
        <stop offset="0" stop-color="#2b2f36"/><stop offset=".55" stop-color="#0d0f12"/><stop offset="1" stop-color="#000"/>
      </radialGradient>
      <linearGradient id="knobRim" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="#6b727d"/><stop offset=".5" stop-color="#1a1d22"/><stop offset="1" stop-color="#000"/>
      </linearGradient>
      <filter id="glow" filterUnits="userSpaceOnUse" x="0" y="0" width="1920" height="1080">
        <feGaussianBlur stdDeviation="6" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge>
      </filter>`;

    // Leader lines + labels
    const arms = svg('g', { class: 'arms' }, root);
    Shell.eras.forEach((era, i) => {
      const a = era.angle, p1 = polar(a, R1), p2 = polar(a, R2), dir = a < 0 ? -1 : 1;
      const x3 = p2.x + dir * ARM;
      const g = svg('g', { class: 'arm', 'data-i': i, style: `--accent:${era.accent}` }, arms);
      svg('polyline', { points: `${p1.x},${p1.y} ${p2.x},${p2.y} ${x3},${p2.y}`, class: 'arm-line' }, g);
      svg('circle', { cx: x3, cy: p2.y, r: 6, class: 'arm-dot' }, g);
      const tx = (p2.x + x3) / 2 + dir * 20;
      const lbl = svg('text', { x: tx, y: p2.y - 22, class: 'arm-label', 'text-anchor': 'middle' }, g);
      lbl.textContent = era.label;
      const sub = svg('text', { x: tx, y: p2.y + 38, class: 'arm-sub', 'text-anchor': 'middle' }, g);
      sub.textContent = era.name;
      g.addEventListener('click', () => { select(i); launch(era); });
    });

    // Knob
    const knob = svg('g', { class: 'knob' }, root);
    svg('circle', { cx: C.x, cy: C.y, r: R_KNOB + 14, fill: 'url(#knobRim)', class: 'knob-rim' }, knob);
    svg('circle', { cx: C.x, cy: C.y, r: R_KNOB, fill: 'url(#knobFace)' }, knob);
    // Era detents on the rim
    Shell.eras.forEach((era, i) => {
      const p = polar(era.angle, R_KNOB + 7);
      svg('circle', { cx: p.x, cy: p.y, r: 5, class: 'detent', 'data-i': i, style: `--accent:${era.accent}` }, knob);
    });
    // Rotating part: grip ticks + pointer
    const rot = svg('g', { id: 'knob-rot', style: `transform-origin:${C.x}px ${C.y}px` }, knob);
    for (let t = 0; t < 72; t++) {
      const a = t * 5, o = polar(a, R_KNOB - 8), n = polar(a, R_KNOB - (t % 6 === 0 ? 30 : 18));
      svg('line', { x1: o.x, y1: o.y, x2: n.x, y2: n.y, class: 'grip' }, rot);
    }
    const tip = polar(0, R_KNOB - 36), base = polar(0, 60);
    svg('line', { x1: base.x, y1: base.y, x2: tip.x, y2: tip.y, class: 'pointer', filter: 'url(#glow)' }, rot);
    svg('circle', { cx: tip.x, cy: tip.y, r: 10, class: 'pointer-tip', filter: 'url(#glow)' }, rot);
    svg('circle', { cx: C.x, cy: C.y, r: 46, class: 'hub' }, knob);
  }

  function select(i) {
    Shell.sel = i;
    const era = Shell.eras[i];
    document.documentElement.style.setProperty('--accent', era.accent);
    $('#knob-rot').style.transform = `rotate(${era.angle}deg)`;
    document.querySelectorAll('.arm, .detent').forEach(el => el.classList.toggle('active', +el.dataset.i === i));
    document.querySelectorAll('.arm').forEach(el => el.classList.toggle('current', Shell.era && Shell.eras[+el.dataset.i].id === Shell.era.id));
    const card = $('#era-card');
    card.querySelector('.ec-year').textContent = era.year;
    card.querySelector('.ec-name').textContent = era.label + ' — ' + era.name;
    card.querySelector('.ec-blurb').textContent = era.blurb;
    card.classList.remove('swap'); void card.offsetWidth; card.classList.add('swap');
  }

  function showDial() {
    Shell.dialOpen = true;
    const i = Shell.era ? Shell.eras.indexOf(Shell.era) : Shell.sel;
    select(i < 0 ? 0 : i);
    $('#dial').classList.add('open');
    document.body.classList.toggle('has-app', !!Shell.era);
  }
  function hideDial() {
    Shell.dialOpen = false;
    $('#dial').classList.remove('open');
  }
  Shell.showDial = showDial;

  /* ---------------- Launching eras ---------------- */
  function launch(era) {
    if (Shell.era && Shell.era.id === era.id) { hideDial(); return; }
    Shell.era = era;
    Core.store.set('lastEra', era.id);
    const cu = $('#curtain');
    cu.style.setProperty('--accent', era.accent);
    cu.querySelector('.cu-year').textContent = era.year;
    cu.querySelector('.cu-name').textContent = era.label + ' · ' + era.name;
    cu.classList.add('on');
    hideDial();
    const frame = $('#app');
    const started = Date.now();
    frame.onload = () => {
      $('#attract').classList.add('gone');
      document.body.classList.add('has-app');
      setTimeout(() => cu.classList.remove('on'), Math.max(0, 900 - (Date.now() - started)));
    };
    setTimeout(() => { frame.src = new URL(era.url, Core.root).href; }, 250);
  }

  /* ---------------- Senza SDK ---------------- */
  function loadScript(src, timeout) {
    return new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = src; s.async = true;
      const t = setTimeout(() => rej(new Error('timeout loading ' + src)), timeout);
      s.onload = () => { clearTimeout(t); res(); };
      s.onerror = () => { clearTimeout(t); rej(new Error('failed loading ' + src)); };
      document.head.appendChild(s);
    });
  }
  const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);

  async function initSenza(cfg) {
    const badge = $('#senza-badge');
    const q = new URLSearchParams(location.search);
    if (!cfg || cfg.enabled === false || q.get('senza') === '0') { badge.textContent = 'Browser mode'; return null; }
    try {
      if (!window.senza) await loadScript(cfg.sdk, cfg.initTimeoutMs || 5000);
      const s = window.senza;
      if (!s) throw new Error('senza global missing');
      await withTimeout(s.init(), cfg.initTimeoutMs || 5000);
      const e2e = typeof s.isRunningE2E === 'function' ? s.isRunningE2E() : true;
      if (!e2e) { badge.textContent = 'Senza SDK · local browser'; return null; }
      const ab = cfg.autoBackground || {};
      try {
        s.lifecycle.configure({ autoBackground: { enabled: ab.enabled !== false, timeout: { playing: ab.playing || 15, idle: ab.idle || 600 } } });
      } catch (e) { console.warn('[Shell] lifecycle.configure', e); }
      badge.textContent = 'Running on Senza';
      return s;
    } catch (e) {
      console.info('[Shell] Senza SDK not active:', e.message);
      badge.textContent = 'Browser mode';
      return null;
    }
  }

  /* ---------------- Senza lifecycle: background, UI release, restore ----------------
   * After some time in background Senza shuts the browser down ("UI release"): video keeps
   * playing on the device, and the next key press starts this app again from scratch with
   * lifecycle.connectReason === 'ui_release'. The app then has to rebuild the screen the viewer
   * left, call uiReady() and moveToForeground(). Otherwise the UI stays hidden and keys seem dead.
   * State is kept in sessionStorage, which survives the release.
   */
  const STATE_KEY = 'senza.dial.state', CAT_KEY = 'senza.dial.catalog';
  let restoring = false, swallowUntil = 0;

  function lifecycleState() { try { return Shell.senza ? Shell.senza.lifecycle.state : null; } catch (e) { return null; } }
  function wakeUp() {
    const st = lifecycleState();
    if (st === 'background' || st === 'inTransitionToBackground') {
      try { Shell.senza.lifecycle.moveToForeground(); } catch (e) { console.warn('[Shell] moveToForeground', e); }
    }
  }

  function saveState(why) {
    try {
      const it = Player.active && Player.item;
      const st = {
        v: 1, t: Date.now(), why,
        source: Shell.source, era: Shell.era && Shell.era.id,
        play: it ? {
          id: it.id, live: !!it.live, theme: Player.opts && Player.opts.theme,
          pos: Math.floor((Player.video && Player.video.currentTime) || 0),
          session: Player._session && Player._session.id
        } : null
      };
      sessionStorage.setItem(STATE_KEY, JSON.stringify(st));
      if (Shell.source === 'go' && Shell.catalogJSON && sessionStorage.getItem(CAT_KEY + '.len') !== String(Shell.catalogJSON.length)) {
        try {
          sessionStorage.setItem(CAT_KEY, Shell.catalogJSON);
          sessionStorage.setItem(CAT_KEY + '.len', String(Shell.catalogJSON.length));
        } catch (e) { sessionStorage.removeItem(CAT_KEY); sessionStorage.removeItem(CAT_KEY + '.len'); } // too big: rebuilt on restore
      }
    } catch (e) { console.warn('[Shell] saveState', e); }
  }
  function readState() {
    try { return JSON.parse(sessionStorage.getItem(STATE_KEY) || 'null'); } catch (e) { return null; }
  }

  function watchLifecycle(s) {
    const lc = s.lifecycle;
    try {
      lc.addEventListener('onstatechange', e => {
        console.info('[Shell] lifecycle state →', e.state);
        if (e.state === 'background' || e.state === 'inTransitionToBackground') saveState(e.state);
      });
      // Entering 'suspended' is only announced here (no onstatechange): save while we still can.
      lc.addEventListener('beforestatechange', e => {
        console.info('[Shell] lifecycle before →', e.state, e.isSystemTriggered ? '(system)' : '');
        if (e.state === 'suspended' || e.state === 'background') saveState('before-' + e.state);
      });
    } catch (e) { console.warn('[Shell] lifecycle listeners', e); }
    try {
      const c = lc.getConfiguration && lc.getConfiguration();
      Promise.resolve(c).then(c => c && console.info('[Shell] lifecycle configuration', JSON.stringify(c))).catch(() => {});
    } catch (e) { /* ignore */ }
  }

  const waitFor = (test, ms) => new Promise(res => {
    const until = Date.now() + ms;
    (function poll() { const v = test(); if (v || Date.now() > until) res(v); else setTimeout(poll, 150); })();
  });

  /* Rebuilds source → era → playback from the saved state. Resolves true when something was restored. */
  async function restoreAfterRelease(st) {
    if (!st || !st.source) return false;
    console.info('[Shell] restoring after UI release', JSON.stringify(st));
    let json = null;
    if (st.source === 'go') {
      await goConfig();
      if (!GO.isSignedIn()) return false;
      await GO.boot(() => {});                         // new API session for this page
      if (st.play && st.play.session) GO.releaseSession(st.play.session, st.play.pos); // the old page's session
      json = sessionStorage.getItem(CAT_KEY);
      if (!json) {
        const base = await Core.loadJSON('config/catalog.json').catch(() => ({}));
        json = JSON.stringify(await GO.loadCatalog(() => {}, base));
      }
    }
    pendingEra = Shell.eras.find(e => e.id === st.era) || null;
    if (pendingEra) select(Shell.eras.indexOf(pendingEra));
    useSource(st.source, json);
    if (!st.play) return true;

    // Play through the era's Core so Back from the player lands in the era, as before.
    const w = await waitFor(() => { const f = Shell.era && frameWin(); return f && f.Core && f.Core.catalog ? f : null; }, 15000);
    const C = w ? w.Core : null, cat = C && C.catalog;
    const src = cat && cat.byId[st.play.id];
    if (!src) return true;
    if (st.play.live) C.play(C.channelItem(src), { playlist: cat.channels.map(C.channelItem), theme: st.play.theme });
    else C.play(C.vodItem(src), { theme: st.play.theme });  // VOD resumes from its saved progress
    return true;
  }

  async function startSenza(s) {
    const lc = s.lifecycle;
    let reason = null, trigger = null;
    try { reason = lc.connectReason; trigger = lc.triggerEvent; } catch (e) { /* ignore */ }
    console.info('[Shell] connectReason:', reason, trigger ? JSON.stringify(trigger) : '');
    watchLifecycle(s);
    const st = readState();
    if (reason === 'ui_release' && st) {
      restoring = true;
      Player.holdForeground = true;
      // Senza waits for uiReady() before delivering the waking key; don't keep it waiting too long.
      await Promise.race([
        restoreAfterRelease(st).catch(e => { console.warn('[Shell] restore failed', e); return false; }),
        new Promise(res => setTimeout(res, 8000))
      ]);
      restoring = false;
      Player.holdForeground = false;
      if (trigger && trigger.type === 'keyPressEvent') swallowUntil = Date.now() + 2000;
    }
    try { s.uiReady(); } catch (e) { console.warn(e); }
    // Whatever woke us up (key, alarm, playback event), show the UI; the player OSD hides it again later.
    try { if (lc.state !== 'foreground' && lc.state !== 'inTransitionToForeground') lc.moveToForeground(); }
    catch (e) { console.warn('[Shell] moveToForeground', e); }
    if (Player.active) Player.showOsd();
  }

  /* ---------------- Boot ---------------- */
  async function boot() {
    Core.fitStage();
    Player.mount($('#stage'));
    let cfg;
    try { cfg = await Core.loadJSON('config/launcher.json'); }
    catch (e) {
      document.body.insertAdjacentHTML('beforeend', `<div class="fatal">Could not load config/launcher.json<br><small>${Core.esc(e.message)} — serve this folder over HTTP.</small></div>`);
      return;
    }
    Shell.cfg = cfg;
    Shell.eras = cfg.eras;
    if (cfg.player && cfg.player.osdTimeoutMs) Player.osdTimeoutMs = cfg.player.osdTimeoutMs;
    if (cfg.player && cfg.player.frameMode) Player.frameMode = cfg.player.frameMode;
    if (cfg.player && cfg.player.drmLicence) Player.drmLicence = cfg.player.drmLicence;    // Senza DRM: remoteOnly | both   // 4:3 eras on Senza: videoRect | foreground | off
    $('#attract-title').textContent = cfg.title || '';
    $('#attract-sub').textContent = cfg.subtitle || '';
    setVersion();
    buildDial();
    $('#source').addEventListener('click', e => {
      const c = e.target.closest('.src-card');
      if (c) { srcSel = SOURCES.indexOf(c.dataset.src); renderSource(); chooseSource(c.dataset.src); }
    });
    Player.resolve = item => GO.playback(item); // GO items get a play session (stream + DRM) first

    const q = new URLSearchParams(location.search);
    const want = q.get('era') || cfg.startEra;
    const last = Core.store.get('lastEra', null);
    const idx = Math.max(0, Shell.eras.findIndex(e => e.id === (want || last)));
    select(idx);
    if (want && Shell.eras[idx].id === want) pendingEra = Shell.eras[idx];
    // ?source=mock|go skips the choice screen; a bare ?era= link keeps working with the demo library.
    const qs = q.get('source');
    if (q.get('go') === 'signout') goConfig().then(() => GO.signOut()).catch(() => {});
    if (qs === 'go') startGo();
    else if (qs === 'mock' || pendingEra) useSource('mock', null);
    else showSource();

    const s = await initSenza(cfg.senza);
    Shell.senza = s;
    Player.senza = s;
    if (s) await startSenza(s);
    else {
      // Desktop browser: warm up shaka-player so the first HLS/DASH play starts quickly.
      if (cfg.desktopFallback && cfg.desktopFallback.shaka) Player.shakaUrl = cfg.desktopFallback.shaka;
      Player.preload();
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
