/* menu.fi — one rAF loop drives every scroll section (Scrolltide engine pattern). */
(() => {
  'use strict';

  // ---------- math ----------
  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const range = (v, a, b) => clamp((v - a) / (b - a));
  const easeOut = (t) => 1 - (1 - t) ** 3;
  const smooth = (t) => t * t * (3 - 2 * t);
  const pinProgress = (el) => {
    const rect = el.getBoundingClientRect();
    const vh = innerHeight;
    return { p: clamp(-rect.top / Math.max(1, rect.height - vh)), rect, vh };
  };

  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const subs = new Set();
  let lenis = null;

  function start() {
    if (!reduced && window.Lenis) {
      lenis = new window.Lenis({ lerp: 0.09, smoothWheel: true, wheelMultiplier: 0.9 });
    }
    const loop = (t) => {
      lenis?.raf(t);
      subs.forEach((fn) => fn(t));
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  /** render(p) only while the section is on screen and only when its progress moved. */
  function drive(section, render) {
    let last = -1;
    subs.add(() => {
      const { p, rect, vh } = pinProgress(section);
      if (rect.bottom < 0 || rect.top > vh) return;
      if (Math.abs(p - last) < 0.00005) return;
      last = p;
      render(p, rect, vh);
    });
  }

  // In-page links glide through Lenis.
  document.addEventListener('click', (ev) => {
    const a = ev.target.closest('a[href^="#"]');
    if (!a) return;
    const id = a.getAttribute('href');
    const target = id === '#top' ? 0 : document.querySelector(id);
    if (target == null) return;
    ev.preventDefault();
    if (lenis) lenis.scrollTo(target, { duration: 1.4, offset: typeof target === 'number' ? 0 : target.classList.contains('cat') ? -150 : -80 });
    else if (typeof target === 'number') scrollTo({ top: 0 });
    else target.scrollIntoView();
    history.replaceState(null, '', id === '#top' ? location.pathname : id);
  });

  // ---------- hero: the burger comes apart ----------
  // Beats, as windows of hero progress (ex0 = start of the last viewport, ≈0.72 on desktop):
  // 0.00–0.08  at rest: the copy reads, the Big Mac sits assembled beside it
  // 0.06–0.46  the burger comes apart into a staircase, crown first, heel last
  // 0.20–0.36  the hero copy lifts away
  // 0.34–0.52  "BIG" then "MAC" slide in from the left edge
  // 0.30–0.62  the six layer tags draw out one after another
  // 0.48       the meal price counts up 0,00 → 12,85 €
  // ex0–1.00   everything lifts away; the paper apron climbs at scroll speed and hands over
  const hero = document.querySelector('.hero');
  if (hero) {
    const sky = hero.querySelector('[data-layer="sky"]');
    const word = hero.querySelector('[data-layer="word"]');
    const copy = hero.querySelector('[data-layer="copy"]');
    const burger = hero.querySelector('[data-layer="burger"]');
    const hint = hero.querySelector('.hero__hint');
    const apron = hero.querySelector('.apron');
    const parts = Object.fromEntries([...hero.querySelectorAll('[data-part]')].map((el) => [el.dataset.part, el]));
    const labels = Object.fromEntries([...hero.querySelectorAll('[data-label]')].map((el) => [el.dataset.label, el]));
    const feat = {
      big: hero.querySelector('.feature__big'),
      mac: hero.querySelector('.feature__mac'),
      label: hero.querySelector('.feature__label'),
      price: hero.querySelector('.feature__price'),
      single: hero.querySelector('.feature__single'),
      num: hero.querySelector('.feature__num'),
    };

    // A real Big Mac, top to bottom. y and x are fractions of the burger width: [assembled, exploded].
    // x makes the staircase: each layer down steps a little further left.
    const PARTS = {
      crown:   { y: [-0.40, -1.12], x: 0.33, win: [0.06, 0.32], rot: -5, exitMul: 1.3 },
      patty1:  { y: [-0.15, -0.76], x: 0.22, win: [0.09, 0.35], rot: 2, exitMul: 1.2 },
      pickles: { y: [-0.08, -0.43], x: 0.11, win: [0.12, 0.38], rot: -2, exitMul: 1.1 },
      cheese1: { y: [0.02, -0.31], x: 0.11, win: [0.12, 0.38], rot: -2, exitMul: 1.1, s: 1.12 },
      club:    { y: [0.04, -0.08], x: 0.0, win: [0.15, 0.41], rot: 2, exitMul: 1.0 },
      patty2:  { y: [0.21, 0.25], x: -0.11, win: [0.18, 0.43], rot: -2, exitMul: 0.9 },
      cheese:  { y: [0.35, 0.56], x: -0.22, win: [0.20, 0.45], rot: 3, exitMul: 0.8 },
      cheese2: { y: [0.40, 0.61], x: -0.22, win: [0.20, 0.45], rot: 3, exitMul: 0.8, s: 1.12 },
      heel:    { y: [0.49, 0.92], x: -0.33, win: [0.22, 0.47], rot: 4, exitMul: 0.7 },
    };
    const LABEL_ORDER = ['crown', 'patty1', 'pickles', 'club', 'cheese', 'heel'];

    // Price counter: a timed count-up the first time the price is revealed; resets if you scroll back.
    const target = parseFloat(feat.price.dataset.price);
    const sep = feat.price.dataset.sep || ',';
    const fmt = (v) => v.toFixed(2).replace('.', sep);
    let counted = false;
    let countRaf = 0;
    function countUp() {
      cancelAnimationFrame(countRaf);
      if (reduced) { feat.num.textContent = fmt(target); return; }
      const t0 = performance.now();
      const dur = 1400;
      const step = (now) => {
        const k = clamp((now - t0) / dur);
        feat.num.textContent = fmt(target * easeOut(k));
        if (k < 1) countRaf = requestAnimationFrame(step);
      };
      countRaf = requestAnimationFrame(step);
    }

    const mobile = matchMedia('(max-width: 767px)');

    drive(hero, (p, rect, vh) => {
      const w = burger.offsetWidth;
      const vw = innerWidth;
      const mob = mobile.matches;
      // The last viewport of scroll is the hand-off: the paper apron climbs at exactly scroll speed,
      // so the intro (pulled up by -100svh in CSS) rides in on it with no empty frame.
      const ex0 = 1 - vh / Math.max(1, rect.height - vh);
      const handoff = range(p, ex0, 1);
      const exit = smooth(handoff);
      const fadeOut = 1 - range(p, ex0 - 0.04, ex0 + 0.02);

      sky.style.transform = `translate3d(0, ${lerp(0, -5, p)}vh, 0) scale(${lerp(1.12, 1, easeOut(range(p, 0, 0.6)))})`;
      word.style.transform = `translate3d(0, ${lerp(0, -10, p) - exit * 18}vh, 0) scale(${lerp(1, 1.08, p)})`;
      word.style.opacity = String(1 - range(p, 0.3, 0.5));

      const out = easeOut(range(p, 0.2, 0.36));
      copy.style.opacity = String(1 - out);
      copy.style.transform = `translate3d(0, ${-out * 10}vh, 0)`;
      copy.style.filter = out > 0.01 && out < 0.99 ? `blur(${out * 8}px)` : '';
      hint.style.opacity = String(1 - range(p, 0.02, 0.08));

      // Burger: from beside the copy to a little left of its start, leaving room for the tags (desktop).
      const move = easeOut(range(p, 0.2, 0.46));
      const bx = mob ? 0 : lerp(0, -14, move); // vw
      const by = mob ? lerp(0, -30, move) : 0; // vh
      const sc = lerp(1, mob ? 0.62 : 0.5, easeOut(range(p, 0.06, 0.44)));
      burger.style.transform = `translate3d(${bx}vw, ${by - exit * 30}vh, 0) scale(${sc})`;

      const pos = {};
      for (const [name, cfg] of Object.entries(PARTS)) {
        const t = smooth(range(p, cfg.win[0], cfg.win[1]));
        const y = lerp(cfg.y[0], cfg.y[1], t) * w - exit * vh * 0.9 * cfg.exitMul;
        const x = cfg.x * t * w * (mob ? 0.7 : 1);
        const rot = cfg.rot * t * (1 - exit);
        parts[name].style.transform = `translate3d(${x}px, calc(-50% + ${y}px), 0) rotate(${rot}deg) scale(${cfg.s || 1})`;
        parts[name].style.opacity = String(1 - range(p, 0.9, 1));
        pos[name] = { x, y };
      }

      // Tags: one after another — the line grows, then the pill slides out from behind it.
      LABEL_ORDER.forEach((name, i) => {
        const lab = labels[name];
        if (!lab) return;
        const a = 0.3 + i * 0.045;
        const line = easeOut(range(p, a, a + 0.035));
        const pill = easeOut(range(p, a + 0.02, a + 0.07));
        const { x, y } = pos[name];
        lab.style.opacity = String(Math.min(1, line * 3) * fadeOut);
        lab.style.transform = `translate3d(${x + lerp(-16, 0, line)}px, calc(-50% + ${y}px), 0)`;
        lab.children[0].style.transform = `scaleX(${line})`;
        lab.children[1].style.clipPath = `inset(0 ${(1 - pill) * 100}% 0 0 round 999px)`;
        lab.children[1].style.transform = `translate3d(${lerp(-14, 0, pill)}px, 0, 0) scale(${lerp(0.92, 1, pill)})`;
      });

      // BIG then MAC slide in from the left edge of the screen.
      const edge = -(vw * 0.6);
      const tb = easeOut(range(p, 0.34, 0.47));
      const tm = easeOut(range(p, 0.38, 0.52));
      feat.big.style.opacity = String(Math.min(1, tb * 1.6) * fadeOut);
      feat.big.style.transform = `translate3d(${lerp(edge, 0, tb)}px, 0, 0) skewX(${lerp(-12, 0, tb)}deg)`;
      feat.mac.style.opacity = String(Math.min(1, tm * 1.6) * fadeOut);
      feat.mac.style.transform = `translate3d(${lerp(edge, 0, tm)}px, 0, 0) skewX(${lerp(-12, 0, tm)}deg)`;
      const tp = easeOut(range(p, 0.44, 0.54));
      for (const el of [feat.label, feat.price, feat.single]) {
        el.style.opacity = String(tp * fadeOut);
        el.style.transform = `translate3d(0, ${lerp(24, 0, tp)}px, 0)`;
      }
      if (p >= 0.47 && !counted) { counted = true; countUp(); }
      if (p < 0.42 && counted) { counted = false; cancelAnimationFrame(countRaf); feat.num.textContent = fmt(0); }

      apron.style.transform = `translate3d(0, ${-handoff * vh}px, 0)`;
    });
  }

  // ---------- deals reel ----------
  const reelStage = document.querySelector('.reel-stage');
  if (reelStage) {
    const track = reelStage.querySelector('.reel__track');
    const cards = [...reelStage.querySelectorAll('.reel__card')];
    const imgs = cards.map((c) => c.querySelector('img'));
    const bar = reelStage.querySelector('.bar > span');
    const now = reelStage.querySelector('.now');
    let current = -1;

    drive(reelStage, (p) => {
      const vw = innerWidth;
      const focus = vw < 768 ? 0.5 : 0.62; // focus line as a fraction of viewport width
      const k = smooth(range(p, 0.04, 0.96));
      const travel = Math.max(0, track.offsetLeft + track.scrollWidth - vw * 0.94);
      track.style.transform = `translate3d(${-k * travel}px, 0, 0)`;

      let nearest = 0;
      let best = Infinity;
      const rects = cards.map((c) => c.getBoundingClientRect()); // read all, then write
      rects.forEach((r, i) => {
        const off = (r.left + r.width / 2 - vw * focus) / vw;
        const a = clamp(Math.abs(off) * 1.6);
        cards[i].style.opacity = String(1 - a * 0.55);
        cards[i].style.transform = `scale(${1 - a * 0.07})`;
        if (!reduced) imgs[i].style.transform = `translate3d(${off * -60}px, 0, 0) scale(1.15)`;
        if (Math.abs(off) < best) { best = Math.abs(off); nearest = i; }
      });
      bar.style.transform = `scaleX(${k})`;
      if (nearest !== current) { current = nearest; now.textContent = String(nearest + 1).padStart(2, '0'); }
    });
  }

  // ---------- nav: paper once past the hero, hides on fast downward scroll ----------
  const nav = document.querySelector('[data-nav]');
  if (nav && hero) {
    let lastY = scrollY;
    subs.add(() => {
      const y = scrollY;
      const heroEnd = hero.offsetTop + hero.offsetHeight - innerHeight * 0.6;
      const reel = reelStage ? [reelStage.offsetTop - 80, reelStage.offsetTop + reelStage.offsetHeight - 80] : [0, 0];
      const onDark = y < heroEnd || (y > reel[0] && y < reel[1]);
      nav.classList.toggle('is-paper', !onDark);
      const dy = y - lastY;
      if (Math.abs(dy) > 6) nav.classList.toggle('is-hidden', dy > 0 && y > innerHeight * 1.2 && !onDark);
      lastY = y;
    });
  }

  // ---------- reveals ----------
  const reveals = document.querySelectorAll('[data-reveal]');
  if ('IntersectionObserver' in window) {
    const io = new IntersectionObserver((entries) => {
      for (const en of entries) {
        if (!en.isIntersecting) continue;
        en.target.classList.add('is-in');
        io.unobserve(en.target);
      }
    }, { rootMargin: '0px 0px -8% 0px' });
    reveals.forEach((el) => io.observe(el));
    // Items revealed inside a <details> that opens later.
    document.querySelectorAll('details.more').forEach((d) => d.addEventListener('toggle', () => {
      d.querySelectorAll('[data-reveal]:not(.is-in)').forEach((el) => io.observe(el));
    }));
  } else {
    reveals.forEach((el) => el.classList.add('is-in'));
  }
  // Safety net: never leave content hidden if something above failed.
  setTimeout(() => document.querySelectorAll('[data-reveal]:not(.is-in)').forEach((el) => {
    const r = el.getBoundingClientRect();
    if (r.top < innerHeight && r.bottom > 0) el.classList.add('is-in');
  }), 2500);

  // ---------- category chips follow the section in view ----------
  const chips = new Map([...document.querySelectorAll('[data-chip]')].map((a) => [a.dataset.chip, a]));
  const chipBar = document.querySelector('.chips ul');
  if (chips.size && 'IntersectionObserver' in window) {
    let active = null;
    const io = new IntersectionObserver((entries) => {
      for (const en of entries) {
        if (!en.isIntersecting) continue;
        const a = chips.get(en.target.id);
        if (!a || a === active) continue;
        active?.classList.remove('is-active');
        a.classList.add('is-active');
        active = a;
        chipBar.scrollTo({ left: a.offsetLeft - 16, behavior: reduced ? 'auto' : 'smooth' });
      }
    }, { rootMargin: '-35% 0px -60% 0px' });
    document.querySelectorAll('.cat').forEach((s) => io.observe(s));
  }

  start();
  window.__lenis = lenis; // handy for debugging in the console

  // Deep links (#hampurilaiset, #ukk …) from search results or shared URLs: land on the section.
  if (location.hash.length > 1) {
    const target = document.getElementById(decodeURIComponent(location.hash.slice(1)));
    if (target) {
      const jump = () => {
        if (lenis) lenis.scrollTo(target, { immediate: true, force: true, offset: target.classList.contains('cat') ? -150 : -80 });
        else target.scrollIntoView();
      };
      requestAnimationFrame(jump);
      addEventListener('load', jump, { once: true }); // again once images have set the layout
    }
  }
})();
