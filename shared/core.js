/*
 * Core — shared runtime for every era app (and the shell).
 *  - stage scaling (design at 1920x1080, the Senza viewport)
 *  - remote-control key mapping + routing through the launcher shell
 *  - geometric spatial navigation with per-row focus memory
 *  - config/catalog loading and a deterministic EPG generator (no backend)
 */
(function () {
  'use strict';

  const Core = {};
  const script = document.currentScript;
  Core.root = new URL('../', script ? script.src : location.href).href;

  /* ---------------- Shell bridge ---------------- */
  Core.shell = (function () {
    try { return window.parent !== window && window.parent.Shell ? window.parent.Shell : null; }
    catch (e) { return null; }
  })();
  Core.embedded = !!Core.shell;

  /* ---------------- Stage scaling ---------------- */
  Core.scale = 1;
  Core.fitStage = function () {
    const stage = document.getElementById('stage');
    if (!stage) return;
    const s = Math.min(innerWidth / 1920, innerHeight / 1080);
    const x = (innerWidth - 1920 * s) / 2, y = (innerHeight - 1080 * s) / 2;
    Core.scale = s;
    stage.style.transform = `translate(${x}px, ${y}px) scale(${s})`;
  };
  addEventListener('resize', Core.fitStage);

  /* ---------------- Keys ---------------- */
  const KEYMAP = {
    Enter: 'ok', ' ': 'ok',
    Escape: 'back', Backspace: 'back', GoBack: 'back', BrowserBack: 'back',
    ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right',
    ChannelUp: 'chup', ChannelDown: 'chdown', PageUp: 'chup', PageDown: 'chdown',
    MediaPlayPause: 'ok',
    // USB volume knob (booth dial): turn right/left = up/down, press (mute) = OK.
    // The OS may still change the PC volume as well; the browser cannot stop that.
    AudioVolumeUp: 'up', AudioVolumeDown: 'down', AudioVolumeMute: 'ok',
    VolumeUp: 'up', VolumeDown: 'down', VolumeMute: 'ok'
  };
  // 175/174/173 = Chrome/Edge volume keys, 183/182/181 = Firefox.
  const CODEMAP = { 461: 'back', 10009: 'back', 8: 'back', 27: 'back', 13: 'ok',
    175: 'up', 174: 'down', 173: 'ok', 183: 'up', 182: 'down', 181: 'ok' };
  Core.keyName = function (e) {
    if (KEYMAP[e.key]) return KEYMAP[e.key];
    if (/^[0-9]$/.test(e.key)) return 'digit';
    return CODEMAP[e.keyCode] || null;
  };

  Core.onKey = null; // app handler: (name, event) => true if handled

  Core.dispatch = function (name, e) {
    const handled = Core.onKey ? Core.onKey(name, e) : false;
    if (handled) return true;
    if (['up', 'down', 'left', 'right'].includes(name)) return Core.focus.move(name);
    if (name === 'ok' && Core.focus.current) {
      Core.focus.current.dispatchEvent(new CustomEvent('select', { bubbles: true }));
      return true;
    }
    if (name === 'back') { Core.exit(); return true; }
    return false;
  };

  // ?keylog=1 on the page URL shows every key press on screen (handy for testing new remotes/dials).
  let keylogOn = false;
  try { keylogOn = new URLSearchParams(top.location.search).has('keylog'); } catch (e) { /* cross-origin top */ }
  function keylog(e, name) {
    let doc = document;
    try { doc = top.document; } catch (err) { /* keep own document */ }
    let box = doc.getElementById('keylog');
    if (!box) {
      box = doc.createElement('div');
      box.id = 'keylog';
      box.style.cssText = 'position:fixed;left:12px;top:12px;z-index:99999;padding:10px 14px;border-radius:8px;' +
        'background:rgba(0,0,0,.8);color:#7CFC9A;font:16px/1.5 Consolas,monospace;pointer-events:none;white-space:pre';
      doc.body.appendChild(box);
    }
    const line = `key="${e.key}" code="${e.code}" keyCode=${e.keyCode} → ${name || '(unmapped)'}`;
    box.textContent = [line].concat(box.textContent ? box.textContent.split('\n') : []).slice(0, 8).join('\n');
  }

  document.addEventListener('keydown', function (e) {
    const name = Core.keyName(e);
    if (keylogOn) keylog(e, name);
    if (!name) return;
    e.preventDefault();
    if (Core.embedded) Core.shell.routeKey(name, e);
    else if (window.Player && Player.active) Player.key(name, e);
    else Core.dispatch(name, e);
  });

  // Mouse support for desktop demos: click = focus + select.
  document.addEventListener('click', function (e) {
    const el = e.target.closest('[data-focus]');
    if (!el) return;
    Core.focus.set(el);
    el.dispatchEvent(new CustomEvent('select', { bubbles: true }));
  });

  Core.exit = function () {
    if (Core.shell) Core.shell.showDial();
  };

  /* ---------------- Spatial navigation ---------------- */
  const focus = Core.focus = {
    current: null,
    scope: null,          // element limiting candidates (e.g. a modal); null = document
    onChange: null,       // (el, prev) => void
    set(el, opts) {
      if (!el) return;
      const prev = this.current;
      if (prev && prev !== el) prev.classList.remove('focused');
      el.classList.add('focused');
      this.current = el;
      let p = el.parentElement;
      while (p) { if (p.hasAttribute && p.hasAttribute('data-memory')) p._last = el; p = p.parentElement; }
      if (!(opts && opts.noScroll)) Core.ensureVisible(el);
      if (this.onChange) this.onChange(el, prev);
    },
    first(container) {
      const c = container || this.scope || document;
      const el = c.querySelector('[data-focus]:not([disabled])');
      if (el) this.set(el);
      return el;
    },
    restore(container, fallback) {
      if (container && container._last && container._last.isConnected) this.set(container._last);
      else if (fallback) this.set(fallback);
      else this.first(container);
    },
    candidates() {
      return Array.from((this.scope || document).querySelectorAll('[data-focus]'))
        .filter(el => el !== this.current && !el.hasAttribute('disabled') && el.getClientRects().length);
    },
    move(dir) {
      const cur = this.current;
      if (!cur || !cur.isConnected) { this.first(); return true; }
      const r = cur.getBoundingClientRect();
      let best = null, bestScore = Infinity;
      for (const el of this.candidates()) {
        const c = el.getBoundingClientRect();
        const tolX = Math.min(r.width, c.width) * 0.3, tolY = Math.min(r.height, c.height) * 0.3;
        let primary, gap, cross;
        if (dir === 'right' || dir === 'left') {
          if (dir === 'right' ? c.left < r.right - tolX : c.right > r.left + tolX) continue;
          primary = dir === 'right' ? c.left - r.right : r.left - c.right;
          gap = Math.max(0, Math.max(c.top, r.top) - Math.min(c.bottom, r.bottom));
          cross = Math.abs((c.top + c.bottom) / 2 - (r.top + r.bottom) / 2);
        } else {
          if (dir === 'down' ? c.top < r.bottom - tolY : c.bottom > r.top + tolY) continue;
          primary = dir === 'down' ? c.top - r.bottom : r.top - c.bottom;
          gap = Math.max(0, Math.max(c.left, r.left) - Math.min(c.right, r.right));
          cross = Math.abs((c.left + c.right) / 2 - (r.left + r.right) / 2);
        }
        const score = Math.max(0, primary) + gap * 4 + cross * 0.15;
        if (score < bestScore) { bestScore = score; best = el; }
      }
      if (!best) return false;
      // Focus memory: entering a different remembered container restores its last item.
      const mem = best.closest('[data-memory]');
      if (mem && !mem.contains(cur) && mem._last && mem._last.isConnected && mem._last.getClientRects().length) best = mem._last;
      this.set(best);
      return true;
    }
  };

  /* Keeps an element visible inside every [data-scroll] track that contains it.
     data-scroll="x" | "y"; data-pad="80"; data-align="start" pins the item to the start. */
  Core.ensureVisible = function (el) {
    let track = el.closest('[data-scroll]');
    while (track) {
      scrollTrack(track, el);
      track = track.parentElement && track.parentElement.closest('[data-scroll]');
    }
  };
  function offsetWithin(el, track) {
    let x = 0, y = 0, n = el;
    while (n && n !== track) { x += n.offsetLeft; y += n.offsetTop; n = n.offsetParent; }
    return n ? { x, y } : null;
  }
  function scrollTrack(track, el) {
    const vp = track.parentElement, pos = offsetWithin(el, track);
    if (!pos) return;
    const axis = track.dataset.scroll, pad = +(track.dataset.pad || 60), start = track.dataset.align === 'start';
    track._tx = track._tx || 0; track._ty = track._ty || 0;
    if (axis.includes('x')) {
      const vw = vp.clientWidth, w = el.offsetWidth, ext = Math.max(track.scrollWidth, track.offsetWidth);
      let tx = track._tx;
      if (start) tx = -(pos.x - pad);
      else if (w + 2 * pad > vw) {
        // Wider than the viewport (e.g. a long guide cell): keep it if it already fills the view, else show its start.
        if (!(pos.x <= -tx && pos.x + w >= -tx + vw)) tx = -(pos.x - pad);
      }
      else if (pos.x - pad < -tx) tx = -(pos.x - pad);
      else if (pos.x + w + pad > -tx + vw) tx = -(pos.x + w + pad - vw);
      track._tx = Math.min(0, Math.max(tx, -Math.max(0, ext - vw + (start ? 0 : 0))));
    }
    if (axis.includes('y')) {
      const vh = vp.clientHeight, h = el.offsetHeight, ext = Math.max(track.scrollHeight, track.offsetHeight);
      let ty = track._ty;
      if (start) ty = -(pos.y - pad);
      else if (pos.y - pad < -ty) ty = -(pos.y - pad);
      else if (pos.y + h + pad > -ty + vh) ty = -(pos.y + h + pad - vh);
      track._ty = Math.min(0, Math.max(ty, -Math.max(0, ext - vh)));
    }
    track.style.transform = `translate3d(${track._tx}px, ${track._ty}px, 0)`;
    if (track._onScroll) track._onScroll(track._tx, track._ty);
  }
  Core.resetTrack = function (track) {
    track._tx = 0; track._ty = 0; track.style.transform = '';
  };

  /* ---------------- Data ---------------- */
  Core.loadJSON = function (rel) {
    return fetch(new URL(rel, Core.root).href, { cache: 'no-cache' }).then(r => {
      if (!r.ok) throw new Error(rel + ' → HTTP ' + r.status);
      return r.json();
    });
  };

  /* Read-only settings sections (Preferences / Manage Devices / My Device). GO fills cat.settings from the
     account; the demo library shows these sample values. Shape: [{ id, title, intro?, rows: [{ label, value, note?, current? }] }] */
  /* Senza SDK device info, only when the shell runs on a real Senza device (Shell.senza is set in E2E mode). */
  Core.senzaDeviceInfo = function () {
    try {
      const s = Core.shell && Core.shell.senza;
      return (s && s.deviceManager && s.deviceManager.deviceInfo) || null;
    } catch (e) { return null; }
  };
  Core.settingsOf = function (cat) {
    const base = cat && Array.isArray(cat.settings) && cat.settings.length ? cat.settings : DEMO_SETTINGS;
    const info = Core.senzaDeviceInfo();
    if (!info || !info.deviceId) return base;
    // On a Senza device the Device ID comes from the SDK; keep the GO one as its own row.
    return base.map(sec => sec.id !== 'mydevice' ? sec : Object.assign({}, sec, {
      rows: sec.rows.flatMap(r => r.key !== 'deviceId' ? [r] : [
        { key: 'deviceId', label: 'Device ID', value: info.deviceId, note: 'Senza SDK' },
        Object.assign({}, r, { key: 'goDeviceId', label: 'GO device ID', note: '' })
      ])
    }));
  };
  const DEMO_SETTINGS = (function () {
    return [
      { id: 'preferences', title: 'Preferences', rows: [
        { label: 'Profile', value: 'Living room', note: 'Adults' }, { label: 'Menu language', value: 'English' },
        { label: 'Audio language', value: 'English' }, { label: 'Subtitles language', value: 'English' },
        { label: 'Show subtitles', value: 'Off' }, { label: 'Closed captions', value: 'Off', note: 'CC1' },
        { label: 'Parental rating limit', value: '16+' }, { label: 'Purchase protection', value: 'On', note: 'PIN before buying on demand' },
        { label: 'Autoplay next episode', value: 'On' }, { label: 'Personalised recommendations', value: 'On' }] },
      { id: 'devices', title: 'Manage Devices', intro: '3 of 5 devices registered (demo)', rows: [
        { label: 'Living room TV', value: 'Senza Device', note: 'Added 2 Jan 2026', current: true },
        { label: 'Kitchen tablet', value: 'Android Tablet', note: 'Added 14 Mar 2026' },
        { label: 'Laptop', value: 'Chrome Browser', note: 'Added 9 Sep 2026' }] },
      { id: 'mydevice', title: 'My Device', rows: [
        { label: 'Platform', value: 'Senza Device' }, { label: 'Device name', value: 'Living room TV' },
        { label: 'Model', value: 'Synamedia Senza' }, { label: 'Operating system', value: 'Senza' },
        { label: 'DRM', value: 'Widevine' }, { label: 'Disk space (recordings)', value: '12% used', note: '30 h quota' },
        { label: 'Household ID', value: 'demo-household-0001' }, { label: 'Profile ID', value: 'demo-household-0001_0' },
        { key: 'deviceId', label: 'Device ID', value: 'demo-device-0001', note: 'demo' }] }
    ];
  })();

  Core.loadCatalog = async function () {
    // The shell may hold a live catalog (e.g. Synamedia GO) as JSON; otherwise use the bundled demo file.
    const live = Core.shell && Core.shell.catalogJSON;
    const cat = live ? JSON.parse(live) : await Core.loadJSON('config/catalog.json');
    cat.byId = {};
    cat.vod.forEach(v => { cat.byId[v.id] = v; v.type = 'vod'; });
    cat.channels.sort((a, b) => a.number - b.number);
    cat.channels.forEach(c => { c.type = 'channel'; cat.byId[c.id] = c; });
    cat.collection = id => {
      const c = (cat.collections || []).find(x => x.id === id);
      return c ? c.items.map(i => cat.byId[i]).filter(Boolean) : [];
    };
    cat.genres = Array.from(new Set(cat.vod.flatMap(v => v.genres))).sort();
    Core.catalog = cat;
    return cat;
  };

  /* EPG: real events (ch.events, e.g. from GO) with "No information" filling the gaps, or the
     demo "schedule" pattern repeated from local midnight (+offset minutes). */
  Core.schedule = function (ch, from, to) {
    if (ch.events) {
      const out = [], gap = (s, e) => out.push({ title: 'No information', genre: '', desc: '', start: s, end: e, channel: ch, id: ch.id + '@' + s, filler: true });
      let t = from;
      for (const ev of ch.events) {
        if (ev.end <= t) continue;
        if (ev.start >= to) break;
        if (ev.start > t) gap(t, ev.start);
        out.push(Object.assign({}, ev, { channel: ch, id: ch.id + '@' + ev.start }));
        t = ev.end;
      }
      if (t < to) gap(t, Math.max(to, t + 3600000));
      return out;
    }
    const pat = ch.schedule || [];
    const cycle = pat.reduce((s, p) => s + p.dur, 0);
    if (!cycle) return [];
    const mid = new Date(from); mid.setHours(0, 0, 0, 0);
    let t = mid.getTime() + ((ch.offset || 0) - cycle) * 60000, i = 0;
    const out = [];
    while (t < to) {
      const p = pat[i % pat.length], end = t + p.dur * 60000;
      if (end > from) out.push(Object.assign({}, p, { start: t, end, channel: ch, id: ch.id + '@' + t }));
      t = end; i++;
    }
    return out;
  };
  Core.nowNext = function (ch, now) {
    now = now || Date.now();
    const list = Core.schedule(ch, now, now + 6 * 3600000);
    return { now: list[0], next: list[1] };
  };
  Core.progressOf = p => p ? Math.max(0, Math.min(1, (Date.now() - p.start) / (p.end - p.start))) : 0;

  /* Playable item for the shared Player */
  Core.vodItem = v => ({ id: v.id, title: v.title, subtitle: [v.year, v.genres.join(' · '), v.rating].filter(Boolean).join('  ·  '), stream: v.stream, image: v.image, live: false, go: v.go });
  Core.channelItem = ch => ({
    id: ch.id, title: ch.name, number: ch.number, stream: ch.stream, image: ch.image, live: true, trueLive: !!ch.trueLive, color: ch.color, go: ch.go,
    info: () => Core.nowNext(ch)
  });
  Core.play = function (item, opts) {
    const P = Core.shell ? Core.shell.player : window.Player;
    if (!P) return console.warn('No player available');
    opts = opts || {};
    if (!opts.theme) opts.theme = document.documentElement.dataset.era || '';
    P.play(item, opts);
  };

  /* ---------------- Persistence (best-effort) ---------------- */
  Core.store = {
    get(k, d) { try { const v = localStorage.getItem('senza.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem('senza.' + k, JSON.stringify(v)); } catch (e) { /* ignore */ } }
  };
  Core.getProgress = id => (Core.store.get('progress', {})[id]) || null;
  Core.continueWatching = function () {
    const p = Core.store.get('progress', {});
    return Object.keys(p).map(id => Object.assign({ item: Core.catalog && Core.catalog.byId[id] }, p[id]))
      .filter(x => x.item && x.item.type === 'vod' && x.t > 5 && x.t < x.d - 10)
      .sort((a, b) => b.at - a.at).map(x => x.item);
  };
  Core.myList = {
    all: () => Core.store.get('mylist', []),
    has: id => Core.store.get('mylist', []).includes(id),
    toggle(id) { const l = Core.store.get('mylist', []); const i = l.indexOf(id); i < 0 ? l.unshift(id) : l.splice(i, 1); Core.store.set('mylist', l); return i < 0; }
  };

  /* ---------------- Formatting / markup helpers ---------------- */
  const pad2 = n => String(n).padStart(2, '0');
  Core.fmtTime = function (t, h12) {
    const d = new Date(t);
    if (!h12) return pad2(d.getHours()) + ':' + pad2(d.getMinutes());
    const h = d.getHours() % 12 || 12;
    return h + ':' + pad2(d.getMinutes()) + (d.getHours() < 12 ? ' AM' : ' PM');
  };
  Core.fmtDuration = function (min) {
    const h = Math.floor(min / 60), m = min % 60;
    return h ? `${h}h ${m ? m + 'm' : ''}`.trim() : `${m}m`;
  };
  /* Shortens el's text (at a word boundary, ending in "…") until box no longer overflows. */
  Core.fitText = function (el, box) {
    if (!el || !box) return;
    const full = el.textContent, fits = () => box.scrollHeight <= box.clientHeight + 1;
    if (fits()) return;
    let lo = 0, hi = full.length;                 // longest prefix that fits
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      el.textContent = full.slice(0, mid).replace(/[\s,;:.\-–—]+\S*$/, '') + '…';
      if (fits()) lo = mid; else hi = mid - 1;
    }
    el.textContent = lo ? full.slice(0, lo).replace(/[\s,;:.\-–—]+\S*$/, '') + '…' : '';
  };
  Core.esc = s =>String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

  /* Artwork: real image when configured, otherwise a generated gradient poster with the title. */
  Core.art = function (item, cls, opts) {
    opts = opts || {};
    const a = (item.art && item.art[0]) || '#2b3a55', b = (item.art && item.art[1]) || '#c86b5a';
    const img = opts.backdrop ? (item.backdrop || item.image) : opts.poster ? (item.poster || item.image) : item.image;
    const bg = (img ? `url('${img}'),` : '') + `linear-gradient(135deg, ${a}, ${b})`;
    // artTitle: true keeps the typographic title over a (generic) photo, poster-style.
    return `<div class="art ${img && !item.artTitle ? 'has-img' : ''} ${img && item.artTitle ? 'photo' : ''} ${cls || ''}" style="background-image:${bg}">` +
      (opts.noTitle ? '' : `<div class="art-title">${Core.esc(item.title || item.name)}</div>`) + (opts.inner || '') + `</div>`;
  };

  Core.h = function (html) {
    const t = document.createElement('template');
    t.innerHTML = html.trim();
    return t.content.firstElementChild;
  };

  Core.startClock = function (el, fn) {
    const tick = () => { el.textContent = fn(new Date()); };
    tick();
    setInterval(tick, 10000);
  };

  /* Boot helper: fit stage, load catalog, run app; show a readable error if config fails. */
  Core.boot = function (start) {
    Core.fitStage();
    let loaded = false;
    Core.loadCatalog().then(cat => { loaded = true; return start(cat); }).catch(err => {
      console.error(err);
      // A half-started app must not keep handling keys: drop its handler so Back reaches Core.exit (→ dial).
      Core.onKey = null;
      const what = loaded ? 'This screen could not start' : 'Could not load the catalog';
      const hint = loaded ? '' : (location.protocol === 'file:' ? '<br>Serve this folder over HTTP (file:// is not supported).' : '');
      document.body.insertAdjacentHTML('beforeend',
        `<div style="position:fixed;inset:0;z-index:9999;display:grid;place-items:center;font:24px sans-serif;color:#fff;background:#300;text-align:center;padding:40px">
          <div>${what}<br><small>${Core.esc(err.message)}${hint}</small><br><br><small>Press <b>Back</b> to return${Core.shell ? ' to the dial' : ''}.</small></div></div>`);
    });
  };

  window.Core = Core;
})();
