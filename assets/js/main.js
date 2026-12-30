/* Ravintolamenu — one rAF loop drives every scroll section (Scrolltide engine pattern).
   Performance rules (low-end phones, Firefox):
   - nothing reads layout while scrolling: section boxes are measured once and again only on resize;
     per frame we read just the scroll position, then write transforms/opacity.
   - a style is written only when its value changed.
   - smooth wheel scrolling (Lenis) only on desktops with a mouse; touch keeps native scrolling. */
(() => {
  'use strict';

  // ---------- math ----------
  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const range = (v, a, b) => clamp((v - a) / (b - a));
  const easeOut = (t) => 1 - (1 - t) ** 3;
  const smooth = (t) => t * t * (3 - 2 * t);
  const r2 = (v) => Math.round(v * 100) / 100;
  /** Write a style property only when it changed. */
  const put = (el, k, v) => {
    const c = el.__c || (el.__c = {});
    if (c[k] !== v) { c[k] = v; el.style[k] = v; }
  };

  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const fine = matchMedia('(hover: hover) and (pointer: fine)').matches;
  const nav_ = navigator;
  const lowEnd = !fine && ((nav_.hardwareConcurrency || 8) <= 6 || (nav_.deviceMemory || 8) <= 4 || nav_.connection?.saveData);
  if (lowEnd) document.documentElement.classList.add('lite');

  const subs = new Set();      // per-frame renderers: fn(scrollY)
  const measures = new Set();  // layout readers, run on start and after resize
  let lenis = null;
  let vw = 0; // measured in the first frame, not while the page is still loading
  let vh = 0;
  let dirty = true;
  let lastY = -1;

  const remeasure = () => {
    vw = innerWidth;
    vh = innerHeight;
    measures.forEach((fn) => fn());
  };
  addEventListener('resize', () => { dirty = true; }, { passive: true });
  if ('ResizeObserver' in window) new ResizeObserver(() => { dirty = true; }).observe(document.body);
  else addEventListener('load', () => { dirty = true; });

  function start() {
    const loop = (t) => {
      lenis?.raf(t);
      const y = lenis ? lenis.animatedScroll : scrollY;
      if (dirty) { dirty = false; remeasure(); lastY = -1; }
      if (y !== lastY) {
        lastY = y;
        subs.forEach((fn) => fn(y));
      }
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
    if (fine && !reduced) {
      const sc = document.createElement('script');
      sc.src = document.documentElement.dataset.lenis;
      sc.onload = () => {
        if (!window.Lenis) return;
        lenis = new window.Lenis({ lerp: 0.09, smoothWheel: true, wheelMultiplier: 0.9 });
        window.__lenis = lenis; // handy for debugging in the console
      };
      document.head.appendChild(sc);
    }
  }

  /** render(p, box, vh) only while the section is on screen and only when its progress moved. */
  function drive(section, render) {
    const box = { top: 0, height: 0 };
    let last = -1;
    measures.add(() => {
      const r = section.getBoundingClientRect();
      box.top = r.top + scrollY;
      box.height = r.height;
      last = -1;
    });
    subs.add((y) => {
      const top = box.top - y;
      if (top + box.height < 0 || top > vh) return;
      const p = clamp(-top / Math.max(1, box.height - vh));
      if (Math.abs(p - last) < 0.00005) return;
      last = p;
      render(p, box, vh);
    });
    return box;
  }

  // In-page links. Menu sections use content-visibility: off-screen ones have estimated heights until
  // they render, so after a jump the target can move. Land, let nearby sections render, then re-aim.
  const offsetOf = (el) => -(parseFloat(getComputedStyle(el).scrollMarginTop) || 80);
  function jumpTo(target, smoothly) {
    if (target === 0) {
      if (lenis && smoothly) lenis.scrollTo(0, { duration: 1.4 });
      else scrollTo({ top: 0, behavior: 'instant' });
      return;
    }
    const offset = offsetOf(target);
    const snap = () => {
      const top = target.getBoundingClientRect().top + scrollY + offset;
      if (lenis) lenis.scrollTo(top, { immediate: true, force: true });
      else scrollTo({ top, behavior: 'instant' });
    };
    const settle = () => {
      snap();
      requestAnimationFrame(() => requestAnimationFrame(snap));
      setTimeout(snap, 250);
    };
    if (lenis && smoothly) lenis.scrollTo(target, { duration: 1.4, offset, onComplete: settle });
    else settle();
  }

  document.addEventListener('click', (ev) => {
    const a = ev.target.closest('a[href^="#"]');
    if (!a) return;
    const id = a.getAttribute('href');
    const target = id === '#top' ? 0 : document.querySelector(id);
    if (target == null) return;
    ev.preventDefault();
    jumpTo(target, true);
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
  // ---------- photo carousel hero: crossfade + slow zoom, pauses when hidden/hovered/reduced motion ----------
  const car = document.querySelector('[data-carousel]');
  if (car) {
    const slides = [...car.children];
    const dots = [...document.querySelectorAll('.hc__dot')];
    let i = 0;
    let timer = 0;
    const show = (n) => {
      i = (n + slides.length) % slides.length;
      slides.forEach((sl, k) => sl.classList.toggle('is-on', k === i));
      dots.forEach((d, k) => { d.classList.toggle('is-on', k === i); d.setAttribute('aria-current', k === i ? 'true' : 'false'); });
      warm(i); warm(i + 1); // this photo and the next one
    };
    const warm = (n) => {
      const img = slides[(n + slides.length) % slides.length].querySelector('img');
      if (img && img.dataset.src) { img.srcset = img.dataset.srcset; img.src = img.dataset.src; delete img.dataset.src; }
    };
    addEventListener('load', () => setTimeout(() => warm(1), 1200), { once: true });
    const play = () => { clearInterval(timer); if (!reduced) timer = setInterval(() => show(i + 1), 4500); };
    document.querySelector('.hc__nav')?.addEventListener('click', (e) => {
      const go = e.target.closest('[data-go]'); const step = e.target.closest('[data-step]');
      if (go) show(+go.dataset.go); else if (step) show(i + +step.dataset.step); else return;
      play();
    });
    const heroEl = document.querySelector('.hc');
    heroEl.addEventListener('mouseenter', () => clearInterval(timer));
    heroEl.addEventListener('mouseleave', play);
    document.addEventListener('visibilitychange', () => (document.hidden ? clearInterval(timer) : play()));
    document.querySelector('[data-hero-near]')?.addEventListener('click', () => setTimeout(() => document.querySelector('[data-nearest]:not(.has-results) [data-nearest-btn]')?.click(), 700));
    play();
  }
  if (hero && hero.querySelector('.burger')) {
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
    // Assembled y values were set by eye in tools/layer-align.html (2026-12-10), re-centred on the old midpoint.
    // cheese2 hides behind the bottom cheese tier when assembled and fades in as the burger comes apart.
    const PARTS = {
      crown:   { y: [-0.278, -1.12], x: 0.33, win: [0.06, 0.32], rot: -5, exitMul: 1.3 },
      patty1:  { y: [-0.114, -0.76], x: 0.22, win: [0.09, 0.35], rot: 2, exitMul: 1.2 },
      pickles: { y: [-0.124, -0.43], x: 0.11, win: [0.12, 0.38], rot: -2, exitMul: 1.1 },
      cheese1: { y: [0.019, -0.31], x: 0.11, win: [0.12, 0.38], rot: -2, exitMul: 1.1, s: 1.12 },
      club:    { y: [0.047, -0.08], x: 0.0, win: [0.15, 0.41], rot: 2, exitMul: 1.0 },
      patty2:  { y: [0.206, 0.25], x: -0.11, win: [0.18, 0.43], rot: -2, exitMul: 0.9 },
      cheese:  { y: [0.248, 0.56], x: -0.22, win: [0.20, 0.45], rot: 3, exitMul: 0.8 },
      cheese2: { y: [0.248, 0.61], x: -0.22, win: [0.20, 0.45], rot: 3, exitMul: 0.8, s: 1.12, appear: true },
      heel:    { y: [0.368, 0.92], x: -0.33, win: [0.22, 0.47], rot: 4, exitMul: 0.7 },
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

    let w = 0;
    measures.add(() => { w = burger.offsetWidth; });
    drive(hero, (p, box, vh) => {
      const mob = mobile.matches;
      // The last viewport of scroll is the hand-off: the paper apron climbs at exactly scroll speed,
      // so the intro (pulled up by -100svh in CSS) rides in on it with no empty frame.
      const ex0 = 1 - vh / Math.max(1, box.height - vh);
      const handoff = range(p, ex0, 1);
      const exit = smooth(handoff);
      const fadeOut = 1 - range(p, ex0 - 0.04, ex0 + 0.02);

      put(sky, 'transform', `translate3d(0, ${r2(lerp(0, -5, p))}vh, 0) scale(${r2(lerp(1.12, 1, easeOut(range(p, 0, 0.6))) * 100) / 100})`);
      put(word, 'transform', `translate3d(0, ${r2(lerp(0, -10, p) - exit * 18)}vh, 0) scale(${r2(lerp(1, 1.08, p) * 100) / 100})`);
      put(word, 'opacity', String(r2(1 - range(p, 0.3, 0.5))));

      const out = easeOut(range(p, 0.2, 0.36));
      put(copy, 'opacity', String(r2(1 - out)));
      put(copy, 'transform', `translate3d(0, ${r2(-out * 10)}vh, 0)`);
      put(copy, 'visibility', out > 0.995 ? 'hidden' : '');
      put(hint, 'opacity', String(r2(1 - range(p, 0.02, 0.08))));

      // Burger: from beside the copy to a little left of its start, leaving room for the tags (desktop).
      const move = easeOut(range(p, 0.2, 0.46));
      const bx = mob ? 0 : lerp(0, -14, move); // vw
      const by = mob ? lerp(0, -30, move) : 0; // vh
      const sc = lerp(1, mob ? 0.62 : 0.5, easeOut(range(p, 0.06, 0.44)));
      put(burger, 'transform', `translate3d(${r2(bx)}vw, ${r2(by - exit * 30)}vh, 0) scale(${r2(sc * 1000) / 1000})`);

      const pos = {};
      for (const [name, cfg] of Object.entries(PARTS)) {
        const t = smooth(range(p, cfg.win[0], cfg.win[1]));
        const y = lerp(cfg.y[0], cfg.y[1], t) * w - exit * vh * 0.9 * cfg.exitMul;
        const x = cfg.x * t * w * (mob ? 0.7 : 1);
        const rot = cfg.rot * t * (1 - exit);
        put(parts[name], 'transform', `translate3d(${r2(x)}px, calc(-50% + ${r2(y)}px), 0) rotate(${r2(rot)}deg) scale(${cfg.s || 1})`);
        const fadeIn = cfg.appear ? range(p, cfg.win[0], cfg.win[0] + 0.06) : 1;
        put(parts[name], 'opacity', String(r2(Math.min(fadeIn, 1 - range(p, 0.9, 1)))));
        pos[name] = { x, y };
      }

      // Tags: one after another — the line grows, then the pill slides out from behind it.
      if (!mob) LABEL_ORDER.forEach((name, i) => { // tags are hidden on phones
        const lab = labels[name];
        if (!lab) return;
        const a = 0.3 + i * 0.045;
        const line = easeOut(range(p, a, a + 0.035));
        const pill = easeOut(range(p, a + 0.02, a + 0.07));
        const { x, y } = pos[name];
        put(lab, 'opacity', String(r2(Math.min(1, line * 3) * fadeOut)));
        put(lab, 'transform', `translate3d(${r2(x + lerp(-16, 0, line))}px, calc(-50% + ${r2(y)}px), 0)`);
        put(lab.children[0], 'transform', `scaleX(${r2(line)})`);
        put(lab.children[1], 'clipPath', `inset(0 ${r2((1 - pill) * 100)}% 0 0 round 999px)`);
        put(lab.children[1], 'transform', `translate3d(${r2(lerp(-14, 0, pill))}px, 0, 0) scale(${r2(lerp(0.92, 1, pill))})`);
      });

      // BIG then MAC slide in from the left edge of the screen.
      const edge = -(vw * 0.6);
      const tb = easeOut(range(p, 0.34, 0.47));
      const tm = easeOut(range(p, 0.38, 0.52));
      put(feat.big, 'opacity', String(r2(Math.min(1, tb * 1.6) * fadeOut)));
      put(feat.big, 'transform', `translate3d(${r2(lerp(edge, 0, tb))}px, 0, 0) skewX(${r2(lerp(-12, 0, tb))}deg)`);
      put(feat.mac, 'opacity', String(r2(Math.min(1, tm * 1.6) * fadeOut)));
      put(feat.mac, 'transform', `translate3d(${r2(lerp(edge, 0, tm))}px, 0, 0) skewX(${r2(lerp(-12, 0, tm))}deg)`);
      const tp = easeOut(range(p, 0.44, 0.54));
      for (const el of [feat.label, feat.price, feat.single]) {
        put(el, 'opacity', String(r2(tp * fadeOut)));
        put(el, 'transform', `translate3d(0, ${r2(lerp(24, 0, tp))}px, 0)`);
      }
      if (p >= 0.47 && !counted) { counted = true; countUp(); }
      if (p < 0.42 && counted) { counted = false; cancelAnimationFrame(countRaf); feat.num.textContent = fmt(0); }

      put(apron, 'transform', `translate3d(0, ${r2(-handoff * vh)}px, 0)`);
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
    const intro = reelStage.querySelector('.reel__intro');
    let veil = null;
    let current = -1;

    // Geometry measured once (and on resize): card centres relative to the track, track's resting left edge.
    let base = 0;
    let travel = 0;
    let tx = 0;
    let centres = [];
    measures.add(() => {
      base = track.getBoundingClientRect().left - tx;
      travel = Math.max(0, track.offsetLeft + track.scrollWidth - vw * 0.94);
      centres = cards.map((c) => c.offsetLeft + c.offsetWidth / 2);
    });
    const parallax = !reduced && !lowEnd;

    drive(reelStage, (p) => {
      const k = smooth(range(p, 0.04, 0.96));
      tx = r2(-k * travel);
      // Focus line: on the first card at the start, on the last card at the end.
      const focus = base + lerp(centres[0], centres[centres.length - 1] - travel, k);
      // The shade that hides cards behind the heading comes in only once the cards start moving under it.
      const v = r2(range(-tx, 0, 40));
      if (v !== veil) { veil = v; intro.style.setProperty('--veil', v); }
      put(track, 'transform', `translate3d(${tx}px, 0, 0)`);

      let nearest = 0;
      let best = Infinity;
      centres.forEach((cx, i) => {
        const off = (base + tx + cx - focus) / vw;
        const a = clamp(Math.abs(off) * 1.6);
        put(cards[i], 'opacity', String(r2(1 - a * 0.55)));
        put(cards[i], 'transform', `scale(${r2((1 - a * 0.07) * 100) / 100})`);
        if (parallax) put(imgs[i], 'transform', `translate3d(${r2(off * -60)}px, 0, 0) scale(1.15)`);
        if (Math.abs(off) < best) { best = Math.abs(off); nearest = i; }
      });
      put(bar, 'transform', `scaleX(${r2(k)})`);
      if (nearest !== current) { current = nearest; now.textContent = String(nearest + 1).padStart(2, '0'); }
    });
  }

  // ---------- nav: paper once past the hero, hides on fast downward scroll ----------
  const nav = document.querySelector('[data-nav]');
  if (nav && hero) {
    let prevY = 0;
    let heroEnd = 0;
    let reel = [0, 0];
    let paper = null;
    let hidden = false;
    measures.add(() => {
      heroEnd = hero.offsetTop + hero.offsetHeight - vh * 0.6;
      reel = reelStage ? [reelStage.offsetTop - 80, reelStage.offsetTop + reelStage.offsetHeight - 80] : [0, 0];
    });
    subs.add((y) => {
      const onDark = y < heroEnd || (y > reel[0] && y < reel[1]);
      if (paper !== !onDark) { paper = !onDark; nav.classList.toggle('is-paper', paper); }
      const dy = y - prevY;
      if (Math.abs(dy) > 6) {
        const h = dy > 0 && y > vh * 1.2 && !onDark;
        if (h !== hidden) {
          hidden = h;
          nav.classList.toggle('is-hidden', h);
          document.documentElement.classList.toggle('nav-hidden', h); // the category bar moves up with it
        }
      }
      prevY = y;
    });
  }

  // Holiday garland (src/theme.py): the menu bar hangs below it at the top of the page, then slides up.
  if (nav && nav.classList.contains('is-top')) {
    const top = () => nav.classList.toggle('is-top', window.scrollY < 50);
    top();
    window.addEventListener('scroll', top, { passive: true });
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

  // ---------- category chips: arrows, and the active chip follows the section in view ----------
  const chips = new Map([...document.querySelectorAll('[data-chip]')].map((a) => [a.dataset.chip, a]));
  const chipBar = document.querySelector('.chips ul');
  if (chips.size && chipBar) {
    const bar = chipBar.parentElement;
    const list = [...chips.values()];
    const prevBtn = bar.querySelector('[data-chips-prev]');
    const nextBtn = bar.querySelector('[data-chips-next]');
    const PAD = 14;   // breathing room at the bar's edges (it fades out there)
    const AHEAD = 2;  // chips kept visible beyond the active one, on the side it is moving towards
    const STEP = 3;   // chips per arrow click
    const go = (left) => chipBar.scrollTo({ left: Math.max(0, left), behavior: reduced ? 'auto' : 'smooth' });

    const arrows = () => {
      const max = chipBar.scrollWidth - chipBar.clientWidth;
      bar.classList.toggle('has-overflow', max > 1);
      const atStart = chipBar.scrollLeft <= 1;
      const atEnd = chipBar.scrollLeft >= max - 1;
      bar.classList.toggle('more-l', !atStart);
      bar.classList.toggle('more-r', !atEnd);
      if (prevBtn) prevBtn.disabled = atStart;
      if (nextBtn) nextBtn.disabled = atEnd;
    };
    let arrowRaf = 0;
    chipBar.addEventListener('scroll', () => { cancelAnimationFrame(arrowRaf); arrowRaf = requestAnimationFrame(arrows); }, { passive: true });
    addEventListener('resize', arrows, { passive: true });
    if ('ResizeObserver' in window) new ResizeObserver(arrows).observe(chipBar);
    arrows();

    // Arrow click: move by a few chips, landing on a chip edge.
    const step = (dir) => {
      const sl = chipBar.scrollLeft;
      const first = Math.max(0, list.findIndex((c) => c.offsetLeft >= sl + PAD - 2));
      const i = Math.min(list.length - 1, Math.max(0, first + dir * STEP));
      go(list[i].offsetLeft - PAD);
    };
    prevBtn?.addEventListener('click', () => step(-1));
    nextBtn?.addEventListener('click', () => step(1));

    // Keep the active chip in view with AHEAD neighbours on the side it moved towards. Scrolls only when needed.
    const reveal = (i, dir) => {
      const a = list[i];
      const view = chipBar.clientWidth;
      const sl = chipBar.scrollLeft;
      let left = sl;
      if (dir >= 0) {
        const lead = list[Math.min(list.length - 1, i + AHEAD)];
        const right = lead.offsetLeft + lead.offsetWidth + PAD;
        if (right > left + view) left = right - view;
        if (a.offsetLeft - PAD < left) left = a.offsetLeft - PAD;
      } else {
        const lead = list[Math.max(0, i - AHEAD)];
        if (lead.offsetLeft - PAD < left) left = lead.offsetLeft - PAD;
        const right = a.offsetLeft + a.offsetWidth + PAD;
        if (right > left + view) left = right - view;
      }
      if (Math.abs(left - sl) > 1) go(left);
    };

    if ('IntersectionObserver' in window) {
      let active = -1;
      const io = new IntersectionObserver((entries) => {
        for (const en of entries) {
          if (!en.isIntersecting) continue;
          const a = chips.get(en.target.id);
          const i = list.indexOf(a);
          if (i < 0 || i === active) continue;
          const dir = active < 0 ? 1 : Math.sign(i - active);
          list[active]?.classList.remove('is-active');
          a.classList.add('is-active');
          active = i;
          reveal(i, dir);
        }
      }, { rootMargin: '-35% 0px -60% 0px' });
      document.querySelectorAll('.cat').forEach((sec) => io.observe(sec));
    }
  }

  start();

  // Deep links (#hampurilaiset, #ukk …) from search results or shared URLs: land on the section.
  if (location.hash.length > 1) {
    const target = document.getElementById(decodeURIComponent(location.hash.slice(1)));
    if (target) {
      const jump = () => jumpTo(target, false);
      requestAnimationFrame(jump);
      addEventListener('load', jump, { once: true }); // again once images have set the layout
    }
  }
})();
