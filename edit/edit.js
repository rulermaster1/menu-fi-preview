/* SEO edit mode. PREVIEW COPY ONLY: build.py --preview adds it, --export (ravintolamenu.com) never does.
   Nothing here changes the site. It collects change requests and sends them to the owner's Google Sheet
   (Apps Script, see src/edit/Code.gs). All text that comes from the sheet or the page is shown as plain text. */
(() => {
  'use strict';
  const C = window.SEO_EDIT || {};
  const LIVE = 'https://ravintolamenu.com';
  const PATH = '/' + location.pathname.slice((C.base || '').length).replace(/^\/+/, '').replace(/index\.html$/, '');
  const LANG = document.documentElement.lang === 'en' ? 'en' : 'fi';
  const store = {
    get(k, d) { try { return JSON.parse(localStorage.getItem('seo-edit-' + k)) ?? d; } catch { return d; } },
    set(k, v) { try { localStorage.setItem('seo-edit-' + k, JSON.stringify(v)); } catch { /* private window */ } },
  };
  let user = store.get('user', null);
  // Several people can share a computer: names are remembered here, and everyone has their own list of unsent changes.
  let names = store.get('names', []);
  const queueKey = (name) => 'queue:' + name.toLowerCase();
  const loadQueue = () => (user ? store.get(queueKey(user.name), []) : []);
  const saveQueue = () => { if (user) store.set(queueKey(user.name), queue); };
  const savedName = (n) => names.find((x) => x.toLowerCase() === n.toLowerCase()) || n; // "anna" and "Anna" are the same person
  function remember(n) { if (!names.includes(n)) { names = [...names, n]; store.set('names', names); } }
  if (user) { // from before names were saved
    remember(user.name);
    const old = store.get('queue', null);
    if (old) { store.set(queueKey(user.name), [...store.get(queueKey(user.name), []), ...old]); localStorage.removeItem('seo-edit-queue'); }
  }
  let queue = loadQueue();
  let editing = false;
  let picked = null; // {el, sel}
  let sitePages = null;

  const TYPES = { text: 'Change text', insert: 'Add new text', remove: 'Remove', link: 'Add link', 'link-edit': 'Change link', 'link-remove': 'Remove link',
    keyword: 'Add keyword', image: 'Image', comment: 'Comment', ai: 'AI request', meta: 'Title and description', 'new-page': 'New page or post', site: 'Whole site' };
  const PRICE = /\d+[.,]\d\d\s?€|€\s?\d+[.,]\d\d/;

  // ---------- small helpers ----------
  function h(tag, props = {}, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k in el && k !== 'list') el[k] = v;
      else el.setAttribute(k, v);
    }
    el.append(...kids.flat().filter((x) => x != null && x !== false && x !== 0));
    return el;
  }
  const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  const short = (s, n = 110) => (clean(s).length > n ? clean(s).slice(0, n - 1) + '…' : clean(s));
  const plain = (s) => clean(s).toLowerCase().replace(/['’®™]/g, ''); // people search "mcdonalds", the site says McDonald's
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const meta = (n) => document.querySelector(`meta[name="${n}"]`)?.content || '';

  // Link address: a page on this site ("/big-mac-hinta/") or a full http(s) address. Returns null when it isn't valid.
  function address(v) {
    v = clean(v);
    if (!v) return null;
    if (v.startsWith(LIVE)) v = v.slice(LIVE.length) || '/';
    if (C.base && v.startsWith(location.origin + C.base)) v = v.slice((location.origin + C.base).length) || '/';
    if (/^\/(?!\/)\S*$/.test(v)) return v;
    if (/^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(v)) v = 'https://' + v;
    try { const u = new URL(v); return /^https?:$/.test(u.protocol) && u.hostname.includes('.') ? u.href : null; } catch { return null; }
  }
  const livePath = (a) => address(new URL(a.getAttribute('href'), location.href).href) || a.getAttribute('href');

  async function api(action, data = {}) {
    // text/plain keeps this a "simple" request, which is what Apps Script web apps can answer across sites
    const r = await fetch(C.endpoint, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ action, code: user?.code, name: user?.name, ...data }) });
    const j = await r.json();
    if (j.denied && user) { setUser(null); login(); } // link turned off: lock the tools, keep unsent work
    if (!j.ok) throw new Error(j.error || 'The sheet did not accept it.');
    return j;
  }
  async function pages() {
    sitePages ||= fetch(`${C.base}/edit/pages.json?v=${C.build}`).then((r) => r.json());
    return sitePages;
  }

  // ---------- frame ----------
  const host = h('div', { id: 'seo-edit', 'data-lenis-prevent': '' });
  const root = host.attachShadow({ mode: 'open' });
  root.append(h('link', { rel: 'stylesheet', href: `${C.base}/edit/edit.css?v=${C.build}` }));
  const bar = h('div', { class: 'bar', role: 'toolbar', 'aria-label': 'SEO edit mode' });
  const panel = h('aside', { class: 'panel', hidden: true, 'aria-label': 'SEO edit panel' });
  const toast = h('div', { class: 'toast', role: 'status' });
  root.append(bar, panel, toast);
  document.body.append(host);
  // Marks on the page itself
  document.head.append(h('style', { textContent: `
    html.seo-on main *, html.seo-on footer * { cursor: crosshair !important; }
    .seo-hover { outline: 2px dashed #2563eb !important; outline-offset: 3px; }
    .seo-picked { outline: 3px solid #2563eb !important; outline-offset: 3px; }
    .seo-changed { outline: 2px solid #16a34a !important; outline-offset: 3px; }
    .seo-ai { outline: 3px solid #9333ea !important; outline-offset: 3px; }
    .seo-gone { text-decoration: line-through !important; opacity: .45 !important; }
    seo-insert { display: block; margin: .6em 0; padding: .5em .7em; white-space: pre-wrap; background: #dcfce7; color: #14532d; border-radius: 8px; }
    a.seo-newlink { background: #dcfce7 !important; color: #14532d !important; text-decoration: underline !important; }
    html.seo-links a[data-seo-kind="in"] { outline: 2px solid #2563eb !important; } html.seo-links a[data-seo-kind="out"] { outline: 2px solid #dc2626 !important; }` }));

  let toastTimer;
  function say(msg, bad) {
    toast.textContent = msg;
    toast.className = 'toast is-on' + (bad ? ' is-bad' : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toast.className = 'toast'; }, bad ? 7000 : 3200);
  }
  let view = null;
  function open(name, title, ...body) {
    if (name !== 'ai') clearAi();
    view = name;
    panel.replaceChildren(
      h('header', {}, h('h2', { textContent: title }), h('button', { class: 'x', type: 'button', 'aria-label': 'Close', textContent: '×', onclick: close })),
      h('div', { class: 'body' }, ...body));
    panel.hidden = false;
    drawBar();
  }
  function close() { clearAi(); panel.hidden = true; view = null; pick(null); drawBar(); }

  function drawBar() {
    if (!user) {
      bar.replaceChildren(h('button', { type: 'button', class: 'main', textContent: '✎ Edit mode', onclick: () => login() }));
      return;
    }
    const b = (name, label, fn, extra = '') => h('button', { type: 'button', class: (view === name ? 'is-on ' : '') + extra, textContent: label, onclick: () => (view === name ? close() : fn()) });
    bar.replaceChildren(
      h('button', { type: 'button', class: 'main' + (editing ? ' is-on' : ''), 'aria-pressed': String(editing), textContent: editing ? '✎ Editing' : '✎ Edit', title: 'Editing: click anything on the page to change it. Off: links work normally.', onclick: () => setEditing(!editing) }),
      b('user', `👤 ${short(user.name, 18)}`, userPanel),
      b('ai', '✨ AI', aiPanel), b('seo', 'Title & keywords', seoPanel), b('check', 'Check page', checkPanel), b('new', 'New page', newPanel), b('bulk', 'Bulk', bulkPanel),
      b('pages', 'Pages', pagesPanel), b('sent', 'Sent', sentPanel), b('queue', `My changes (${queue.length})`, queuePanel, queue.length ? 'go' : ''));
  }

  // ---------- form pieces ----------
  const field = (label, input, hint) => h('label', { class: 'f' }, h('span', { textContent: label }), input, hint && h('small', { textContent: hint }));
  const input = (value = '', props = {}) => h('input', { type: 'text', value, autocomplete: 'off', ...props });
  const area = (value = '', rows = 4, props = {}) => h('textarea', { value, rows, ...props });
  const select = (opts, value) => h('select', { value }, Object.entries(opts).map(([v, t]) => h('option', { value: v, textContent: t, selected: v === value })));
  const note = (t, cls = '') => h('p', { class: 'note ' + cls, textContent: t });
  const btn = (t, onclick, cls = 'primary') => h('button', { type: 'button', class: 'btn ' + cls, textContent: t, onclick });
  function counter(el, lo, hi) {
    const out = h('small', { class: 'count' });
    const run = () => { const n = clean(el.value).length; out.textContent = `${n} characters (aim for ${lo} to ${hi})`; out.classList.toggle('bad', n < lo || n > hi); };
    el.addEventListener('input', run);
    run();
    return out;
  }
  // Address box with a search over this site's own pages
  function linkPicker(value = '') {
    const box = input(value, { placeholder: 'Search our pages or paste a web address' });
    const list = h('ul', { class: 'picks' });
    const info = h('small', {});
    const show = async () => {
      const q = clean(box.value).toLowerCase();
      const all = await pages().catch(() => []);
      const a = address(box.value);
      const hit = a && all.find((p) => p.path === a.split('#')[0]);
      info.className = '';
      info.textContent = '';
      if (hit) info.textContent = hit.soon ? `Our page, but it's not live yet (planned ${hit.soon}). The link starts working then.` : `Our page: ${hit.title}`;
      else if (a && a.startsWith('/')) { info.textContent = "This page doesn't exist on our site."; info.className = 'bad'; } else if (a) info.textContent = 'Another website.';
      const found = q.length > 1 && !hit ? all.filter((p) => q.split(' ').every((w) => (p.title + ' ' + p.path).toLowerCase().includes(w))).slice(0, 8) : [];
      list.replaceChildren(...found.map((p) => h('li', {}, h('button', { type: 'button', onclick: () => { box.value = p.path; show(); } }, h('b', { textContent: p.title }), h('span', { textContent: p.path })))));
    };
    box.addEventListener('input', show);
    if (value) show();
    return { box, el: h('div', {}, field('Link to', box), info, list) };
  }
  const RELS = { '': 'Normal link', sponsored: 'Paid or sponsored link', nofollow: 'Nofollow' };

  // ---------- access ----------
  // The key arrives once in the link (#key=..., the part after # is never sent to a web server), is taken out of the address bar
  // right away and remembered in this browser. The Google Sheet checks it on every request, so the page itself holds no secret.
  const LOCAL = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
  const keyIn = (v) => (String(v).match(/(?:#key=|^\s*)([a-z0-9]{20,64})\s*$/) || [])[1] || '';
  // Everything that belongs to one person changes together. fromOtherTab: another tab already saved it.
  function setUser(u, fromOtherTab) {
    user = u;
    if (u) remember(u.name);
    if (!fromOtherTab) store.set('user', u);
    queue = loadQueue();
    if (!u) setEditing(false);
    close();
    render();
  }
  const nameList = (list, onpick) => h('div', { class: 'names' }, list.map((n) => {
    const k = store.get(queueKey(n), []).length;
    return h('button', { type: 'button', onclick: () => onpick(n) }, h('b', { textContent: n }), k > 0 && h('span', { textContent: `${k} unsent` }));
  }));
  function userPanel() {
    pick(null);
    const others = names.filter((n) => n !== user.name);
    const go = (n) => { setUser({ ...user, name: n }); setEditing(true); say(`Hi ${n}! Changes now go under your name.`); };
    const other = input('', { placeholder: 'Your name', maxLength: 60 }); const mine = input(user.name, { maxLength: 60 });
    open('user', user.name, note('Changes you make are sent under this name.'),
      h('h3', { textContent: 'Someone else using this computer?' }), others.length && nameList(others, go),
      h('form', { onsubmit: (e) => { e.preventDefault(); const n = clean(other.value); if (!n) return say('Type a name first.', true); go(savedName(n)); } }, field(others.length ? 'Or add a new name' : 'Their name', other), h('button', { class: 'btn primary', textContent: 'Switch' })),
      h('h3', { textContent: 'Change your name' }),
      h('form', { onsubmit: (e) => {
        e.preventDefault();
        const n = clean(mine.value); const old = user.name;
        if (!n || n === old) return say('Type the new name first.', true);
        if (names.some((x) => x !== old && x.toLowerCase() === n.toLowerCase())) return say('Someone here already uses that name. Pick it from the list instead.', true);
        const moved = queue;
        localStorage.removeItem('seo-edit-' + queueKey(old));
        store.set(queueKey(n), moved);
        names = names.map((x) => (x === old ? n : x));
        store.set('names', names);
        setUser({ ...user, name: n });
        say('Name changed. Requests already sent keep the old name.');
      } }, field('Name', mine), h('button', { class: 'btn ghost', textContent: 'Change name' })),
      others.length && h('details', {}, h('summary', { textContent: 'Remove a saved name' }), nameList(others, (n) => {
        if (store.get(queueKey(n), []).length) return say(`${n} still has unsent changes. Switch to ${n} and send or delete them first.`, true);
        names = names.filter((x) => x !== n);
        store.set('names', names);
        localStorage.removeItem('seo-edit-' + queueKey(n));
        userPanel();
      })),
      h('h3', { textContent: 'Sign out' }), note(`Locks the tools on this computer. You'll need your access link to get back in.${queue.length ? ` Your ${queue.length} unsent change${queue.length === 1 ? ' stays' : 's stay'} saved here.` : ''}`),
      btn('Sign out', () => { setUser(null); login(); say('Signed out.'); }, 'ghost'));
  }
  function login(given = '') {
    if (!C.endpoint && !LOCAL) return open('login', 'Edit mode', note("Editing isn't switched on yet."));
    const name = input('', { placeholder: 'Your name', maxLength: 60 });
    const key = h('input', { type: 'password', autocomplete: 'off', placeholder: 'Paste your access link or key' });
    const go = async (e) => {
      e.preventDefault();
      if (!clean(name.value)) return say('Type your name first.', true);
      user = { name: savedName(clean(name.value)), code: given || keyIn(key.value) };
      if (C.endpoint) {
        if (!user.code) { user = null; return say("That doesn't look like an access link.", true); }
        const u = user;
        user = null; // stays locked until the sheet has said yes
        try {
          const r = await fetch(C.endpoint, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ action: 'check', code: u.code }) }).then((x) => x.json());
          if (!r.ok) { given = ''; login(); return say(r.error, true); }
        } catch { return say("Couldn't reach the sheet. Try again.", true); }
        user = u;
      }
      const first = !names.includes(user.name);
      setUser(user);
      setEditing(true);
      if (first) help(); else say(`Hi ${user.name}!`);
    };
    open('login', 'Edit mode', note('Suggest changes to the site here. Nothing changes on the live site until the owner approves it.'),
      names.length > 0 && h('div', {}, h('h3', { textContent: 'Who are you?' }), nameList(names, (n) => { name.value = n; if (given || !C.endpoint || keyIn(key.value)) name.form.requestSubmit(); else { say(`Now paste your access link, ${n}.`); key.focus(); } })),
      h('form', { onsubmit: go }, field(names.length ? 'Or type a new name' : 'Name', name, 'So we know who asked for what.'), C.endpoint && !given && field('Access link', key, 'You only need it once in this browser.'), h('button', { class: 'btn primary', textContent: 'Start' })));
    name.focus();
  }
  function help() {
    open('help', 'How it works', h('ol', { class: 'steps' },
      h('li', { textContent: 'Click any text, link or picture on the page. To change only a few words, select them first.' }),
      h('li', { textContent: 'Pick what you want: new text, a link, a keyword, remove it, or a comment.' }),
      h('li', { textContent: 'Use "Title & keywords" for the Google title, description and target keywords.' }),
      h('li', { textContent: 'Press "My changes", look them over and press Send.' })),
    note('Press "✎ Editing" to turn it off when you want to click links and move around. Your unsent changes stay in this browser.'),
    note('Sharing this computer? Press your name in the bar to switch to someone else or sign out.'),
    btn('Got it', close));
  }

  // ---------- picking things on the page ----------
  const BLOCK = 'h1,h2,h3,h4,h5,h6,p,li,td,th,dt,dd,figcaption,summary,blockquote,label,button,img';
  function blockOf(t) {
    if (!(t instanceof Element)) t = t?.parentElement;
    if (!t || host.contains(t) || !t.closest('main, footer, header')) return null;
    if (t.closest('svg')) t = t.closest('svg').parentElement;
    let el = t.closest(BLOCK) || t;
    if (!t.closest(BLOCK) && t.closest('a')) el = t.closest('a');
    if (el.matches('img')) return el;
    return clean(el.innerText).length && clean(el.innerText).length < 3000 ? el : null;
  }
  function selectorOf(el) {
    const parts = [];
    for (let e = el; e && e !== document.body; e = e.parentElement) {
      if (e.id && document.querySelectorAll('#' + CSS.escape(e.id)).length === 1) { parts.unshift('#' + CSS.escape(e.id)); break; }
      const same = [...e.parentElement.children].filter((x) => x.tagName === e.tagName);
      parts.unshift(e.tagName.toLowerCase() + (same.length > 1 ? `:nth-of-type(${same.indexOf(e) + 1})` : ''));
    }
    return parts.join(' > ');
  }
  function headingOf(el) {
    let last = '';
    for (const x of document.querySelectorAll('main h1, main h2, main h3')) {
      if (x === el || x.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) last = clean(x.textContent); else break;
    }
    return last;
  }
  function pick(el, sel = '') {
    document.querySelectorAll('.seo-picked, .seo-hover').forEach((x) => x.classList.remove('seo-picked', 'seo-hover'));
    picked = el ? { el, sel } : null;
    el?.classList.add('seo-picked');
  }
  function setEditing(on) {
    editing = on;
    document.documentElement.classList.toggle('seo-on', on);
    // closed accordions would hide text that can be edited
    if (on) document.querySelectorAll('main details:not([open])').forEach((d) => { d.open = true; });
    if (!on) { pick(null); if (view === 'ai') close(); }
    drawBar();
  }
  const inside = (e) => e.composedPath().includes(host);
  // The site's own buttons and links must not react while editing
  for (const ev of ['click', 'auxclick', 'submit']) {
    window.addEventListener(ev, (e) => {
      if (!editing || inside(e)) return;
      if (ev === 'click' && !e.target.closest?.('main, footer, header')) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (ev !== 'click') return;
      const s = getSelection();
      const text = s && !s.isCollapsed ? clean(s.toString()) : '';
      const el = blockOf(text ? s.getRangeAt(0).commonAncestorContainer : e.target);
      if (view === 'ai') { if (el) toggleAi(el); return; }
      if (!el) { if (text) say('Select text inside one paragraph or heading.', true); return; }
      // headings are shown in capitals by the design: keep the words as they are really written
      const orig = clean(originalText(el)); const i = text ? orig.toLowerCase().indexOf(text.toLowerCase()) : -1;
      pick(el, i < 0 ? '' : orig.slice(i, i + text.length));
      elementPanel(e.target.closest('a'));
    }, true);
  }
  for (const ev of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'touchstart']) {
    window.addEventListener(ev, (e) => { if (editing && !inside(e) && e.target.closest?.('main, footer, header')) e.stopImmediatePropagation(); }, true);
  }
  let hovered = null;
  document.addEventListener('mouseover', (e) => {
    if (!editing) return;
    hovered?.classList.remove('seo-hover');
    hovered = inside(e) ? null : blockOf(e.target);
    hovered?.classList.add('seo-hover');
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && view) close(); });

  // ---------- the queue ----------
  function add(type, data, done) {
    const el = picked?.el;
    const at = el && !['meta', 'new-page', 'site'].includes(type) ? {
      selector: selectorOf(el), heading: headingOf(el), block: short(originalText(el), 1500),
    } : {};
    queue.push({ id: uid(), type, page: PATH, lang: LANG, page_title: document.title, at: new Date().toISOString(), ...at, ...data });
    saveQueue();
    render();
    say('Added to My changes.');
    if (done) done(); else close();
    drawBar();
  }
  function drop(id) { queue = queue.filter((c) => c.id !== id); saveQueue(); render(); drawBar(); }

  // Shows this page's queued changes on the page. Always starts from the untouched page, so undo is exact.
  const before = new Map(); // element -> original HTML
  const originalText = (el) => { if (!before.has(el)) return el.textContent ?? ''; const t = document.createElement('div'); t.innerHTML = before.get(el); return t.textContent; };
  function textNode(el, text) {
    const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) if (n.data.includes(text)) return n;
    return null;
  }
  function render() {
    before.forEach((html, el) => { if (el.innerHTML !== html) el.innerHTML = html; el.classList.remove('seo-changed', 'seo-gone'); });
    before.clear();
    document.querySelectorAll('seo-insert').forEach((x) => x.remove());
    document.querySelectorAll('[data-seo-ai]').forEach((x) => { x.removeAttribute('data-seo-ai'); x.classList.remove('seo-changed'); });
    const mine = queue.filter((c) => c.page === PATH && c.selector && c.type !== 'ai').map((c) => { let el = null; try { el = document.querySelector(c.selector); } catch { /* old selector */ } return [c, el]; }).filter(([, el]) => el);
    for (const [c, el] of mine) {
      if (!before.has(el)) before.set(el, el.innerHTML);
      el.classList.add('seo-changed');
      if (c.type === 'text' && !el.children.length && !c.selected) el.textContent = c.proposed;
      else if (c.type === 'text' && c.selected) { const n = textNode(el, c.selected); if (n) n.data = n.data.replace(c.selected, () => c.proposed); }
      else if (c.type === 'link') {
        const n = textNode(el, c.link_text);
        if (n && !n.parentElement.closest('a')) { const r = n.splitText(n.data.indexOf(c.link_text)); r.splitText(c.link_text.length); r.replaceWith(h('a', { class: 'seo-newlink', href: c.link_url, textContent: c.link_text })); }
      } else if (c.type === 'insert') el.after(Object.assign(document.createElement('seo-insert'), { textContent: c.proposed }));
      else if (c.type === 'remove' && !c.selected) el.classList.add('seo-gone');
    }
    for (const c of queue.filter((x) => x.type === 'ai' && x.page === PATH && x.selector)) {
      for (const q of c.selector.split('\n')) { try { const el = document.querySelector(q); if (el) { el.classList.add('seo-changed'); el.setAttribute('data-seo-ai', ''); } } catch { /* old selector */ } }
    }
  }

  // ---------- panel: AI request ----------
  // Pick any number of things on the page and describe the change in your own words.
  let chosen = [];
  let drawChosen = () => {};
  function clearAi() { chosen.forEach((x) => x.classList.remove('seo-ai')); chosen = []; }
  function toggleAi(el) {
    if (chosen.includes(el)) { el.classList.remove('seo-ai'); chosen = chosen.filter((x) => x !== el); }
    else if (chosen.length >= 20) return say('20 things at most. Pick a wider area instead.', true);
    else { el.classList.add('seo-ai'); chosen.push(el); }
    drawChosen();
  }
  const describe = (el) => (el.matches('img') ? `Picture: ${el.alt || el.getAttribute('src')}` : short(originalText(el), 160) || el.tagName.toLowerCase());
  function aiPanel() {
    pick(null);
    if (!editing) setEditing(true);
    const list = h('ul', { class: 'chosen' });
    const prompt = area('', 7, { placeholder: 'For example: turn these three paragraphs into a comparison table, add the kcal of each burger and link every name to its page' });
    const reach = select({ 'only here': 'Only what I picked', 'this page': 'This whole page', 'similar pages': 'All pages of this type', 'whole site': 'The whole site' }, 'only here');
    drawChosen = () => list.replaceChildren(...(chosen.length ? chosen.map((el) => h('li', {}, h('span', { textContent: describe(el) }),
      h('button', { type: 'button', class: 'btn ghost small', textContent: 'Wider', title: 'Pick the bigger area around it', onclick: () => {
        const up = el.parentElement;
        if (!up || up.matches('main, body, header, footer')) return say("That's as wide as it goes. Choose \"This whole page\" below.", true);
        el.classList.remove('seo-ai');
        chosen = chosen.filter((x) => x !== el && !up.contains(x));
        document.querySelectorAll('.seo-ai').forEach((x) => { if (!chosen.includes(x)) x.classList.remove('seo-ai'); });
        up.classList.add('seo-ai');
        chosen.push(up);
        drawChosen();
      } }), h('button', { type: 'button', class: 'btn ghost small', textContent: 'Remove', onclick: () => toggleAi(el) }))) : [h('li', { textContent: 'Nothing picked yet.' })]));
    open('ai', 'AI request', note('Click everything on the page this is about, as many things as you like. Click again to unpick. Then write what should change.'),
      list, field('What should change?', prompt, 'Details help: what, why, and an example or a link if you have one.'), field('Where', reach),
      btn('Add to my changes', () => {
        const t = prompt.value.trim();
        if (!t) return say('Write what should change first.', true);
        if (!chosen.length && reach.value === 'only here') return say('Click something on the page first, or choose a wider "Where".', true);
        if (t.length > 5000) return say(`Too long: ${t.length} characters, 5000 at most.`, true);
        add('ai', { selector: chosen.map(selectorOf).join('\n'), original: chosen.map((el, i) => `${i + 1}. ${describe(el)}`).join('\n'), heading: chosen[0] ? headingOf(chosen[0]) : '', kind: reach.value, proposed: t });
      }));
    drawChosen();
  }

  // ---------- panel: the clicked element ----------
  function elementPanel(clickedLink) {
    const { el, sel } = picked;
    if (el.matches('img')) return imagePanel(el);
    const orig = clean(originalText(el));
    const links = [...(el.matches('a') ? [el] : el.querySelectorAll('a[href]:not(.seo-newlink)'))];
    const area_ = h('div', { class: 'tool' });
    const why = input('', { placeholder: 'Optional' });
    const tools = {
      text: ['Change text', () => {
        const t = area(sel || orig, 6);
        return [field(sel ? 'New wording for the selected words' : 'New text', t), PRICE.test(sel || orig) && note('This text has a live price. Prices follow Wolt every day, so leave the numbers alone or write [price].', 'warn'),
          links.length && !sel && note(`Links in this text stay as they are (${links.length}).`),
          field('Why?', why), btn('Add to my changes', () => {
            const v = clean(t.value);
            if (!v || v === (sel || orig)) return say('Write the new text first.', true);
            add('text', { selected: sel, original: sel || orig, proposed: v, reason: clean(why.value) });
          })];
      }],
      link: ['Add link', () => {
        const words = input(sel, { placeholder: 'Words in this text that become the link' });
        const to = linkPicker();
        const rel = select(RELS, '');
        return [field('Link text', words, 'Must be in the text already. To add new words, use "Change text" first.'), to.el, field('Kind of link', rel, 'Google wants paid links marked as sponsored.'), field('Why?', why),
          btn('Add to my changes', () => {
            const w = clean(words.value); const u = address(to.box.value);
            if (!w || !orig.includes(w)) return say('The link text must match words in this text.', true);
            if (!u) return say("That address doesn't look right.", true);
            add('link', { original: orig, link_text: w, link_url: u, link_rel: rel.value, reason: clean(why.value) });
          })];
      }],
      keyword: ['Add keyword', () => {
        const k = input('', { placeholder: 'For example: big mac hinta' });
        const how = select({ natural: 'Work it in naturally (word endings may change)', exact: 'Use exactly this form' }, 'natural');
        const count = h('small', {});
        k.addEventListener('input', () => { const n = countWords(k.value); count.textContent = clean(k.value) ? `On this page now: ${n} time${n === 1 ? '' : 's'}.` : ''; });
        return [field('Keyword', k), count, field('How', how), field('Notes', why), btn('Add to my changes', () => {
          if (!clean(k.value)) return say('Type the keyword.', true);
          add('keyword', { original: sel || orig, keyword: clean(k.value), proposed: how.value === 'exact' ? 'Exact form' : 'Natural form', reason: clean(why.value) });
        })];
      }],
      insert: ['Add new text', () => {
        const kind = select({ paragraph: 'Paragraph', heading: 'Heading', list: 'List', table: 'Table', faq: 'Question and answer', other: 'Something else' }, 'paragraph');
        const t = area('', 6, { placeholder: 'Goes right below the text you clicked' });
        return [field('What', kind), field('Text', t), field('Why?', why), btn('Add to my changes', () => {
          if (!clean(t.value)) return say('Write the text first.', true);
          add('insert', { original: orig, kind: kind.value, proposed: t.value.trim(), reason: clean(why.value) });
        })];
      }],
      remove: ['Remove', () => [note(`Remove: "${short(sel || orig, 200)}"`), field('Why?', why), btn('Add to my changes', () => add('remove', { selected: sel, original: sel || orig, reason: clean(why.value) }))]],
      comment: ['Comment', () => {
        const t = area('', 5);
        return [field('Comment', t), btn('Add to my changes', () => { if (!clean(t.value)) return say('Write the comment first.', true); add('comment', { original: sel || orig, proposed: t.value.trim() }); })];
      }],
    };
    const tabs = h('div', { class: 'tabs' });
    const show = (name) => {
      [...tabs.children].forEach((b) => b.classList.toggle('is-on', b.dataset.t === name));
      area_.replaceChildren(...(name === 'links' ? linkRows() : tools[name][1]()).filter(Boolean));
    };
    const linkRows = () => links.map((a) => {
      const old = livePath(a); const words = input(clean(a.textContent)); const to = linkPicker(old); const rel = select(RELS, (a.rel.match(/sponsored|nofollow/) || [''])[0]);
      return h('fieldset', {}, h('legend', { textContent: short(a.textContent, 40) }), field('Link text', words), to.el, field('Kind of link', rel),
        btn('Save change', () => {
          const u = address(to.box.value);
          if (!u || !clean(words.value)) return say("Check the link text and address.", true);
          add('link-edit', { original: `${clean(a.textContent)} -> ${old}`, link_text: clean(words.value), link_url: u, link_rel: rel.value });
        }), btn('Remove link, keep text', () => add('link-remove', { original: `${clean(a.textContent)} -> ${old}`, link_text: clean(a.textContent), link_url: old }), 'ghost'));
    });
    tabs.append(...Object.entries(tools).map(([k, [t]]) => h('button', { type: 'button', 'data-t': k, textContent: t, onclick: () => show(k) })));
    if (links.length) tabs.append(h('button', { type: 'button', 'data-t': 'links', textContent: `Links here (${links.length})`, onclick: () => show('links') }));
    open('element', sel ? 'Selected words' : 'Selected text', h('blockquote', { textContent: short(sel || orig, 260) }), tabs, area_);
    show(clickedLink && links.includes(clickedLink) && !sel ? 'links' : 'text');
  }
  function imagePanel(img) {
    const alt = area(img.alt, 3); const t = area('', 3, { placeholder: 'For example: a photo showing the whole meal' });
    open('element', 'Picture', h('img', { class: 'thumb', src: img.currentSrc || img.src, alt: '' }), field('Alt text (what the picture shows)', alt), counter(alt, 10, 125), field('Want a different picture?', t),
      btn('Add to my changes', () => {
        const a = clean(alt.value) !== clean(img.alt) ? clean(alt.value) : '';
        if (!a && !clean(t.value)) return say('Change the alt text or describe the picture you want.', true);
        add('image', { original: `${img.getAttribute('src').replace(C.base, '')} | alt: ${img.alt}`, block: img.alt, proposed: [a && `Alt text: ${a}`, clean(t.value) && `New picture: ${clean(t.value)}`].filter(Boolean).join('\n') });
      }));
  }

  // ---------- panel: title, description, keywords ----------
  const pageText = () => clean([...document.querySelectorAll('main')].map((m) => m.innerText).join(' '));
  function countWords(k) {
    k = plain(k);
    return k ? plain(pageText()).split(k).length - 1 : 0;
  }
  function seoPanel() {
    pick(null);
    const last = queue.filter((c) => c.type === 'meta' && c.page === PATH).pop();
    const d0 = meta('description'); const h10 = clean(document.querySelector('h1')?.textContent);
    const title = input(last?.new_title || document.title); const desc = area(last?.new_description || d0, 4); const h1 = input(last?.new_h1 || h10);
    const kw = input(last?.keyword || '', { placeholder: 'For example: big mac hinta' }); const more = area(last?.more_keywords || '', 3, { placeholder: 'One per line' }); const why = area(last?.reason || '', 2);
    const snip = h('div', { class: 'snippet' }); const has = h('ul', { class: 'checks' });
    const draw = () => {
      snip.replaceChildren(h('span', { textContent: 'ravintolamenu.com' + PATH.replace(/\/$/, '').replace(/\//g, ' › ') }), h('b', { textContent: short(title.value, 62) }), h('p', { textContent: short(desc.value, 158) }));
      const k = plain(kw.value); const first = document.querySelector('main p')?.textContent || '';
      has.replaceChildren(...(k ? [['title', title.value], ['description', desc.value], ['main heading', h1.value], ['first paragraph', first], ['page address', PATH.replace(/-/g, ' ')]].map(([n, v]) => {
        const ok = plain(v).includes(k); return h('li', { class: ok ? 'ok' : 'no', textContent: `${ok ? '✓' : '–'} in the ${n}` });
      }).concat(h('li', { textContent: `${countWords(k)} times on the page now` })) : []));
    };
    [title, desc, h1, kw].forEach((x) => x.addEventListener('input', draw));
    open('seo', 'Title & keywords', note(LIVE.slice(8) + PATH), snip, field('Google title', title), counter(title, 30, 60), field('Google description', desc), counter(desc, 70, 155), field('Main heading on the page', h1),
      (PRICE.test(document.title + d0)) && note('Prices in the title or description are live and update every day. Write [price] where a price should go.', 'warn'),
      field('Main keyword', kw), has, field('Other keywords', more), field('Why, or notes', why),
      btn('Add to my changes', () => {
        const ch = (n, o) => (clean(n) !== clean(o) ? clean(n) : '');
        const data = { new_title: ch(title.value, document.title), new_description: ch(desc.value, d0), new_h1: ch(h1.value, h10), keyword: clean(kw.value), more_keywords: more.value.trim(), reason: clean(why.value) };
        if (!Object.values(data).some(Boolean)) return say('Nothing changed yet.', true);
        queue = queue.filter((c) => !(c.type === 'meta' && c.page === PATH)); // one per page: the newest wins
        add('meta', { original: `Title: ${document.title}\nDescription: ${d0}\nHeading: ${h10}`, ...data });
      }));
    draw();
  }

  // ---------- panel: page check ----------
  function checkPanel() {
    pick(null);
    const links = [...document.querySelectorAll('main a[href]')].filter((a) => !a.getAttribute('href').startsWith('#') && !/^(tel|mailto):/.test(a.getAttribute('href')));
    links.forEach((a) => { a.dataset.seoKind = new URL(a.href, location.href).origin === location.origin ? 'in' : 'out'; });
    const own = links.filter((a) => a.dataset.seoKind === 'in'); const out = links.filter((a) => a.dataset.seoKind === 'out');
    const imgs = [...document.querySelectorAll('main img')]; const noAlt = imgs.filter((i) => !i.alt && !i.closest('[aria-hidden="true"]'));
    const h1s = document.querySelectorAll('h1').length; const d = meta('description'); const t = document.title;
    const schema = [...document.querySelectorAll('script[type="application/ld+json"]')].flatMap((s) => { try { const j = JSON.parse(s.textContent); return (j['@graph'] || [j]).flat().map((x) => x['@type']); } catch { return ['broken']; } }).flat().filter(Boolean);
    const row = (ok, text) => h('li', { class: ok ? 'ok' : 'no', textContent: (ok ? '✓ ' : '! ') + text });
    const k = input('', { placeholder: 'Count a keyword on this page' }); const kn = h('small', {});
    k.addEventListener('input', () => { const n = countWords(k.value); const w = pageText().split(' ').length; kn.textContent = clean(k.value) ? `${n} times, ${((100 * n * clean(k.value).split(' ').length) / w).toFixed(1)}% of the words` : ''; });
    const heads = [...document.querySelectorAll('main h1, main h2, main h3')].filter((x) => clean(x.textContent));
    open('check', 'Check page', h('ul', { class: 'checks' }, row(t.length >= 30 && t.length <= 60, `Title: ${t.length} characters`), row(d.length >= 70 && d.length <= 155, `Description: ${d.length} characters`), row(h1s === 1, `Main headings (H1): ${h1s}`),
      row(!noAlt.length, `Pictures without alt text: ${noAlt.length} of ${imgs.length}`), h('li', { textContent: `Words: ${pageText().split(' ').length}` }), h('li', { textContent: `Links to our pages: ${own.length}, to other sites: ${out.length}` }),
      h('li', { textContent: `Structured data: ${[...new Set(schema)].join(', ') || 'none'}` }), h('li', { textContent: `Address: ${document.querySelector('link[rel="canonical"]')?.href || 'missing'}` }),
      h('li', { textContent: `Other languages: ${[...document.querySelectorAll('link[rel="alternate"][hreflang]')].map((l) => l.hreflang).join(', ') || 'none'}` })),
    field('Keyword counter', k), kn,
    btn(document.documentElement.classList.contains('seo-links') ? 'Hide links on the page' : 'Show links on the page (blue ours, red others)', (e) => { const on = document.documentElement.classList.toggle('seo-links'); e.target.textContent = on ? 'Hide links on the page' : 'Show links on the page (blue ours, red others)'; }, 'ghost'),
    h('details', {}, h('summary', { textContent: `Headings (${heads.length})` }), h('ul', { class: 'outline' }, heads.map((x) => h('li', { class: x.tagName.toLowerCase() }, h('button', { type: 'button', textContent: `${x.tagName} ${short(x.textContent, 70)}`, onclick: () => x.scrollIntoView({ block: 'center' }) }))))),
    h('details', {}, h('summary', { textContent: `Links to other sites (${out.length})` }), h('ul', { class: 'outline' }, out.map((a) => h('li', { textContent: `${short(a.textContent, 40)}: ${a.href}` })))),
    note('This preview is hidden from Google on purpose. The live site is not.'));
  }

  // ---------- panel: new page, whole site ----------
  function newPanel() {
    pick(null);
    const kind = select({ 'blog post': 'Blog post', 'landing page': 'New page', 'whole site': 'Something for the whole site' }, 'blog post');
    const lang = select({ fi: 'Finnish', en: 'English', both: 'Both' }, LANG);
    const title = input('', { placeholder: 'Working title' }); const kw = input('', { placeholder: 'Main keyword' }); const more = area('', 3, { placeholder: 'One per line' });
    const brief = area('', 6, { placeholder: 'What should it cover? What is the reader looking for?' }); const links = area('', 3, { placeholder: 'Pages or sites to link to, competitor examples' });
    open('new', 'New page', field('What', kind), field('Language', lang), field('Title', title), field('Main keyword', kw), field('Other keywords', more), field('Brief', brief), field('Links and examples', links),
      btn('Add to my changes', () => {
        if (!clean(brief.value) && !clean(kw.value)) return say('Add at least a keyword or a brief.', true);
        const site = kind.value === 'whole site';
        add(site ? 'site' : 'new-page', { page: site ? '(whole site)' : '(new page)', page_title: '', lang: lang.value, kind: kind.value, new_title: clean(title.value), keyword: clean(kw.value), more_keywords: more.value.trim(), proposed: brief.value.trim(), reason: links.value.trim() });
      }));
  }

  // ---------- panel: bulk ----------
  function bulkPanel() {
    pick(null);
    const t = area('', 9, { placeholder: '/big-mac-hinta/\tNew title\tNew description\tmain keyword', spellcheck: false });
    const out = h('ul', { class: 'checks' });
    const read = async () => {
      const all = await pages().catch(() => []);
      return t.value.split('\n').filter((l) => l.trim()).map((l) => {
        const [p, title, desc, kw] = l.split('\t').map(clean); const path = address(p); const hit = all.find((x) => x.path === path);
        return { ok: !!hit && !!(title || desc || kw), path, hit, title, desc, kw, line: l };
      });
    };
    t.addEventListener('input', async () => { const rows = await read(); out.replaceChildren(...rows.map((r) => h('li', { class: r.ok ? 'ok' : 'no', textContent: r.ok ? `✓ ${r.path}` : `! ${short(r.line, 50)}: ${r.hit ? 'nothing to change' : 'page not found'}` }))); });
    open('bulk', 'Bulk', note('Copy rows from Excel or Google Sheets and paste them here. Columns in this order: page address, new title, new description, main keyword. Leave a cell empty to keep it.'), field('Rows', t), out,
      btn('Add all good rows', async () => {
        const rows = (await read()).filter((r) => r.ok);
        if (!rows.length) return say('No usable rows yet.', true);
        rows.forEach((r) => queue.push({ id: uid(), type: 'meta', page: r.path, lang: r.hit.lang, page_title: r.hit.title, at: new Date().toISOString(), original: `Title: ${r.hit.title}\nDescription: ${r.hit.desc}`, new_title: r.title || '', new_description: r.desc || '', keyword: r.kw || '', reason: 'Bulk' }));
        saveQueue();
        say(`${rows.length} added.`);
        queuePanel();
      }));
  }

  // ---------- panel: all pages ----------
  function pagesPanel() {
    pick(null);
    const q = input('', { placeholder: 'Search by title or address' }); const list = h('ul', { class: 'picks' }); const n = h('small', {});
    const draw = async () => {
      const all = await pages().catch(() => []); const w = clean(q.value).toLowerCase().split(' ');
      const hit = all.filter((p) => w.every((x) => (p.title + ' ' + p.path).toLowerCase().includes(x)));
      n.textContent = `${hit.length} pages`;
      list.replaceChildren(...hit.slice(0, 60).map((p) => h('li', {}, h('a', { href: C.base + p.path }, h('b', { textContent: p.title }), h('span', { textContent: p.path + (p.soon ? ` (goes live ${p.soon})` : '') })))));
    };
    q.addEventListener('input', draw);
    open('pages', 'Pages', field('Find a page', q), n, list);
    draw();
    q.focus();
  }

  // ---------- panel: my changes ----------
  const summary = (c) => [c.original && c.type !== 'meta' && (c.type === 'ai' ? ['Picked', c.original] : ['Now', short(c.original, 160)]), c.new_title && ['Title', c.new_title], c.new_description && ['Description', c.new_description], c.new_h1 && ['Heading', c.new_h1],
    c.keyword && ['Keyword', c.keyword], c.more_keywords && ['Other keywords', c.more_keywords.replace(/\n/g, ', ')], c.proposed && [c.type === 'ai' ? 'Prompt' : 'New', short(c.proposed, 300)], c.type === 'ai' && ['Where', c.kind], c.link_url && ['Link', `${c.link_text} -> ${c.link_url}${c.link_rel ? ` (${c.link_rel})` : ''}`], c.reason && ['Notes', c.reason]].filter(Boolean);
  const card = (c, ...extra) => h('article', { class: 'card' }, h('h3', { textContent: TYPES[c.type] || c.type }), c.page.startsWith('/') ? h('a', { href: C.base + c.page, textContent: c.page }) : h('span', { textContent: c.page }),
    h('dl', {}, summary(c).flatMap(([k, v]) => [h('dt', { textContent: k }), h('dd', { textContent: v })])), ...extra);
  function queuePanel() {
    pick(null);
    const send = btn(`Send ${queue.length} change${queue.length === 1 ? '' : 's'}`, async () => {
      send.disabled = true;
      send.textContent = 'Sending…';
      try {
        const items = queue.slice(0, 100);
        const r = await api('submit', { items });
        const got = new Set(r.saved); // only what the sheet confirmed leaves the list
        queue = queue.filter((c) => !got.has(c.id));
        saveQueue();
        render();
        say(`Sent ${got.size}. Thanks!`);
        sentPanel();
      } catch (e) { say(`Not sent: ${e.message.replace(/\.$/, '')}. Your changes are still here.`, true); if (user) queuePanel(); }
    });
    open('queue', 'My changes', queue.length ? null : note('Nothing yet. Click something on the page to start.'),
      queue.length && C.endpoint && send, queue.length && !C.endpoint && note("The sheet isn't connected yet. Download the file instead.", 'warn'),
      queue.length && btn('Download as a file', download, 'ghost'),
      ...queue.slice().reverse().map((c) => card(c, btn('Delete', () => { drop(c.id); queuePanel(); }, 'ghost small'))));
  }
  function download() {
    const a = h('a', { href: URL.createObjectURL(new Blob([JSON.stringify({ name: user.name, items: queue }, null, 1)], { type: 'application/json' })), download: `seo-changes-${new Date().toISOString().slice(0, 10)}.json` });
    root.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }

  // ---------- panel: sent ----------
  async function sentPanel() {
    pick(null);
    if (!C.endpoint) return open('sent', 'Sent', note("The sheet isn't connected yet."));
    open('sent', 'Sent', note('Loading…'));
    let items;
    try { items = (await api('list')).items; } catch (e) { return user && view === 'sent' && open('sent', 'Sent', note(`Couldn't load: ${e.message}`, 'warn')); }
    if (view !== 'sent') return;
    const which = select({ all: 'All pages', here: 'This page' }, 'all'); const st = select({ '': 'Any status', New: 'New', 'In progress': 'In progress', Done: 'Done', Rejected: 'Rejected' }, ''); const list = h('div', {});
    const draw = () => {
      const hit = items.filter((c) => (which.value === 'all' || c.page === PATH) && (!st.value || c.status === st.value));
      list.replaceChildren(...(hit.length ? hit.slice(0, 150).map((c) => card(c, h('p', { class: 'status s-' + String(c.status).toLowerCase().replace(/\W/g, '') }, h('b', { textContent: c.status }), ` ${c.name}, ${String(c.received).slice(0, 10)}`), c.reply && h('p', { class: 'reply', textContent: c.reply }))) : [note('Nothing here.')]));
    };
    which.addEventListener('change', draw); st.addEventListener('change', draw);
    open('sent', 'Sent', h('div', { class: 'row' }, which, st), list);
    draw();
  }

  drawBar();
  if (user) render();
  let checked = true;
  try { checked = sessionStorage.getItem('seo-edit-checked'); sessionStorage.setItem('seo-edit-checked', '1'); } catch { /* private window */ }
  if (user && C.endpoint && !checked && !location.hash.startsWith('#key=')) api('check').catch(() => {}); // a turned-off link locks the tools (see api)
  if (location.hash.startsWith('#key=')) {
    const key = keyIn(location.hash);
    history.replaceState(null, '', location.pathname + location.search);
    if (key && user) { user.code = key; store.set('user', user); setEditing(true); } else login(key);
  }
  window.addEventListener('storage', (e) => { if (user && e.key === 'seo-edit-' + queueKey(user.name)) { queue = loadQueue(); render(); drawBar(); }
    if (e.key === 'seo-edit-names') names = store.get('names', []);
    if (e.key === 'seo-edit-user') setUser(store.get('user', null), true); }); // two tabs open
})();
