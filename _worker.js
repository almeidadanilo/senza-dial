/*
 * Cloudflare Pages "advanced mode" worker.
 *   /goapi/<host>/<path>  → https://<host>/<path>   (same-origin proxy for Synamedia GO; avoids CORS)
 *   everything else       → the static site, unchanged.
 * Used only when config/go.json has "proxy": true. Only hosts matching ALLOWED are forwarded,
 * so this is not an open proxy.
 */
const PREFIX = '/goapi/';
const ALLOWED = [/\.go\.synamedia\.com$/i, /^(auth\.)?client-identity\.synamedia\.com$/i];   // GO APIs + sign-in

// Hop-by-hop or browser-only request headers that must not reach GO.
const DROP_REQ = ['host', 'origin', 'referer', 'cookie', 'cf-connecting-ip', 'cf-ipcountry', 'cf-ray', 'cf-visitor',
  'x-forwarded-for', 'x-forwarded-proto', 'x-real-ip', 'sec-fetch-site', 'sec-fetch-mode', 'sec-fetch-dest'];

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith(PREFIX)) {
      const res = await env.ASSETS.fetch(request);
      if (!url.pathname.startsWith('/config/')) return res;
      const r = new Response(res.body, res);           // mirror _headers: config is re-checked on every load
      r.headers.set('Cache-Control', 'no-cache');
      return r;
    }

    const rest = url.pathname.slice(PREFIX.length);
    const slash = rest.indexOf('/');
    const host = slash < 0 ? rest : rest.slice(0, slash);
    if (!ALLOWED.some(re => re.test(host))) return new Response('Host not allowed', { status: 403 });
    const target = 'https://' + host + (slash < 0 ? '/' : rest.slice(slash)) + url.search;

    const headers = new Headers(request.headers);
    DROP_REQ.forEach(h => headers.delete(h));
    // GO's own cookies were stored by the browser under /goapi/<host>/ (see below): send them back.
    const jar = (request.headers.get('cookie') || '').split(/;\s*/).filter(c => c.startsWith('go_' + host.split('.')[0] + '__'));
    if (jar.length) headers.set('cookie', jar.map(c => c.replace(/^go_[^_]+__/, '')).join('; '));

    const init = { method: request.method, headers, redirect: 'manual' };
    if (!['GET', 'HEAD'].includes(request.method)) init.body = await request.arrayBuffer();

    let res;
    try { res = await fetch(target, init); }
    catch (e) { return new Response('Upstream error: ' + e.message, { status: 502 }); }

    const out = new Headers(res.headers);
    [...out.keys()].filter(k => k.startsWith('access-control-')).forEach(k => out.delete(k));
    // Re-scope GO cookies to this site: prefix the name, drop Domain, path /goapi/.
    out.delete('set-cookie');
    const cookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
    cookies.forEach(c => {
      const [pair, ...attrs] = c.split(';');
      const kept = attrs.map(a => a.trim()).filter(a => a && !/^(domain|path)=/i.test(a));
      out.append('set-cookie', ['go_' + host.split('.')[0] + '__' + pair.trim(), 'Path=' + PREFIX, ...kept].join('; '));
    });
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers: out });
  }
};
