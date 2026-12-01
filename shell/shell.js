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
    player: window.Player
  };
  window.Shell = Shell;

  /* ---------------- Key routing ---------------- */
  Shell.routeKey = function (name, e) {
    if (Player.active) return Player.key(name, e);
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
    else if (name === 'back' && Shell.era) hideDial();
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
    $('#attract-title').textContent = cfg.title || '';
    $('#attract-sub').textContent = cfg.subtitle || '';
    $('#version').textContent = cfg.version ? 'v' + cfg.version : '';
    buildDial();

    const q = new URLSearchParams(location.search);
    const want = q.get('era') || cfg.startEra;
    const last = Core.store.get('lastEra', null);
    const idx = Math.max(0, Shell.eras.findIndex(e => e.id === (want || last)));
    select(idx);
    if (want && Shell.eras[idx].id === want) launch(Shell.eras[idx]);

    const s = await initSenza(cfg.senza);
    Shell.senza = s;
    Player.senza = s;
    if (s) { try { s.uiReady(); } catch (e) { console.warn(e); } }
    else {
      // Desktop browser: warm up shaka-player so the first HLS/DASH play starts quickly.
      if (cfg.desktopFallback && cfg.desktopFallback.shaka) Player.shakaUrl = cfg.desktopFallback.shaka;
      Player.preload();
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
