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
    alive(center, list[idx]);
    showInfo(list[idx]);
  }

  /* "Living poster" on the centre card: slow camera move (per-title direction), a wandering light and floating motes.
     The image itself is only ever drawn once and zoomed gently, so it stays sharp (no second "depth" copy: its
     misalignment read as blur).
     Only the centre card carries the layers; they are removed when it moves away. */
  function alive(center, v) {
    document.querySelectorAll('#carousel .cf.alive').forEach(el => {
      if (el === center) return;
      el.classList.remove('alive', 'kb0', 'kb1', 'kb2', 'kb3');
      el.querySelectorAll('.lv').forEach(x => x.remove());
    });
    if (!center || !v || center.classList.contains('alive')) return;
    let h = 0; for (const c of String(v.id)) h = (h * 31 + c.charCodeAt(0)) | 0; h = Math.abs(h);
    const rnd = (() => { let s = h || 1; return () => (s = (s * 16807) % 2147483647) / 2147483647; })();
    const motes = Array.from({ length: 18 }, () =>
      `<i style="--x:${(rnd() * 100).toFixed(1)}%;--s:${(2 + rnd() * 5).toFixed(1)}px;--d:${(7 + rnd() * 7).toFixed(1)}s;--dl:${(-rnd() * 14).toFixed(1)}s;--sw:${(rnd() * 60 - 30).toFixed(0)}px"></i>`).join('');
    const shine = center.querySelector('.cf-shine');
    shine.insertAdjacentHTML('beforebegin',
      `<div class="lv lv-light"></div><div class="lv lv-motes">${motes}</div>`);
    center.classList.add('alive', 'kb' + (h % 4));
  }
  function showInfo(v) {
    if (!v) return;
    ambient(v);
    $('#info').innerHTML = `
      <h2>${esc(v.title)}</h2>
      <div class="why"><span class="score">${v.match || 80}%</span><span class="why-text">${esc(v.aiBlurb || v.synopsis)}</span></div>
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
    const age = ageOf(v.rating);
    const g = firstGenre(v);
    const kids = age == null ? `It has no age rating, so worth a quick check first${g ? ` — it's listed as ${aOrAn(g.toLowerCase())} title` : ''}.`
      : age <= 0 ? `Yes — it's rated ${v.rating}, suitable for all ages. Great for a family watch.`
      : age <= 8 ? `Mostly yes — it's rated ${v.rating}. Fine for most kids; the very youngest may want company.`
      : age <= 12 ? `Better for older kids — it's rated ${v.rating}. Maybe one to watch together first.`
      : `Probably not for younger kids: it's rated ${v.rating}. Better after bedtime.`;
    return {
      kids,
      time: `It runs ${Core.fmtDuration(v.runtime)}. Start now and you'll finish around ${Core.fmtTime(Date.now() + v.runtime * 60000)}.`,
      vibe: vibeOf(v, age)
    };
  }

  /* ---- "What's the vibe?" — written from genre, age rating and runtime (all available from GO) ---- */
  // Age from a rating label: GO gives "13+", "8+", "ALL", "NR"; the demo catalog uses G / PG / PG-13 / R.
  function ageOf(r) {
    const s = String(r || '').trim().toUpperCase();
    if (!s || s === 'NR' || s === 'UNRATED') return null;
    if (s === 'ALL' || s === 'G' || s === 'U' || s === 'TV-Y' || s === 'TV-G') return 0;
    const n = /(\d+)/.exec(s);
    if (n) return +n[1];
    return { PG: 8, 'TV-PG': 8, R: 17, 'NC-17': 18, 'TV-MA': 17 }[s] ?? null;
  }
  const aOrAn = w => (/^[aeiou]/i.test(w) ? 'an ' : 'a ') + w;
  const hashOf = s => { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) | 0; return Math.abs(h); };
  const GENRE_KEY = g => {
    const k = String(g || '').toLowerCase().trim();
    return { 'science fiction': 'sci-fi', scifi: 'sci-fi', children: 'kids', sports: 'sport', musical: 'music', 'tv movie': 'drama', history: 'documentary', biography: 'drama' }[k] || k;
  };
  const firstGenre = v => (v.genres || []).find(g => GENRE_KEY(g) !== 'other') || '';
  // Per genre: two openings, a blend phrase (when it's the second genre) and when it's best watched.
  const VIBES = {
    action:      { open: ['Pure adrenaline from the first minute', 'Big, loud and relentless'], blend: 'bursts of action', when: 'with the volume up' },
    adventure:   { open: ['A sweeping, go-anywhere adventure', 'Escapism on a grand scale'], blend: 'a sense of adventure', when: 'on the biggest screen you have' },
    animation:   { open: ['Colourful, inventive animation', 'Hand-crafted animated charm'], blend: 'animated charm', when: 'on the sofa with everyone' },
    comedy:      { open: ['Light, quick and properly funny', 'Easy laughs and a feel-good glow'], blend: 'plenty of laughs', when: 'with friends and snacks' },
    crime:       { open: ['A gritty crime story with sharp edges', 'Shadowy, streetwise and gripping'], blend: 'a criminal underbelly', when: 'late in the evening' },
    documentary: { open: ['Real stories, told with curiosity', 'Eye-opening and surprisingly gripping'], blend: 'a true-story feel', when: 'in a curious mood' },
    drama:       { open: ['A character-driven drama that lingers', 'Quietly powerful and full of heart'], blend: 'real emotional weight', when: 'when you can give it your full attention' },
    family:      { open: ['Warm, easy family viewing', 'Feel-good fun for every age'], blend: 'a warm family heart', when: 'all together on the sofa' },
    fantasy:     { open: ['Escapist fantasy with world-building to get lost in', 'Magic, myth and spectacle'], blend: 'a touch of magic', when: 'when you want to escape for a while' },
    horror:      { open: ['Lights-off, jump-in-your-seat scary', 'Slow-building dread with a nasty bite'], blend: 'a creeping sense of dread', when: 'with the lights off — if you dare' },
    kids:        { open: ['Bright, playful and made for young viewers', 'Cheerful fun for little ones'], blend: 'kid-friendly fun', when: 'for an easy afternoon' },
    music:       { open: ['Toe-tapping and soundtrack-driven', 'Music first, all heart'], blend: 'a great soundtrack', when: 'with the sound up' },
    mystery:     { open: ['A puzzle box that keeps you guessing', 'Twisty, clue-laden and clever'], blend: 'a mystery to solve', when: 'when you are in a sleuthing mood' },
    romance:     { open: ['Warm-hearted romance', 'Swoony, sweet and a little bittersweet'], blend: 'a romantic streak', when: 'on date night' },
    'sci-fi':    { open: ['Big-idea sci-fi with spectacle to match', 'Mind-bending science fiction'], blend: 'sci-fi wonder', when: 'when you are up for big ideas' },
    sport:       { open: ['High-stakes sporting drama', 'All about the competition and the comeback'], blend: 'sporting grit', when: 'when you want to cheer for someone' },
    thriller:    { open: ['Tense, twisty and hard to look away from', 'Edge-of-your-seat suspense'], blend: 'nail-biting tension', when: 'late, with the lights low' },
    war:         { open: ['Harrowing, epic war storytelling', 'Courage and chaos on the front line'], blend: 'the weight of war', when: 'when you are ready for something intense' },
    western:     { open: ['Dusty, sun-baked western', 'Frontier justice and wide-open spaces'], blend: 'a frontier spirit', when: 'with a slow evening ahead' },
    nature:      { open: ['Breathtaking nature on a grand scale', 'Wild places and the creatures that live there'], blend: 'stunning natural scenery', when: 'on a calm evening' },
    motoring:    { open: ['Engines, speed and serious horsepower', 'Pure petrolhead entertainment'], blend: 'a love of speed', when: 'with the sound up' },
    shorts:      { open: ['A bite-sized short', 'Short, sharp and inventive'], blend: 'short-form bite', when: 'whenever you have a spare moment' }
  };
  const DEFAULT_VIBE = { open: ['An easy pick for tonight', 'A little different from the usual'], blend: 'a bit of everything', when: 'whenever the mood takes you' };

  function vibeOf(v, age) {
    const keys = (v.genres || []).map(GENRE_KEY).filter(k => k && k !== 'other');
    const main = VIBES[keys[0]] || DEFAULT_VIBE;
    const second = keys.slice(1).filter(k => k !== 'shorts').map(k => VIBES[k]).find(x => x && x !== main); // "Shorts" is a format, not a flavour
    // A family-style genre with a grown-up rating should not suggest watching "with everyone".
    const when = age != null && age >= 13 && ['animation', 'family', 'kids'].includes(keys[0]) ? 'once the kids are in bed' : main.when;
    const pick = arr => arr[hashOf(v.id) % arr.length];
    const out = [];
    out.push(pick(main.open) + (second ? ', with ' + second.blend : '') + '.');

    if (age != null) out.push(
      age <= 0 ? 'Fine for the whole family.'
      : age <= 8 ? `Suitable for most ages (${v.rating}).`
      : age <= 12 ? `Best for older kids and up (${v.rating}).`
      : age <= 15 ? `Pitched at teens and adults (${v.rating}).`
      : `Strictly grown-up viewing (${v.rating}).`);

    const d = v.runtime ? Core.fmtDuration(v.runtime) : '';
    out.push(!v.runtime ? `Best watched ${when}.`
      : v.runtime <= 20 ? `Over in ${d} — a perfect quick watch ${when}.`
      : v.runtime <= 100 ? `Compact at ${d}, so an easy one ${when}.`
      : v.runtime <= 140 ? `At ${d}, it's a proper evening — best ${when}.`
      : `Settle in for ${d}, ideally ${when}.`);

    // Similar: same main genre first, then any shared genre.
    const share = x => (x.genres || []).map(GENRE_KEY);
    const same = cat.vod.filter(x => x !== v && share(x)[0] === keys[0]);
    const near = cat.vod.filter(x => x !== v && !same.includes(x) && share(x).some(k => keys.includes(k)));
    const sim = same.concat(near).slice(0, 2).map(x => x.title);
    if (sim.length) out.push(`If it hits the spot, try ${sim.join(' or ')} next.`);
    return out.join(' ');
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
    document.body.classList.add('detail-open');   // pauses the living poster behind the glass
    requestAnimationFrame(() => d.classList.add('open'));
    Core.focus.scope = d;
    Core.focus.first();
  }
  function closeDetail() {
    const d = $('#detail');
    d.classList.remove('open');
    setTimeout(() => d.classList.add('hidden'), 300);
    document.body.classList.remove('detail-open');
    Core.focus.scope = null;
    if (detailReturn && detailReturn.isConnected) Core.focus.set(detailReturn);
    schedulePreview();
  }
  /* "Answer mode": synopsis + buttons fold away, the bubble takes the space, glows while "thinking",
     then the answer appears word by word (blur → sharp). Up / Back on a question returns to the synopsis. */
  let answerRun = 0;
  function typeAnswer(text) {
    const run = ++answerRun;
    const body = $('#detail .d-body'), b = $('#bubble');
    body.classList.add('asking');
    b.classList.remove('hidden', 'done');
    b.classList.add('thinking');
    b.innerHTML = '<span class="dots"><i></i><i></i><i></i></span>';
    setTimeout(() => {                         // after the fold-away transition, so the free space is final
      if (run !== answerRun || !body.isConnected) return;
      b.textContent = text;
      Core.fitText(b, body);                   // very long answers still end in "…" inside the card
      const words = b.textContent.split(/\s+/).filter(Boolean);
      b.classList.remove('thinking');
      b.innerHTML = words.map((w, i) => `<span class="w" style="--i:${i}">${esc(w)}</span>`).join(' ');
      setTimeout(() => { if (run === answerRun) b.classList.add('done'); }, words.length * 28 + 700);
    }, 560);
  }
  function leaveAnswer() {
    answerRun++;
    const body = $('#detail .d-body');
    if (!body || !body.classList.contains('asking')) return false;
    body.classList.remove('asking');
    $('#bubble').classList.add('hidden');
    return true;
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
      if (name === 'back') { if (!leaveAnswer()) closeDetail(); return true; }
      if (name === 'up' && cur && cur.classList.contains('q') && leaveAnswer()) {
        setTimeout(() => Core.focus.set($('#detail [data-act="play"]')), 50);
        return true;
      }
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
