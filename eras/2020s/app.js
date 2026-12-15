/* 2020s — "Streaming" (c. 2021): nav rail, dynamic billboard, rails of cards, search, continue watching. */
(function () {
  'use strict';
  const $ = s => document.querySelector(s);
  const esc = Core.esc;
  let cat, page = 'home';

  /* ---------------- Card + row markup ---------------- */
  function card(item, opts) {
    opts = opts || {};
    if (item.type === 'channel') {
      const nn = Core.nowNext(item);
      return `<div class="card" data-focus data-id="${item.id}">
        ${Core.art(item, 'c-art', { noTitle: true, inner: `<span class="live-tag">LIVE</span><span class="c-ch">${item.number} · ${esc(item.name)}</span>` })}
        <div class="c-label">${esc(nn.now ? nn.now.title : '')}</div>
        <div class="c-prog"><i style="width:${Core.progressOf(nn.now) * 100}%"></i></div></div>`;
    }
    const pr = Core.getProgress(item.id);
    const pct = pr && opts.progress ? Math.min(100, pr.t / pr.d * 100) : 0;
    return `<div class="card" data-focus data-id="${item.id}">
      ${Core.art(item, 'c-art', { backdrop: true, inner: item.isNew ? '<span class="new-tag">NEW</span>' : '' })}
      <div class="c-label">${esc(item.title)}</div>
      ${pct ? `<div class="c-prog"><i style="width:${pct}%"></i></div>` : ''}</div>`;
  }
  // Vertical (2:3) poster card. `rank` adds the big outlined Top-10 numeral beside the cover.
  function posterCard(item, rank) {
    const cover = Core.art(item, 'c-art v-art', { poster: true, inner: item.isNew && !rank ? '<span class="new-tag">NEW</span>' : '' });
    if (rank) return `<div class="card rank-card" data-focus data-id="${item.id}"><span class="rank-num${rank > 9 ? ' two' : ''}">${rank}</span>${cover}</div>`;
    return `<div class="card v-card" data-focus data-id="${item.id}">${cover}</div>`;
  }
  function row(title, items, opts) {
    if (!items.length) return '';
    opts = opts || {};
    const cls = opts.layout === 'ranked' ? ' row-ranked' : opts.layout === 'poster' ? ' row-poster' : '';
    const cards = items.map((i, n) =>
      opts.layout === 'ranked' ? posterCard(i, n + 1) : opts.layout === 'poster' ? posterCard(i) : card(i, opts)).join('');
    return `<section class="row${cls}" data-memory><h2>${opts.layout === 'ranked' ? '<span class="top-badge">TOP<b>10</b></span>' : ''}${esc(title)}</h2>
      <div class="track-vp"><div class="track" data-scroll="x" data-align="start" data-pad="0">${cards}</div></div></section>`;
  }
  // A collection from catalog.json, rendered with its own title and layout ("poster" | "ranked" | default 16:9).
  function collectionRow(id) {
    const c = (cat.collections || []).find(x => x.id === id);
    if (!c) return '';
    const items = cat.collection(id).slice(0, c.layout === 'ranked' ? 10 : undefined);
    return row(c.title, items, { layout: c.layout });
  }
  function rowsPage(html) {
    $('#page').innerHTML = `<div class="rows-vp"><div class="rows" data-scroll="y" data-align="start" data-pad="58">${html}</div></div>`;
  }

  /* ---------------- Pages ---------------- */
  const PAGES = {
    home() {
      // A live catalog (GO) lists its own rail order: 'continue', 'live' or a collection id.
      if (cat.home) {
        return rowsPage(cat.home.map(id =>
          id === 'continue' ? row('Continue Watching', Core.continueWatching(), { progress: true })
            : id === 'live' ? row('Live Now', cat.channels)
              : collectionRow(id)).join(''));
      }
      rowsPage(
        row('Continue Watching', Core.continueWatching(), { progress: true }) +
        row('Trending Now', cat.collection('trending')) +
        collectionRow('top10') +
        row('Live Now', cat.channels) +
        collectionRow('must-watch') +
        row('New Arrivals', cat.collection('new')) +
        row('Family Night', cat.collection('family')) +
        row('Open Movie Classics', cat.collection('open-movies')) +
        row('Motoring', cat.collection('motoring')) +
        row('Quick Shorts', cat.collection('shorts')));
    },
    movies() {
      rowsPage(cat.genres.map(g => row(g, cat.vod.filter(v => v.genres.includes(g)))).join(''));
    },
    mylist() {
      const items = Core.myList.all().map(id => cat.byId[id]).filter(Boolean);
      if (!items.length) {
        $('#page').innerHTML = `<div class="empty"><h2>Your list is empty</h2><p>Add titles with “+ My List” and they will show up here.</p></div>`;
        return;
      }
      $('#page').innerHTML = `<div class="grid-vp"><div class="grid" data-scroll="y" data-pad="40">${items.map(i => card(i)).join('')}</div></div>`;
    },
    live() {
      // One rail per channel theme (channel "genres"), after an "All Channels" rail. A channel may sit in several rails.
      const ORDER = ['Entertainment', 'Movies', 'Sports', 'News', 'Kids', 'Documentary', 'Music'];
      const byGenre = {};
      cat.channels.forEach(ch => (ch.genres || []).forEach(g => (byGenre[g] = byGenre[g] || []).push(ch)));
      const genres = Object.keys(byGenre).sort((a, b) => {
        const ia = ORDER.indexOf(a), ib = ORDER.indexOf(b);
        return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || byGenre[b].length - byGenre[a].length || a.localeCompare(b);
      });
      rowsPage(row('All Channels', cat.channels) + genres.map(g => row(g, byGenre[g])).join(''));
    },
    search() {
      const keys = 'abcdefghijklmnopqrstuvwxyz1234567890'.split('');
      $('#page').innerHTML = `
        <div class="search">
          <div class="kb-wrap">
            <div class="query" id="query"><span class="ph">Search titles, genres…</span></div>
            <div class="kb" data-memory>${keys.map(k => `<div class="key" data-focus data-key="${k}">${k}</div>`).join('')}
              <div class="key wide" data-focus data-key=" ">space</div><div class="key wide" data-focus data-key="del">⌫ delete</div></div>
          </div>
          <div class="results-vp"><h2 id="res-title">Popular searches</h2><div class="grid results" id="results" data-scroll="y" data-pad="40" data-memory></div></div>
        </div>`;
      query = '';
      runSearch();
    }
  };

  let query = '';
  function runSearch() {
    const q = query.trim().toLowerCase();
    $('#query').innerHTML = q ? esc(query) + '<span class="caret"></span>' : '<span class="ph">Search titles, genres…</span>';
    const items = q
      ? cat.vod.filter(v => (v.title + ' ' + v.genres.join(' ')).toLowerCase().includes(q))
        .concat(cat.channels.filter(c => c.name.toLowerCase().includes(q)))
      : cat.collection('trending');
    $('#res-title').textContent = q ? `${items.length} result${items.length === 1 ? '' : 's'} for “${query.trim()}”` : 'Popular searches';
    $('#results').innerHTML = items.map(i => card(i)).join('') || '<div class="none">No matches — try another word.</div>';
    Core.resetTrack($('#results'));
  }

  function go(p, focusContent) {
    page = p;
    document.querySelectorAll('.ri').forEach(r => r.classList.toggle('on', r.dataset.page === p));
    document.body.classList.toggle('no-bb', p === 'search' || (p === 'mylist' && !Core.myList.all().length));
    PAGES[p]();
    if (focusContent) { const f = $('#page [data-focus]'); f ? Core.focus.set(f) : Core.focus.set($(`.ri[data-page="${p}"]`)); }
    else if (!$('#page [data-focus]')) Core.focus.set($(`.ri[data-page="${p}"]`));
  }

  /* ---------------- Billboard ---------------- */
  let bbTimer = 0, bbId = null;
  function billboard(item) {
    if (!item || item.id === bbId) return;
    bbId = item.id;
    clearTimeout(bbTimer);
    bbTimer = setTimeout(() => {
      const img = Core.h(Core.art(item, 'bb-pic', { backdrop: true, noTitle: true }));
      const holder = $('#bb-img');
      holder.appendChild(img);
      while (holder.children.length > 2) holder.firstElementChild.remove();
      let meta, title, desc;
      if (item.type === 'channel') {
        const now = Core.nowNext(item).now;
        title = now ? now.title : item.name;
        meta = `<span class="live-pill">● LIVE</span><span>${item.number} ${esc(item.name)}</span>` +
          (now ? `<span>${Core.fmtTime(now.start)} – ${Core.fmtTime(now.end)}</span>` : '');
        desc = now ? now.desc : '';
      } else {
        title = item.title;
        meta = `<span class="match">${item.match || 80}% match</span><span>${item.year}</span><span class="rating">${esc(item.rating)}</span><span>${Core.fmtDuration(item.runtime)}</span><span>${esc(item.genres.join(' · '))}</span>`;
        desc = item.synopsis;
      }
      $('#bb-info').innerHTML = `<h1>${esc(title)}</h1><div class="bb-meta">${meta}</div><p>${esc(desc || '')}</p>`;
      $('#bb-info').classList.remove('in'); void $('#bb-info').offsetWidth; $('#bb-info').classList.add('in');
    }, 140);
  }

  /* ---------------- Detail ---------------- */
  let detailReturn = null;
  function openDetail(v) {
    detailReturn = Core.focus.current;
    const pr = Core.getProgress(v.id), resume = pr && pr.t > 5 && pr.t < pr.d - 10;
    const more = cat.vod.filter(x => x !== v && x.genres.some(g => v.genres.includes(g))).slice(0, 10);
    const d = $('#detail');
    d.innerHTML = `
      ${Core.art(v, 'd-bg', { backdrop: true, noTitle: true })}
      <div class="d-shade"></div>
      <div class="d-body">
        <h1>${esc(v.title)}</h1>
        <div class="bb-meta"><span class="match">${v.match || 80}% match</span><span>${v.year}</span><span class="rating">${esc(v.rating)}</span><span>${Core.fmtDuration(v.runtime)}</span></div>
        <p>${esc(v.synopsis)}</p>
        <div class="d-genres">${esc(v.genres.join(' · '))}</div>
        <div class="d-btns">
          <div class="btn primary" data-focus data-act="play">▶ ${resume ? 'Resume' : 'Play'}</div>
          ${resume ? '<div class="btn" data-focus data-act="restart">↺ Start over</div>' : ''}
          <div class="btn" data-focus data-act="list">${Core.myList.has(v.id) ? '✓ My List' : '+ My List'}</div>
        </div>
        ${resume ? `<div class="d-resume"><div class="c-prog"><i style="width:${pr.t / pr.d * 100}%"></i></div><span>${Math.ceil((pr.d - pr.t) / 60)} min left</span></div>` : ''}
      </div>
      ${more.length ? `<div class="d-more"><h2>More like this</h2><div class="track-vp"><div class="track" data-scroll="x" data-pad="0">${more.map(m => card(m)).join('')}</div></div></div>` : ''}`;
    d.dataset.id = v.id;
    d.classList.remove('hidden');
    Core.focus.scope = d;
    Core.focus.first();
  }
  function closeDetail() {
    $('#detail').classList.add('hidden');
    Core.focus.scope = null;
    if (detailReturn && detailReturn.isConnected) Core.focus.set(detailReturn);
    if (page === 'home') { // refresh continue-watching after playback
      const id = detailReturn && detailReturn.dataset.id;
      go('home');
      const again = id && $(`#page .card[data-id="${id}"]`);
      again ? Core.focus.set(again) : Core.focus.first($('#page'));
    }
  }

  function playChannel(ch) {
    Core.play(Core.channelItem(ch), { playlist: cat.channels.map(Core.channelItem) });
  }

  /* ---------------- Events ---------------- */
  Core.focus.onChange = el => {
    document.body.classList.toggle('rail-open', !!el.closest('#rail'));
    if (el.classList.contains('card') && !el.closest('#detail')) billboard(cat.byId[el.dataset.id]);
  };

  document.addEventListener('select', e => {
    const el = e.target;
    if (el.classList.contains('ri')) return go(el.dataset.page, true);
    if (el.classList.contains('key')) {
      const k = el.dataset.key;
      query = k === 'del' ? query.slice(0, -1) : (query + k).slice(0, 24);
      return runSearch();
    }
    if (el.classList.contains('card')) {
      const it = cat.byId[el.dataset.id];
      return it.type === 'channel' ? playChannel(it) : openDetail(it);
    }
    const act = el.dataset.act;
    if (act) {
      const v = cat.byId[$('#detail').dataset.id];
      if (act === 'play') Core.play(Core.vodItem(v));
      else if (act === 'restart') {
        const p = Core.store.get('progress', {}); delete p[v.id]; Core.store.set('progress', p);
        Core.play(Core.vodItem(v));
      }
      else if (act === 'list') el.textContent = Core.myList.toggle(v.id) ? '✓ My List' : '+ My List';
    }
  });

  Core.onKey = function (name) {
    const cur = Core.focus.current;
    if (!$('#detail').classList.contains('hidden')) {
      if (name === 'back') { closeDetail(); return true; }
      return false;
    }
    if (cur && cur.closest('#rail')) {
      if (name === 'right') { const f = $('#page [data-focus]'); if (f) Core.focus.restore($('#page'), f); return true; }
      if (name === 'back') return false; // rail + Back → exit to dial
      return false;
    }
    if (name === 'back') { Core.focus.set($(`.ri[data-page="${page}"]`)); return true; }
    // Up/down stay inside the page: the collapsed rail's hidden labels overlap the content edge
    // and would otherwise win the geometric search. The rail is reached with Left.
    if ((name === 'up' || name === 'down') && cur && cur.closest('#page')) {
      const prev = Core.focus.scope;
      Core.focus.scope = $('#page');
      try { Core.focus.move(name); } finally { Core.focus.scope = prev; }
      return true;
    }
    if (name === 'left' && !Core.focus.move('left')) { Core.focus.set($(`.ri[data-page="${page}"]`)); return true; }
    if (name === 'left') return true;
    return false;
  };

  Core.boot(c => {
    cat = c;
    go('home', true);
  });
})();
