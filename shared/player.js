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
    v.addEventListener('pause', () => { if (this.active) el.classList.add('paused'); });
    v.addEventListener('timeupdate', () => this._render());
    v.addEventListener('loadedmetadata', () => this._onMeta());
    v.addEventListener('ended', () => {
      if (!this.active) return;
      if (this.item && this.item.live) { v.currentTime = 0; v.play().catch(() => {}); }
      else { this._saveProgress(true); this.stop(); }
    });
    v.addEventListener('error', () => this._fail('This stream could not be played.'));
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
    if (s && s.release) try { s.release(Math.floor((this.video && this.video.currentTime) || 0)); } catch (e) { /* ignore */ }
  };

  Player.play = async function (item, opts) {
    this.mount();
    this._releaseSession(); // zapping away from a GO session tears it down
    this.item = item; this.opts = opts || {};
    this.active = true;
    const el = this.el, v = this.video;
    el.className = 'player loading ' + (this.opts.theme ? 'theme-' + this.opts.theme : '');
    el.querySelector('.pl-error').classList.add('hidden');
    this._fillStatic();
    this.showOsd();
    try {
      await this._load(item);
    } catch (e) {
      if (!this.active || this.item !== item || (e && e.code === 7000)) return; // interrupted by stop/zap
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

    if (item.go && this.resolve) {
      const s = await this.resolve(item);
      if (!this.active || this.item !== item) { if (s && s.release) s.release(0); return; } // stopped/zapped meanwhile
      this._session = s;
      url = s.url; drm = s.drm;
      this._url = url;
      if (!url) throw new Error('No playable stream was returned');
    }
    this._url = url;

    const adaptive = drm || /\.(m3u8|mpd)(\?|$)|\.ism\//i.test(url);
    if (this.senza && this.senza.ShakaPlayer) {
      // Senza: drop-in Shaka subclass that mirrors load/play/seek to the cloud Remote Player.
      if (!this.shaka) { this.shaka = new this.senza.ShakaPlayer(); await this.shaka.attach(v); }
      await this._shakaLoad(url, drm);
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
          if (type === LICENSE && this._drmToken) req.headers['Authorization'] = 'Bearer ' + this._drmToken;
        });
      }
    }
    await p.load(url);
  };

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
    const v = this.video;
    v.pause();
    if (this.shaka) { try { await this.shaka.unload(); } catch (e) { /* ignore */ } }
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
      if (v.paused) v.play().catch(() => {}); else v.pause();
      this.showOsd();
    } else if (it && !it.live && (name === 'left' || name === 'right')) {
      if (isFinite(v.duration)) v.currentTime = Math.max(0, Math.min(v.duration - 1, v.currentTime + (name === 'right' ? 10 : -10)));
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
    this._osdTimer = setTimeout(() => {
      if (this.video.paused && this.active) return; // keep OSD while paused
      this.el.classList.remove('osd');
      // Give the fade-out a moment, then hand the screen to the remote player.
      this._bgTimer = setTimeout(() => this._background(), 600);
    }, this.osdTimeoutMs);
  };
  Player._background = function () {
    const s = this.senza;
    if (!s || !this.active || this.video.paused) return;
    try { s.lifecycle.moveToBackground(); } catch (e) { console.warn('[Player] moveToBackground', e); }
  };
  Player._foreground = function () {
    const s = this.senza;
    if (!s) return;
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
      pct = isFinite(v.duration) && v.duration ? v.currentTime / v.duration : 0;
      q('.pl-t0').textContent = fmt(v.currentTime);
      q('.pl-t1').textContent = fmt(v.duration);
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
    if (!it || it.live || !isFinite(v.duration) || !window.Core) return;
    const p = Core.store.get('progress', {});
    p[it.id] = { t: finished ? v.duration : v.currentTime, d: v.duration, at: Date.now() };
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
