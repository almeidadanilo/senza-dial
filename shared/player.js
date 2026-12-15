/*
 * Player — full-screen playback overlay shared by all eras.
 *
 * On Senza (SDK initialised and running end-to-end) it uses senza.ShakaPlayer, which plays
 * locally while the UI is in foreground and mirrors to the Remote Player; once the OSD hides we call
 * lifecycle.moveToBackground() so video streams straight to the device (no UI rendering cost).
 * In a desktop browser it falls back to a plain <video> (or shaka.Player for HLS/DASH if loaded).
 *
 * Keys: OK play/pause · ◀ ▶ seek ±10s (VOD) · ▲ ▼ / CH± zap (live) · Back stop.
 */
(function () {
  'use strict';

  const Player = {
    active: false,
    senza: null,          // set by the shell when the Senza SDK is ready & E2E: the `senza` namespace
    osdTimeoutMs: 4500,
    item: null, opts: null, el: null, video: null, shaka: null,
    _osdTimer: 0, _bgTimer: 0, _saveTimer: 0
  };

  Player.shakaUrl = 'https://cdn.jsdelivr.net/npm/shaka-player@4.12.6/dist/shaka-player.compiled.js';
  let shakaLoading = null;
  function loadShaka() {
    if (window.shaka) return Promise.resolve();
    if (!shakaLoading) shakaLoading = new Promise(res => {
      const s = document.createElement('script');
      s.src = Player.shakaUrl;
      s.onload = () => { try { shaka.polyfill.installAll(); } catch (e) { /* ignore */ } res(); };
      s.onerror = () => { shakaLoading = null; res(); };
      document.head.appendChild(s);
    });
    return shakaLoading;
  }
  Player.preload = loadShaka;

  const fmt = s => {
    if (!isFinite(s)) return '--:--';
    s = Math.max(0, Math.floor(s));
    const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = s % 60;
    return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(x).padStart(2, '0');
  };
  const hhmm = t => { const d = new Date(t); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); };
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

  Player.mount = function (container) {
    if (this.el) return;
    const el = document.createElement('div');
    el.id = 'player';
    el.className = 'player hidden';
    el.innerHTML = `
      <video playsinline></video>
      <div class="pl-spinner"><i></i></div>
      <div class="pl-error hidden"></div>
      <div class="pl-pause">❚❚</div>
      <div class="pl-osd">
        <div class="pl-head">
          <div class="pl-chan"></div>
          <div class="pl-titles"><div class="pl-title"></div><div class="pl-sub"></div></div>
          <div class="pl-clock"></div>
        </div>
        <div class="pl-bar"><div class="pl-fill"></div><div class="pl-knob"></div></div>
        <div class="pl-times"><span class="pl-t0"></span><span class="pl-next"></span><span class="pl-t1"></span></div>
        <div class="pl-hints"></div>
      </div>`;
    (container || document.getElementById('stage') || document.body).appendChild(el);
    this.el = el;
    this.video = el.querySelector('video');
    const v = this.video;
    v.addEventListener('waiting', () => el.classList.add('loading'));
    v.addEventListener('playing', () => { el.classList.remove('loading', 'paused'); });
    // Only a pause the viewer asked for keeps the OSD up: on Senza the local element can sit paused or
    // stalled (e.g. DRM content) while the Remote Player is playing, which used to pin the OSD on screen.
    v.addEventListener('pause', () => { if (this.active && this._userPaused) el.classList.add('paused'); });
    v.addEventListener('timeupdate', () => this._render());
    v.addEventListener('loadedmetadata', () => this._onMeta());
    v.addEventListener('ended', () => {
      if (!this.active) return;
      if (this.item && this.item.live) { v.currentTime = 0; v.play().catch(() => {}); }
      else { this._saveProgress(true); this.stop(); }
    });
    v.addEventListener('error', () => { if (!this._direct) this._fail('This stream could not be played.'); });
  };

  /*
   * Optional hook for items that need a server-side session first (Synamedia GO). Set by the shell:
   *   Player.resolve = async item => ({ url, drm: { system, server, token, cert } | null, release(posSeconds) })
   */
  Player.resolve = null;
  Player._session = null;
  Player._releaseSession = function () {
    const s = this._session;
    this._session = null;
    if (s && s.release) try { s.release(Math.floor((this.video && this._pos()) || 0)); } catch (e) { /* ignore */ }
  };

  Player.play = async function (item, opts) {
    this.mount();
    this._releaseSession(); // zapping away from a GO session tears it down
    this.item = item; this.opts = opts || {};
    this.active = true;
    this._userPaused = false;
    this._remoteOnlyDrm = false;              // set again by _load once the stream is known
    if (!this._frame()) this._resetFrame();   // coming from a 4:3 era item
    const el = this.el, v = this.video;
    el.className = 'player loading ' + (this.opts.theme ? 'theme-' + this.opts.theme : '');
    el.querySelector('.pl-error').classList.add('hidden');
    this._fillStatic();
    this.showOsd();
    try {
      await this._load(item);
    } catch (e) {
      if (!this.active || this.item !== item || (e && e.code === 7000)) return; // interrupted by stop/zap
      // Senza, remote-only licences: the local (cloud browser) copy cannot decrypt by design; the device keeps playing.
      if (this._skippedLocalLicence && e && (e.code === 1006 || e.code === 6007 || e.code === 6014)) { console.info('[Player] local DRM playback skipped (remote only)'); return; }
      console.error('[Player] load failed', e);
      this._fail('Playback failed: ' + (e && (e.message || e.code) || e));
    }
  };

  Player._load = async function (item) {
    const v = this.video;
    let url = item.stream, drm = null;
    v.loop = !!item.live;
    const resume = !item.live && window.Core ? Core.getProgress(item.id) : null;
    this._startAt = resume && resume.t < resume.d - 15 ? resume.t : 0;
    this._metaDone = false;

    this._t = { start: Date.now() };
    this._remoteOnlyDrm = false;
    if (item.go && this.resolve) {
      const s = await this.resolve(item);
      this._t.session = Date.now();
      if (!this.active || this.item !== item) { if (s && s.release) s.release(0); return; } // stopped/zapped meanwhile
      this._session = s;
      url = s.url; drm = s.drm;
      this._url = url;
      if (!url) throw new Error('No playable stream was returned');
    }
    this._url = url;

    const adaptive = drm || /\.(m3u8|mpd)(\?|$)|\.ism\//i.test(url);
    if (this.senza && this.senza.ShakaPlayer) {
      this._watchRemote();
      // Protected + remote-only licences: no local copy at all (see _directLoad), the device plays on its own.
      this._remoteOnlyDrm = !!drm && this.drmLicence === 'remoteOnly';
      if (this._remoteOnlyDrm && this.senza.remotePlayer) { await this._directLoad(item, url, drm); return; }
      if (this._direct) await this._directStop();
      // Senza: drop-in Shaka subclass that mirrors load/play/seek to the cloud Remote Player.
      if (!this.shaka) { this.shaka = new this.senza.ShakaPlayer(); await this.shaka.attach(v); }
      try { await this._shakaLoad(url, drm); }
      finally { this._t.loaded = Date.now(); }
    } else if (adaptive) {
      // Desktop browser: HLS/DASH through shaka-player (lazy-loaded from CDN).
      await loadShaka();
      if (!window.shaka || !shaka.Player.isBrowserSupported()) throw new Error('HLS/DASH needs shaka-player, which could not be loaded');
      if (this._native) { v.removeAttribute('src'); v.load(); this._native = false; }
      if (!this.shaka) { this.shaka = new shaka.Player(); await this.shaka.attach(v); }
      await this._shakaLoad(url, drm);
    } else {
      if (this.shaka) { try { await this.shaka.destroy(); } catch (e) { /* ignore */ } this.shaka = null; }
      this._native = true;
      v.src = url;
    }
    try { await v.play(); }
    catch (e) { v.muted = true; await v.play().catch(() => {}); this._toast('Muted autoplay — press OK to unmute'); }
  };

  /* Loads into the current shaka instance; configures Widevine when the item has DRM.
     License requests carry the session's DRM token as "Authorization: Bearer …" (GO mDRM). */
  Player._shakaLoad = async function (url, drm) {
    const p = this.shaka;
    if (p.resetConfiguration) p.resetConfiguration();
    this._drmToken = drm && drm.token;
    this._skippedLocalLicence = false;
    if (drm && drm.server) {
      const ks = drm.system || 'com.widevine.alpha';
      const cfg = { drm: { servers: { [ks]: drm.server } } };
      if (drm.cert) cfg.drm.advanced = { [ks]: { serverCertificateUri: drm.cert } };
      p.configure(cfg);
    }
    if (!p._licenseFilter && p.getNetworkingEngine) {
      const ne = p.getNetworkingEngine();
      if (ne) {
        p._licenseFilter = true;
        ne.registerRequestFilter((type, req) => {
          const LICENSE = (window.shaka && shaka.net && shaka.net.NetworkingEngine.RequestType.LICENSE) || 2;
          if (type !== LICENSE) return;
          // On Senza both the cloud browser (local copy) and the device (Remote Player) ask for a licence. GO's mDRM
          // binds a session to ONE Widevine device ("DRM Device ID mismatch", code 8023) → only the device asks.
          if (this.senza && this.drmLicence === 'remoteOnly' && !req.originatesFromRemotePlayer) {
            this._skippedLocalLicence = true;
            console.info('[Player] skipping local licence request (remote player only)');
            throw new Error('Local licence skipped: remote player only');
          }
          if (this._drmToken) req.headers['Authorization'] = 'Bearer ' + this._drmToken;
        });
      }
    }
    await p.load(url);
  };

  /*
   * Direct remote mode (Senza, protected content, drmLicence "remoteOnly").
   * A local copy that cannot decrypt stalls; Shaka then nudges/repositions its playhead and the Senza subclass mirrors
   * every local seek to the device (pause → seek → play, again and again) — no picture, no sound. So the device's
   * Remote Player plays alone: load → play, and the app answers its licence requests (with the GO token).
   * Note: Senza stops the Remote Player whenever the UI is in foreground and plays it again on moveToBackground().
   */
  Player._direct = null;
  Player._directLoad = async function (item, url, drm) {
    const s = this.senza, rp = s.remotePlayer, v = this.video;
    // The Shaka subclass would answer the device's licence requests too (two answers → error 1100): drop it.
    if (this.shaka) {
      try { await this.shaka.unload(); } catch (e) { /* ignore */ }
      try { await this.shaka.destroy(); } catch (e) { /* ignore */ }
      this.shaka = null;
    }
    v.removeAttribute('src');
    this._direct = { url, drm, item };
    this._watchLicence();
    if (drm && drm.server && rp.configure) {
      const ks = drm.system || 'com.widevine.alpha', cfg = { drm: { servers: { [ks]: drm.server } } };
      if (drm.cert) cfg.drm.advanced = { [ks]: { serverCertificateUri: drm.cert } };
      try { rp.configure(cfg); } catch (e) { console.warn('[Player] remotePlayer.configure', e); }
    }
    const startAt = !item.live && this._startAt ? this._startAt : undefined;
    await rp.load(url, startAt);
    this._t.loaded = Date.now();
    if (!this.active || this.item !== item) return;            // stopped / zapped meanwhile
    await rp.play();
    console.info('[Player] direct remote playback (protected content, no local copy)');
  };
  Player._directStop = async function () {
    const rp = this.senza && this.senza.remotePlayer;
    this._direct = null;
    if (!rp) return;
    try { await rp.stop(); } catch (e) { /* ignore */ }
    try { if (rp.unload) await rp.unload(); } catch (e) { /* ignore */ }
  };
  /* The device's licence requests in direct mode: base64 challenge → POST to the licence server → writeLicenseResponse. */
  Player._watchLicence = function () {
    const rp = this.senza && this.senza.remotePlayer;
    if (!rp || this._licenceWatched || !rp.addEventListener) return;
    this._licenceWatched = true;
    rp.addEventListener('license-request', async ev => {
      const d = this._direct && this._direct.drm;
      if (!d || !d.server) return;                                // not ours (Shaka subclass mode)
      const answer = (code, body) => { try { (ev.writeLicenseResponse || ev.detail.writeLicenseResponse).call(ev, code, body); } catch (e) { console.warn('[Player] writeLicenseResponse', e); } };
      try {
        const raw = ev.detail && ev.detail.licenseRequest;
        let b64 = raw;
        if (typeof raw !== 'string') { const u = new Uint8Array(raw); b64 = ''; for (let i = 0; i < u.length; i++) b64 += String.fromCharCode(u[i]); }
        const bin = atob(b64), bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        const headers = { 'Content-Type': 'application/octet-stream' };
        if (d.token) headers.Authorization = 'Bearer ' + d.token;
        const r = await fetch(d.server, { method: 'POST', headers, body: bytes.buffer });
        const body = r.ok ? await r.arrayBuffer() : await r.text();
        if (r.ok) console.info('[Player] licence ok for the remote player:', r.status);
        else console.warn('[Player] licence refused:', r.status, String(body).slice(0, 300));
        answer(r.status, body);
      } catch (e) {
        console.warn('[Player] licence request failed', e);
        answer(500, String((e && e.message) || e));
      }
    });
  };
  Player._pos = function () { const rp = this._direct && this.senza.remotePlayer; return rp ? (+rp.currentTime || 0) : this.video.currentTime; };
  Player._dur = function () { const rp = this._direct && this.senza.remotePlayer; return rp ? (+rp.duration || NaN) : this.video.duration; };

  Player._onMeta = function () {
    if (this._metaDone || !this.active) return;
    this._metaDone = true;
    const v = this.video, d = v.duration;
    if (!isFinite(d) || d <= 0) return;
    if (this.item.live && !this.item.trueLive) v.currentTime = ((Date.now() / 1000) + (this.item.number || 0) * 97) % d; // pseudo-live position
    else if (this._startAt) v.currentTime = this._startAt;
  };

  Player.stop = async function () {
    if (!this.active) return;
    this._saveProgress();
    this._releaseSession();
    this.active = false;
    clearTimeout(this._osdTimer); clearTimeout(this._bgTimer);
    this._foreground();
    this._resetFrame();
    const v = this.video;
    v.pause();
    if (this._direct) await this._directStop();
    else if (this.shaka) { try { await this.shaka.unload(); } catch (e) { /* ignore */ } }
    else { v.removeAttribute('src'); v.load(); }
    v.muted = false;
    this.el.classList.add('hidden');
    const cb = this.opts && this.opts.onClose;
    this.item = null;
    if (cb) try { cb(); } catch (e) { console.error(e); }
  };

  Player.key = function (name) {
    const v = this.video, it = this.item;
    if (name === 'back') { this.stop(); return true; }
    const zapKey = it && it.live && ['up', 'down', 'chup', 'chdown'].includes(name);
    if (this.el.classList.contains('error') && !zapKey) return true; // a broken channel can still be zapped away from
    this.showOsd();
    if (name === 'ok') {
      if (v.muted) { v.muted = false; return true; }
      this._userPaused = !this._userPaused;
      const rp = this._direct && this.senza.remotePlayer;
      if (this._userPaused) { if (rp) Promise.resolve(rp.pause()).catch(() => {}); else v.pause(); this.el.classList.add('paused'); }
      else { this.el.classList.remove('paused'); if (rp) Promise.resolve(rp.play()).catch(() => {}); else v.play().catch(() => {}); }
      this.showOsd();
    } else if (it && !it.live && (name === 'left' || name === 'right')) {
      const d = this._dur(), t = Math.max(0, Math.min(d - 1, this._pos() + (name === 'right' ? 10 : -10)));
      if (isFinite(d)) { if (this._direct) this.senza.remotePlayer.currentTime = t; else v.currentTime = t; }
      this._render();
    } else if (it && it.live && ['up', 'down', 'chup', 'chdown'].includes(name)) {
      const list = this.opts.playlist || [];
      if (list.length > 1) {
        let i = list.findIndex(x => x.id === it.id);
        i = (i + (name === 'up' || name === 'chup' ? 1 : -1) + list.length) % list.length;
        if (this.opts.onZap) try { this.opts.onZap(list[i], i); } catch (e) { /* ignore */ }
        this.play(list[i], this.opts);
      }
    }
    return true;
  };

  /* OSD visibility drives Senza foreground/background */
  Player.showOsd = function () {
    if (!this.el) return;
    this._foreground();
    this.el.classList.add('osd');
    clearTimeout(this._osdTimer); clearTimeout(this._bgTimer);
    this._render();
    this._osdAt = Date.now();
    // Over a black local picture (remote-only DRM) a long OSD just delays the video: keep it short.
    const ms = this._remoteOnlyDrm ? Math.min(this.osdTimeoutMs, this.osdBlackMs) : this.osdTimeoutMs;
    this._osdTimer = setTimeout(() => this._hideOsdToBackground(600), ms);
  };
  Player.osdBlackMs = 2500;
  Player._hideOsdToBackground = function (fadeMs) {
    if (this._userPaused && this.active) return; // keep OSD while the viewer has paused
    this.el.classList.remove('osd');
    clearTimeout(this._bgTimer);
    // Give the fade-out a moment, then hand the screen to the remote player.
    this._bgTimer = setTimeout(() => this._background(), fadeMs);
  };
  /* Remote Player "playing" (first frame on the device): log the start-up timing and, when the local copy can't show
     the picture (remote-only DRM), go to background right away instead of waiting for the OSD timeout. */
  Player._watchRemote = function () {
    const rp = this.senza && this.senza.remotePlayer;
    if (!rp || this._remoteWatched || !rp.addEventListener) return;
    this._remoteWatched = true;
    rp.addEventListener('timeupdate', () => { if (this._direct && this.active) this._render(); });
    rp.addEventListener('ended', () => {
      if (this._direct && this.active && this.item && !this.item.live) { this._saveProgress(true); this.stop(); }
    });
    rp.addEventListener('error', e => {
      const d = (e && e.detail) || {};
      console.warn('[Player] remote player error', d.errorCode, d.message);
      if (this._direct && this.active && d.errorCode !== 1100) this._fail(`Playback failed on the device (${d.errorCode || '?'}): ${d.message || ''}`);
    });
    rp.addEventListener('playing', () => {
      if (this._direct && this.active) this.el.classList.remove('loading', 'paused');
      if (!this.active || !this._t) return;
      const t = this._t, now = Date.now();
      if (!t.remote) {
        t.remote = now;
        console.info('[Player] start-up ms:', JSON.stringify({
          playSession: t.session ? t.session - t.start : 0, localLoad: t.loaded ? t.loaded - (t.session || t.start) : null,
          remotePlaying: now - t.start, remoteOnlyDrm: this._remoteOnlyDrm }));
      }
      if (!this._remoteOnlyDrm || this._userPaused || !this.el.classList.contains('osd')) return;
      clearTimeout(this._osdTimer);
      const wait = Math.max(0, this.osdMinMs - (now - (this._osdAt || 0)));   // let the banner be read briefly
      this._osdTimer = setTimeout(() => this._hideOsdToBackground(250), wait);
    });
  };
  Player.osdMinMs = 1200;
  /*
   * Eras with a non-16:9 picture (2000s = 4:3 pillarbox). CSS only shapes the local <video>; in background the
   * Senza Remote Player shows the stream full screen. Player.frameMode (launcher.json player.frameMode):
   *   "videoRect"  (default) ask the Remote Player for the same rectangle before going to background (setVideoRect —
   *                in the SDK but not in the public docs, so this is a best effort; the result is logged)
   *   "foreground" stay in foreground for these eras: the UI keeps rendering the 4:3 picture (costs UI streaming)
   *   "off"        always full screen in background
   */
  Player.frameMode = 'videoRect';
  /* DRM licences on Senza (launcher.json player.drmLicence): "remoteOnly" (default) lets only the device's Remote Player
     request licences; "both" also lets the cloud browser's local copy request one (needed only if the licence server
     accepts two devices per session). With remoteOnly, protected video is black while the UI is in foreground (OSD). */
  Player.drmLicence = 'remoteOnly';
  Player.FRAMES = { '2000s': { x: 240, y: 0, width: 1440, height: 1080 } };   // in the 1920×1080 stage
  Player._frame = function () { return (this.opts && this.FRAMES[this.opts.theme]) || null; };
  Player._background = function () {
    const s = this.senza;
    if (!s || !this.active || this._userPaused) return;
    const f = this._frame();
    if (f && this.frameMode === 'foreground') return;   // keep the 4:3 picture in the UI
    if (f && this.frameMode === 'videoRect' && s.remotePlayer && s.remotePlayer.setVideoRect) {
      // Field names are not documented: send both x/y and left/top spellings.
      const r = { x: f.x, y: f.y, left: f.x, top: f.y, width: f.width, height: f.height };
      try {
        Promise.resolve(s.remotePlayer.setVideoRect(r))
          .then(() => console.info('[Player] setVideoRect', JSON.stringify(r)), e => console.warn('[Player] setVideoRect rejected', e));
        this._rectSet = true;
      } catch (e) { console.warn('[Player] setVideoRect', e); }
    }
    try { s.lifecycle.moveToBackground(); } catch (e) { console.warn('[Player] moveToBackground', e); }
  };
  /* Back to full-screen video for the next item / era. */
  Player._resetFrame = function () {
    const s = this.senza;
    if (!this._rectSet || !s || !s.remotePlayer) return;
    this._rectSet = false;
    try { Promise.resolve(s.remotePlayer.setVideoFullscreen()).catch(e => console.warn('[Player] setVideoFullscreen', e)); }
    catch (e) { console.warn('[Player] setVideoFullscreen', e); }
  };
  Player._foreground = function () {
    const s = this.senza;
    if (!s || this.holdForeground) return; // the shell is restoring after a UI release: it calls uiReady() first
    try {
      if (s.lifecycle.state !== 'foreground' && s.lifecycle.state !== 'inTransitionToForeground') s.lifecycle.moveToForeground();
    } catch (e) { /* ignore */ }
  };

  Player._fillStatic = function () {
    const it = this.item, q = s => this.el.querySelector(s);
    q('.pl-chan').innerHTML = it.live ? `<b>${esc(it.number)}</b><span>${esc(it.title)}</span>` : '';
    q('.pl-chan').style.display = it.live ? '' : 'none';
    q('.pl-hints').innerHTML = it.live
      ? '<span><kbd>▲▼</kbd> Channel</span><span><kbd>OK</kbd> Pause</span><span><kbd>Back</kbd> Exit</span>'
      : '<span><kbd>◀▶</kbd> Seek 10s</span><span><kbd>OK</kbd> Play/Pause</span><span><kbd>Back</kbd> Exit</span>';
    this._render();
  };

  Player._render = function () {
    if (!this.el || !this.item) return;
    const it = this.item, v = this.video, q = s => this.el.querySelector(s);
    q('.pl-clock').textContent = hhmm(Date.now());
    let pct = 0;
    if (it.live) {
      const info = it.info ? it.info() : {};
      const n = info.now || {};
      q('.pl-title').textContent = n.title || it.title;
      q('.pl-sub').textContent = n.genre ? n.genre + (n.desc ? ' — ' + n.desc : '') : (it.subtitle || '');
      if (n.start) {
        pct = (Date.now() - n.start) / (n.end - n.start);
        q('.pl-t0').textContent = hhmm(n.start);
        q('.pl-t1').textContent = hhmm(n.end);
      }
      q('.pl-next').textContent = info.next ? 'Next: ' + info.next.title : '';
      this.el.classList.add('live');
    } else {
      q('.pl-title').textContent = it.title;
      q('.pl-sub').textContent = it.subtitle || '';
      const pos = this._pos(), dur = this._dur();
      pct = isFinite(dur) && dur ? pos / dur : 0;
      q('.pl-t0').textContent = fmt(pos);
      q('.pl-t1').textContent = fmt(dur);
      q('.pl-next').textContent = '';
      this.el.classList.remove('live');
    }
    pct = Math.max(0, Math.min(1, pct)) * 100;
    q('.pl-fill').style.width = pct + '%';
    q('.pl-knob').style.left = pct + '%';
    if (!it.live) {
      clearTimeout(this._saveTimer);
      this._saveTimer = setTimeout(() => this._saveProgress(), 2000);
    }
  };

  Player._saveProgress = function (finished) {
    const it = this.item, v = this.video;
    const dur = this._dur();
    if (!it || it.live || !isFinite(dur) || !dur || !window.Core) return;
    const p = Core.store.get('progress', {});
    p[it.id] = { t: finished ? dur : this._pos(), d: dur, at: Date.now() };
    Core.store.set('progress', p);
  };

  Player._fail = function (msg) {
    if (!this.active) return;
    const e = this.el.querySelector('.pl-error');
    e.innerHTML = `<b>${esc(msg)}</b><small>${esc(this._url || (this.item && this.item.stream) || '')}</small><span>Press Back to return</span>`;
    e.classList.remove('hidden');
    this.el.classList.add('error');
    this.el.classList.remove('loading');
  };

  Player._toast = function (msg) {
    const t = document.createElement('div');
    t.className = 'pl-toast'; t.textContent = msg;
    this.el.appendChild(t);
    setTimeout(() => t.remove(), 3500);
  };

  window.Player = Player;
})();
