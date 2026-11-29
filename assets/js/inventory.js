/* Inventory: renders cars from data/inventory.json and brings each one to life in real-time 3D.
   - Home page: <div data-inventory data-limit="3">; cards link to inventory.html#<id>.
   - Inventory page: filters, sort, and a listing view the selected car flies, spins and lights up into.
   The 3D engine lives in assets/js/car3d.js (Three.js). Card images are rendered by that same engine.
   Replace data/inventory.json (or point DATA_URL at your API) to go live. */
(() => {
  const DATA_URL = 'data/inventory.json';
  // Live inventory: the Supabase `cars` table the listing bot writes to (see assets/js/config.js).
  // Falls back to data/inventory.json if it isn't configured or can't be reached.
  const loadInventory = () => {
    const cfg = window.EEV_SUPABASE;
    const fromFile = () => fetch(DATA_URL, { cache: 'no-store' }).then(r => r.json());
    if (!cfg || !cfg.url || !cfg.key) return fromFile();
    return fetch(`${cfg.url.replace(/\/$/, '')}/rest/v1/cars?select=*&status=neq.hidden&order=listed_at.desc`, { headers: { apikey: cfg.key } })
      .then(r => { if (!r.ok) throw new Error(r.status); return r.json(); })
      .then(rows => { if (!rows.length) throw new Error('empty'); return rows; })   // nothing listed yet: keep showing the samples
      .then(rows => ({ cars: rows.map(r => ({ id: r.id, status: r.status, listed: r.listed_at, year: r.year, model: r.model, trim: r.trim, paint: r.paint, paintHex: r.paint_hex, interior: r.interior, interiorHex: r.interior_hex, miles: r.miles, price: r.price, wheels: r.wheels, calipers: r.calipers, mcu: r.mcu, autopilot: r.autopilot, fsd: r.fsd, fusc: r.fusc, title: r.title, notes: r.notes, photos: r.photos || [] })) }))
      .catch(fromFile);
  };
  const PHONE = '(951) 732-8697', TEL = 'tel:+19517328697', EMAIL = 'steve@energized-ev.com';
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = n => (n ? '$' + Math.round(n).toLocaleString('en-US') : 'Call for price');
  const miles = n => Math.round(n || 0).toLocaleString('en-US') + ' mi';
  const title = c => `${c.year} Model ${c.model} ${c.trim || ''}`.trim();
  const hex = v => (/^#[0-9a-f]{6}$/i.test(v || '') ? v : '#9aa1a8');
  const wait = ms => new Promise(r => setTimeout(r, ms));

  /* ---------- 3D engine (loaded on demand) ---------- */
  const SELF = (document.currentScript && document.currentScript.src) || location.href;
  let enginePromise = null;
  const engine = () => enginePromise || (enginePromise = (() => {
    try {
      const t = document.createElement('canvas');
      if (!(t.getContext('webgl2') || t.getContext('webgl'))) return Promise.reject(new Error('no webgl'));
    } catch (e) { return Promise.reject(e); }
    return import(new URL('car3d.js', SELF).href).then(m => { const e = m.createCar3D(); return e.ready.then(() => e); });
  })());

  /* ---------- cards ---------- */
  const renders = {};
  const silhouette = c => {
    const X = c.model === 'X', col = hex(c.paintHex), id = 'g' + Math.random().toString(36).slice(2, 8);
    const body = X
      ? 'M18 100C16 86 22 74 40 70L84 62C110 36 150 24 200 24C250 24 290 34 318 56L356 64C374 68 384 80 384 96L382 106H348A28 28 0 0 0 292 106H124A28 28 0 0 0 68 106H22Z'
      : 'M18 98C16 86 22 76 40 72L92 64C118 46 150 34 196 33C236 32 268 40 300 58L352 66C372 70 384 80 384 94L382 104H348A28 28 0 0 0 292 104H124A28 28 0 0 0 68 104H22Z';
    const glass = X ? 'M100 60C126 38 160 31 200 31C240 31 272 40 300 56Z' : 'M108 64C130 48 160 40 196 40C228 40 254 46 282 60Z';
    const wy = X ? 106 : 104;
    const wheel = x => `<circle cx="${x}" cy="${wy}" r="25" fill="#0b0c0d"/><circle cx="${x}" cy="${wy}" r="15" fill="#3a3f44"/>`;
    return `<svg class="sil" viewBox="0 0 400 140" aria-hidden="true"><defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".35"/><stop offset=".45" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".35"/></linearGradient></defs><ellipse cx="200" cy="${wy + 22}" rx="170" ry="8" fill="#000" opacity=".5"/><path d="${body}" fill="${col}"/><path d="${body}" fill="url(#${id})"/><path d="${glass}" fill="#0d1114" opacity=".9"/>${wheel(96)}${wheel(320)}</svg>`;
  };
  const media = c => renders[c.id] ? `<img class="render" src="${renders[c.id]}" alt="3D render of the ${esc(title(c))}">` : silhouette(c);
  const tags = c => [c.mcu, c.fsd && 'FSD', c.fusc && 'Free Supercharging', c.autopilot && c.autopilot !== 'None' && c.autopilot].filter(Boolean).map(t => `<span>${esc(t)}</span>`).join('');
  const card = c => `<button class="car reveal" type="button" data-id="${esc(c.id)}" aria-label="${esc(title(c))}, ${esc(money(c.price))}. View in 3D">
    <div class="car-media" data-media>${media(c)}<span class="car-status ${esc(c.status || 'available')}">${esc(c.status || 'available')}</span><span class="car-3d" aria-hidden="true">3D</span><span class="car-load" aria-hidden="true"></span></div>
    <div class="car-body"><div class="car-row"><h3>${esc(title(c))}</h3><span class="p">${esc(money(c.price))}</span></div>
    <span class="m">${esc(c.paint)} over ${esc(c.interior)}, ${esc(miles(c.miles))}</span><div class="tags">${tags(c)}</div></div></button>`;

  const lotLabel = c => `<span class="ll-top"><span class="ll-status ${esc(c.status || 'available')}">${esc(c.status || 'available')}</span><span class="ll-price">${esc(money(c.price))}</span></span><b>${esc(title(c))}</b><span class="ll-meta">${esc(c.paint)}, ${esc(miles(c.miles))}</span>`;
  const grids = [...document.querySelectorAll('[data-inventory]')];
  if (!grids.length) return;
  const isPage = !!document.querySelector('[data-filters]');

  /* ---------- listing view (inventory page) ---------- */
  let detail = null, current = null, rendering = Promise.resolve();
  // Opens and closes run one after another, never overlapping, so a fast Back can't race the flight.
  let queue = Promise.resolve();
  const enqueue = fn => (queue = queue.then(fn).catch(() => {}));
  // Freeze the page behind a car: no scrolling at all while a car page is open or flying back.
  let lockY = 0;
  const lock = on => {
    const h = document.documentElement;
    if (on && !h.classList.contains('detail-open')) lockY = scrollY;
    h.classList.toggle('detail-open', on);
  };
  addEventListener('scroll', () => { if (document.documentElement.classList.contains('detail-open') && Math.abs(scrollY - lockY) > 0) scrollTo(0, lockY); }, { passive: true });
  const requestClose = () => { if (history.state && history.state.car) history.back(); else { history.replaceState(null, '', location.pathname + location.search); enqueue(() => closeDetail()); } };
  function buildDetail() {
    detail = document.createElement('section');
    detail.className = 'detail'; detail.id = 'detail';
    detail.setAttribute('aria-label', 'Car details'); detail.setAttribute('aria-hidden', 'true');
    detail.innerHTML = `<div class="d-top"><button class="d-back" type="button" data-close><svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M13 8H3M7 4L3 8l4 4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>Inventory</button><span class="d-crumb" data-crumb></span><a class="btn btn-primary d-call" href="${TEL}">Call ${PHONE}</a></div>
      <div class="d-grid"><div class="d-stage" data-stage>
        <div class="d-views" role="group" aria-label="Camera"><button type="button" data-view="front" aria-pressed="true">Front</button><button type="button" data-view="side">Side</button><button type="button" data-view="rear">Rear</button><button type="button" data-spin>Spin</button><button type="button" class="d-inside" data-inside aria-pressed="false">Inside</button></div>
        <p class="d-hint">Drag to orbit, scroll or pinch to zoom</p><p class="d-note" data-note></p><div class="d-fallback" data-fallback hidden></div></div>
        <div class="d-panel" data-panel tabindex="-1"></div></div>`;
    document.body.appendChild(detail);
    detail.addEventListener('click', e => {
      if (e.target.closest('[data-close]')) { requestClose(); return; }
      const v = e.target.closest('[data-view]'), s = e.target.closest('[data-spin]'), ins = e.target.closest('[data-inside]');
      if (!v && !s && !ins) return;
      engine().then(async en => {
        if (v) { detail.querySelectorAll('[data-view]').forEach(b => b.setAttribute('aria-pressed', String(b === v))); en.view(v.dataset.view); }
        else if (s) en.spin();
        else {
          const goIn = !en.isInside();
          ins.disabled = true;
          if (goIn) setInside(true);
          const now = await en.interior(goIn);
          setInside(now); ins.disabled = false;
        }
      }).catch(() => {});
    });
    addEventListener('keydown', e => { if (e.key === 'Escape' && current) requestClose(); });
  }
  function setInside(on) {
    const views = detail.querySelector('.d-views'), b = detail.querySelector('[data-inside]');
    views.classList.toggle('is-inside', on);
    b.textContent = on ? 'Exterior' : 'Inside'; b.setAttribute('aria-pressed', String(on));
    detail.querySelector('.d-hint').textContent = on ? 'Drag to look around' : 'Drag to orbit, scroll or pinch to zoom';
    if (!on) detail.querySelectorAll('[data-view]').forEach((x, i) => x.setAttribute('aria-pressed', String(i === 0)));
  }
  function fillPanel(c, credit) {
    const rows = [['Year', c.year], ['Model', 'Model ' + c.model], ['Trim', c.trim], ['Paint', c.paint], ['Interior', c.interior], ['Mileage', miles(c.miles)], ['Wheels', c.wheels], ['Computer', c.mcu], ['Autopilot', c.autopilot], ['Full Self-Driving', c.fsd ? 'Yes' : 'No'], ['Free Supercharging', c.fusc ? 'Yes' : 'No'], ['Title', c.title]].filter(r => r[1] !== undefined && r[1] !== '');
    const subj = encodeURIComponent('Question about the ' + title(c));
    detail.querySelector('[data-crumb]').textContent = title(c);
    detail.querySelector('[data-note]').innerHTML = `Representative 3D model in this car's colours${credit ? '<br>' + credit : ''}`;
    detail.querySelector('[data-panel]').innerHTML = `<span class="label"><span class="dot"></span>${esc(c.status || 'available')}${c.sample ? ' · sample listing' : ''}</span>
      <h1 class="d-title">${esc(title(c))}</h1><div class="d-price">${esc(money(c.price))}</div><p class="d-meta">${esc(c.paint)} over ${esc(c.interior)}, ${esc(miles(c.miles))}</p>
      <div class="ctas d-ctas"><a class="btn btn-primary" href="${TEL}">Call or text ${PHONE}</a><a class="btn btn-ghost" href="mailto:${EMAIL}?subject=${subj}">Email about this car</a></div>
      <dl class="spec">${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>
      ${c.notes ? `<p class="d-notes">${esc(c.notes)}</p>` : ''}
      ${c.photos && c.photos.length ? `<div class="d-photos">${c.photos.map(p => `<img src="${esc(p)}" alt="Photo of the ${esc(title(c))}" loading="lazy">`).join('')}</div>` : ''}`;
  }
  const cardFor = c => c && document.querySelector(`.car[data-id="${CSS.escape(c.id)}"]`);
  // Parking-lot view (inventory page). `lot` is the mounted 3D lot; null while the list view is showing.
  let lot = null, viewMode = 'lot';
  const lotOn = () => !!lot && viewMode === 'lot';

  async function openDetail(c, fromBtn) {
    if (!detail || (current && current.id === c.id)) return;
    lock(true);
    if (current) await closeDetail(true);
    lock(true);
    current = c;
    const useLot = lotOn();
    const mediaEl = !useLot && fromBtn && fromBtn.querySelector ? fromBtn.querySelector('[data-media]') : null;
    // Wait for the model (and card renders) so the flight starts from the real car.
    let en = null;
    if (mediaEl) fromBtn.classList.add('is-loading');
    if (useLot) document.querySelector('[data-lot]').classList.add('is-loading');
    try { en = await engine(); if (!useLot) await rendering; } catch (e) { en = null; }
    if (mediaEl) fromBtn.classList.remove('is-loading');
    if (useLot) document.querySelector('[data-lot]').classList.remove('is-loading');
    if (en && useLot && fromBtn === 'lot') await lot.pullOut(c.id);            // drive out of the bay first, in the lot
    fillPanel(c, en && en.credit);
    const fb = detail.querySelector('[data-fallback]');
    fb.hidden = !!en; fb.innerHTML = en ? '' : (mediaEl ? mediaEl.innerHTML : '');
    detail.setAttribute('aria-hidden', 'false');
    detail.classList.remove('is-closing');
    detail.classList.add('is-open', 'is-entering');
    setInside(false);
    const stage = detail.querySelector('[data-stage]');
    if (en) {
      if (mediaEl) mediaEl.classList.add('is-flying');
      const from = useLot ? (fromBtn === 'lot' ? lot.poseFor(c.id) : null) : mediaEl;
      if (useLot) lot.hide(c.id, true);
      const flight = en.flyIn(c, from, stage);
      setTimeout(() => detail.classList.remove('is-entering'), reduce ? 0 : 380);
      await flight;
      if (mediaEl) mediaEl.classList.remove('is-flying');
    } else {
      detail.classList.remove('is-entering');
    }
    detail.querySelector('[data-panel]').focus({ preventScroll: true });
  }
  async function closeDetail(swap) {
    if (!detail || !current) return;
    const c = current; current = null;
    const btn = cardFor(c), mediaEl = btn && btn.querySelector('[data-media]');
    detail.classList.add('is-closing');
    if (mediaEl) mediaEl.classList.add('is-flying');
    const en = enginePromise ? await enginePromise.catch(() => null) : null;
    const useLot = lotOn();
    if (useLot && !swap) lot.setPull(c.id, 3.7);                                   // land just in front of the bay…
    const to = swap ? null : useLot ? lot.poseFor(c.id) : mediaEl;
    const back = en ? en.flyOut(to) : wait(reduce ? 0 : 380);
    await Promise.all([back, wait(reduce ? 0 : 420)]);
    if (lot) lot.hide(c.id, false);
    if (useLot && !swap) await lot.parkIn(c.id);                                    // …then reverse into it
    else if (lot) lot.setPull(c.id, 0);
    if (mediaEl) mediaEl.classList.remove('is-flying');
    detail.classList.remove('is-open', 'is-closing', 'is-entering');
    detail.setAttribute('aria-hidden', 'true');
    if (!swap) lock(false);
    if (!swap) btn && btn.focus({ preventScroll: true });
  }

  /* ---------- data + rendering ---------- */
  loadInventory().then(data => {
    const cars = (data.cars || []).filter(c => c && c.id);
    if (cars.some(c => c.sample)) grids.forEach(g => {
      const note = document.querySelector('[data-sample-note]');
      const msg = '<p class="notice">Sample listings for layout. Replace data/inventory.json with real cars before launch.</p>';
      if (note) note.innerHTML = msg; else g.insertAdjacentHTML('beforebegin', msg);
    });

    const FILTERS = { All: () => true, 'Model S': c => c.model === 'S', 'Model X': c => c.model === 'X', 'Under $25k': c => c.price && c.price < 25000, FSD: c => c.fsd, Available: c => (c.status || 'available') === 'available' };
    let filter = 'All', sort = 'new';
    const sorters = { new: (a, b) => String(b.listed || '').localeCompare(String(a.listed || '')), 'price-asc': (a, b) => (a.price || 9e9) - (b.price || 9e9), 'price-desc': (a, b) => (b.price || 0) - (a.price || 0), miles: (a, b) => (a.miles || 0) - (b.miles || 0), year: (a, b) => b.year - a.year };
    const shown = () => {
      const out = new Set();
      grids.forEach(g => {
        const limit = +g.dataset.limit || 0;
        let list = cars.filter(c => !limit || c.status !== 'sold');
        list = isPage ? list.filter(FILTERS[filter]).sort(sorters[sort]) : list.sort(sorters.new);
        if (limit) list = list.slice(0, limit);
        g._list = list; list.forEach(c => out.add(c));
      });
      return [...out];
    };
    const render = () => {
      shown();
      const pageGrid = grids.find(g => !g.dataset.limit);
      if (lot && pageGrid) lot.setCars(pageGrid._list);
      grids.forEach(g => {
        g.innerHTML = g._list.length ? g._list.map(card).join('') : '<p class="empty">No cars match that right now. Call or text ' + PHONE + ' to ask what\'s coming in.</p>';
        window.EEV && window.EEV.observe(g);
      });
    };

    const fWrap = document.querySelector('[data-filters]');
    if (fWrap) {
      fWrap.innerHTML = Object.keys(FILTERS).map(f => `<button type="button" aria-pressed="${f === filter}">${f}</button>`).join('');
      fWrap.addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; filter = b.textContent; fWrap.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', String(x === b))); render(); });
    }
    const sel = document.querySelector('[data-sort]');
    sel && sel.addEventListener('change', () => { sort = sel.value; render(); });

    // Card images are real renders from the same engine, so the flight starts from exactly this frame.
    const makeRenders = list => (rendering = engine().then(async en => {
      for (const c of list) {
        if (renders[c.id]) continue;
        renders[c.id] = await en.snapshot(c, 640, 400);
        document.querySelectorAll(`.car[data-id="${CSS.escape(c.id)}"] [data-media]`).forEach(m => {
          const old = m.querySelector('.sil'); if (!old) return;
          const img = new Image(); img.className = 'render is-new'; img.alt = '3D render of the ' + title(c); img.src = renders[c.id];
          old.replaceWith(img); requestAnimationFrame(() => requestAnimationFrame(() => img.classList.remove('is-new')));
        });
        await new Promise(r => requestAnimationFrame(r));
      }
    }).catch(() => {}));

    if (isPage) {
      // Back/forward between a car and the lot must not let the browser jump the page.
      try { history.scrollRestoration = 'manual'; } catch (e) {}
      buildDetail();
      document.addEventListener('click', e => {
        const b = e.target.closest('.car[data-id]'); if (!b || current || document.documentElement.classList.contains('detail-open')) return;
        const c = cars.find(x => x.id === b.dataset.id); if (!c) return;
        history.pushState({ car: c.id }, '', '#' + encodeURIComponent(c.id));
        lock(true);
        enqueue(() => openDetail(c, b));
      });
      addEventListener('popstate', () => enqueue(async () => {
        const id = decodeURIComponent(location.hash.slice(1)), c = cars.find(x => x.id === id);
        if (c && (!current || current.id !== c.id)) await openDetail(c, lotOn() ? 'lot' : cardFor(c));
        else if (!c && current) await closeDetail();
      }));
      // The 3D lot is the inventory. The card grid only appears if the browser can't run it.
      const lotEl = document.querySelector('[data-lot]'), listEl = document.querySelector('[data-list]');
      const bar = document.querySelector('.inv-tools');
      const webgl = (() => { try { const t = document.createElement('canvas'); return !!(t.getContext('webgl2') || t.getContext('webgl')); } catch (e) { return false; } })();
      const showList = () => { viewMode = 'list'; if (lotEl) lotEl.hidden = true; listEl.querySelector('.cars').hidden = false; listEl.hidden = false; makeRenders(cars); };
      async function applyView() {
        if (!webgl || !lotEl) return showList();
        viewMode = 'lot';
        lotEl.hidden = false;
        if (bar) lotEl.querySelector('[data-lot-hud]').appendChild(bar);
        try {
          const m = await import(new URL('lot.js', SELF).href);
          lot = m.mountLot(lotEl, { onSelect: c => { if (current || document.documentElement.classList.contains('detail-open')) return; history.pushState({ car: c.id }, '', '#' + encodeURIComponent(c.id)); lock(true); enqueue(() => openDetail(c, 'lot')); }, describe: lotLabel });
          await lot.ready;
          render();
          // Warm up the car-page engine for the first click, when the browser is idle (not mid-scroll).
          (window.requestIdleCallback || (f => setTimeout(f, 1200)))(() => engine().catch(() => {}), { timeout: 4000 });
        } catch (e) { lot = null; if (bar) listEl.querySelector('.wrap').prepend(bar); showList(); }
      }
      render();
      const first = cars.find(x => x.id === decodeURIComponent(location.hash.slice(1)));
      applyView().then(() => { if (first) enqueue(() => openDetail(first, null)); });
    } else {
      render();
      document.addEventListener('click', e => { const b = e.target.closest('.car[data-id]'); if (b) location.href = 'inventory.html#' + encodeURIComponent(b.dataset.id); });
      const io = new IntersectionObserver(es => { if (es.some(x => x.isIntersecting)) { io.disconnect(); makeRenders(shown()); } }, { rootMargin: '700px 0px' });
      grids.forEach(g => io.observe(g));
    }
  }).catch(() => grids.forEach(g => { g.innerHTML = `<p class="empty">Inventory couldn't load right now. Call or text ${PHONE} for what's on the lot.</p>`; }));
})();
