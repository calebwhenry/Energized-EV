/* Inventory: renders cars from data/inventory.json and shows each one in 3D.
   - Home page: <div data-inventory data-limit="3">; cards link to inventory.html#<id>.
   - Inventory page: filters, sort, and a detail view the selected car expands and spins into.
   The 3D car is a Sketchfab embed recoloured per listing through the Sketchfab Viewer API.
   To swap in purchased models later, change MODELS below (or replace the viewer with a Three.js GLB loader).
   Replace data/inventory.json (or point DATA_URL at your API) to go live. */
(() => {
  const DATA_URL = 'data/inventory.json';
  const SKETCHFAB_API = 'https://static.sketchfab.com/api/sketchfab-viewer-1.12.1.js';
  // Placeholder: one Model X model is used for every car until licensed S and X models are bought.
  const MODELS = { X: '07b1509910034ec88dbb5a15fe707603', S: '07b1509910034ec88dbb5a15fe707603' };
  const PLACEHOLDER = { S: true, X: false };            // shows "representative model" note
  const CENTER = [-0.36, -1.62, 18.7];                 // model centre (Sketchfab scene units, Z up)
  const FRONT34 = -40, SIDE = 0, REAR34 = 140, FRONT = -90; // camera angles in degrees around the car
  const PHONE = '(951) 732-8697', TEL = 'tel:+19517328697', EMAIL = 'steve@energized-ev.com';
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const EASE = 'cubic-bezier(.16,1,.3,1)';

  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = n => (n ? '$' + Math.round(n).toLocaleString('en-US') : 'Call for price');
  const miles = n => Math.round(n || 0).toLocaleString('en-US') + ' mi';
  const title = c => `${c.year} Model ${c.model} ${c.trim || ''}`.trim();
  const hex = v => (/^#[0-9a-f]{6}$/i.test(v || '') ? v : '#9aa1a8');
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const frame = () => new Promise(r => requestAnimationFrame(r));

  /* ---------- paint, calipers and interior per listing ---------- */
  const INTERIOR = { black: '#141414', white: '#d8d5ce', cream: '#d8d5ce', tan: '#8a5a36', grey: '#56585c', gray: '#56585c' };
  const finish = c => {
    const p = (c.paint || '').toLowerCase();
    if (/pearl|white/.test(p)) return { metal: 0.12, gloss: 0.86 };
    if (/solid/.test(p)) return { metal: 0.0, gloss: 0.9 };
    return { metal: 0.72, gloss: 0.88 };
  };
  const caliper = c => c.calipers ? ({ red: '#b5121b', grey: '#4b4e53', gray: '#4b4e53', black: '#121314' }[String(c.calipers).toLowerCase()] || '#4b4e53') : (/^P/i.test(c.trim || '') ? '#b5121b' : '#4b4e53');
  const lin = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255).map(v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));

  /* ---------- Sketchfab viewer ---------- */
  const V = { api: null, ready: null, mats: null, uid: null, host: null, iframe: null };
  const loadScript = () => window.Sketchfab ? Promise.resolve() : new Promise((res, rej) => {
    const s = document.createElement('script'); s.src = SKETCHFAB_API; s.onload = res; s.onerror = rej; document.head.appendChild(s);
  });
  function startViewer(host, uid) {
    if (V.ready && V.uid === uid) return V.ready;
    V.uid = uid; V.host = host;
    host.innerHTML = '<iframe title="Interactive 3D model of the car" allow="autoplay; fullscreen; xr-spatial-tracking"></iframe>';
    V.iframe = host.firstChild;
    V.ready = loadScript().then(() => new Promise((res, rej) => {
      new window.Sketchfab(V.iframe).init(uid, {
        autostart: 1, preload: 1, transparent: 1, camera: 0, dnt: 1, double_click: 0,
        ui_infos: 0, ui_controls: 0, ui_stop: 0, ui_hint: 0, ui_inspector: 0, ui_settings: 0, ui_help: 0,
        ui_fullscreen: 0, ui_annotations: 0, ui_vr: 0, ui_ar: 0, ui_loading: 0,
        success: api => {
          V.api = api; api.start();
          api.addEventListener('viewerready', () => api.getMaterialList((e, m) => { V.mats = m || []; res(api); }));
        },
        error: rej
      });
    }));
    V.ready.catch(() => { host.innerHTML = '<p class="viewer-fail">The 3D viewer couldn\'t load. Call or text ' + PHONE + ' for photos and a walkaround.</p>'; });
    return V.ready;
  }
  const setMat = (name, fn) => new Promise(r => {
    const m = V.mats && V.mats.find(x => x.name === name); if (!m) return r();
    fn(m.channels); V.api.setMaterial(m, r);
  });
  const applyCar = c => Promise.all([
    setMat('bodyPaint', ch => { const f = finish(c); ch.AlbedoPBR.color = lin(hex(c.paintHex)); ch.AlbedoPBR.factor = 1; ch.MetalnessPBR.factor = f.metal; ch.GlossinessPBR.factor = f.gloss; }),
    setMat('Brake disk.001', ch => { ch.AlbedoPBR.color = lin(caliper(c)); }),
    setMat('Burlington Leather', ch => { ch.AlbedoPBR.color = lin(c.interiorHex && /^#/.test(c.interiorHex) ? c.interiorHex : (INTERIOR[String(c.interior || '').toLowerCase()] || '#8a5a36')); })
  ]);
  const distFor = aspect => 170 * Math.max(1, 1.5 / aspect);
  const camAt = (deg, dist, el = 11) => {
    const a = deg * Math.PI / 180, e = el * Math.PI / 180;
    return [CENTER[0] + Math.cos(a) * Math.cos(e) * dist, CENTER[1] + Math.sin(a) * Math.cos(e) * dist, CENTER[2] + Math.sin(e) * dist];
  };
  const look = (deg, dist, dur = 0, el) => new Promise(r => V.api.setCameraLookAt(camAt(deg, dist, el), CENTER, dur, () => r()));
  let spinToken = 0;
  async function spin(from, turn, ms) {
    const token = ++spinToken, aspect = V.host.clientWidth / Math.max(1, V.host.clientHeight), d = distFor(aspect), t0 = performance.now();
    for (;;) {
      if (token !== spinToken) return;
      const k = Math.min(1, (performance.now() - t0) / ms), e = 1 - Math.pow(1 - k, 3);
      V.api.setCameraLookAt(camAt(from + turn * e, d), CENTER, 0);
      if (k >= 1) return;
      await frame();
    }
  }
  const shot = (w, h) => new Promise(r => V.api.getScreenShot(w, h, 'image/png', (e, url) => r(e ? null : url)));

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
  const media = c => c.photos && c.photos.length
    ? `<img src="${esc(c.photos[0])}" alt="${esc(title(c))}" loading="lazy">`
    : renders[c.id] ? `<img class="render" src="${renders[c.id]}" alt="3D render of the ${esc(title(c))}">` : silhouette(c);
  const tags = c => [c.mcu, c.fsd && 'FSD', c.fusc && 'Free Supercharging', c.autopilot && c.autopilot !== 'None' && c.autopilot].filter(Boolean).map(t => `<span>${esc(t)}</span>`).join('');
  const card = c => `<button class="car reveal" type="button" data-id="${esc(c.id)}" aria-label="${esc(title(c))}, ${esc(money(c.price))}. View in 3D">
    <div class="car-media" data-media>${media(c)}<span class="car-status ${esc(c.status || 'available')}">${esc(c.status || 'available')}</span><span class="car-3d" aria-hidden="true">3D</span></div>
    <div class="car-body"><div class="car-row"><h3>${esc(title(c))}</h3><span class="p">${esc(money(c.price))}</span></div>
    <span class="m">${esc(c.paint)} over ${esc(c.interior)}, ${esc(miles(c.miles))}</span><div class="tags">${tags(c)}</div></div></button>`;

  const grids = [...document.querySelectorAll('[data-inventory]')];
  if (!grids.length) return;
  const isPage = !!document.querySelector('[data-filters]');

  /* ---------- detail view (inventory page) ---------- */
  let detail = null, current = null, opening = false;
  function buildDetail() {
    detail = document.createElement('section');
    detail.className = 'detail'; detail.id = 'detail';
    detail.setAttribute('aria-label', 'Car details'); detail.setAttribute('aria-hidden', 'true');
    detail.innerHTML = `<div class="d-top"><button class="d-back" type="button" data-close><svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M13 8H3M7 4L3 8l4 4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>Inventory</button><span class="d-crumb" data-crumb></span><a class="btn btn-primary d-call" href="${TEL}">Call ${PHONE}</a></div>
      <div class="d-grid"><div class="d-stage"><div class="d-viewer" data-viewer></div>
        <div class="d-views" role="group" aria-label="Camera"><button type="button" data-view="${FRONT34}" aria-pressed="true">Front</button><button type="button" data-view="${SIDE}">Side</button><button type="button" data-view="${REAR34}">Rear</button><button type="button" data-spin>Spin</button></div>
        <p class="d-hint">Drag to orbit, scroll or pinch to zoom</p><p class="d-note" data-note hidden>3D preview shows a representative model, recoloured to this car's spec</p></div>
        <div class="d-panel" data-panel tabindex="-1"></div></div>`;
    document.body.appendChild(detail);
    startViewer(detail.querySelector('[data-viewer]'), MODELS.X);
    detail.addEventListener('click', e => {
      if (e.target.closest('[data-close]')) { if (history.state && history.state.car) history.back(); else { history.replaceState(null, '', location.pathname + location.search); closeDetail(); } return; }
      const v = e.target.closest('[data-view]'), s = e.target.closest('[data-spin]');
      if ((v || s) && V.api) {
        spinToken++;
        detail.querySelectorAll('[data-view]').forEach(b => b.setAttribute('aria-pressed', String(b === v)));
        const d = distFor(V.host.clientWidth / Math.max(1, V.host.clientHeight));
        if (v) look(+v.dataset.view, d, reduce ? 0 : 0.9);
        else V.api.getCameraLookAt((err, cam) => { const a = Math.atan2(cam.position[1] - CENTER[1], cam.position[0] - CENTER[0]) * 180 / Math.PI; spin(a, 360, 2200); });
      }
    });
    addEventListener('keydown', e => { if (e.key === 'Escape' && current) detail.querySelector('[data-close]').click(); });
  }
  function fillPanel(c) {
    const rows = [['Year', c.year], ['Model', 'Model ' + c.model], ['Trim', c.trim], ['Paint', c.paint], ['Interior', c.interior], ['Mileage', miles(c.miles)], ['Wheels', c.wheels], ['Computer', c.mcu], ['Autopilot', c.autopilot], ['Full Self-Driving', c.fsd ? 'Yes' : 'No'], ['Free Supercharging', c.fusc ? 'Yes' : 'No'], ['Title', c.title]].filter(r => r[1] !== undefined && r[1] !== '');
    const subj = encodeURIComponent('Question about the ' + title(c));
    detail.querySelector('[data-crumb]').textContent = title(c);
    detail.querySelector('[data-note]').hidden = !PLACEHOLDER[c.model];
    detail.querySelector('[data-panel]').innerHTML = `<span class="label"><span class="dot"></span>${esc(c.status || 'available')}${c.sample ? ' · sample listing' : ''}</span>
      <h1 class="d-title">${esc(title(c))}</h1><div class="d-price">${esc(money(c.price))}</div><p class="d-meta">${esc(c.paint)} over ${esc(c.interior)}, ${esc(miles(c.miles))}</p>
      <div class="ctas d-ctas"><a class="btn btn-primary" href="${TEL}">Call or text ${PHONE}</a><a class="btn btn-ghost" href="mailto:${EMAIL}?subject=${subj}">Email about this car</a></div>
      <dl class="spec">${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>
      ${c.notes ? `<p class="d-notes">${esc(c.notes)}</p>` : ''}
      ${c.photos && c.photos.length ? `<div class="d-photos">${c.photos.map(p => `<img src="${esc(p)}" alt="Photo of the ${esc(title(c))}" loading="lazy">`).join('')}</div>` : ''}`;
  }
  async function openDetail(c, fromEl) {
    if (!detail || opening) return;
    opening = true; current = c; spinToken++;
    fillPanel(c);
    document.body.classList.add('detail-open');
    detail.setAttribute('aria-hidden', 'false');
    detail.classList.remove('is-closing');
    detail.classList.add('is-open', 'is-entering');
    detail.querySelectorAll('[data-view]').forEach((b, i) => b.setAttribute('aria-pressed', String(i === 0)));
    const stage = detail.querySelector('.d-stage');
    const viewerReady = V.ready.then(async () => { await applyCar(c); await look(FRONT34, distFor(V.host.clientWidth / Math.max(1, V.host.clientHeight))); }).catch(() => {});

    const src = fromEl && fromEl.querySelector('[data-media]');
    if (src && !reduce) {
      // Fly the card's car up into the stage, then hand over to the live 3D model and spin it.
      const a = src.getBoundingClientRect(), s = stage.getBoundingClientRect();
      const fly = document.createElement('div'); fly.className = 'flyer';
      fly.innerHTML = src.innerHTML; fly.querySelectorAll('.car-status,.car-3d').forEach(n => n.remove());
      Object.assign(fly.style, { left: a.left + 'px', top: a.top + 'px', width: a.width + 'px', height: a.height + 'px' });
      document.body.appendChild(fly);
      src.style.visibility = 'hidden';
      const w = s.width, h = w / 1.6;
      const tx = s.left + (s.width - w) / 2 - a.left, ty = s.top + (s.height - h) / 2 - a.top;
      const anim = fly.animate([
        { transform: 'translate(0,0) scale(1)', borderRadius: '22px 22px 0 0' },
        { transform: `translate(${tx}px,${ty}px) scale(${w / a.width},${h / a.height})`, borderRadius: '0px' }
      ], { duration: 820, easing: EASE, fill: 'forwards' });
      await anim.finished;
      await viewerReady;
      detail.classList.remove('is-entering');
      await wait(60);
      fly.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 320, fill: 'forwards' }).finished.then(() => fly.remove());
      src.style.visibility = '';
      if (V.api) spin(FRONT34 - 360, 360, 1900);
    } else {
      await viewerReady;
      detail.classList.remove('is-entering');
    }
    detail.querySelector('[data-panel]').focus({ preventScroll: true });
    opening = false;
  }
  async function closeDetail() {
    if (!detail || !current) return;
    spinToken++;
    const c = current; current = null;
    detail.classList.add('is-closing');
    await wait(reduce ? 0 : 380);
    detail.classList.remove('is-open', 'is-closing', 'is-entering');
    detail.setAttribute('aria-hidden', 'true');
    document.body.classList.remove('detail-open');
    const btn = document.querySelector(`.car[data-id="${CSS.escape(c.id)}"]`);
    btn && btn.focus({ preventScroll: true });
  }

  /* ---------- data + rendering ---------- */
  fetch(DATA_URL, { cache: 'no-store' }).then(r => r.json()).then(data => {
    const cars = (data.cars || []).filter(c => c && c.id);
    if (cars.some(c => c.sample)) grids.forEach(g => {
      const note = document.querySelector('[data-sample-note]');
      const msg = '<p class="notice">Sample listings for layout. Replace data/inventory.json with real cars before launch.</p>';
      if (note) note.innerHTML = msg; else g.insertAdjacentHTML('beforebegin', msg);
    });

    const FILTERS = { All: () => true, 'Model S': c => c.model === 'S', 'Model X': c => c.model === 'X', 'Under $25k': c => c.price && c.price < 25000, FSD: c => c.fsd, Available: c => (c.status || 'available') === 'available' };
    let filter = 'All', sort = 'new';
    const sorters = { new: (a, b) => String(b.listed || '').localeCompare(String(a.listed || '')), 'price-asc': (a, b) => (a.price || 9e9) - (b.price || 9e9), 'price-desc': (a, b) => (b.price || 0) - (a.price || 0), miles: (a, b) => (a.miles || 0) - (b.miles || 0), year: (a, b) => b.year - a.year };
    const render = () => grids.forEach(g => {
      const limit = +g.dataset.limit || 0;
      let list = cars.filter(c => !limit || c.status !== 'sold');
      list = isPage ? list.filter(FILTERS[filter]).sort(sorters[sort]) : list.sort(sorters.new);
      if (limit) list = list.slice(0, limit);
      g.innerHTML = list.length ? list.map(card).join('') : '<p class="empty">No cars match that right now. Call or text ' + PHONE + ' to ask what\'s coming in.</p>';
      window.EEV && window.EEV.observe(g);
    });

    const fWrap = document.querySelector('[data-filters]');
    if (fWrap) {
      fWrap.innerHTML = Object.keys(FILTERS).map(f => `<button type="button" aria-pressed="${f === filter}">${f}</button>`).join('');
      fWrap.addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; filter = b.textContent; fWrap.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', String(x === b))); render(); });
    }
    const sel = document.querySelector('[data-sort]');
    sel && sel.addEventListener('change', () => { sort = sel.value; render(); });

    // Replace silhouettes with real 3D renders of each car once the viewer is up.
    async function makeRenders() {
      try {
        await V.ready;
        const prev = current;
        for (const c of cars) {
          if (renders[c.id] || (c.photos && c.photos.length)) continue;
          const a = V.host.clientWidth / Math.max(1, V.host.clientHeight) || 1.6;
          await applyCar(c); await look(FRONT34, distFor(a), 0.01); await wait(260);
          const url = await shot(900, Math.round(900 / a)); if (!url) continue;
          renders[c.id] = url;
          document.querySelectorAll(`.car[data-id="${CSS.escape(c.id)}"] [data-media]`).forEach(m => {
            const old = m.querySelector('.sil'); if (!old) return;
            const img = new Image(); img.className = 'render is-new'; img.alt = '3D render of the ' + title(c); img.src = url;
            old.replaceWith(img); requestAnimationFrame(() => img.classList.remove('is-new'));
          });
        }
        if (prev && current === prev) { await applyCar(prev); }
      } catch (e) { /* keep silhouettes */ }
    }

    if (isPage) {
      buildDetail();
      document.addEventListener('click', e => {
        const b = e.target.closest('.car[data-id]'); if (!b) return;
        const c = cars.find(x => x.id === b.dataset.id); if (!c) return;
        history.pushState({ car: c.id }, '', '#' + encodeURIComponent(c.id));
        openDetail(c, b);
      });
      addEventListener('popstate', () => {
        const id = decodeURIComponent(location.hash.slice(1)), c = cars.find(x => x.id === id);
        if (c && (!current || current.id !== c.id)) openDetail(c, document.querySelector(`.car[data-id="${CSS.escape(c.id)}"]`));
        else if (!c) closeDetail();
      });
      render();
      const first = cars.find(x => x.id === decodeURIComponent(location.hash.slice(1)));
      if (first) openDetail(first, null);
      V.ready && V.ready.then(() => makeRenders());
    } else {
      render();
      document.addEventListener('click', e => { const b = e.target.closest('.car[data-id]'); if (b) location.href = 'inventory.html#' + encodeURIComponent(b.dataset.id); });
      // Load the viewer off-screen only when the preview is about to be seen, to render the cards in 3D.
      const host = document.createElement('div'); host.className = 'render-host'; host.setAttribute('aria-hidden', 'true');
      const io = new IntersectionObserver(es => { if (es.some(x => x.isIntersecting)) { io.disconnect(); document.body.appendChild(host); startViewer(host, MODELS.X); makeRenders(); } }, { rootMargin: '600px 0px' });
      grids.forEach(g => io.observe(g));
    }
  }).catch(() => grids.forEach(g => { g.innerHTML = `<p class="empty">Inventory couldn't load right now. Call or text ${PHONE} for what's on the lot.</p>`; }));
})();
