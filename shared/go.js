/*
 * GO — minimal Synamedia GO client for the Era Dial (loaded by the shell only).
 *
 *   Login   : OIDC discovery → /register (client_id, kept) → QR / device-code login → tokens.
 *             The refresh token is stored, so later starts sign in silently. Refresh tokens rotate.
 *   Boot    : household + device registration → web session (x-syna-sessionobject) → resources/initial.
 *   Catalog : categories/{home} + shared/bulkContent/{home} (VOD rails), channels, shared/grid (EPG),
 *             converted into the same schema as config/catalog.json, so the era UIs do not change.
 *   Playback: POST devices/me/playsessions → { playUrl (DASH), laUrl + blob (Widevine) }, keep-alive, teardown.
 *
 * Settings come from config/go.json. Requires the page origin to be on the tenant's CORS allowlist.
 */
(function () {
  'use strict';

  const GO = {
    cfg: null, disco: null,
    access: null, accessExp: 0,
    session: null, sessionExp: 0,
    clientToken: null, sharedBase: null, mdrmConfigUrl: null, household: null
  };
  window.GO = GO;

  /* ---------- storage (localStorage, prefixed) ---------- */
  const S = {
    get(k, d) { try { const v = localStorage.getItem('senza.go.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { v == null ? localStorage.removeItem('senza.go.' + k) : localStorage.setItem('senza.go.' + k, JSON.stringify(v)); } catch (e) { /* ignore */ } }
  };

  class GoError extends Error {
    constructor(msg, info) { super(msg); Object.assign(this, info || {}); }
  }
  GO.Error = GoError;

  GO.init = function (cfg) {
    // GO derives the device type from the application id (softwareId) the client registers with.
    // "forceDeviceType" picks another application type from "deviceTypes" (e.g. the browser one, which has a VOD tree).
    const forced = cfg.forceDeviceType && cfg.deviceTypes && cfg.deviceTypes[cfg.forceDeviceType];
    if (cfg.forceDeviceType && !forced) console.warn('[GO] forceDeviceType "' + cfg.forceDeviceType + '" is not in deviceTypes; using softwareId');
    cfg = Object.assign({}, cfg, { softwareId: forced || cfg.softwareId, deviceType: forced ? cfg.forceDeviceType : (cfg.deviceType || 'senza') });
    if (forced) {
      console.info('[GO] forcing device type', cfg.deviceType, '→ application', forced);
      // The sign-in service only accepts this site's origin for application types that list it (Redirect URIs),
      // so a forced type signs in through the same-origin proxy as well.
      if (cfg.proxy) {
        const iss = new URL(cfg.issuer).hostname, auth = 'auth.' + iss.replace(/^auth\./, '');
        cfg.proxyHosts = Array.from(new Set((cfg.proxyHosts || ['.go.synamedia.com']).concat([iss, auth])));
      }
    }
    this.cfg = cfg;
    // A client_id (and its tokens) belongs to one softwareId: forget them when the config changes.
    if (S.get('softwareId') !== cfg.softwareId) {
      S.set('clientId', null); S.set('scope', null); S.set('grants', null); S.set('refresh', null);
      S.set('softwareId', cfg.softwareId);
    }
    return this;
  };
  GO.isSignedIn = () => !!S.get('refresh');

  /* ---------- auth server ---------- */
  async function form(url, params) {
    let r;
    try {
      r = await fetch(GO.px(url), { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(params) });
    } catch (e) { throw new GoError('Cannot reach the GO sign-in service (network or CORS).', { error: 'network' }); }
    let j = null; try { j = await r.json(); } catch (e) { /* no body */ }
    // GO answers some errors (e.g. authorization_pending) with HTTP 200 + {"error":...}: treat both as errors.
    if (!r.ok || (j && j.error)) throw new GoError((j && (j.error_description || j.error)) || 'HTTP ' + r.status, { status: r.status, error: j && j.error });
    return j;
  }

  GO.discover = async function () {
    if (this.disco) return this.disco;
    let r;
    try { r = await fetch(this.px(this.cfg.issuer.replace(/\/$/, '') + '/.well-known/openid-configuration')); }
    catch (e) { throw new GoError('Cannot reach the GO sign-in service (network or CORS).', { error: 'network' }); }
    if (!r.ok) throw new GoError('GO discovery failed (HTTP ' + r.status + ')');
    return (this.disco = await r.json());
  };

  GO.clientId = async function () {
    const id = S.get('clientId');
    // Re-register a client saved by an older build (it has no scope stored) unless go.json sets one.
    if (id && (this.cfg.scope || S.get('scope'))) return id;
    const d = await this.discover();
    let r;
    try {
      r = await fetch(this.px(d.registration_endpoint), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ software_id: this.cfg.softwareId }) });
    } catch (e) { throw new GoError('Cannot reach the GO sign-in service (network or CORS).', { error: 'network' }); }
    const j = await r.json().catch(() => null);
    if (!r.ok || !j || !j.client_id) throw new GoError('App registration failed: ' + ((j && (j.error_description || j.error)) || 'HTTP ' + r.status));
    S.set('clientId', j.client_id);
    S.set('scope', j.scope || null);   // the scopes this application may request
    S.set('grants', j.grant_types || null);
    return j.client_id;
  };
  /* QR sign-in needs the device_code grant on the application type (GO console → Application Types). */
  GO.checkDeviceGrant = function () {
    const g = S.get('grants');
    if (Array.isArray(g) && !g.includes('urn:ietf:params:oauth:grant-type:device_code')) {
      S.set('clientId', null); S.set('scope', null); S.set('grants', null);
      const type = this.cfg.deviceType || 'this';
      throw new GoError('The GO application type "' + type + '" (' + this.cfg.softwareId + ') does not allow QR sign-in (device_code grant). '
        + 'Enable it in GO, or set "forceDeviceType" to "" in config/go.json.', { error: 'no_device_grant' });
    }
  };
  /* scope is required by /device_authorization: go.json "scope" wins, else what /register granted. */
  GO.scope = function () { return this.cfg.scope || S.get('scope') || 'go:client:playback'; };

  /* QR login (RFC 8628). Call only after a user action. */
  GO.startDeviceLogin = async function () {
    const d = await this.discover();
    const params = { client_id: await this.clientId() };
    this.checkDeviceGrant();
    params.scope = this.scope();
    try { return await form(d.device_authorization_endpoint, params); }
    catch (e) {
      if (e.error === 'invalid_client' || e.error === 'invalid_request') { S.set('clientId', null); S.set('scope', null); }  // retry re-registers
      throw e;
    }
  };

  /* Polls /token until the user finishes on the phone. Returns { promise, cancel }. */
  GO.pollDeviceLogin = function (da) {
    let cancelled = false, timer = 0, interval = (da.interval || 5) * 1000;
    const until = Date.now() + (da.expires_in || 600) * 1000;
    const promise = new Promise((resolve, reject) => {
      const tick = async () => {
        if (cancelled) return;
        if (Date.now() > until) return reject(new GoError('The sign-in code expired.', { error: 'expired_token' }));
        try {
          const t = await form(GO.disco.token_endpoint, {
            grant_type: 'urn:ietf:params:oauth:grant-type:device_code', device_code: da.device_code, client_id: S.get('clientId')
          });
          if (cancelled) return;
          if (!t || !t.access_token) { timer = setTimeout(tick, interval); return; }   // no token yet: keep polling
          GO._setTokens(t);
          resolve(t);
        } catch (e) {
          if (cancelled) return;
          if (e.error === 'authorization_pending') timer = setTimeout(tick, interval);
          else if (e.error === 'slow_down') { interval += 5000; timer = setTimeout(tick, interval); }
          else reject(e);
        }
      };
      timer = setTimeout(tick, interval);
    });
    return { promise, cancel() { cancelled = true; clearTimeout(timer); } };
  };

  GO._setTokens = function (t) {
    this.access = t.access_token;
    this.accessExp = Date.now() + ((t.expires_in || 3600) - 60) * 1000;
    if (t.refresh_token) S.set('refresh', t.refresh_token); // rotates: always keep the newest
  };

  GO.refresh = async function () {
    const rt = S.get('refresh');
    if (!rt) throw new GoError('Not signed in to GO.', { error: 'no_login', loginRequired: true });
    const d = await this.discover();
    try {
      this._setTokens(await form(d.token_endpoint, { grant_type: 'refresh_token', refresh_token: rt, client_id: await this.clientId() }));
    } catch (e) {
      if (e.error === 'invalid_grant' || e.error === 'invalid_client') {
        S.set('refresh', null);
        if (e.error === 'invalid_client') S.set('clientId', null);
        e.loginRequired = true;
      }
      throw e;
    }
  };

  let refreshing = null;
  GO.ensureToken = async function () {
    if (this.access && Date.now() < this.accessExp) return;
    if (!refreshing) refreshing = this.refresh().finally(() => { refreshing = null; });
    await refreshing;
  };

  GO.signOut = async function () {
    const rt = S.get('refresh');
    S.set('refresh', null);
    this.access = null; this.session = null;
    try {
      const d = await this.discover();
      if (rt && d.revocation_endpoint) await form(d.revocation_endpoint, { token: rt, client_id: S.get('clientId') });
    } catch (e) { /* best effort */ }
  };

  /* ---------- Same-origin proxy (go.json "proxy": true, served by /_worker.js) ---------- */
  // https://api-x.go.synamedia.com/a/b?c → https://<this site>/goapi/api-x.go.synamedia.com/a/b?c
  GO.px = function (url) {
    const c = this.cfg || {};
    if (!c.proxy || !url || !/^https?:\/\//i.test(url)) return url;
    const u = new URL(url);
    const hosts = c.proxyHosts || ['.go.synamedia.com'];
    if (!hosts.some(h => u.hostname === h.replace(/^\./, '') || u.hostname.endsWith(h))) return url;
    const base = (c.proxyPath || '/goapi').replace(/\/$/, '');
    return location.origin + base + '/' + u.hostname + u.pathname + u.search;
  };

  /* ---------- CTAP (refAPI) ---------- */
  const apiBase = () => GO.cfg.api.replace(/\/$/, '');
  const ctap = p => apiBase() + '/ctap/' + GO.cfg.apiVersion + (p[0] === '/' ? p : '/' + p);
  const errText = j => j && (Array.isArray(j.errors) ? j.errors.map(x => typeof x === 'string' ? x : (x.message || x.errorId)).join('; ') : (j.message || j.error_description)) || '';

  GO.api = async function (path, opts, retried) {
    opts = opts || {};
    await this.ensureToken();
    if (!opts.noSession) await this.ensureSession();
    const url = /^https?:/.test(path) ? path : ctap(path);
    const headers = Object.assign({ Authorization: 'Bearer ' + this.access }, opts.headers || {});
    if (!opts.noSession && this.session) headers['x-syna-sessionobject'] = this.session;
    let body = opts.body;
    if (body && typeof body === 'object') { body = JSON.stringify(body); headers['Content-Type'] = 'application/json'; }
    let r;
    try { r = await fetch(this.px(url), { method: opts.method || 'GET', headers, body, credentials: 'include' }); }
    catch (e) { throw new GoError('Cannot reach the GO API (network, or this site is not on the CORS allowlist).', { error: 'network' }); }
    if (!retried && r.status === 401) { this.access = null; this.session = null; return this.api(path, opts, true); }
    if (!retried && r.status === 403 && /unregistered_device/.test(r.headers.get('WWW-Authenticate') || '')) {
      await this.registerDevice();
      return this.api(path, opts, true);
    }
    const txt = await r.text();
    let j = null; try { j = txt ? JSON.parse(txt) : null; } catch (e) { /* not JSON */ }
    if (!r.ok) throw new GoError(errText(j) || 'HTTP ' + r.status + ' on ' + path.replace(/\?.*/, ''), { status: r.status, id: j && j.id, body: j });
    return j;
  };

  GO.ensureSession = async function () {
    if (this.session && Date.now() < this.sessionExp) return;
    const j = await this.api('/sessionobject/init', { method: 'POST', noSession: true, body: { management: 'HEADER', userProfileId: 'DEFAULT_PROFILE' } });
    this.session = j['x-syna-sessionobject'];
    this.sessionExp = Date.now() + ((j.expires_in || 3600) - 60) * 1000;
  };

  GO.registerDevice = function () { return this.api('/devices/me/registration', { method: 'POST', noSession: true, body: {} }); };

  /* /shared APIs: network-cacheable, need the clientToken from resources/initial */
  GO.shared = function (path, params) {
    const u = new URL((this.sharedBase || apiBase()) + '/ctap/' + this.cfg.apiVersion + path);
    Object.entries(Object.assign({}, params, { clientToken: this.clientToken })).forEach(([k, v]) => { if (v != null) u.searchParams.set(k, v); });
    return this.api(u.href);
  };

  GO.boot = async function (progress) {
    progress = progress || (() => {});
    progress('Signing in…');
    await this.ensureToken();
    progress('Registering this device…');
    await this.api('/household/me/registration', { method: 'POST', noSession: true, body: {} });
    await this.registerDevice();
    this.api('/devices/me/settings', { method: 'PATCH', noSession: true, body: this.cfg.device || {} }).catch(() => {});
    progress('Starting a session…');
    this.session = null;
    await this.ensureSession();
    const ini = await this.api('/resources/initial');
    this.clientToken = ini.tokens && ini.tokens.clientToken;
    const ac = ini.platform && ini.platform.apiCache;
    // SGAuthorization → same headers on the cache host. Anything else → regular SessionGuard endpoint.
    this.sharedBase = ac && ac.location && ac.authorizationType === 'SGAuthorization'
      ? 'https://' + ac.location.replace(/^https?:\/\//, '').replace(/\/$/, '') : apiBase();
    this.mdrmConfigUrl = ini.platform && ini.platform.mdrmConfigUrl;
    this.household = ini.household || null;
    return ini;
  };

  /* ---------- Catalog ---------- */
  GO.loadCatalog = async function (progress, base) {
    progress = progress || (() => {});
    progress('Loading the on-demand library…');
    const { cats, bulk } = await this.vodRails();
    progress('Loading channels…');
    const ch = await this.api('/channels?limit=255&offset=0&isPlayable=true');
    progress('Loading the TV guide…');
    const [grid, settings] = await Promise.all([
      this.grid().catch(e => { console.warn('[GO] grid', e); return []; }),
      this.settings().catch(e => { console.warn('[GO] settings', e); return null; })
    ]);
    const out = adapt(cats, bulk, ch, grid, base || {});
    out.settings = settings;
    return out;
  };

  /* Read-only account/device information, as shown in GO WebUI → Settings (Preferences, Manage Devices, My Device).
     Returned as display-ready sections: [{ id, title, intro?, rows: [{ label, value, note?, current? }] }]. */
  const LANG = { eng: 'English', en: 'English', spa: 'Spanish', es: 'Spanish', por: 'Portuguese', pt: 'Portuguese', fra: 'French', fre: 'French', fr: 'French',
    deu: 'German', ger: 'German', de: 'German', ita: 'Italian', it: 'Italian', nld: 'Dutch', dut: 'Dutch', heb: 'Hebrew', ara: 'Arabic' };
  const lang = c => c ? (LANG[String(c).toLowerCase()] || String(c).toUpperCase()) : '—';
  const onOff = b => b ? 'On' : 'Off';
  const day = s => { const d = new Date(s); return isNaN(d) ? '—' : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }); };
  GO.settings = async function () {
    const get = p => this.api(p).catch(e => { console.warn('[GO]', p, e.message); return null; });
    const [prof, quota, disk, me] = await Promise.all([
      get('/userProfiles/me/settings'), get('/household/me/quotaInformation'), get('/household/me/diskQuota'), get('/devices/me')
    ]);
    const hh = this.household || {}, dev = hh.deviceData || {}, ds = dev.settings || {}, hd = hh.householdData || {};
    const p = prof || hh.userProfileSettings || {};
    const rating = +p.parentalRatingThreshold;
    const preferences = [
      { label: 'Profile', value: p.displayName || 'Default profile', note: p.profileType || '' },
      { label: 'Menu language', value: lang(p.uiLanguage) },
      { label: 'Audio language', value: lang(p.audioLanguage) },
      { label: 'Subtitles language', value: lang(p.subtitlesLanguage) },
      { label: 'Show subtitles', value: onOff(p.presentSubtitles) },
      { label: 'Closed captions', value: onOff(p.presentClosedCaptions), note: p.closedCaptionsTrack || '' },
      { label: 'Parental rating limit', value: !isFinite(rating) || rating >= 99 ? 'No limit' : rating + '+' },
      { label: 'Purchase protection', value: onOff(p.buyingProtectionForOnDemand), note: 'PIN before buying on demand' },
      { label: 'Autoplay next episode', value: onOff(p.bingeEnabled) },
      { label: 'Personalised recommendations', value: onOff(p.masterPersonalizationFlag) },
      { label: 'Show offers (upsell)', value: onOff(p.allowUpsell) }
    ];
    const list = ((quota && quota.devices) || []).slice().sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
    const devices = list.map(d => ({
      label: d.displayName || d.model || 'Device', value: d.displayDeviceType || '—',
      note: 'Added ' + day(d.createdAt), current: !!dev.id && d.deviceId === dev.id
    }));
    const used = disk ? +disk.percentageUsed || 0 : null;
    const recSecs = disk && (disk.recordingQuota || [])[0] ? +disk.recordingQuota[0].totalRecordingTime || 0 : 0;
    const myDevice = [
      { label: 'Platform', value: dev.displayDeviceType || (me && me.displayDeviceType) || 'Senza Device' },
      { label: 'Device name', value: ds.displayName || '—' },
      { label: 'Model', value: [ds.manufacturer, ds.model].filter(Boolean).join(' ') || '—' },
      { label: 'Operating system', value: ds.operatingSystemName || '—' },
      { label: 'App version', value: ds.applicationVersion || '—' },
      { label: 'DRM', value: (dev.drmType || (me && me.drmType) || '—').replace(/^widevine$/i, 'Widevine') },
      { label: 'Registered', value: day(dev.registeredDateTime) },
      { label: 'Disk space (recordings)', value: used == null ? '—' : used + '% used', note: recSecs ? Math.round(recSecs / 3600) + ' h quota' : '' },
      { label: 'Household', value: [hd.community, hd.country].filter(Boolean).join(' · ') || '—', note: (hd.householdOptions || []).join(', ') },
      { label: 'Household ID', value: hd.id || '—' },
      { label: 'Profile ID', value: dev.activeUserProfile || (me && me.activeUserProfile) || '—' },
      // key "deviceId": Core.settingsOf swaps in the Senza SDK device id when running on a Senza device.
      { key: 'deviceId', label: 'Device ID', value: dev.id || (me && me.id) || '—', note: 'GO device ID' },
      { label: 'GO device type', value: this.cfg.deviceType || 'senza', note: this.cfg.forceDeviceType ? 'forced in go.json' : '' }
    ];
    return [
      { id: 'preferences', title: 'Preferences', rows: preferences },
      { id: 'devices', title: 'Manage Devices', intro: devices.length + ' of ' + ((quota && quota.deviceQuota) || '—') + ' devices registered', rows: devices },
      { id: 'mydevice', title: 'My Device', rows: myDevice }
    ];
  };

  /* The category tree depends on the device type (the web client has "Home", a Senza app type may not).
     Ask GO for this device's tree, then use the first page whose bulkContent has rails:
     go.json "homeCategory" first, then each top-level page (non-leaf category), then the root itself. */
  GO.vodRails = async function () {
    const tree = await this.shared('/shared/categories', { depth: 3 }).catch(e => { console.warn('[GO] categories', e.message); return null; });
    const flat = [];
    (function walk(c, d) { if (!c) return; flat.push(Object.assign({ _depth: d }, c)); (c.categories || []).forEach(x => walk(x, d + 1)); })(tree, 0);
    const want = this.cfg.homeCategory;
    const byName = n => flat.find(c => c.id === n || (c.name || '').toLowerCase() === String(n).toLowerCase());
    const candidates = [];
    if (want && byName(want)) candidates.push(byName(want).id); else if (want) candidates.push(want);
    flat.filter(c => c._depth === 1 && c.leaf === false).forEach(c => candidates.push(c.id));
    if (tree && tree.id) candidates.push(tree.id);
    console.info('[GO] categories for this device:', flat.filter(c => c._depth >= 1 && c._depth <= 2).map(c => (c._depth === 2 ? '  ' : '') + c.name + ' [' + c.id + (c.leaf ? '' : ', page') + ']').join(' | ') || '(none)');
    const seen = new Set();
    for (const id of candidates) {
      if (!id || seen.has(id)) continue; seen.add(id);
      const bulk = await this.shared('/shared/bulkContent/' + encodeURIComponent(id)).catch(() => null);
      const n = bulk && (bulk.categories || []).reduce((s, c) => s + ((c.content || []).length), 0);
      console.info('[GO] bulkContent', id, '→', n || 0, 'items');
      if (n) return { cats: { categories: flat }, bulk };
    }
    // No category tree for this device type: build rails from the plain VOD list + most popular.
    const bulk = await this.vodWithoutCategories();
    return { cats: { categories: flat }, bulk };
  };

  const listOf = j => Array.isArray(j) ? j : (j && (j.content || j.contents || j.assets || j.items || j.results)) || [];
  GO.vodWithoutCategories = async function () {
    const [all, top] = await Promise.all([
      this.shared('/shared/content', { source: 'vod', limit: 200, offset: 0 }).then(listOf)
        .catch(e => { console.warn('[GO] shared/content', e.message); return []; }),
      this.api('/agg/recommendations/topList?source=vod&limit=20').then(listOf)
        .catch(e => { console.warn('[GO] topList', e.message); return []; })
    ]);
    console.info('[GO] no categories for this device: shared/content →', all.length, 'items, topList →', top.length);
    const pool = all.concat(top.filter(t => !all.some(a => a.id === t.id)));
    if (!pool.length) return null;
    const rails = [];
    if (top.length) rails.push({ id: 'top', name: 'Top 10 on GO', content: top.slice(0, 10) });
    // One rail per main genre, then everything.
    const byGenre = {};
    pool.forEach(a => ((a.genres || [])[0] ? [a.genres[0].name] : []).forEach(g => (byGenre[g] = byGenre[g] || []).push(a)));
    Object.entries(byGenre).sort((a, b) => b[1].length - a[1].length).slice(0, 6)
      .forEach(([g, list]) => rails.push({ id: 'genre-' + g, name: g, content: list }));
    rails.push({ id: 'all', name: 'All titles', content: pool });
    return { categories: rails };
  };

  /* shared/grid has no offset: it pages by limit (max 255) + a channel locator. One call covers the demo. */
  GO.grid = async function () {
    const start = new Date(Date.now() - 3600e3);
    start.setMinutes(start.getMinutes() < 30 ? 0 : 30, 0, 0);
    const hours = this.cfg.epgHours || 12;
    const limit = Math.min(255, this.cfg.maxChannels || 60);
    const j = await this.shared('/shared/grid', { startDateTime: start.toISOString(), duration: hours, limit, isPlayable: true });
    return (j && j.channels) || [];
  };

  /* ---------- GO → catalog.json schema ---------- */
  const https = u => u ? String(u).replace(/^http:\/\//i, 'https://') : u;
  const hash = s => Array.from(String(s)).reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
  const ARTS = [['#1d2b64', '#f8cdda'], ['#0f2027', '#2c5364'], ['#42275a', '#734b6d'], ['#134e5e', '#71b280'], ['#3a1c71', '#ffaf7b'], ['#232526', '#414345'], ['#16222a', '#3a6073'], ['#614385', '#516395']];
  const COLORS = ['#2f6fed', '#d7263d', '#20a35a', '#b08d57', '#f5a623', '#7b3fe4', '#e4572e', '#1b998b', '#c2185b', '#455a64'];
  const MOODS = {
    action: ['edge', 'epic'], adventure: ['epic'], thriller: ['edge'], crime: ['edge'], horror: ['edge'], war: ['epic', 'edge'],
    comedy: ['funny', 'feel-good'], family: ['kids', 'feel-good'], animation: ['kids', 'feel-good'], kids: ['kids'], children: ['kids'],
    drama: ['emotional'], romance: ['emotional', 'feel-good'], music: ['feel-good'], musical: ['feel-good'],
    'science fiction': ['mind-bending', 'epic'], 'sci-fi': ['mind-bending', 'epic'], fantasy: ['epic', 'mind-bending'],
    mystery: ['mind-bending', 'edge'], documentary: ['mind-bending'], history: ['mind-bending'], sport: ['edge'], sports: ['edge']
  };

  function pickImg(media, want) {
    const m = (media || []).filter(x => x && x.url && (!x.mimeType || /^image\//.test(x.mimeType)));
    const W = x => +x.width || 0, H = x => +x.height || 0;
    const land = m.filter(x => W(x) > H(x) && x.type !== 'logo_top'), port = m.filter(x => H(x) > W(x));
    const near = (list, w) => list.slice().sort((a, b) => Math.abs(W(a) - w) - Math.abs(W(b) - w))[0];
    let r;
    if (want === 'back') r = m.find(x => x.type === 'background') || near(land, 1920);
    else if (want === 'port') r = near(port, 480);
    else r = near(land.filter(x => x.type !== 'background'), 1280) || near(land, 1280) || m.find(x => !W(x));
    if (!r) return null;
    const w = want === 'port' ? 480 : 1280, h = want === 'port' ? 720 : 720;
    return https(r.templatedUrl ? r.templatedUrl.replace('{width}', w).replace('{height}', h) : r.url);
  }
  function rating(p) {
    if (!p) return 'NR';
    const n = /(\d+)/.exec(p.name || '');
    if (n) return n[1] + '+';
    return p.value ? p.value + '+' : 'ALL';
  }
  // Channel genres from GO mix themes (Entertainment, Sports…) with technical tags (HDTV, Digital, UK-channels…): keep the themes.
  const TECH = /^(digital|hdtv|sdtv|uhd|4k|hd|sd|premium|free|radio|uk-channels|.*-channels)$/i;
  function channelGenres(c) {
    return (c.genres || []).map(g => typeof g === 'string' ? g : g && g.name).filter(g => g && !TECH.test(g.trim()));
  }
  function shortName(name) {
    const w = String(name).replace(/\(.*?\)/g, '').replace(/\bHD\b/gi, '').trim().split(/\s+/).filter(Boolean);
    const s = w.length > 1 ? w.map(x => /^\d+$/.test(x) ? x : x[0]).join('') : (w[0] || '?');
    return s.slice(0, 4).toUpperCase();
  }

  function adapt(cats, bulk, chRes, grid, base) {
    const names = {};
    ((cats && cats.categories) || []).forEach(c => { names[c.id] = c; });
    const rails = ((bulk && bulk.categories) || []).map(c => {
      const meta = names[c.id] || {};
      const items = (c.content || []).filter(a => a && a.id && (!a.contentType || a.contentType === 'standalone') && a.isPlayable !== false);
      const title = meta.name || c.name || c.id;
      const swim = (meta.contentDisplayInfo || {}).swimlaneConfigName || '';
      const layout = /top\s*10/i.test(title) ? 'ranked' : /2_3/.test(swim) ? 'poster' : null;
      return { id: c.id, title: title.trim(), items, layout, swim };
    }).filter(r => r.items.length);

    // De-duplicate rails with the same title (e.g. two "Top 10 Movies").
    const seenTitle = new Set();
    const uniq = rails.filter(r => { const k = r.title.toLowerCase(); if (seenTitle.has(k)) return false; seenTitle.add(k); return true; });

    const find = re => uniq.find(r => re.test(r.title) || re.test(r.id));
    const featuredR = uniq.find(r => /hero/.test(r.swim)) || uniq[0];
    const topR = uniq.find(r => r.layout === 'ranked');
    const newR = find(/recent|new|exclusive/i);
    const sets = {
      featured: new Set(featuredR ? featuredR.items.map(a => a.id) : []),
      top: new Set(topR ? topR.items.map(a => a.id) : []),
      new: new Set(newR ? newR.items.map(a => a.id) : [])
    };
    const year = new Date().getFullYear();

    const vod = [], byId = {};
    uniq.forEach(r => r.items.forEach(a => {
      if (byId[a.id]) return;
      const genres = (a.genres || []).map(g => g.name).filter(Boolean);
      let mins = +a.duration || 0;
      if (mins > 300) mins = Math.max(1, Math.round(mins / 60)); // movies come in minutes, clips in seconds
      const moods = new Set();
      genres.forEach(g => (MOODS[g.toLowerCase()] || []).forEach(m => moods.add(m)));
      if (mins && mins <= 15) moods.add('quick');
      if (!moods.size) moods.add('feel-good');
      const h = hash(a.id);
      const v = {
        id: a.id, title: a.title, year: a.productionYear || '', genres: genres.length ? genres : ['Other'],
        rating: rating(a.parentalRating), runtime: mins, synopsis: a.synopsis || '',
        image: pickImg(a.media, 'land'), poster: pickImg(a.media, 'port'), backdrop: pickImg(a.media, 'back'),
        art: ARTS[h % ARTS.length], price: 0, moods: Array.from(moods), match: 72 + h % 27,
        isNew: sets.new.has(a.id) || (a.productionYear >= year - 1), trending: sets.top.has(a.id), featured: sets.featured.has(a.id),
        go: { kind: 'vod', instanceId: a.id }
      };
      byId[a.id] = v; vod.push(v);
    }));

    const collections = uniq.map(r => ({ id: 'go:' + r.id, title: r.title, layout: r.layout || undefined, items: r.items.map(a => a.id) }));
    const alias = (id, title, ids, layout) => { if (ids.length) collections.push({ id, title, items: ids, layout }); };
    alias('featured', featuredR ? featuredR.title : 'Featured', featuredR ? featuredR.items.map(a => a.id) : vod.slice(0, 8).map(v => v.id));
    alias('trending', topR ? topR.title : 'Trending', topR ? topR.items.map(a => a.id) : vod.slice(0, 10).map(v => v.id));
    alias('new', newR ? newR.title : 'New', newR ? newR.items.map(a => a.id) : vod.filter(v => v.isNew).map(v => v.id));
    alias('top10', topR ? topR.title : 'Top 10', (topR ? topR.items : []).slice(0, 10).map(a => a.id), 'ranked');
    alias('family', 'Family', vod.filter(v => v.moods.includes('kids')).map(v => v.id));

    // Channels + EPG
    const events = {};
    (grid || []).forEach(g => {
      events[g.id] = (g.schedule || []).map(e => {
        const start = Date.parse(e.startDateTime);
        return { title: e.title || 'No information', start, end: start + (+e.duration || 1800) * 1000,
          genre: ((e.genres || [])[0] || {}).name || '', desc: e.synopsis || '', image: pickImg(e.media, 'land') };
      }).filter(e => isFinite(e.start)).sort((a, b) => a.start - b.start);
    });
    const now = Date.now();
    const channels = ((chRes && chRes.channels) || []).filter(c => c.isPlayable !== false).slice(0, GO.cfg.maxChannels || 60).map((c, i) => {
      const h = hash(c.id), ev = events[c.id] || [];
      const cur = ev.find(e => e.start <= now && e.end > now);
      return {
        id: 'ch:' + c.id, number: c.logicalChannelNumber || i + 1, name: c.name, short: shortName(c.name),
        color: COLORS[h % COLORS.length], art: ARTS[h % ARTS.length],
        image: (cur && cur.image) || pickImg(c.media, 'land'), logo: pickImg(c.media, 'land'),
        genres: channelGenres(c), trueLive: true, events: ev, go: { kind: 'live', channelId: c.id }
      };
    });

    // Home rail order for the 2020s app: continue watching, first rails, live, the rest.
    const railIds = uniq.map(r => 'go:' + r.id);
    const homeOrder = ['continue'].concat(railIds.slice(0, 2), ['live'], railIds.slice(2));

    return {
      source: 'go',
      provider: { name: GO.cfg.label || 'Synamedia GO', currency: (base.provider && base.provider.currency) || '€' },
      vod, collections, channels, home: homeOrder,
      moods: base.moods || []
    };
  }

  /* ---------- Playback ---------- */
  GO.widevineCert = async function () {
    if (this._cert !== undefined) return this._cert;
    this._cert = null;
    if (!this.mdrmConfigUrl) return null;
    try {
      const j = await (await fetch(this.px(this.mdrmConfigUrl))).json();
      this._cert = this.px((j.widevine && j.widevine.certificate_uri) || null);
    } catch (e) { console.warn('[GO] mDRM config', e); }
    return this._cert;
  };

  GO.playback = async function (item) {
    const g = item.go || {};
    const q = g.kind === 'live' ? 'channelId=' + encodeURIComponent(g.channelId) : 'instanceId=' + encodeURIComponent(g.instanceId);
    let s;
    try { s = await this.api('/devices/me/playsessions?' + q, { method: 'POST' }); }
    catch (e) { throw new GoError(e.id === 'NOT_ENTITLED' || e.status === 403 ? 'GO refused playback: ' + e.message : e.message, { cause: e }); }
    const L = s._links || {};
    const abs = h => !h ? h : /^https?:/.test(h) ? h : apiBase() + (h[0] === '/' ? h : '/' + h);
    const cert = s.drmType ? await this.widevineCert() : null;
    let ka = 0;
    if (L.keepAlive && L.keepAlive.href && s.keepAliveRate) {
      ka = setInterval(() => {
        this.api(abs(L.keepAlive.href), { method: 'POST' }).catch(e => console.warn('[GO] keepAlive', e.message));
      }, Math.max(30, s.keepAliveRate * 0.9) * 1000);
    }
    let released = false;
    return {
      id: s.id,
      url: https(L.playUrl && L.playUrl.href),
      drm: s.drmType ? { system: 'com.widevine.alpha', server: this.px(abs(L.laUrl && L.laUrl.href)), token: s.drmProperties && s.drmProperties.blob, cert } : null,
      release: pos => {
        if (released) return; released = true;
        clearInterval(ka);
        this.api('/devices/me/playsessions/' + encodeURIComponent(s.id) + '?playPosition=' + Math.max(0, pos | 0), { method: 'DELETE' }).catch(() => {});
      }
    };
  };

  /* Tears down a play session by id: one left behind when Senza restarted the app (UI release). */
  GO.releaseSession = function (id, pos) {
    if (!id) return Promise.resolve();
    return this.api('/devices/me/playsessions/' + encodeURIComponent(id) + '?playPosition=' + Math.max(0, pos | 0), { method: 'DELETE' }).catch(() => {});
  };
})();
