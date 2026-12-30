/* Restaurant maps, live open/closed status, finder search + filters, distance from the visitor.
   Data: window.MCD_PLACES (places-data.js, built by src/places.py from McDonald's official restaurant finder).
   The visitor's location never leaves the browser. Leaflet is loaded only when a map comes near the screen. */
(() => {
  'use strict';
  const D = window.MCD_PLACES;
  if (!D) return;
  const html = document.documentElement;
  const lang = html.lang === 'en' ? 'en' : 'fi';
  const ROOT = html.dataset.root || '/';
  const T = {
    fi: { open: 'Auki nyt', closes: 'sulkeutuu', closed: 'Suljettu', opens: 'avautuu', opensDay: (d, t) => `avautuu ${d} ${t}`, unknown: 'Aukioloajat: katso virallinen ravintolahaku', day: 'Ravintolahaun mukaan auki 24 h, tarkista', odd: 'Pyhäaika, tarkista ajat ravintolasta · normaalisti: ',
      km: 'km', away: 'päässä', locating: 'Haetaan sijaintia…', denied: 'Sijaintia ei saatu. Salli sijainti selaimessa tai hae kaupungilla.', page: 'Ravintolan sivu', route: 'Reittiohjeet',
      days: ['ma', 'ti', 'ke', 'to', 'pe', 'la', 'su'], today: 'tänään', tomorrow: 'huomenna', near: 'Lähimmät ravintolat', noResults: 'Ei osumia.', all: 'Näytä kaikki ravintolat' },
    en: { open: 'Open now', closes: 'closes', closed: 'Closed', opens: 'opens', opensDay: (d, t) => `opens ${d} ${t}`, unknown: 'Hours: see the official restaurant finder', day: 'Open 24 h per the official finder, check first', odd: 'Holiday, check hours with the restaurant · normally: ',
      km: 'km', away: 'away', locating: 'Finding your location…', denied: "Couldn't get your location. Allow location in the browser or search by city.", page: 'Restaurant page', route: 'Directions',
      days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'], today: 'today', tomorrow: 'tomorrow', near: 'Nearest restaurants', noResults: 'No matches.', all: 'Show all restaurants' },
  }[lang];
  const bySlug = Object.fromEntries(D.places.map((p) => [p.s, p]));
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // ---------- time in Finland ----------
  function nowFi() {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Helsinki', weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false })
      .formatToParts(new Date()).map((p) => [p.type, p.value]));
    const day = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(parts.weekday);
    return { day, min: (+parts.hour % 24) * 60 + +parts.minute };
  }
  const toMin = (s) => { const [h, m] = s.split(':').map(Number); return h * 60 + m; };
  // status: {state: 'open'|'closed'|'unknown', text}
  function weekStatus(p) {
    const H = p.h;
    if (!H || !H.some((x) => x && x[1])) return { state: 'unknown', text: p.x ? T.day : T.unknown };
    const { day, min } = nowFi();
    // open from today's span, or still open from yesterday's overnight span
    const span = (d) => H[(d + 7) % 7];
    const y = span(day - 1);
    if (y && y[1] && toMin(y[1]) <= toMin(y[0]) && min < toMin(y[1])) return { state: 'open', text: `${T.open} · ${T.closes} ${y[1]}` };
    const s = span(day);
    if (s && s[1]) {
      const o = toMin(s[0]); let c = toMin(s[1]); const overnight = c <= o;
      if (min >= o && (overnight || min < c)) return { state: 'open', text: `${T.open} · ${T.closes} ${s[1]}` };
      if (min < o) return { state: 'closed', text: `${T.closed} · ${T.opens} ${s[0]}` };
    }
    for (let k = 1; k <= 7; k++) {
      const n = span(day + k);
      if (n) return { state: 'closed', text: `${T.closed} · ${T.opensDay(k === 1 ? T.tomorrow : T.days[(day + k) % 7], n[0])}` };
    }
    return { state: 'unknown', text: T.unknown };
  }
  // Public holidays and their eves: the weekly hours may not hold, so say so instead of a plain "open now".
  const isOdd = () => (D.odd || []).includes(new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Helsinki' }).format(new Date()));
  function status(p) {
    const st = weekStatus(p);
    return st.state !== 'unknown' && isOdd() ? { state: 'unknown', text: T.odd + st.text.charAt(0).toLowerCase() + st.text.slice(1) } : st;
  }
  function paintStatus() {
    document.querySelectorAll('[data-status]').forEach((el) => {
      const p = bySlug[el.dataset.status];
      if (!p) return;
      const st = status(p);
      el.textContent = st.text;
      el.dataset.state = st.state;
      el.closest('[data-place]')?.setAttribute('data-open', st.state === 'open' ? '1' : '0');
    });
    const { day } = nowFi(); // highlight today in hour tables
    document.querySelectorAll('.pl-hours tr[data-day]').forEach((tr) => tr.classList.toggle('is-today', +tr.dataset.day === day));
  }
  paintStatus();
  setInterval(paintStatus, 60000);

  // ---------- distance ----------
  const rad = (d) => (d * Math.PI) / 180;
  function km(a, b) {
    const h = Math.sin(rad(b.la - a.la) / 2) ** 2 + Math.cos(rad(a.la)) * Math.cos(rad(b.la)) * Math.sin(rad(b.lo - a.lo) / 2) ** 2;
    return 2 * 6371 * Math.asin(Math.sqrt(h));
  }
  const fmtKm = (v) => { const s = v < 10 ? v.toFixed(1) : v.toFixed(0); return (lang === 'fi' ? s.replace('.', ',') : s) + ' km'; };
  let me = null;
  function locate() {
    return new Promise((res, rej) => {
      if (me) return res(me);
      if (!navigator.geolocation) return rej(new Error('no geo'));
      navigator.geolocation.getCurrentPosition((pos) => { me = { la: pos.coords.latitude, lo: pos.coords.longitude }; res(me); }, rej, { enableHighAccuracy: false, timeout: 12000, maximumAge: 300000 });
    });
  }
  function applyDistances() {
    if (!me) return;
    document.querySelectorAll('[data-dist]').forEach((el) => {
      const p = bySlug[el.dataset.dist];
      if (!p) return;
      el.textContent = `${fmtKm(km(me, p))} ${T.away}`;
      el.hidden = false;
    });
    document.querySelectorAll('[data-sortable]').forEach((ul) => {
      [...ul.children].sort((a, b) => km(me, bySlug[a.dataset.place]) - km(me, bySlug[b.dataset.place])).forEach((li) => ul.appendChild(li));
    });
    maps.forEach((m) => m.showMe && m.showMe());
  }
  // "Near me" is a switch: the second press shows every restaurant again (original order, whole map, no distances).
  const order = new Map([...document.querySelectorAll('[data-sortable]')].map((ul) => [ul, [...ul.children]]));
  let nearOn = false;
  function setNear(on) {
    nearOn = on;
    document.querySelectorAll('[data-use-location], [data-nearest-btn]').forEach((b) => {
      b.dataset.label ||= b.textContent;
      b.textContent = on ? T.all : b.dataset.label;
    });
    if (on) return applyDistances();
    document.querySelectorAll('[data-dist]').forEach((el) => { el.hidden = true; });
    order.forEach((lis, ul) => lis.forEach((li) => ul.appendChild(li)));
    const list = document.querySelector('[data-nearest-list]');
    if (list) { list.innerHTML = ''; list.closest('[data-nearest]').classList.remove('has-results'); }
    maps.forEach((m) => m.showAll());
  }
  document.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-use-location], [data-nearest-btn], [data-distance]');
    if (!btn) return;
    const single = btn.matches('[data-distance]'); // restaurant page: only shows the distance, nothing to switch back
    if (!single && nearOn) { setNear(false); return; }
    const label = btn.textContent;
    btn.textContent = T.locating;
    btn.disabled = true;
    try {
      await locate();
      btn.textContent = label;
      btn.parentElement.querySelector('.pl-geo-msg')?.remove();
      if (single) applyDistances(); else { fillNearest(); setNear(true); }
    } catch { btn.textContent = label; alertBox(btn, T.denied); }
    btn.disabled = false;
  });
  function alertBox(near, msg) {
    let n = near.parentElement.querySelector('.pl-geo-msg');
    if (!n) { n = document.createElement('p'); n.className = 'pl-geo-msg'; n.setAttribute('role', 'status'); near.parentElement.appendChild(n); }
    n.textContent = msg;
  }

  // ---------- finder: search + filters ----------
  const finder = document.querySelector('[data-finder]');
  if (finder) {
    const input = finder.querySelector('[data-search]');
    const count = finder.querySelector('[data-count]');
    const active = new Set();
    const run = () => {
      const q = (input.value || '').trim().toLowerCase();
      let n = 0;
      finder.querySelectorAll('.pl-list > [data-place]').forEach((li) => {
        const feats = li.dataset.feat || '';
        let ok = !q || li.dataset.q.includes(q);
        for (const f of active) ok = ok && (f === 'open' ? li.dataset.open === '1' : feats.includes(f));
        li.hidden = !ok;
        if (ok) n++;
      });
      count.textContent = n;
      maps.forEach((m) => m.filter && m.filter((s) => !finder.querySelector(`.pl-list > [data-place="${s}"]`)?.hidden));
    };
    input.addEventListener('input', run);
    finder.querySelectorAll('[data-filter]').forEach((b) => b.addEventListener('click', () => {
      const f = b.dataset.filter;
      active.has(f) ? active.delete(f) : active.add(f);
      b.setAttribute('aria-pressed', active.has(f));
      run();
    }));
  }

  // ---------- maps (Leaflet, loaded lazily) ----------
  const maps = [];
  let leaflet = null;
  function loadLeaflet() {
    if (leaflet) return leaflet;
    leaflet = new Promise((res, rej) => {
      const css = document.createElement('link');
      css.rel = 'stylesheet';
      css.href = ROOT + 'assets/vendor/leaflet/leaflet.css';
      document.head.appendChild(css);
      const s = document.createElement('script');
      s.src = ROOT + 'assets/vendor/leaflet/leaflet.js';
      s.onload = () => res(window.L);
      s.onerror = rej;
      document.head.appendChild(s);
    });
    return leaflet;
  }
  const pin = (Lf, hl) => Lf.divIcon({ className: 'pl-pin' + (hl ? ' pl-pin--hl' : ''), html: '<span></span>', iconSize: hl ? [30, 30] : [22, 22], iconAnchor: hl ? [15, 28] : [11, 21], popupAnchor: [0, -22] });
  function popup(p) {
    const st = status(p);
    const route = `https://www.google.com/maps/dir/?api=1&destination=${p.la},${p.lo}`;
    return `<div class="pl-pop"><b>McDonald's ${esc(p.n)}</b><span>${esc(p.a)}, ${esc(p.c)}</span><em data-state="${st.state}">${esc(st.text)}</em>
      <span class="pl-pop__links"><a href="${esc(ROOT + p.u[lang])}">${T.page}</a> · <a href="${route}" target="_blank" rel="noopener noreferrer">${T.route} ↗</a>${p.t ? ` · <a href="tel:${esc(p.t)}">${esc(p.p)}</a>` : ''}</span></div>`;
  }
  async function initMap(el) {
    const Lf = await loadLeaflet();
    const [kind, arg] = el.dataset.map.split(':');
    let list = D.places;
    let focus = null;
    if (kind === 'city') list = D.places.filter((p) => p.c === arg);
    if (kind === 'place') { focus = bySlug[arg]; list = D.places; }
    const map = Lf.map(el, { scrollWheelZoom: false, zoomControl: true, attributionControl: true });
    Lf.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>' }).addTo(map);
    const markers = new Map();
    list.forEach((p) => {
      const m = Lf.marker([p.la, p.lo], { icon: pin(Lf, focus && p.s === focus.s), title: `McDonald's ${p.n}` }).addTo(map).bindPopup(() => popup(p));
      markers.set(p.s, m);
    });
    if (focus) map.setView([focus.la, focus.lo], 14);
    const all = () => map.fitBounds(Lf.latLngBounds(list.map((p) => [p.la, p.lo])).pad(0.08));
    if (!focus) all();
    map.on('focus click', () => map.scrollWheelZoom.enable());
    let meMarker = null;
    const api = {
      filter(keep) { markers.forEach((m, s) => (keep(s) ? m.addTo(map) : m.remove())); },
      showMe() {
        if (!me) return;
        if (!meMarker) meMarker = Lf.circleMarker([me.la, me.lo], { radius: 8, color: '#1c0a07', weight: 3, fillColor: '#D4873A', fillOpacity: 1 }).addTo(map);
        if (!focus) {
          const nearest = [...D.places].sort((a, b) => km(me, a) - km(me, b)).slice(0, 3);
          map.fitBounds(Lf.latLngBounds([[me.la, me.lo], ...nearest.map((p) => [p.la, p.lo])]).pad(0.25));
        }
      },
      showAll() {
        meMarker?.remove();
        meMarker = null;
        map.closePopup();
        if (!focus) all();
      },
    };
    maps.push(api);
    if (me && (nearOn || focus)) api.showMe();
    // Hovering a card highlights its marker
    document.querySelectorAll('[data-place]').forEach((li) => li.addEventListener('mouseenter', () => markers.get(li.dataset.place)?.openPopup()));
  }
  const io = 'IntersectionObserver' in window ? new IntersectionObserver((entries) => {
    entries.forEach((en) => { if (en.isIntersecting) { io.unobserve(en.target); initMap(en.target); } });
  }, { rootMargin: '300px 0px' }) : null;
  document.querySelectorAll('[data-map]').forEach((el) => (io ? io.observe(el) : initMap(el)));

  // ---------- main page: nearest restaurants widget (switched by setNear) ----------
  function fillNearest() {
    const near = document.querySelector('[data-nearest]');
    if (!near) return;
    const list = [...D.places].sort((a, b) => km(me, a) - km(me, b)).slice(0, 4);
    near.querySelector('[data-nearest-list]').innerHTML = list.map((p) => {
      const st = status(p);
      return `<li><a href="${esc(ROOT + p.u[lang])}"><b>McDonald's ${esc(p.n)}</b><span>${esc(p.a)}, ${esc(p.c)}</span></a>
        <em data-state="${st.state}">${esc(st.text)}</em><strong>${fmtKm(km(me, p))}</strong></li>`;
    }).join('');
    near.classList.add('has-results');
  }
})();
