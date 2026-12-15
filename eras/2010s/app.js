/* 2010s — "Smart TV" (c. 2014): flat tiles, top tab bar, channel list, poster grid. */
(function () {
  'use strict';
  const $ = s => document.querySelector(s);
  const esc = Core.esc;
  let cat, section = 'home', genre = 'All';

  const TABS = [['home', 'Home'], ['live', 'Live TV'], ['movies', 'Movies'], ['apps', 'Apps']];
  const APPS = [
    ['Weather', '#f39c12', '☀'], ['News', '#c0392b', '✉'], ['Music', '#8e44ad', '♫'], ['Photos', '#16a085', '▣'],
    ['Games', '#27ae60', '♠'], ['Browser', '#2980b9', '◍'], ['Social', '#3b5998', '☺'], ['Store', '#d35400', '⬇']
  ];

  /* ---------------- Tabs ---------------- */
  function buildTabs() {
    $('#tabs').innerHTML = TABS.map(([id, l]) => `<div class="tab" data-focus data-tab="${id}">${l}</div>`).join('');
  }
  function go(id, focusContent) {
    section = id;
    document.querySelectorAll('.tab').forEach(t => t.classList.toggle('on', t.dataset.tab === id));
    document.querySelectorAll('.section').forEach(s => s.classList.toggle('hidden', s.id !== 's-' + id));
    ({ home: renderHome, live: renderLive, movies: renderMovies, apps: renderApps })[id]();
    if (focusContent) focusFirst();
  }
  function focusFirst() {
    const sec = $('#s-' + section);
    Core.focus.restore(sec);
  }

  /* ---------------- Home (metro hub) ---------------- */
  function renderHome() {
    const ch = cat.byId[Core.store.get('lastChannel', '')] || cat.channels[0];
    const nn = Core.nowNext(ch);
    // Featured tiles: the "featured" collection, topped up from the library; placeholders when there is no VOD (e.g. GO with no catalog).
    const feat = cat.collection('featured').concat(cat.vod).filter((v, i, a) => v && a.indexOf(v) === i);
    const featTile = (v, cls) => v
      ? `<div class="tile ${cls}" data-focus data-act="vod" data-id="${v.id}">
          ${Core.art(v, 'bg', { noTitle: true })}<div class="cap"><small>FEATURED</small><b>${esc(v.title)}</b></div></div>`
      : `<div class="tile ${cls}" data-focus data-act="tab" data-tab="movies" style="background:#34495e"><span class="ico">▶</span><b>No movies available</b></div>`;
    const rec = cat.collection('trending').concat(cat.collection('new')).filter((v, i, a) => a.indexOf(v) === i);
    $('#s-home').innerHTML = `
      <div class="hub">
        <div class="tile t-live" data-focus data-act="channel" data-id="${ch.id}">
          ${Core.art(ch, 'bg', { noTitle: true })}
          <div class="cap"><small>LIVE · ${ch.number} ${esc(ch.name)}</small><b>${esc(nn.now ? nn.now.title : '')}</b>
          <div class="pbar"><i style="width:${Core.progressOf(nn.now) * 100}%"></i></div></div>
        </div>
        <div class="tile t-guide" data-focus data-act="tab" data-tab="live" style="background:#00a8e0"><span class="ico">▤</span><b>TV Guide</b></div>
        <div class="tile t-movies" data-focus data-act="tab" data-tab="movies" style="background:#8e44ad"><span class="ico">▶</span><b>Movies</b></div>
        ${featTile(feat[0], 't-feat')}
        ${featTile(feat[1], 't-feat2')}
        <div class="tile t-apps" data-focus data-act="tab" data-tab="apps" style="background:#27ae60"><span class="ico">▦</span><b>Apps</b></div>
      </div>
      ${rec.length ? `<h2 class="rowtitle">Recommended for you</h2>
      <div class="row-vp"><div class="row" data-scroll="x" data-pad="0" data-memory>
        ${rec.map(v => `<div class="poster" data-focus data-act="vod" data-id="${v.id}">${Core.art(v, 'p')}<div class="ptitle">${esc(v.title)}</div></div>`).join('')}
      </div></div>` : ''}`;
  }

  /* ---------------- Live TV ---------------- */
  function renderLive() {
    if (!$('#chlist').children.length) {
      $('#chlist').innerHTML = cat.channels.map(ch => {
        const nn = Core.nowNext(ch);
        return `<div class="ch" data-focus data-act="channel" data-id="${ch.id}">
          <span class="num">${ch.number}</span><span class="logo-sq" style="background:${ch.color}">${esc(ch.short)}</span>
          <span class="nm"><b>${esc(ch.name)}</b><small>${esc(nn.now ? nn.now.title : '')}</small></span></div>`;
      }).join('');
    }
    preview(cat.channels[0]);
  }
  function preview(ch) {
    const nn = Core.nowNext(ch), t = x => Core.fmtTime(x);
    const later = Core.schedule(ch, Date.now(), Date.now() + 5 * 3600000).slice(1, 5);
    $('#chpreview').innerHTML = `
      ${Core.art(ch, 'shot', { noTitle: true })}
      <div class="pv">
        <div class="pv-ch"><span style="background:${ch.color}">${ch.number}</span> ${esc(ch.name)}</div>
        <h1>${esc(nn.now.title)}</h1>
        <div class="pv-meta">${t(nn.now.start)} – ${t(nn.now.end)} · ${esc(nn.now.genre || '')}</div>
        <div class="pbar big"><i style="width:${Core.progressOf(nn.now) * 100}%"></i></div>
        <p>${esc(nn.now.desc || '')}</p>
        <ul class="later">${later.map(p => `<li><span>${t(p.start)}</span>${esc(p.title)}</li>`).join('')}</ul>
      </div>`;
  }

  /* ---------------- Movies ---------------- */
  function renderMovies() {
    const genres = ['All'].concat(cat.genres);
    if (!$('#genres').children.length)
      $('#genres').innerHTML = genres.map(g => `<div class="chip" data-focus data-genre="${esc(g)}">${esc(g)}</div>`).join('');
    fillGrid();
  }
  function fillGrid() {
    document.querySelectorAll('.chip').forEach(c => c.classList.toggle('on', c.dataset.genre === genre));
    const items = genre === 'All' ? cat.vod : cat.vod.filter(v => v.genres.includes(genre));
    $('#grid').innerHTML = items.map(v =>
      `<div class="poster" data-focus data-act="vod" data-id="${v.id}">${Core.art(v, 'p')}<div class="ptitle">${esc(v.title)}</div></div>`).join('');
    Core.resetTrack($('#grid'));
  }

  /* ---------------- Apps (decorative) ---------------- */
  function renderApps() {
    $('#s-apps').innerHTML = `<div class="apps">${APPS.map(([n, c, i]) =>
      `<div class="app" data-focus data-act="app" style="background:${c}"><span>${i}</span><b>${n}</b></div>`).join('')}</div>`;
  }

  /* ---------------- Detail overlay ---------------- */
  let detailReturn = null;
  function openDetail(v) {
    detailReturn = Core.focus.current;
    const fav = Core.myList.has(v.id);
    $('#detail').innerHTML = `
      ${Core.art(v, 'dbg', { noTitle: true, backdrop: true })}
      <div class="dshade"></div>
      <div class="dbody">
        ${Core.art(v, 'dposter')}
        <div class="dinfo">
          <h1>${esc(v.title)}</h1>
          <div class="dmeta"><span>${v.year}</span><span>${esc(v.rating)}</span><span>${Core.fmtDuration(v.runtime)}</span><span>${esc(v.genres.join(', '))}</span></div>
          <p>${esc(v.synopsis)}</p>
          <div class="dbtns">
            <div class="dbtn" data-focus data-act="play" data-id="${v.id}">▶ Play</div>
            <div class="dbtn" data-focus data-act="fav" data-id="${v.id}">${fav ? '♥ In Favourites' : '♡ Add to Favourites'}</div>
          </div>
        </div>
      </div>`;
    $('#detail').classList.remove('hidden');
    Core.focus.scope = $('#detail');
    Core.focus.first();
  }
  function closeDetail() {
    $('#detail').classList.add('hidden');
    Core.focus.scope = null;
    if (detailReturn) Core.focus.set(detailReturn);
  }

  function playChannel(ch) {
    Core.store.set('lastChannel', ch.id);
    Core.play(Core.channelItem(ch), { playlist: cat.channels.map(Core.channelItem), onZap: it => Core.store.set('lastChannel', it.id) });
  }

  /* ---------------- Events ---------------- */
  Core.focus.onChange = el => {
    if (el.dataset.tab && el.classList.contains('tab') && el.dataset.tab !== section) go(el.dataset.tab);
    if (el.closest('#chlist')) preview(cat.byId[el.dataset.id]);
    if (el.classList.contains('chip') && el.dataset.genre !== genre) { genre = el.dataset.genre; fillGrid(); }
  };
  document.addEventListener('select', e => {
    const el = e.target, act = el.dataset.act;
    if (el.classList.contains('tab')) return focusFirst();
    if (el.classList.contains('chip')) { const f = $('#grid [data-focus]'); if (f) Core.focus.set(f); return; }
    if (act === 'tab') { go(el.dataset.tab, true); Core.focus.set(document.querySelector(`.tab[data-tab="${el.dataset.tab}"]`), { noScroll: true }); focusFirst(); }
    else if (act === 'channel') playChannel(cat.byId[el.dataset.id]);
    else if (act === 'vod') openDetail(cat.byId[el.dataset.id]);
    else if (act === 'play') Core.play(Core.vodItem(cat.byId[el.dataset.id]));
    else if (act === 'fav') { const on = Core.myList.toggle(el.dataset.id); el.textContent = on ? '♥ In Favourites' : '♡ Add to Favourites'; }
    else if (act === 'app') { el.classList.add('shake'); setTimeout(() => el.classList.remove('shake'), 500); }
  });

  Core.onKey = function (name) {
    if (!$('#detail').classList.contains('hidden')) {
      if (name === 'back') { closeDetail(); return true; }
      return false;
    }
    if (name === 'back') {
      if (!Core.focus.current.classList.contains('tab')) { Core.focus.set($(`.tab[data-tab="${section}"]`)); return true; }
      if (section !== 'home') { go('home'); Core.focus.set($('.tab[data-tab="home"]')); return true; }
      return false; // exits to the dial
    }
    if (name === 'down' && Core.focus.current.classList.contains('tab')) { focusFirst(); return true; }
    return false;
  };

  Core.boot(c => {
    cat = c;
    Core.startClock($('#clock'), d => Core.fmtTime(d));
    buildTabs();
    go('home');
    Core.focus.set($('.tab[data-tab="home"]'));
    focusFirst();
  });
})();
