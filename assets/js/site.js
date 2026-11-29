(() => {
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

  // Entrance: release transforms after each animation, and never leave anything hidden.
  const appear = [...document.querySelectorAll('.appear')];
  appear.forEach(el => el.addEventListener('animationend', e => { if (e.target === el) el.classList.add('is-in'); }));
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const running = appear.some(el => (el.getAnimations ? el.getAnimations() : []).some(a => a.playState === 'running' || a.playState === 'finished'));
    if (!running) appear.forEach(el => el.classList.add('is-in'));
  }));

  // Nav background after scrolling.
  const nav = document.getElementById('nav');
  const onScroll = () => nav && nav.classList.toggle('scrolled', scrollY > 40);
  addEventListener('scroll', onScroll, { passive: true }); onScroll();

  // Mobile menu.
  const burger = document.querySelector('.burger');
  const menu = document.getElementById('mmenu');
  const setMenu = open => {
    document.body.classList.toggle('menu-open', open);
    burger && burger.setAttribute('aria-expanded', String(open));
    burger && burger.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
    menu && menu.setAttribute('aria-hidden', String(!open));
  };
  burger && burger.addEventListener('click', () => setMenu(!document.body.classList.contains('menu-open')));
  menu && menu.addEventListener('click', e => { if (e.target.closest('a')) setMenu(false); });
  addEventListener('keydown', e => { if (e.key === 'Escape') setMenu(false); });
  addEventListener('resize', () => { if (innerWidth > 960) setMenu(false); });

  // Scroll reveals.
  const observe = root => {
    const els = (root || document).querySelectorAll('.reveal:not(.in)');
    if (reduce || !('IntersectionObserver' in window)) { els.forEach(el => el.classList.add('in')); return; }
    const io = new IntersectionObserver(entries => entries.forEach(en => {
      if (en.isIntersecting) { en.target.classList.add('in'); io.unobserve(en.target); }
    }), { threshold: 0.15, rootMargin: '0px 0px -40px 0px' });
    els.forEach(el => io.observe(el));
  };
  window.EEV = { observe };
  observe();

  // Stacking service cards scale down as the next one slides over.
  const stack = document.querySelector('.stack');
  if (stack && !reduce) {
    const cards = [...stack.querySelectorAll('.stack-card')];
    const n = cards.length;
    let ticking = false;
    const update = () => {
      ticking = false;
      if (innerWidth <= 960) { cards.forEach(c => (c.style.transform = '')); return; }
      const r = stack.getBoundingClientRect();
      const p = Math.min(1, Math.max(0, -r.top / Math.max(1, r.height - innerHeight)));
      cards.forEach((card, i) => {
        const target = 1 - (n - 1 - i) * 0.03;
        const t = Math.min(1, Math.max(0, (p - i / n) / (1 - i / n)));
        card.style.transform = `scale(${1 + (target - 1) * t})`;
      });
    };
    addEventListener('scroll', () => { if (!ticking) { ticking = true; requestAnimationFrame(update); } }, { passive: true });
    addEventListener('resize', update);
    update();
  }

  // Forms compose an email to the shop (no backend needed).
  document.querySelectorAll('form[data-mailform]').forEach(form => {
    form.addEventListener('submit', e => {
      e.preventDefault();
      if (!form.reportValidity()) return;
      const lines = [...new FormData(form)].filter(([, v]) => String(v).trim()).map(([k, v]) => `${k}: ${v}`);
      const subject = form.dataset.subject || 'Tesla repair question';
      location.href = `mailto:steve@energized-ev.com?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(lines.join('\n'))}`;
    });
  });
})();
