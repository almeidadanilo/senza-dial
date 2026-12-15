/* Modern — "AI-native" (2026): ambient glass, prompt + mood discovery, 3D carousel, live previews. */
(function () {
  'use strict';
  const $ = s => document.querySelector(s);
  const esc = Core.esc;
  const PREVIEW = new URLSearchParams(location.search).get('preview') !== '0';
  let cat, list = [], idx = 0, mood = null, promptLabel = '';

  const PROMPTS = [
    { text: 'Something tense, under two hours', moods: ['edge'], maxRuntime: 125 },
    { text: 'A feel-good film the whole family will love', moods: ['kids', 'feel-good'] },
    { text: 'Blow my mind', moods: ['mind-bending', 'epic'] },
    { text: 'Ten minutes before dinner', moods: ['quick'] },
    { text: 'Make me cry (in a good way)', moods: ['emotional'] }
  ];
  let promptI = 0;

  /* ---------------- Ambient ---------------- */
  let ambFlip = 0;
  function ambient(item) {
    const layers = document.querySelectorAll('.amb');
    const a = (item.art && item.art[0]) || '#2b2d6e', b = (item.art && item.art[1]) || '#ff6fb5';
    const img = item.backdrop || item.image;
    const next = layers[ambFlip ^= 1], prev = layers[ambFlip ^ 1];
    next.style.backgroundImage = (img ? `url('${img}'),` : '') + `linear-gradient(135deg, ${a}, ${b})`;
    next.classList.add('on'); prev.classList.remove('on');
    document.documentElement.style.setProperty('--glow-a', a);
    document.documentElement.style.setProperty('--glow-b', b);
  }

  /* ---------------- Discovery: prompt + moods ---------------- */
  function buildChips() {
    const chips = [{ id: null, label: 'For you', icon: '✦' }].concat(cat.moods);
    $('#chips').innerHTML = chips.map(m => `<div class="chip" data-focus data-mood="${m.id || ''}"><i>${m.icon}</i>${esc(m.label)}</div>`).join('');
    markChips();
  }
  function markChips() {
    document.querySelectorAll('.chip').forEach(c => c.classList.toggle('on', (c.dataset.mood || null) === mood));
  }
  function curate(opts) {
    opts = opts || {};
    const moods = opts.moods || (mood ? [mood] : null);
    let l = cat.vod.slice();
    if (moods) l = l.filter(v => (v.moods || []).some(m => moods.includes(m)));
    if (opts.maxRuntime) l = l.filter(v => v.runtime <= opts.maxRuntime);
    if (!l.length) l = cat.vod.slice();
    l.sort((a, b) => (b.match || 0) - (a.match || 0));
    list = l.slice(0, 14);
    idx = Math.min(1, list.length - 1);
    renderCarousel(true);
    const label = opts.label || (mood ? cat.moods.find(m => m.id === mood).label : 'Top picks for you');
    $('#curated').innerHTML = `<span>✦</span> ${esc(label)} <em>· ${list.length} picks</em>`;
  }
  function ask() {
    const p = PROMPTS[promptI++ % PROMPTS.length];
    const el = $('#ask');
    el.classList.add('thinking');
    $('#ask-text').innerHTML = `<b>“${esc(p.text)}”</b>`;
    $('#curated').innerHTML = '<span class="dots"><i></i><i></i><i></i></span> Finding the right picks…';
    setTimeout(() => {
      el.classList.remove('thinking');
      mood = null; markChips();
      curate({ moods: p.moods, maxRuntime: p.maxRuntime, label: `“${p.text}”` });
      setAskHint();
    }, 1100);
  }
  function setAskHint() {
    $('#ask-text').innerHTML = `Ask Senza… <span class="hint">“${esc(PROMPTS[promptI % PROMPTS.length].text)}”</span>`;
  }

  /* ---------------- Carousel ---------------- */
  function renderCarousel(rebuild) {
    const car = $('#carousel');
    if (rebuild) {
      car.innerHTML = list.map((v, i) => `<div class="cf" data-i="${i}">${Core.art(v, 'cf-art', { backdrop: true })}<div class="cf-shine"></div></div>`).join('');
    }
    const hadFocus = Core.focus.current && Core.focus.current.closest('#carousel');
    const n = list.length;
    car.querySelectorAll('.cf').forEach(el => {
      // Endless: offset wraps around the list, so the items "behind" the last one are the first ones.
      let o = ((+el.dataset.i - idx) % n + n) % n;
      if (o > Math.floor((n - 1) / 2)) o -= n;
      const a = Math.abs(o), s = Math.sign(o);
      // A card that wraps from one end to the other jumps instead of sliding across the stage.
      const wrapped = el._o !== undefined && Math.abs(o - el._o) > 1;
      el._o = o;
      if (wrapped) el.style.transition = 'none';
      const x = a === 0 ? 0 : s * (560 + (a - 1) * 300);
      const sc = a === 0 ? 1 : Math.max(.35, .62 - (a - 1) * .1);
      el.style.transform = `translateX(${x}px) translateZ(${-a * 120}px) rotateY(${-s * 32}deg) scale(${sc})`;
      el.style.opacity = a > 3 ? 0 : 1 - a * .22;
      el.style.zIndex = 20 - a;
      el.classList.toggle('center', a === 0);
      if (a === 0) el.setAttribute('data-focus', ''); else { el.removeAttribute('data-focus'); el.classList.remove('focused'); }
      if (wrapped) { void el.offsetWidth; el.style.transition = ''; }
    });
    const center = car.querySelector('.cf.center');
    if (!center) {
      // Nothing to curate (e.g. GO with no on-demand catalog): say so and keep focus somewhere usable.
      if (rebuild) car.innerHTML = '<div class="cf-empty">No on-demand titles available</div>';
      $('#info').innerHTML = '';
      if (!Core.focus.current || !Core.focus.current.isConnected || Core.focus.current.closest('#carousel')) Core.focus.first(document.body);
      return;
    }
    if (hadFocus || rebuild && (!Core.focus.current || !Core.focus.current.isConnected || Core.focus.current.closest('#carousel'))) Core.focus.set(center);
    showInfo(list[idx]);
  }
  function showInfo(v) {
    if (!v) return;
    ambient(v);
    $('#info').innerHTML = `
      <h2>${esc(v.title)}</h2>
      <div class="why"><span class="score">${v.match || 80}%</span><span>${esc(v.aiBlurb || v.synopsis)}</span></div>
      <div class="meta">${v.year} · ${esc(v.genres.join(' · '))} · ${Core.fmtDuration(v.runtime)} · ${esc(v.rating)}</div>`;
    $('#info').classList.remove('in'); void $('#info').offsetWidth; $('#info').classList.add('in');
    schedulePreview();
  }

  /* Live preview: muted clip fades in on the centre card after a short dwell. */
  let pvTimer = 0;
  function stopPreview() {
    clearTimeout(pvTimer);
    document.querySelectorAll('.cf video').forEach(v => { v.pause(); v.removeAttribute('src'); v.load(); v.remove(); });
  }
  function schedulePreview() {
    stopPreview();
    if (!PREVIEW) return;
    pvTimer = setTimeout(() => {
      const center = $('#carousel .cf.center'), v = list[idx];
      if (!center || !v || !v.preview || !$('#detail').classList.contains('hidden')) return;
      if (Core.shell && Core.shell.player.active) return;
      const vid = document.createElement('video');
      vid.muted = true; vid.loop = true; vid.playsInline = true; vid.className = 'pv';
      vid.addEventListener('loadedmetadata', () => { if (vid.duration > 90) vid.currentTime = Math.min(60, vid.duration * .2); });
      vid.addEventListener('playing', () => vid.classList.add('on'));
      vid.src = v.preview; // short progressive MP4 clip from catalog.json
      center.appendChild(vid);
      vid.play().catch(() => {});
    }, 1600);
  }

  /* ---------------- Live ribbon ---------------- */
  function renderLive() {
    const R = 38, CIRC = 2 * Math.PI * R;
    const cur = Core.focus.current, keep = cur && cur.closest('#live') ? cur.dataset.id : null;
    queueMicrotask(() => { if (keep) Core.focus.set($(`#live [data-id="${keep}"]`), { noScroll: true }); });
    $('#live').innerHTML = cat.channels.map(ch => {
      const nn = Core.nowNext(ch), p = Core.progressOf(nn.now), left = Math.max(1, Math.round((nn.now.end - Date.now()) / 60000));
      return `<div class="lp" data-focus data-id="${ch.id}">
        <div class="ring"><svg viewBox="0 0 88 88"><circle cx="44" cy="44" r="${R}" class="rb"/><circle cx="44" cy="44" r="${R}" class="rf" style="stroke-dasharray:${CIRC};stroke-dashoffset:${CIRC * (1 - p)}"/></svg>
          <span class="av" style="background:${ch.color}">${esc(ch.short)}</span></div>
        <div class="lt"><b>${esc(nn.now.title)}</b><small>${ch.number} · ${esc(ch.name)} · ${left} min left</small></div></div>`;
    }).join('');
  }

  /* ---------------- Detail with "ask about this" ---------------- */
  let detailReturn = null;
  function answers(v) {
    const kids = ['G', 'PG'].includes(v.rating);
    const similar = cat.vod.filter(x => x !== v && (x.moods || []).some(m => (v.moods || []).includes(m))).slice(0, 2).map(x => x.title);
    return {
      kids: kids ? `Yes — it's rated ${v.rating}. Nothing scary beyond mild peril; great for a family watch.` : `Probably not for younger kids: it's rated ${v.rating}. Better after bedtime.`,
      time: `It runs ${Core.fmtDuration(v.runtime)}. Start now and you'll finish around ${Core.fmtTime(Date.now() + v.runtime * 60000)}.`,
      vibe: `${v.aiBlurb || v.synopsis} If you like it, try ${similar.join(' or ') || 'something from Trending'} next.`
    };
  }
  function openDetail(v) {
    stopPreview();
    detailReturn = Core.focus.current;
    const d = $('#detail');
    d.dataset.id = v.id;
    d.innerHTML = `
      <div class="d-glass">
        ${Core.art(v, 'd-art', { backdrop: true })}
        <div class="d-body">
          <div class="d-score"><span>${v.match || 80}%</span> match for you</div>
          <h1>${esc(v.title)}</h1>
          <div class="meta">${v.year} · ${esc(v.genres.join(' · '))} · ${Core.fmtDuration(v.runtime)} · ${esc(v.rating)}</div>
          <p>${esc(v.synopsis)}</p>
          <div class="d-btns">
            <div class="gbtn primary" data-focus data-act="play">▶ Play</div>
            <div class="gbtn" data-focus data-act="list">${Core.myList.has(v.id) ? '✓ Saved' : '+ Save'}</div>
          </div>
          <div class="d-ask">
            <div class="d-ask-l">✦ Ask about this title</div>
            <div class="qs">
              <div class="q" data-focus data-q="kids">Is it OK for kids?</div>
              <div class="q" data-focus data-q="time">How long is it?</div>
              <div class="q" data-focus data-q="vibe">What's the vibe?</div>
            </div>
            <div class="bubble hidden" id="bubble"></div>
          </div>
        </div>
      </div>`;
    d.classList.remove('hidden');
    requestAnimationFrame(() => d.classList.add('open'));
    Core.focus.scope = d;
    Core.focus.first();
  }
  function closeDetail() {
    const d = $('#detail');
    d.classList.remove('open');
    setTimeout(() => d.classList.add('hidden'), 300);
    Core.focus.scope = null;
    if (detailReturn && detailReturn.isConnected) Core.focus.set(detailReturn);
    schedulePreview();
  }
  let typeTimer = 0;
  function typeAnswer(text) {
    const b = $('#bubble');
    b.classList.remove('hidden');
    clearInterval(typeTimer);
    let i = 0;
    b.textContent = '';
    typeTimer = setInterval(() => { b.textContent = text.slice(0, i += 3); if (i >= text.length) clearInterval(typeTimer); }, 16);
  }

  /* ---------------- Events ---------------- */
  Core.focus.onChange = el => {
    document.body.classList.toggle('focus-carousel', !!el.closest('#carousel'));
    if (el.classList.contains('lp')) { stopPreview(); ambient(cat.byId[el.dataset.id]); }
    else if (el.closest('#carousel')) ambient(list[idx]);
  };
  document.addEventListener('select', e => {
    const el = e.target;
    if (el.id === 'ask') return ask();
    if (el.classList.contains('chip')) {
      mood = el.dataset.mood || null; markChips(); curate();
      return;
    }
    if (el.classList.contains('cf')) return openDetail(list[idx]);
    if (el.classList.contains('lp')) {
      stopPreview();
      return Core.play(Core.channelItem(cat.byId[el.dataset.id]), { playlist: cat.channels.map(Core.channelItem), onClose: renderLive });
    }
    const v = cat.byId[$('#detail').dataset.id];
    if (el.dataset.act === 'play') Core.play(Core.vodItem(v));
    else if (el.dataset.act === 'list') el.textContent = Core.myList.toggle(v.id) ? '✓ Saved' : '+ Save';
    else if (el.dataset.q) typeAnswer(answers(v)[el.dataset.q]);
  });

  Core.onKey = function (name) {
    const cur = Core.focus.current;
    if (!$('#detail').classList.contains('hidden')) {
      if (name === 'back') { closeDetail(); return true; }
      return false;
    }
    if (cur && cur.closest('#carousel')) {
      if (name === 'left' && list.length > 1) { idx = (idx - 1 + list.length) % list.length; renderCarousel(); return true; }
      if (name === 'right' && list.length > 1) { idx = (idx + 1) % list.length; renderCarousel(); return true; }
      if (name === 'left' || name === 'right') { cur.classList.add('bump'); setTimeout(() => cur.classList.remove('bump'), 300); return true; }
      if (name === 'up') { Core.focus.restore($('#chips')); return true; }
      if (name === 'down') { Core.focus.restore($('#live')); return true; }
    }
    // The carousel sits between the top row (ask + chips) and the live strip. When it is empty (no on-demand titles),
    // up/down jump straight between the two rows and Back leaves the app.
    const center = $('#carousel .cf.center');
    const top = () => Core.focus.restore($('#chips')), bottom = () => Core.focus.restore($('#live'));
    if (name === 'down' && cur && (cur.closest('#chips') || cur.id === 'ask')) { center ? Core.focus.set(center) : bottom(); return true; }
    if (name === 'up' && cur && cur.closest('#live')) { center ? Core.focus.set(center) : top(); return true; }
    if (name === 'back' && cur && !cur.closest('#carousel') && center) { Core.focus.set(center); return true; }
    return false;
  };

  /* Stop the preview while the full-screen player is up (shell player or standalone). */
  setInterval(() => {
    const P = Core.shell ? Core.shell.player : window.Player;
    if (P && P.active && document.querySelector('.cf video')) stopPreview();
  }, 500);

  Core.boot(c => {
    cat = c;
    const h = new Date().getHours();
    $('#greet').textContent = h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
    Core.startClock($('#clock'), d => Core.fmtTime(d));
    setAskHint();
    buildChips();
    renderLive();
    setInterval(renderLive, 60000);
    curate();
  });
})();
