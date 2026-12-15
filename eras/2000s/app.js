/* 2000s — "Digital Cable" (c. 2004): SD 4:3 menu, grid EPG, Now & Next, pay-per-view movies. */
(function () {
  'use strict';
  const $ = s => document.querySelector(s);
  const esc = Core.esc, t12 = t => Core.fmtTime(t, true);
  const CUR = '€';
  let cat, view = 'menu', curChannel = null;

  const MENU = [
    { id: 'guide', label: 'TV Guide', icon: '▦', info: 'Browse what is on across all channels for the next 12 hours.' },
    { id: 'nownext', label: 'Now & Next', icon: '▶', info: 'See what is showing right now and coming up next on every channel.' },
    { id: 'movies', label: 'Movies on Demand', icon: '★', info: 'Rent the latest blockbusters. Watch as many times as you like for 48 hours.' },
    { id: 'tv', label: 'Watch TV', icon: '◉', info: 'Return to full-screen television.' },
    { id: 'settings', label: 'Settings', icon: '⚙', info: 'Your preferences, registered devices and this set-top box.' },
    { id: 'help', label: 'Help', icon: '?', info: 'Call customer services on 0800 000 000 (demo).', disabled: true }
  ];

  /* ---------------- Views ---------------- */
  function show(v) {
    view = v;
    document.querySelectorAll('.view').forEach(el => el.classList.toggle('hidden', el.id !== 'v-' + v));
    $('#crumb').textContent = { menu: 'Main Menu', guide: 'TV Guide', nownext: 'Now & Next', movies: 'Movies on Demand', settings: 'Settings' }[v];
    ({ menu: enterMenu, guide: enterGuide, nownext: enterNowNext, movies: enterMovies, settings: enterSettings })[v]();
  }

  /* ---------------- Main menu ---------------- */
  function buildMenu() {
    $('#menu').innerHTML = MENU.map(m =>
      `<li data-focus data-id="${m.id}" ${m.disabled ? 'disabled' : ''}><i>${m.icon}</i>${esc(m.label)}${m.disabled ? '<small>N/A</small>' : ''}</li>`).join('');
    $('#menu').addEventListener('select', e => {
      const id = e.target.closest('li').dataset.id;
      if (id === 'tv') watch(curChannel);
      else show(id);
    });
  }
  function enterMenu() {
    Core.focus.scope = null;
    Core.focus.restore($('#menu'));
    renderTvWindow();
  }
  function renderTvWindow() {
    const ch = curChannel, nn = Core.nowNext(ch);
    $('#tvpic').innerHTML = Core.art(ch, 'pic', { noTitle: true });
    $('#tvbanner').innerHTML = `<b>${ch.number}</b> ${esc(ch.name)} <span>${esc(nn.now ? nn.now.title : '')}</span>`;
  }

  /* ---------------- Grid guide ---------------- */
  const SPAN = 120, ROW = 70; // minutes visible, row height
  let gStart = 0, ppm = 1, reminders = new Set(Core.store.get('reminders', []));
  function buildGuide() {
    const now = Date.now();
    gStart = Math.floor(now / 1800000) * 1800000;
    const gEnd = gStart + 12 * 3600000;
    ppm = $('.g-grid').clientWidth / SPAN;
    const track = $('#g-track');
    track.style.width = (12 * 60 * ppm) + 'px';
    track.innerHTML = cat.channels.map((ch, r) => {
      const progs = Core.schedule(ch, gStart, gEnd);
      return `<div class="g-row" style="top:${r * ROW}px">` + progs.map(p => {
        const s = Math.max(p.start, gStart), left = (s - gStart) / 60000 * ppm, w = (p.end - s) / 60000 * ppm;
        const live = p.start <= now && p.end > now;
        return `<div class="g-cell ${live ? 'live' : ''}" data-focus data-ch="${r}" data-start="${p.start}" style="left:${left}px;width:${w}px">
          <span>${s > p.start ? '◂ ' : ''}${esc(p.title)}</span>${reminders.has(p.id) ? '<i>⏰</i>' : ''}</div>`;
      }).join('') + '</div>';
    }).join('');
    track.style.height = (cat.channels.length * ROW) + 'px';
    $('#g-chans').innerHTML = cat.channels.map(ch =>
      `<div class="g-ch"><b>${ch.number}</b><span>${esc(ch.name)}</span></div>`).join('');
    let times = '';
    for (let t = gStart; t < gEnd; t += 1800000) times += `<div style="left:${(t - gStart) / 60000 * ppm}px;width:${30 * ppm}px">${t12(t)}</div>`;
    $('#g-times').innerHTML = times;
    $('#g-times').style.width = track.style.width;
    track._onScroll = (tx, ty) => {
      $('#g-times').style.transform = `translateX(${tx}px)`;
      $('#g-chans').style.transform = `translateY(${ty}px)`;
      $('#g-now').style.transform = `translateX(${tx}px)`;
      // Keep titles readable for programmes that started before the visible window.
      track.querySelectorAll('.g-cell').forEach(c => {
        const l = parseFloat(c.style.left), w = parseFloat(c.style.width), sp = c.firstElementChild;
        sp.style.marginLeft = l < -tx ? Math.min(-tx - l, Math.max(0, w - 140)) + 'px' : '';
      });
    };
    $('#g-now').style.left = ((now - gStart) / 60000 * ppm) + 'px';
    const d = new Date();
    $('#g-day').textContent = d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
  }
  function progFromCell(el) {
    const ch = cat.channels[+el.dataset.ch], start = +el.dataset.start;
    return Core.schedule(ch, start, start + 1).find(p => p.start === start);
  }
  function enterGuide() {
    buildGuide();
    const track = $('#g-track');
    Core.resetTrack(track); track._onScroll(0, 0);
    const r = cat.channels.indexOf(curChannel);
    const cell = track.querySelector(`.g-cell.live[data-ch="${r}"]`) || track.querySelector('.g-cell');
    Core.focus.set(cell);
  }
  function guideInfo(el) {
    const p = progFromCell(el);
    if (!p) return;
    const live = p.start <= Date.now() && p.end > Date.now();
    $('#g-info').innerHTML = `
      <div class="gi-title">${esc(p.title)} ${live ? '<em>ON NOW</em>' : ''}</div>
      <div class="gi-meta">${p.channel.number} ${esc(p.channel.name)} &nbsp;|&nbsp; ${t12(p.start)} - ${t12(p.end)} &nbsp;|&nbsp; ${esc(p.genre || '')}</div>
      <div class="gi-desc">${esc(p.desc || '')}</div>
      <div class="gi-act">${live ? 'Press OK to watch' : (reminders.has(p.id) ? 'Reminder set — press OK to cancel' : 'Press OK to set a reminder')}</div>`;
  }

  /* ---------------- Now & Next ---------------- */
  function enterNowNext() {
    $('#nn').innerHTML = cat.channels.map((ch, i) => {
      const { now, next } = Core.nowNext(ch);
      return `<div class="nn-row" data-focus data-i="${i}">
        <div class="nn-ch"><b>${ch.number}</b>${esc(ch.name)}</div>
        <div class="nn-now"><span>${esc(now ? now.title : '')}</span><div class="bar"><i style="width:${Core.progressOf(now) * 100}%"></i></div></div>
        <div class="nn-next"><small>${next ? t12(next.start) : ''}</small> ${esc(next ? next.title : '')}</div>
      </div>`;
    }).join('');
    Core.resetTrack($('#nn'));
    Core.focus.set($('#nn').children[Math.max(0, cat.channels.indexOf(curChannel))]);
  }

  /* ---------------- Movies ---------------- */
  let rentals = Core.store.get('rentals', {});
  const rented = id => rentals[id] && rentals[id] > Date.now();
  function categories() {
    const list = [
      { id: 'new', label: 'New Releases', items: cat.vod.filter(v => v.isNew) },
      { id: 'top', label: 'Top 10', items: cat.collection('trending') }
    ];
    if (cat.source === 'go') {
      // Live GO catalog: entitlement is handled by GO, so no pay-per-view split; use its biggest genres.
      const count = {};
      cat.vod.forEach(v => v.genres.forEach(g => { count[g] = (count[g] || 0) + 1; }));
      Object.keys(count).sort((a, b) => count[b] - count[a]).slice(0, 8).forEach(g =>
        list.push({ id: g, label: g, items: cat.vod.filter(v => v.genres.includes(g)) }));
      return list.filter(c => c.items.length);
    }
    ['Action', 'Animation', 'Comedy', 'Drama', 'Sci-Fi', 'Thriller', 'Family', 'Documentary', 'Motoring'].forEach(g => {
      const items = cat.vod.filter(v => v.genres.includes(g) && v.price > 0);
      if (items.length) list.push({ id: g, label: g, items });
    });
    list.push({ id: 'free', label: 'Free Shorts', items: cat.vod.filter(v => !v.price) });
    list.push({ id: 'mine', label: 'My Rentals', items: cat.vod.filter(v => rented(v.id)) });
    return list;
  }
  let cats = [], curCat = null;
  function enterMovies() {
    cats = categories();
    $('#cats').innerHTML = cats.map((c, i) => `<div class="li" data-focus data-i="${i}">${esc(c.label)}<small>${c.items.length}</small></div>`).join('');
    Core.resetTrack($('#cats'));
    if (!cats.length) {
      $('#titles').innerHTML = ''; $('#cat-title').textContent = 'Titles';
      $('#detail').innerHTML = `<div class="d-title">No movies available</div><div class="d-desc">${cat.source === 'go'
        ? 'Synamedia GO returned no on-demand titles for this device type.' : 'The library is empty.'}</div>`;
      return;
    }
    Core.focus.set($('#cats').children[0]);
  }
  function fillTitles(c) {
    if (curCat === c) return;
    curCat = c;
    $('#cat-title').textContent = c.label;
    $('#titles').innerHTML = c.items.length ? c.items.map(v =>
      `<div class="li" data-focus data-id="${v.id}">${esc(v.title)}<small>${rented(v.id) ? '✔' : v.price ? CUR + v.price.toFixed(2) : 'FREE'}</small></div>`).join('')
      : '<div class="empty">No titles in this category</div>';
    $('#titles')._last = null;
    Core.resetTrack($('#titles'));
    detail(c.items[0]);
  }
  function detail(v) {
    if (!v) { $('#detail').innerHTML = ''; return; }
    const r = rented(v.id), hrs = r ? Math.ceil((rentals[v.id] - Date.now()) / 3600000) : 0;
    $('#detail').innerHTML = `
      ${Core.art(v, 'poster')}
      <div class="d-title">${esc(v.title)}</div>
      <div class="d-meta">${v.year} &nbsp;|&nbsp; ${esc(v.rating)} &nbsp;|&nbsp; ${v.runtime} min</div>
      <div class="d-desc">${esc(v.synopsis)}</div>
      <div class="d-foot">
        <span class="d-price">${r ? `RENTED — ${hrs} hours left` : v.price ? `Rent for ${CUR}${v.price.toFixed(2)} · 48 hrs` : 'FREE TO WATCH'}</span>
        <span class="d-act">Press <b>OK</b> to ${r || !v.price ? 'watch' : 'rent'}</span>
      </div>`;
    Core.fitText($('#detail .d-desc'), $('#detail'));   // long GO synopses end in "…"
  }
  function chooseMovie(v) {
    if (rented(v.id) || !v.price) return Core.play(Core.vodItem(v));
    dialog(`<h4>Confirm Rental</h4>
      <p>Rent <b>${esc(v.title)}</b> for <b>${CUR}${v.price.toFixed(2)}</b>?<br><small>The charge will appear on your next bill. You can watch it for 48 hours.</small></p>
      <div class="btns"><div class="btn" data-focus data-act="rent">Rent</div><div class="btn" data-focus data-act="cancel">Cancel</div></div>`,
    act => {
      if (act !== 'rent') return;
      rentals[v.id] = Date.now() + 48 * 3600000;
      Core.store.set('rentals', rentals);
      toast('Rental confirmed. Enjoy your movie!');
      const el = $(`#titles [data-id="${v.id}"] small`); if (el) el.textContent = '✔';
      detail(v);
      setTimeout(() => Core.play(Core.vodItem(v)), 700);
    });
  }

  /* ---------------- Settings (read-only) ---------------- */
  let sets = [], curSet = null;
  function enterSettings() {
    sets = Core.settingsOf(cat);
    curSet = null;
    $('#sets').innerHTML = sets.map((s, i) => `<div class="li" data-focus data-i="${i}">${esc(s.title)}</div>`).join('');
    Core.resetTrack($('#sets'));
    Core.focus.set($('#sets').children[0]);
  }
  function fillSet(s) {
    if (curSet === s) return;
    curSet = s;
    $('#set-title').textContent = s.title;
    $('#set-intro').textContent = s.intro || '';
    $('#set-rows').innerHTML = (s.rows || []).map(r => {
      // Long values (ids) take the whole value column; their note moves next to the label.
      const long = String(r.value).length > 28;
      const label = esc(r.label) + (long && r.note ? ` <em>(${esc(r.note)})</em>` : '');
      return `<div class="set-row ${r.current ? 'current' : ''} ${long ? 'is-long' : ''}" data-focus><b>${label}</b><span${long ? ' class="long"' : ''}>${esc(r.value)}</span>${!long && r.note ? `<small>${esc(r.note)}</small>` : ''}</div>`;
    }).join('') || '<div class="empty">No information available</div>';
    $('#set-rows')._last = null;
    Core.resetTrack($('#set-rows'));
  }

  /* ---------------- Dialog / toast ---------------- */
  let dialogCb = null, dialogReturn = null;
  function dialog(html, cb) {
    const d = $('#dialog');
    d.innerHTML = `<div class="dlg">${html}</div>`;
    d.classList.remove('hidden');
    dialogCb = cb; dialogReturn = Core.focus.current;
    Core.focus.scope = d;
    Core.focus.first(d);
  }
  function closeDialog(act) {
    $('#dialog').classList.add('hidden');
    Core.focus.scope = null;
    if (dialogReturn) Core.focus.set(dialogReturn);
    const cb = dialogCb; dialogCb = null;
    if (cb) cb(act);
  }
  $('#dialog').addEventListener('select', e => closeDialog(e.target.dataset.act));
  let toastT = 0;
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg; t.classList.remove('hidden');
    clearTimeout(toastT); toastT = setTimeout(() => t.classList.add('hidden'), 2600);
  }

  /* ---------------- Watching ---------------- */
  function watch(ch) {
    curChannel = ch;
    Core.store.set('lastChannel', ch.id);
    Core.play(Core.channelItem(ch), {
      playlist: cat.channels.map(Core.channelItem),
      onZap: it => { curChannel = cat.byId[it.id]; Core.store.set('lastChannel', it.id); },
      onClose: () => { if (view === 'menu') renderTvWindow(); }
    });
  }

  /* ---------------- Keys / focus ---------------- */
  Core.focus.onChange = el => {
    if (view === 'menu' && el.closest('#menu')) {
      const m = MENU.find(x => x.id === el.dataset.id);
      $('#menuinfo').innerHTML = `<h4>${esc(m.label)}</h4><p>${esc(m.info)}</p>`;
    } else if (view === 'guide' && el.classList.contains('g-cell')) guideInfo(el);
    else if (view === 'movies') {
      if (el.closest('#cats')) fillTitles(cats[+el.dataset.i]);
      else if (el.closest('#titles')) detail(cat.byId[el.dataset.id]);
    } else if (view === 'settings' && el.closest('#sets')) fillSet(sets[+el.dataset.i]);
  };

  document.addEventListener('select', e => {
    const el = e.target;
    if (el.closest('#dialog') || el.closest('#menu')) return;
    if (el.classList.contains('g-cell')) {
      const p = progFromCell(el);
      if (p.start <= Date.now() && p.end > Date.now()) return watch(p.channel);
      reminders.has(p.id) ? reminders.delete(p.id) : reminders.add(p.id);
      Core.store.set('reminders', Array.from(reminders));
      const has = reminders.has(p.id);
      el.querySelector('i') ? (!has && el.querySelector('i').remove()) : (has && el.insertAdjacentHTML('beforeend', '<i>⏰</i>'));
      toast(has ? `Reminder set for ${p.title} at ${t12(p.start)}` : 'Reminder cancelled');
      guideInfo(el);
    } else if (el.classList.contains('nn-row')) watch(cat.channels[+el.dataset.i]);
    else if (el.closest('#cats')) { const first = $('#titles [data-focus]'); if (first) Core.focus.set(first); }
    else if (el.closest('#titles')) chooseMovie(cat.byId[el.dataset.id]);
    else if (el.closest('#sets')) { const first = $('#set-rows [data-focus]'); if (first) Core.focus.set(first); }
  });

  Core.onKey = function (name) {
    if (!$('#dialog').classList.contains('hidden')) {
      if (name === 'back') { closeDialog('cancel'); return true; }
      return false;
    }
    if (name === 'back' && view !== 'menu') { show('menu'); return true; }
    if (view === 'movies' && name === 'left' && Core.focus.current.closest('#titles')) {
      Core.focus.restore($('#cats')); return true;
    }
    if (view === 'movies' && name === 'right' && Core.focus.current.closest('#cats')) {
      const first = $('#titles [data-focus]'); if (first) Core.focus.restore($('#titles'), first); return true;
    }
    if (view === 'settings' && name === 'left' && Core.focus.current.closest('#set-rows')) {
      Core.focus.restore($('#sets')); return true;
    }
    if (view === 'settings' && name === 'right' && Core.focus.current.closest('#sets')) {
      const first = $('#set-rows [data-focus]'); if (first) Core.focus.set(first); return true;
    }
    return false;
  };

  /* ---------------- Boot ---------------- */
  Core.boot(c => {
    cat = c;
    curChannel = cat.byId[Core.store.get('lastChannel', '')] || cat.channels[0];
    Core.startClock($('#clock'), d => t12(d));
    Core.startClock($('#date'), d => d.toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short' }));
    buildMenu();
    show('menu');
  });
})();
