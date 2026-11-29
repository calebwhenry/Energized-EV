/* Inventory: renders cars from data/inventory.json.
   Home page: <div data-inventory data-limit="3">. Inventory page adds filters, sort and a detail dialog.
   Replace data/inventory.json (or point DATA_URL at your API) to go live. */
(() => {
  const DATA_URL = 'data/inventory.json';
  const PHONE = '(951) 732-8697', TEL = 'tel:+19517328697', EMAIL = 'steve@energized-ev.com';
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = n => (n ? '$' + Math.round(n).toLocaleString('en-US') : 'Call for price');
  const miles = n => Math.round(n || 0).toLocaleString('en-US') + ' mi';
  const title = c => `${c.year} Model ${c.model} ${c.trim || ''}`.trim();
  const hex = v => (/^#[0-9a-f]{3,8}$/i.test(v || '') ? v : '#9aa1a8');

  // Paint-tinted side profile used until a car has real photos.
  const silhouette = c => {
    const X = c.model === 'X', col = hex(c.paintHex), id = 'g' + Math.random().toString(36).slice(2, 8);
    const body = X
      ? 'M18 100C16 86 22 74 40 70L84 62C110 36 150 24 200 24C250 24 290 34 318 56L356 64C374 68 384 80 384 96L382 106H348A28 28 0 0 0 292 106H124A28 28 0 0 0 68 106H22Z'
      : 'M18 98C16 86 22 76 40 72L92 64C118 46 150 34 196 33C236 32 268 40 300 58L352 66C372 70 384 80 384 94L382 104H348A28 28 0 0 0 292 104H124A28 28 0 0 0 68 104H22Z';
    const glass = X ? 'M100 60C126 38 160 31 200 31C240 31 272 40 300 56Z' : 'M108 64C130 48 160 40 196 40C228 40 254 46 282 60Z';
    const wy = X ? 106 : 104;
    const wheel = x => `<circle cx="${x}" cy="${wy}" r="25" fill="#0b0c0d"/><circle cx="${x}" cy="${wy}" r="15" fill="#3a3f44"/><circle cx="${x}" cy="${wy}" r="4" fill="#15181a"/>`;
    return `<svg viewBox="0 0 400 140" role="img" aria-label="${esc(c.paint || '')} ${esc(title(c))}"><defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".35"/><stop offset=".45" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".35"/></linearGradient></defs><ellipse cx="200" cy="${wy + 22}" rx="170" ry="8" fill="#000" opacity=".5"/><path d="${body}" fill="${col}"/><path d="${body}" fill="url(#${id})"/><path d="${glass}" fill="#0d1114" opacity=".9"/>${wheel(96)}${wheel(320)}</svg>`;
  };
  const media = c => (c.photos && c.photos.length ? `<img src="${esc(c.photos[0])}" alt="${esc(title(c))}" loading="lazy">` : silhouette(c));
  const tags = c => [c.mcu, c.fsd && 'FSD', c.fusc && 'Free Supercharging', c.autopilot].filter(Boolean).map(t => `<span>${esc(t)}</span>`).join('');
  const card = c => `<button class="car reveal" type="button" data-id="${esc(c.id)}" aria-label="${esc(title(c))}, ${esc(money(c.price))}">
    <div class="car-media">${media(c)}<span class="car-status ${esc(c.status)}">${esc(c.status || 'available')}</span></div>
    <div class="car-body"><div class="car-row"><h3>${esc(title(c))}</h3><span class="p">${esc(money(c.price))}</span></div>
    <span class="m">${esc(c.paint)} over ${esc(c.interior)}, ${esc(miles(c.miles))}</span><div class="tags">${tags(c)}</div></div></button>`;

  const grids = [...document.querySelectorAll('[data-inventory]')];
  if (!grids.length) return;
  const isPage = !!document.querySelector('[data-filters]');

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
      if (isPage) list = list.filter(FILTERS[filter]).sort(sorters[sort]);
      else list = list.sort(sorters.new);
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

    const dlg = document.getElementById('carDlg');
    document.addEventListener('click', e => {
      const b = e.target.closest('.car[data-id]'); if (!b) return;
      const c = cars.find(x => x.id === b.dataset.id); if (!c) return;
      if (!dlg || !dlg.showModal) { location.href = 'inventory.html#' + encodeURIComponent(c.id); return; }
      const rows = [['Year', c.year], ['Model', 'Model ' + c.model], ['Trim', c.trim], ['Paint', c.paint], ['Interior', c.interior], ['Mileage', miles(c.miles)], ['Wheels', c.wheels], ['Computer', c.mcu], ['Autopilot', c.autopilot], ['Full Self-Driving', c.fsd ? 'Yes' : 'No'], ['Free Supercharging', c.fusc ? 'Yes' : 'No'], ['Title', c.title]].filter(r => r[1] !== undefined && r[1] !== '');
      const subj = encodeURIComponent('Question about the ' + title(c));
      dlg.innerHTML = `<button class="x" type="button" aria-label="Close" data-close><svg width="14" height="14" viewBox="0 0 14 14"><path d="M2 2l10 10M12 2L2 12" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg></button>
        <div class="dlg"><div class="car-media">${media(c)}</div><div class="dlg-body"><span class="label">${esc(c.status || 'available')}</span><h2>${esc(title(c))}</h2><span class="p" style="font:600 34px/1 var(--display);color:var(--accent)">${esc(money(c.price))}</span>
        <dl class="spec">${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>${c.notes ? `<p class="muted">${esc(c.notes)}</p>` : ''}
        <div class="ctas" style="margin-top:8px"><a class="btn btn-primary" href="${TEL}">Call or text ${PHONE}</a><a class="btn btn-ghost" href="mailto:${EMAIL}?subject=${subj}">Email about this car</a></div></div></div>`;
      dlg.showModal();
    });
    dlg && dlg.addEventListener('click', e => { if (e.target === dlg || e.target.closest('[data-close]')) dlg.close(); });

    render();
    if (isPage && location.hash) { const b = document.querySelector(`.car[data-id="${CSS.escape(decodeURIComponent(location.hash.slice(1)))}"]`); b && b.click(); }
  }).catch(() => grids.forEach(g => { g.innerHTML = `<p class="empty">Inventory couldn't load right now. Call or text ${PHONE} for what's on the lot.</p>`; }));
})();
