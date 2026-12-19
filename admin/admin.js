/* Carl Fitch India admin panel (same look and working as the Pyrox admin).
   - Changes wait as a draft in this browser and are listed under "Unpublished changes".
   - "Preview changes" shows the website with the draft; texts and images can also be edited there by clicking them.
   - "Publish" saves everything as one change on GitHub, and Vercel updates the site.
   engine.js makes the actual page edits. */
(() => {
  'use strict';
  const E = window.CFEngine;
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const ROOT = new URL('../', location.href);          // site root
  const EDITABLE = /\.(jpe?g|png|webp)$/i;
  const PART = 1.2 * 1024 * 1024;                      // size of one publish request
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const clone = (v) => JSON.parse(JSON.stringify(v));
  const h = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids.filter((k) => k != null)); return e; };
  const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
  const setMsg = (sel, text) => { $(sel).textContent = text; };

  let ops = [];                // text, catalogue and product changes, in order
  const pics = new Map();      // image path -> {url, b64, w, h, bytes}
  const live = new Map();      // images published a moment ago, shown until the new version is live
  const base = new Map();      // path -> {text, sha, local}: files as they are in the repository
  let work = new Map();        // path -> text with the draft applied
  let ctx = { pages: [], families: {}, products: {} }, images = {};
  let cats = [], baseCats = [], prods = { hidden: [], added: [] }, baseProds = prods;
  let current = 'index.html', mode = 'browse', tab = 'images';
  let publishing = '', busyKey = '', going = null;   // going: what the status line says after a publish

  /* ---------- server calls ---------- */
  async function api(name, body) {
    let r;
    try {
      r = await fetch(`../api/admin/${name}`, {
        method: 'POST', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'X-CF-Admin': '1' },
        body: JSON.stringify(body || {}),
      });
    } catch (_) { throw new Error('Could not reach the server. Check your internet connection.'); }
    let data = {};
    try { data = await r.json(); } catch (_) { /* not JSON */ }
    if (!r.ok) {
      const e = new Error(data.error || (r.status === 404 ? 'The admin server is not available here. It works on the published website (Vercel).' : `Request failed (${r.status})`));
      e.status = r.status;
      if (r.status === 401 && name !== 'login') showLogin(e.message + ' Your changes are still here.');
      throw e;
    }
    return data;
  }

  /* ---------- views ---------- */
  function show(id) { for (const v of ['#loginView', '#loadingView', '#adminView']) $(v).hidden = v !== id; }
  function showLogin(msg = '') {
    closePreview(); $$('dialog[open]').forEach((d) => d.close());
    setMsg('#loginErr', msg); $('#password').value = '';
    show('#loginView');
    setTimeout(() => ($('#email').value ? $('#password') : $('#email')).focus(), 50);
  }
  let toastTimer;
  function toast(msg, bad = false) {
    const t = $('#toast');
    t.textContent = msg; t.classList.toggle('bad', bad); t.classList.add('on');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('on'), bad ? 7000 : 3500);
  }
  let modalResolve = null;
  function confirmBox({ title, text, ok = 'OK', cancel = 'Cancel', img, danger = false }) {
    setMsg('#mTitle', title); setMsg('#mText', text); setMsg('#mOk', ok); setMsg('#mCancel', cancel);
    $('#mOk').className = danger ? 'btn danger' : 'btn';
    $('#mImg').hidden = !img; if (img) $('#mImg').src = img;
    $('#modal').showModal(); $('#mCancel').focus();
    return new Promise((r) => { modalResolve = r; });
  }
  function closeModal(result) { const r = modalResolve; modalResolve = null; if ($('#modal').open) $('#modal').close(); if (r) r(result); }
  $('#mOk').onclick = () => closeModal(true);
  $('#mCancel').onclick = () => closeModal(false);
  $('#modal').addEventListener('close', () => closeModal(undefined));

  $('#loginForm').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const email = $('#email').value.trim(), password = $('#password').value;
    if (!email || !password) return setMsg('#loginErr', 'Enter your email and password.');
    $('#loginBtn').disabled = true; setMsg('#loginErr', '');
    try { await api('login', { email, password }); $('#password').value = ''; await start(); } catch (e) { setMsg('#loginErr', e.message); } finally { $('#loginBtn').disabled = false; }
  });
  $('#logoutBtn').onclick = async () => {
    try { await api('session', { logout: true }); } catch (_) { /* ignore */ }
    showLogin('You are signed out.');
  };

  // ---------- page files ----------
  async function gitSha(bytes) {   // the id git gives this exact content; the server compares it with the repository
    const head = new TextEncoder().encode(`blob ${bytes.length}\0`), all = new Uint8Array(head.length + bytes.length);
    all.set(head); all.set(bytes, head.length);
    return [...new Uint8Array(await crypto.subtle.digest('SHA-1', all))].map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  let active = 0; const queue = [];
  const slot = () => new Promise((go) => { if (active < 12) { active++; go(); } else queue.push(go); });
  const free = () => { const n = queue.shift(); if (n) n(); else active--; };
  async function read(path) {
    if (!base.has(path)) base.set(path, (async () => {
      await slot();
      try {
        const r = await fetch(new URL(path, ROOT), { cache: 'no-store' });
        if (r.status === 404) return { text: null, sha: null };
        if (!r.ok) throw new Error(`Could not read ${path} (${r.status}).`);
        const bytes = new Uint8Array(await r.arrayBuffer());
        return { text: new TextDecoder().decode(bytes), sha: await gitSha(bytes) };
      } finally { free(); }
    })().catch((e) => { base.delete(path); throw e; }));
    return base.get(path);
  }
  // Apply the draft to copies of the pages it touches. Changes that no longer fit are dropped.
  let turn = Promise.resolve();
  const rebuild = () => (turn = turn.catch(() => {}).then(async () => {
    const next = new Map(), dropped = [];
    const io = { get: async (p) => (next.has(p) ? next.get(p) : (await read(p)).text), set: (p, t) => { next.set(p, t); } };
    for (const op of ops.slice()) {
      const before = new Map(next);
      await E.apply([op], io, ctx);
      let changed = false;
      for (const [p, t] of next) if (t !== (before.has(p) ? before.get(p) : (await read(p)).text)) { changed = true; break; }
      if (!changed) { ops.splice(ops.indexOf(op), 1); dropped.push(op); }
    }
    work = next;
    baseCats = JSON.parse((await read(E.CATS)).text).list; baseProds = JSON.parse((await read(E.PRODS)).text);
    cats = JSON.parse(await io.get(E.CATS)).list; prods = JSON.parse(await io.get(E.PRODS));
    // new images whose catalogue or product is gone
    const used = new Set([...cats, ...ops.filter((o) => o.type === 'cats').flatMap((o) => o.data.list)].map((c) => c.cover)
      .concat([...prods.added, ...ops.filter((o) => o.type === 'product').map((o) => o.data)].map((p) => p.image)));
    for (const p of pics.keys()) if (!images[p] && !used.has(p)) pics.delete(p);
    render();
    return dropped;
  }));
  // Every change goes through here: update, save the draft, refresh the preview.
  async function change(fn, { keepFrame, done } = {}) {
    const was = ops.slice(), slow = setTimeout(() => { $('#pvBusy').hidden = false; }, 250);
    fn();
    try {
      await rebuild(); saveDraft();
      if (!$('#pv').hidden && !keepFrame) await renderFrame(true);
      if (done) toast(done);
    } catch (e) { ops = was; await rebuild().catch(() => {}); toast(e.message, true); } finally { clearTimeout(slow); $('#pvBusy').hidden = true; }
  }

  /* ---------- the draft, kept in this browser until it is published ---------- */
  const store = (how, fn) => new Promise((res, rej) => {
    const o = indexedDB.open('cf-admin', 1);
    o.onupgradeneeded = () => o.result.createObjectStore('draft');
    o.onerror = () => rej(o.error);
    o.onsuccess = () => { const t = o.result.transaction('draft', how), q = fn(t.objectStore('draft')); t.oncomplete = () => { o.result.close(); res(q.result); }; t.onerror = () => rej(t.error); };
  });
  let draftError = false;
  async function saveDraft() {
    try {
      const value = { ops, pics: [...pics].map(([p, v]) => [p, { ...v, url: '' }]), cats: (await read(E.CATS)).sha };
      await store('readwrite', (s) => (ops.length + pics.size ? s.put(value, 'v') : s.delete('v'))); draftError = false;
    } catch (_) { draftError = true; }
    renderStatus();
  }
  async function loadDraft() {
    const d = await store('readonly', (s) => s.get('v')).catch(() => null); if (!d) return;
    ops = d.ops;
    if (ops.some((o) => o.type === 'cats') && d.cats !== (await read(E.CATS)).sha) {
      ops = ops.filter((o) => o.type !== 'cats');
      toast('The catalogues were changed somewhere else, so your unpublished catalogue changes were left out.', true);
    }
    for (const [p, v] of d.pics) pics.set(p, { ...v, url: URL.createObjectURL(new Blob([Uint8Array.from(atob(v.b64), (c) => c.charCodeAt(0))])) });
  }
  addEventListener('beforeunload', (e) => { if (publishing || (draftError && count())) { e.preventDefault(); e.returnValue = ''; } });

  /* ---------- start ---------- */
  let started = false;
  async function start() {
    if (started) { show('#adminView'); render(); return; }
    show('#loadingView');
    try {
      const get = (u) => fetch(u, { cache: 'no-store' }).then((r) => { if (!r.ok) throw new Error(u + ' is missing'); return r.json(); });
      const [p, i, s] = await Promise.all([get('pages.json'), get('images.json'), get('site.json')]);
      ctx = { pages: p, ...s }; images = i;
      await loadDraft(); await rebuild();
      started = true; show('#adminView'); openTab(tab);
    } catch (e) {
      if (!$('#loginView').hidden) return;
      $('#loadingView').innerHTML = `<div class="login-box"><h1>Could not load</h1><p class="err">${esc(e.message)}</p><button class="btn" onclick="location.reload()">Try again</button></div>`;
    }
  }
  const relPath = (url) => {
    let u; try { u = new URL(url, ROOT); } catch (_) { return null; }
    if (u.origin !== ROOT.origin || !u.pathname.startsWith(ROOT.pathname)) return null;
    return decodeURIComponent(u.pathname.slice(ROOT.pathname.length));
  };
  const imgPath = (img) => relPath(img.dataset.cfOrig || img.currentSrc || img.src);
  const picUrl = (path) => ((pics.get(path) || live.get(path) || {}).url || new URL(path, ROOT).href);
  const isLogo = (p) => p.startsWith('assets/img/brand/');
  const allPages = () => ctx.pages.concat(prods.added.flatMap((p) => [
    { u: `product-${p.id}.html`, t: `${p.en.title} ${p.code}`, g: 'Products' }, { u: `nl/product-${p.id}.html`, t: `${p.en.title} ${p.code} (NL)`, g: 'Dutch pages (NL)' }]));

  /* ---------- what is changed ---------- */
  function catChanges() {
    const out = [], byId = (l, id) => l.find((c) => c.id === id), text = (c) => `“${c.en.title}”`;
    const put = (id, v) => setCats(v ? (byId(cats, id) ? cats.map((c) => (c.id === id ? clone(v) : c)) : cats.concat(clone(v))) : cats.filter((c) => c.id !== id), 'Change undone.');
    for (const c of cats) {
      const b = byId(baseCats, c.id);
      if (!b) { out.push({ text: `Catalogue ${text(c)} added`, undo: () => put(c.id, null) }); continue; }
      const same = (x) => JSON.stringify({ ...x, home: !!x.home });
      if (same(b) === same(c)) continue;
      const what = [];
      if (!!b.hidden !== !!c.hidden) what.push(c.hidden ? 'hidden' : 'shown again');
      if (b.cover !== c.cover) what.push('cover replaced');
      if (b.url !== c.url) what.push('PDF link changed');
      if (!!b.home !== !!c.home) what.push(c.home ? 'shown on the home page' : 'taken off the home page');
      if (JSON.stringify([b.en, b.nl, b.pages, b.size]) !== JSON.stringify([c.en, c.nl, c.pages, c.size])) what.push('information changed');
      out.push({ text: `Catalogue ${text(c)}: ${what.join(', ') || 'changed'}`, undo: () => put(c.id, b) });
    }
    for (const b of baseCats) if (!byId(cats, b.id)) out.push({ text: `Catalogue ${text(b)} deleted`, undo: () => put(b.id, b) });
    const order = (a, z) => a.filter((c) => byId(z, c.id)).map((c) => c.id).join();
    if (order(cats, baseCats) !== order(baseCats, cats)) {
      out.push({ text: 'Order of the catalogues changed', undo: () => setCats(baseCats.filter((b) => byId(cats, b.id)).map((b) => { const c = clone(byId(cats, b.id)); if (c.home && b.home) c.home = b.home; return c; }).concat(cats.filter((c) => !byId(baseCats, c.id))), 'Change undone.') });
    }
    return out;
  }
  function changes() {
    const out = [], drop = (o) => () => change(() => { ops = ops.filter((x) => x !== o); }, { done: 'Change undone.' });
    for (const p of pics.keys()) if (images[p]) out.push({ text: `Image “${images[p].t}” (${images[p].s}) replaced`, undo: () => { pics.delete(p); pictureChanged('Change undone.'); } });
    out.push(...catChanges());
    for (const o of ops) {
      if (o.type === 'hide') {
        const p = ctx.products[o.id] || {}, a = prods.added.find((x) => x.id === o.id) || { en: {} };
        out.push({ text: `Product “${p.t || a.en.title || o.id}” (${p.c || a.code || o.id}) ${o.on ? 'hidden' : 'shown again'}`, undo: drop(o) });
      } else if (o.type === 'product') {
        const isNew = !baseProds.added.some((x) => x.id === o.data.id);
        out.push({ text: `Product “${o.data.en.title}” (${o.data.code}) ${isNew ? 'added' : 'changed'}`, undo: () => change(() => { ops = ops.filter((x) => x !== o && !(isNew && x.type === 'hide' && x.id === o.data.id)); }, { done: 'Change undone.' }) });
      } else if (o.type === 'product-del') {
        out.push({ text: `Product “${(baseProds.added.find((x) => x.id === o.id) || { en: { title: o.id } }).en.title}” deleted`, undo: drop(o) });
      } else if (o.type === 'text') {
        const where = o.all ? `all ${o.lang === 'nl' ? 'Dutch' : 'English'} pages` : (allPages().find((p) => p.u === o.page) || { t: o.page }).t;
        out.push({ text: `Text on ${where}: `, from: o.old, to: o.new, undo: drop(o) });
      }
    }
    return out;
  }
  let changeList = [];
  const count = () => changeList.length;

  /* ---------- rendering ---------- */
  const TABS = {
    images: { title: 'Website images', filter: 'Filter by name or section', text: '<b>Edit</b> replaces an image everywhere it is used, in English and Dutch. Catalogue covers are under <b>Catalogues</b>, product images under <b>Products</b>.', html: imagesHtml },
    catalogues: { title: 'Catalogues', filter: 'Filter by title', add: 'Add catalogue', text: '<b>Edit</b> changes the cover, texts and PDF link everywhere the catalogue is used. <b>Hide</b> takes it off the website until you show it again. The order here is the order on the website.', html: catsHtml },
    products: { title: 'Products', filter: 'Filter by name, code or range', add: 'Add product', text: '<b>Edit image</b> replaces the product image. <b>Hide</b> takes the product off the website until you show it again. <b>Edit texts</b> opens the product page, where you click any text to change it.', html: prodsHtml },
    texts: { title: 'Website texts', filter: 'Filter by page name', text: 'Open a page, then click any text to change it. English and Dutch have their own texts.', html: textsHtml },
    history: { title: 'History', text: 'What was published from this admin, newest first. <b>Undo</b> puts back what was there before.', html: () => '<p class="empty">Loading…</p>' },
  };
  function openTab(name) {
    tab = name; const t = TABS[name];
    $$('.tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === name));
    setMsg('#introTitle', t.title); $('#introText').innerHTML = t.text;
    $('#filter').value = ''; $('#filter').hidden = !t.filter; $('#filter').placeholder = t.filter || '';
    $('#addBtn').hidden = !t.add; setMsg('#addBtn', t.add || '');
    if (name === 'history') { $('#groups').innerHTML = t.html(); renderStatus(); loadHistory(); } else render();
  }
  $$('.tabs button').forEach((b) => { b.onclick = () => openTab(b.dataset.tab); });
  $('#addBtn').onclick = () => (tab === 'catalogues' ? openCat(null) : openProd(null));

  function render() {
    changeList = changes();
    if (tab !== 'history') { $('#groups').innerHTML = TABS[tab].html(); applyFilter(); }
    $('#changesBox').hidden = !count();
    $('#changesList').innerHTML = changeList.map((c, i) => `<li><span>${esc(c.text)}${c.from !== undefined ? `<s>${esc(c.from)}</s> → ${esc(c.to)}` : ''}</span><button class="link" data-undo="${i}">Undo</button></li>`).join('');
    renderStatus();
  }
  function renderStatus() {
    const st = $('#status'); st.className = 'status';
    if (publishing) { st.classList.add('saving'); st.textContent = publishing; }
    else if (going && going.bad) { st.classList.add('error'); st.textContent = going.text; }
    else if (count()) { st.classList.add('dirty'); st.textContent = plural(count(), 'unpublished change') + (draftError ? ' (keep this page open)' : ', saved as a draft in this browser'); }
    else if (going) { st.classList.add('saving'); st.textContent = going.text; }
    else st.textContent = 'The live site is up to date';
    $('#publishBtn').disabled = $('#pvPublish').disabled = !count() || !!publishing;
    $('#discardBtn').disabled = !!publishing;
  }

  const act = (name, key, label, cls = 'btn ghost', off) => `<button class="${cls}" data-act="${name}" data-key="${esc(key)}"${name === 'cat-up' ? ' title="Move earlier" aria-label="Move earlier"' : name === 'cat-down' ? ' title="Move later" aria-label="Move later"' : ''}${off ? ' disabled' : ''}>${label}</button>`;
  function card({ key, img, title, sub, badge, fit = '', off, acts, more = '', search = '' }) {
    return `<article class="card${off ? ' off' : ''}" data-search="${esc(`${title} ${sub} ${search} ${badge || ''}`.toLowerCase())}">
      <div class="thumb ${fit}"><img loading="lazy" src="${esc(picUrl(img))}" alt="">
        ${badge ? `<span class="badge${off ? ' grey' : ''}">${esc(badge)}</span>` : ''}${busyKey === img ? '<div class="busy">Preparing…</div>' : ''}</div>
      <div class="cap"><b>${esc(title)}</b><span>${esc(sub)}</span></div>
      <div class="acts${acts.length > 1 ? '' : ' one'}">${acts.join('')}</div><div class="more">${more}</div>
    </article>`;
  }
  const group = (title, text, cards) => `<section class="group"><h2>${esc(title)}</h2><p class="muted">${esc(text)}</p><div class="grid">${cards.join('')}</div></section>`;

  function imagesHtml() {
    const G = [['slides', 'Home page slideshow', 'The large rotating pictures at the top of the home page.'], ['sections', 'Page and section images', 'Banners and pictures of the product groups and solution areas.'],
      ['ranges', 'Product range images', 'The picture of each product range.'], ['icons', 'Home page moving bar', 'The small icons that run across the home page.'], ['logo', 'Logo', 'Shown on every page. Change it only if the Carl Fitch logo itself changes.']];
    return G.map(([g, title, text]) => {
      const list = Object.entries(images).filter(([, v]) => v.g === g).sort(([, a], [, b]) => (g === 'slides' ? a.s.localeCompare(b.s) : a.t.localeCompare(b.t)));
      return group(title, text, list.map(([p, v]) => card({ key: p, img: p, title: v.t, sub: v.s, search: title, badge: pics.has(p) ? 'Replaced' : '', fit: g === 'logo' ? 'fit logo' : g === 'icons' ? 'fit logo' : '',
        acts: [act('image', p, 'Edit')], more: act('see', p, 'See on the website', 'link') })));
    }).join('');
  }
  function catsHtml() {
    const cards = cats.map((c, i) => {
      const b = baseCats.find((x) => x.id === c.id), fixed = c.id === 'profile' || Object.values(ctx.families).some((f) => f.cat === c.id);
      return card({ key: c.id, img: c.cover, fit: 'fit', title: c.en.title, sub: [c.pages && `${c.pages} pages`, c.size && `${c.size} MB`, c.home && !c.hidden && 'home page'].filter(Boolean).join(' · '),
        off: c.hidden, badge: c.hidden ? 'Hidden' : !b ? 'New' : JSON.stringify({ ...b, home: !!b.home }) !== JSON.stringify({ ...c, home: !!c.home }) || pics.has(c.cover) ? 'Changed' : '',
        acts: [act('cat', c.id, 'Edit'), act('cat-hide', c.id, c.hidden ? 'Show' : 'Hide', c.hidden ? 'btn ghost' : 'btn del')],
        more: `<a class="link" href="${esc(c.url)}" target="_blank" rel="noopener">Open PDF</a>${fixed ? '' : act('cat-del', c.id, 'Delete', 'link danger')}<span class="push"></span>${act('cat-up', c.id, '←', 'link move', !i)}${act('cat-down', c.id, '→', 'link move', i === cats.length - 1)}` });
    });
    return `<section class="group"><div class="grid">${cards.join('')}</div></section>`;
  }
  function prodsHtml() {
    const hidden = new Set(prods.hidden), was = new Set(baseProds.hidden);
    const fams = Object.entries(ctx.families).filter(([, f]) => f.products.length).sort(([, a], [, b]) => a.t.localeCompare(b.t));
    return fams.map(([id, f]) => {
      const list = prods.added.filter((p) => p.family === id).map((p) => ({ id: p.id, t: p.en.title, c: p.code, img: p.image, own: true }))
        .concat(f.products.map((x) => ({ id: x, ...ctx.products[x] })));
      const cards = list.map((p) => {
        const off = hidden.has(p.id);
        return card({ key: p.id, img: p.img, fit: 'fit', title: p.t, sub: p.c, search: f.t, off, badge: off ? 'Hidden' : p.own ? 'Added' : pics.has(p.img) ? 'Replaced' : was.has(p.id) ? 'Shown again' : '',
          acts: [p.own ? act('prod', p.id, 'Edit') : act('image', p.img, 'Edit image'), act('prod-hide', p.id, off ? 'Show' : 'Hide', off ? 'btn ghost' : 'btn del')],
          more: act('prod-text', p.id, 'Edit texts', 'link') + (p.own ? act('prod-del', p.id, 'Delete', 'link danger') : '') });
      });
      const shown = list.filter((p) => !hidden.has(p.id)).length;
      return `<div class="product"><div class="product-h"><h3>${esc(f.t)}</h3><span class="muted small">${plural(shown, 'product')} on the website</span></div><div class="grid">${cards.join('')}</div></div>`;
    }).join('');
  }
  function textsHtml() {
    const by = new Map();
    for (const p of allPages()) if (!p.u.startsWith('nl/')) by.set(p.g, (by.get(p.g) || []).concat(p));
    return [...by].map(([g, list]) => `<section class="group"><h2>${esc(g)}</h2><ul class="rows">${list.map((p) =>
      `<li data-search="${esc((p.t + ' ' + p.u).toLowerCase())}"><b>${esc(p.t)}</b><span class="r">${act('text', p.u, 'Edit English', 'link')}${act('text', 'nl/' + p.u, 'Edit Dutch', 'link')}</span></li>`).join('')}</ul></section>`).join('');
  }
  function applyFilter() {
    const q = $('#filter').value.trim().toLowerCase();
    $$('#groups [data-search]').forEach((el) => { el.hidden = !!q && !el.dataset.search.includes(q); });
    let any = false;
    $$('#groups .group, #groups .product').forEach((el) => { const on = $$('[data-search]', el).some((x) => !x.hidden); el.hidden = !on; any = any || on; });
    const none = $('#groups > .empty'); if (none) none.remove();
    if (!any) $('#groups').append(h('p', { className: 'empty', textContent: 'Nothing found. Try another word.' }));
  }
  $('#filter').addEventListener('input', applyFilter);

  /* ---------- clicks on cards and undo ---------- */
  $('#groups').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-act]'); if (!b || busyKey || publishing) return;
    const key = b.dataset.key, i = cats.findIndex((c) => c.id === key), l = clone(cats);
    switch (b.dataset.act) {
      case 'image': return pickPicture(key);
      case 'see': return openPreview(images[key].p, 'pick', key);
      case 'text': return openPreview(key, 'text');
      case 'cat': return openCat(key);
      case 'cat-hide': l[i].hidden = !l[i].hidden; return setCats(l, l[i].hidden ? 'Hidden. It stays on the live site until you publish.' : 'Shown again. Publish to put it on the live site.');
      case 'cat-up': case 'cat-down': {
        const to = i + (b.dataset.act === 'cat-up' ? -1 : 1), [x, y] = [l[i], l[to]];
        if (x.home && y.home && (x.home < y.home) === (i < to)) [x.home, y.home] = [y.home, x.home];   // same move on the home page
        [l[i], l[to]] = [y, x]; return setCats(l);
      }
      case 'cat-del':
        if (await confirmBox({ title: `Delete “${cats[i].en.title}”?`, text: 'The catalogue is removed from every page of the website. The PDF stays on Google Drive.', ok: 'Delete catalogue', danger: true, img: picUrl(cats[i].cover) })) setCats(cats.filter((c) => c.id !== key), 'Deleted. It stays on the live site until you publish.');
        return;
      case 'prod': return openProd(key);
      case 'prod-text': return openPreview(`product-${key}.html`, 'text');
      case 'prod-hide': {
        const on = !prods.hidden.includes(key);
        return change(() => { const k = ops.findIndex((o) => o.type === 'hide' && o.id === key); if (k > -1) ops.splice(k, 1); else ops.push({ type: 'hide', id: key, on }); },
          { done: on ? 'Hidden. It stays on the live site until you publish.' : 'Shown again. Publish to put it on the live site.' });
      }
      case 'prod-del': {
        const p = prods.added.find((x) => x.id === key);
        if (!await confirmBox({ title: `Delete “${p.en.title}”?`, text: 'The product and all of its information are removed from every page of the website.', ok: 'Delete product', danger: true, img: picUrl(p.image) })) return;
        change(() => { ops = ops.filter((o) => !((o.type === 'hide' && o.id === key) || (o.type === 'product' && o.data.id === key))); if (baseProds.added.some((x) => x.id === key)) ops.push({ type: 'product-del', id: key }); }, { done: 'Deleted. It stays on the live site until you publish.' });
        return;
      }
      case 'undo-publish': return undoPublish(key, b);
    }
  });
  $('#changesList').addEventListener('click', (e) => { const b = e.target.closest('[data-undo]'); if (b && !publishing) changeList[+b.dataset.undo].undo(); });
  $('#discardBtn').onclick = async () => {
    if (!await confirmBox({ title: 'Discard all unpublished changes?', text: 'Every change since the last publish is thrown away, including new images. The live site is not affected.', ok: 'Discard changes', danger: true })) return;
    pics.clear(); await change(() => { ops = []; }, { done: 'Changes discarded.' });
  };

  /* ---------- preview ---------- */
  const frame = $('#frame');
  let flashPath = null, scrollTo = 0;
  const textOf = (u) => (work.has(u) ? work.get(u) : undefined);
  async function go(u, flash) { current = u; flashPath = flash || null; scrollTo = 0; syncBar(); await renderFrame(); }
  // A page with changes (or published but not live yet) is shown from memory, any other page straight from the site.
  async function ownText(u) {
    const known = base.has(u) ? await base.get(u) : null, t = textOf(u);
    if (t !== undefined && t !== (known ? known.text : undefined)) return t;
    return known && known.local ? known.text : undefined;
  }
  async function renderFrame(keep) {
    try { scrollTo = keep ? frame.contentWindow.scrollY : 0; } catch (_) { scrollTo = 0; }
    const t = await ownText(current);
    if (t === null) { current = current.startsWith('nl/') ? 'nl/index.html' : 'index.html'; return renderFrame(); }
    if (t === undefined) { frame.removeAttribute('srcdoc'); const url = new URL(current, ROOT).href; try { if (frame.contentWindow.location.href === url) { frame.contentWindow.location.reload(); return; } } catch (_) {} frame.src = url; } else {
      frame.srcdoc = t.replace(/<head>/i, `<head><base href="${new URL(current, ROOT).href}">`);
    }
  }
  // "Desktop" shows the real desktop layout, scaled down to fit the space.
  let width = 1360;
  function fit() {
    const b = $('.pv-stage'), s = Math.min(1, b.clientWidth / width);
    if (!s) return;
    Object.assign(frame.style, { width: width + 'px', height: b.clientHeight / s + 'px', transform: 'scale(' + s + ')', left: Math.max(0, (b.clientWidth - width * s) / 2) + 'px' });
  }
  $$('#pvSize button').forEach((b) => { b.onclick = () => { $$('#pvSize button').forEach((x) => x.classList.toggle('on', x === b)); width = Number(b.dataset.w); fit(); }; });
  new ResizeObserver(fit).observe($('.pv-stage'));
  const HINT = { pick: 'Click any image to replace it.', text: 'Click any text to change it.', browse: 'Unpublished changes, visible only to you' };
  // The home page slides stand still while editing; the arrows still change them.
  function holdSlides(d) {
    const s = d.querySelector('.hero[data-slider]'), b = s && s.querySelector('.hero-pause');
    if (b && mode !== 'browse' && !s.classList.contains('is-stopped')) b.click();
  }
  function setMode(m) {
    mode = m; hideBox(); setMsg('#pvHint', HINT[m]);
    $$('#pvMode button').forEach((x) => x.classList.toggle('on', x.dataset.mode === m));
    const d = frame.contentDocument; if (d && d.body) { d.body.dataset.cfMode = m; holdSlides(d); }
  }
  $$('#pvMode button').forEach((b) => { b.onclick = () => setMode(b.dataset.mode); });
  $$('#pvLang button').forEach((b) => { b.onclick = () => { const en = current.replace(/^nl\//, ''); go(b.dataset.lang === 'nl' ? 'nl/' + en : en); }; });
  $('#pvPage').onchange = () => go((current.startsWith('nl/') ? 'nl/' : '') + $('#pvPage').value);
  function syncBar() {
    $('#pvPage').value = current.replace(/^nl\//, '');
    $$('#pvLang button').forEach((b) => b.classList.toggle('on', (b.dataset.lang === 'nl') === current.startsWith('nl/')));
  }
  function openPreview(u, m = 'browse', flash) {
    const by = new Map(); for (const p of allPages()) if (!p.u.startsWith('nl/')) by.set(p.g, (by.get(p.g) || '') + `<option value="${esc(p.u)}">${esc(p.t)}</option>`);
    $('#pvPage').innerHTML = [...by].map(([g, o]) => `<optgroup label="${esc(g)}">${o}</optgroup>`).join('');
    $('#pv').hidden = false; document.body.style.overflow = 'hidden';
    setMode(m); fit(); go(u, flash);
  }
  function closePreview() { if ($('#pv').hidden) return; $('#pv').hidden = true; document.body.style.overflow = ''; frame.removeAttribute('srcdoc'); frame.src = 'about:blank'; }
  $('#previewBtn').onclick = () => openPreview('index.html');
  $('#pvClose').onclick = closePreview;
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('dialog[open]')) closePreview(); });

  let box = null;
  function hideBox() { if (box) box.style.display = 'none'; }
  const textNodes = (d) => {
    const out = [], w = d.createTreeWalker(d.body, 4);
    while (w.nextNode()) { const n = w.currentNode; if (n.nodeValue.trim() && !n.parentElement.closest('script,style,textarea,.cf-box')) out.push(n); }
    return out;
  };
  function textAt(d, x, y) {
    for (const el of d.elementsFromPoint(x, y)) {
      for (const n of el.childNodes) {
        if (n.nodeType !== 3 || !n.nodeValue.trim()) continue;
        const r = d.createRange(); r.selectNodeContents(n);
        if ([...r.getClientRects()].some((c) => x >= c.left - 3 && x <= c.right + 3 && y >= c.top - 3 && y <= c.bottom + 3)) return { node: n, rect: r.getBoundingClientRect() };
      }
    }
    return null;
  }

  frame.addEventListener('load', async () => {
    let d; try { d = frame.contentDocument; } catch (_) { return; }
    if (!d || !d.body || d.URL === 'about:blank') return;
    if (d.URL !== 'about:srcdoc') {
      let rel = relPath(frame.contentWindow.location.href); if (rel === null) return;
      if (rel === '' || rel.endsWith('/')) rel += 'index.html';
      current = rel;
      if ((await ownText(current)) !== undefined) return renderFrame();   // opened by a link, but has changes
    }
    syncBar();

    d.head.append(Object.assign(d.createElement('style'), { textContent: `body[data-cf-mode=pick] img{cursor:pointer} body[data-cf-mode=text] *{cursor:text}
      .cf-box{position:fixed;z-index:2147483647;pointer-events:none;border:3px solid #ae1c28;display:none}
      body[data-cf-mode=pick] .cf-box{box-shadow:0 0 0 9999px rgba(0,0,0,.25)} body[data-cf-mode=text] .cf-box{border-width:2px;border-color:#21468b}
      .cf-box span{position:absolute;left:-3px;top:-26px;background:#ae1c28;color:#fff;font:600 12px/1 Segoe UI,Arial,sans-serif;padding:6px 8px;white-space:nowrap}
      body[data-cf-mode=text] .cf-box span{background:#21468b}
      @keyframes cfflash{0%,100%{outline:4px solid rgba(174,28,40,0)}50%{outline:4px solid #ae1c28}} .cf-flash{animation:cfflash .7s 3;outline-offset:-4px}` }));
    d.body.dataset.cfMode = mode;
    box = d.createElement('div'); box.className = 'cf-box'; box.append(d.createElement('span')); d.body.append(box);
    applyPics(d); holdSlides(d);
    if (scrollTo) { frame.contentWindow.scrollTo({ top: scrollTo, behavior: 'instant' }); scrollTo = 0; }

    const findImg = (x, y) => d.elementsFromPoint(x, y).find((el) => el.tagName === 'IMG' && EDITABLE.test(imgPath(el) || '') && !isLogo(imgPath(el)) && el.getBoundingClientRect().width > 8);
    const drawBox = (r, label, pad) => {
      Object.assign(box.style, { display: 'block', left: r.left - pad + 'px', top: r.top - pad + 'px', width: r.width + 2 * pad + 'px', height: r.height + 2 * pad + 'px' });
      box.firstChild.textContent = label; box.firstChild.style.top = r.top < 30 ? '3px' : '-26px';
    };
    d.addEventListener('mousemove', (ev) => {
      if (mode === 'browse') return;
      const card = ev.target.closest && ev.target.closest('.cat-card');
      if (mode === 'text' && card) return drawBox(card.getBoundingClientRect(), 'Edit this catalogue', 0);
      if (mode === 'text') { const t = textAt(d, ev.clientX, ev.clientY); return t ? drawBox(t.rect, 'Click to edit', 4) : hideBox(); }
      const im = findImg(ev.clientX, ev.clientY);
      if (im) drawBox(im.getBoundingClientRect(), pics.has(imgPath(im)) ? 'Changed. Click to change again' : 'Click to replace', 0); else hideBox();
    }, { passive: true });
    d.addEventListener('mouseleave', hideBox);
    d.addEventListener('scroll', hideBox, { passive: true });
    d.addEventListener('submit', (ev) => { ev.preventDefault(); ev.stopImmediatePropagation(); }, true);   // the contact form never sends from here
    d.addEventListener('click', (ev) => {
      if (mode === 'browse') return;
      const on = (s) => ev.target.closest && ev.target.closest(s);
      // sliders and menus keep working; links do not
      if (on(mode === 'pick' ? 'button, [role=button], summary, input, select, textarea, label' : '.hero-arrows, .carousel-controls, .menu-toggle, .has-mega > button, input, select, textarea')) return;
      ev.preventDefault(); ev.stopPropagation();
      if (mode === 'pick') { const im = findImg(ev.clientX, ev.clientY); if (im) pickPicture(imgPath(im)); return; }
      const card = on('.cat-card'); if (card) return openCat(card.dataset.cat);
      const t = textAt(d, ev.clientX, ev.clientY); if (t) openText(d, t.node);
    }, true);

    if (flashPath) {
      const target = [...d.images].find((im) => imgPath(im) === flashPath);
      if (target) { target.scrollIntoView({ block: 'center' }); target.classList.add('cf-flash'); }
      flashPath = null;
    }
  });

  // Show new pictures in place of the originals in the preview.
  function applyPics(d) {
    for (const im of d.images) {
      const p = imgPath(im); if (!p) continue;
      const v = pics.get(p) || live.get(p);
      if (v) {
        if (!im.dataset.cfOrig) im.dataset.cfOrig = im.currentSrc || im.src;
        im.loading = 'eager'; if (im.src !== v.url) im.src = v.url;
      } else if (im.dataset.cfOrig) { im.src = im.dataset.cfOrig; delete im.dataset.cfOrig; }
    }
  }
  // ---------- edit a text ----------
  let editing = null;
  async function openText(d, node) {
    const text = E.norm(node.nodeValue), same = textNodes(d).filter((n) => E.norm(n.nodeValue) === text), at = same.indexOf(node);
    const own = textOf(current), html = own != null ? own : (await read(current)).text;
    const found = E.segments(html || '').filter((s) => s.text === text).length;
    const n = at % found;   // the running bar repeats its items, so the page can hold more copies than the file
    if (at < 0 || !found) { toast('That text is written by the page itself and cannot be changed here.', true); return; }
    const nl = current.startsWith('nl/');
    editing = { d, node, text, n, page: current, count: found };
    $('#text-new').value = text; setMsg('#text-msg', '');
    $('#text-form').where.value = 'one';
    $('#where-all').textContent = `Everywhere this exact text appears on the ${nl ? 'Dutch' : 'English'} pages (takes a few seconds the first time)`;
    $('#text-lang').textContent = nl ? 'You are editing the Dutch site. The English page has its own text.' : 'You are editing the English site. The Dutch page has its own text: press NL at the top to change it too.';
    $('#dlg-text').showModal(); $('#text-new').focus();
  }
  $('#text-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const e = editing, value = E.norm($('#text-new').value), all = ev.target.where.value === 'all';
    if (!value) return setMsg('#text-msg', 'The text cannot be empty.', 'err');
    $('#dlg-text').close();
    if (value === e.text) return;
    const op = all ? { type: 'text', all: true, lang: E.langOf(e.page), old: e.text, new: value } : { type: 'text', page: e.page, old: e.text, n: e.n, new: value };
    await change(() => {
      // changing a text again: keep one entry in the list
      const prev = !all && e.count === 1 && ops.findIndex((o) => o.type === 'text' && !o.all && o.page === e.page && o.new === e.text);
      if (prev !== false && prev > -1) { const o = ops[prev]; if (o.old === value) ops.splice(prev, 1); else ops[prev] = { ...o, new: value }; } else ops.push(op);
    }, { keepFrame: true });
    for (const n of all ? textNodes(e.d).filter((x) => E.norm(x.nodeValue) === e.text) : [e.node]) n.nodeValue = value;   // in place, so the page does not jump
    hideBox(); toast('Text changed. Publish when you are ready.');
  });
  $$('dialog [data-close]').forEach((b) => { b.onclick = () => b.closest('dialog').close(); });

  /* ---------- edit (replace an image) ---------- */
  let editPath = '';
  async function pickPicture(path) {
    if (!path || !EDITABLE.test(path) || publishing) return;
    if (isLogo(path) && !await confirmBox({ title: 'Replace the Carl Fitch logo?', text: 'This is the logo shown on every page of the website, not a photo. Continue only if you have a new logo file.', ok: 'Replace the logo', danger: true, img: picUrl(path) })) return;
    editPath = path; $('#fileInput').value = ''; $('#fileInput').click();
  }
  const sizeOf = (url) => new Promise((res, rej) => { const i = new Image(); i.onload = () => res({ w: i.naturalWidth, h: i.naturalHeight }); i.onerror = () => rej(new Error('The current image could not be read.')); i.src = url; });
  $('#fileInput').addEventListener('change', async (e) => {
    const file = e.target.files[0], path = editPath; if (!file) return;
    busyKey = path; render(); $('#pvBusy').hidden = false;
    try {
      const now = await sizeOf(live.has(path) ? live.get(path).url : new URL(path, ROOT).href);
      let shape = now;
      const whole = await prepare(file, path, null, Math.max(900, Math.max(now.w, now.h) * 1.5));
      if (Math.abs(Math.log((whole.w / whole.h) / (now.w / now.h))) > 0.08) {
        const crop = await confirmBox({ title: 'This image has a different shape', text: 'Crop it to the shape of the old image, so the page looks the same, or use the whole image?', ok: 'Crop to fit', cancel: 'Use the whole image', img: whole.url });
        if (crop === undefined) return;
        if (!crop) shape = null;
      }
      const v = shape ? await prepare(file, path, shape, Math.max(900, Math.max(now.w, now.h) * 1.5)) : whole;
      pics.set(path, v);
      pictureChanged(v.w < now.w * 0.6 ? 'Image replaced, but it is much smaller than the old one and may look blurry.' : 'Image replaced. Preview it, then publish.', v.w < now.w * 0.6);
    } catch (err) { toast(err.message, true); } finally { busyKey = ''; $('#pvBusy').hidden = true; render(); }
  });
  function pictureChanged(msg, bad) { render(); saveDraft(); try { applyPics(frame.contentDocument); } catch (_) { /* preview closed */ } toast(msg, bad); }

  // Decode, crop to a shape if asked, shrink, and encode in the format the file name asks for.
  async function prepare(file, path, shape, side = 2400) {
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) throw new Error('Please choose a JPG, PNG or WebP picture.');
    const bmp = await createImageBitmap(file).catch(() => { throw new Error('This picture could not be opened. Please try another file.'); });
    let sx = 0, sy = 0, sw = bmp.width, sh = bmp.height;
    if (shape) {
      const want = shape.w / shape.h;
      if (sw / sh > want) { const nw = Math.round(sh * want); sx = Math.round((sw - nw) / 2); sw = nw; } else { const nh = Math.round(sw / want); sy = Math.round((sh - nh) / 2); sh = nh; }
    }
    const ext = path.split('.').pop().toLowerCase();
    const type = ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg';
    const max = type === 'image/png' ? 700 * 1024 : 1200 * 1024;     // keeps the website fast
    let scale = Math.min(1, Math.min(2400, side) / Math.max(sw, sh)), quality = 0.86;
    for (let i = 0; i < 12; i++) {
      const w = Math.max(1, Math.round(sw * scale)), hh = Math.max(1, Math.round(sh * scale));
      const c = h('canvas', { width: w, height: hh }), g = c.getContext('2d');
      if (type === 'image/jpeg') { g.fillStyle = '#fff'; g.fillRect(0, 0, w, hh); }
      g.imageSmoothingQuality = 'high'; g.drawImage(bmp, sx, sy, sw, sh, 0, 0, w, hh);
      const blob = await new Promise((r) => c.toBlob(r, type, quality));
      if (!blob || blob.type !== type) throw new Error('This browser could not prepare the picture. Please use Chrome or Edge.');
      if (blob.size <= max) return { url: URL.createObjectURL(blob), b64: await toB64(blob), w, h: hh, bytes: blob.size };
      scale *= 0.85; quality = Math.max(0.72, quality - 0.04);
    }
    throw new Error('The picture is too large even after shrinking. Please choose a smaller one.');
  }
  const toB64 = (blob) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.onerror = rej; r.readAsDataURL(blob); });
  const stamp = () => Date.now().toString(36);
  /* ---------- catalogues ---------- */
  function setCats(list, done) {
    return change(() => { ops = ops.filter((o) => o.type !== 'cats'); if (JSON.stringify(list) !== JSON.stringify(baseCats)) ops.push({ type: 'cats', data: { list } }); }, { done });
  }
  // A Google Drive link in any of its shapes becomes the normal "view" link.
  function pdfLink(s) {
    s = s.trim(); let u; try { u = new URL(s); } catch (_) { return null; }
    if (u.protocol !== 'https:') return null;
    if (u.hostname === 'drive.google.com') {
      const m = u.pathname.match(/\/d\/([\w-]{20,})/), id = m ? m[1] : u.searchParams.get('id');
      return id && /^[\w-]{20,}$/.test(id) ? `https://drive.google.com/file/d/${id}/view` : null;
    }
    return u.href;
  }
  let catId = null, catCover = null;
  const cf = $('#cat-form');
  function openCat(id) {
    const c = cats.find((x) => x.id === id); catId = c ? id : null; catCover = null; cf.reset();
    $('#cat-head').textContent = c ? 'Edit catalogue' : 'Add a catalogue';
    for (const l of ['en', 'nl']) for (const k of ['title', 'sbu', 'text']) cf[`${l}_${k}`].value = (c && c[l] && c[l][k]) || '';
    cf.url.value = c ? c.url : ''; cf.pages.value = (c && c.pages) || ''; cf.size.value = (c && c.size) || '';
    cf.shown.checked = !c || !c.hidden; cf.home.checked = !!(c && c.home);
    if (c) $('#cat-cover').src = picUrl(c.cover); else $('#cat-cover').removeAttribute('src');
    testLink(); setMsg('#cat-msg', '');
    $('#dlg-cat').showModal();
  }
  const testLink = () => { const u = pdfLink(cf.url.value); $('#cat-test').hidden = !u; if (u) $('#cat-test').href = u; };
  cf.url.addEventListener('input', testLink);
  const filePick = (input, img, set, shape) => input.addEventListener('change', async () => {
    const msg = '#' + input.form.id.replace('-form', '-msg'); if (!input.files[0]) return;
    setMsg(msg, 'Preparing the picture…');
    try { const r = await prepare(input.files[0], 'x.jpg', shape, 1000); set(r); $(img).src = r.url; setMsg(msg, ''); } catch (e) { setMsg(msg, e.message, 'err'); }
  });
  filePick(cf.cover, '#cat-cover', (r) => { catCover = r; }, { w: 3, h: 4 });
  $('#modal').addEventListener('click', (e) => { if (e.target.id === 'modal') closeModal(false); });
  const val = (f, k) => E.norm(f[k].value);
  const dutch = (o) => (Object.values(o).some((v) => v && v.length) ? o : {});
  cf.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const url = pdfLink(cf.url.value), list = clone(cats), old = list.find((x) => x.id === catId);
    if (!url) return setMsg('#cat-msg', 'Please paste a full link to the PDF, starting with https://. For Google Drive, use the "Copy link" button in the Share window.', 'err');
    if (/\/folders\//.test(url)) return setMsg('#cat-msg', 'That is a link to a folder. Please paste the link to the PDF file itself.', 'err');
    if (!old && !catCover) return setMsg('#cat-msg', 'Please choose a cover picture.', 'err');
    let id = catId;
    if (!id) { const s = E.slug(val(cf, 'en_title')).slice(0, 40) || 'catalogue'; id = s; for (let i = 2; list.some((x) => x.id === id); i++) id = `${s}-${i}`; }
    const top = Math.max(0, ...list.map((x) => x.home || 0));
    const c = { id, url, cover: old ? old.cover : '', pages: Number(cf.pages.value) || 0, size: Number(cf.size.value) || 0,
      home: cf.home.checked ? (old && old.home) || top + 1 : 0, hidden: !cf.shown.checked,
      en: { title: val(cf, 'en_title'), sbu: val(cf, 'en_sbu'), text: val(cf, 'en_text') }, nl: dutch({ sbu: val(cf, 'nl_sbu'), title: val(cf, 'nl_title'), text: val(cf, 'nl_text') }) };
    if (catCover) { if (old) pics.delete(old.cover); c.cover = `assets/img/covers/${id}-${stamp()}.jpg`; pics.set(c.cover, catCover); }
    if (old) list[list.indexOf(old)] = c; else list.push(c);
    $('#dlg-cat').close();
    if (JSON.stringify(list) !== JSON.stringify(cats)) setCats(list, old ? 'Catalogue changed.' : 'Catalogue added.');
  });

  /* ---------- products ---------- */
  let prodId = null, prodImg = null;
  const pf = $('#prod-form');
  const variantRow = (v = ['', '', '', '']) => {
    const tr = h('tr', {}, ...['Code no.', 'Finish', 'Material', 'Grade'].map((l, i) => h('td', {}, h('input', { type: 'text', value: v[i] || '', maxLength: 80, ariaLabel: l }))));
    tr.append(h('td', {}, h('button', { type: 'button', className: 'link danger', textContent: 'Remove', onclick: () => tr.remove() }))); $('#variants').append(tr);
  };
  $('#add-variant').addEventListener('click', () => variantRow());
  function openProd(id) {
    const p = prods.added.find((x) => x.id === id); prodId = p ? id : null; prodImg = null; pf.reset();
    $('#prod-head').textContent = p ? 'Edit product' : 'Add a product';
    pf.family.replaceChildren(...Object.entries(ctx.families).filter(([, f]) => f.products.length).sort((a, b) => a[1].t.localeCompare(b[1].t)).map(([k, f]) => h('option', { value: k, textContent: f.t })));
    const here = current.match(/family-(.+)\.html$/);
    pf.family.value = p ? p.family : here && (ctx.families[here[1]] || { products: [] }).products.length ? here[1] : pf.family.value;
    pf.family.disabled = pf.code.disabled = !!p;
    pf.code.value = p ? p.code : ''; pf.en_title.value = p ? p.en.title : ''; pf.nl_title.value = (p && p.nl.title) || '';
    pf.en_bullets.value = p ? p.en.bullets.join('\n') : ''; pf.nl_bullets.value = (p && p.nl.bullets || []).join('\n');
    $('#variants').replaceChildren(); (p && p.variants.length ? p.variants : [undefined]).forEach((v) => variantRow(v));
    if (p) $('#prod-img').src = picUrl(p.image); else $('#prod-img').removeAttribute('src');
    setMsg('#prod-msg', ''); $('#dlg-prod').showModal();
  }
  filePick(pf.image, '#prod-img', (r) => { prodImg = r; }, null);
  const lines = (k) => pf[k].value.split('\n').map(E.norm).filter(Boolean);
  pf.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const old = prods.added.find((x) => x.id === prodId), code = val(pf, 'code'), id = prodId || E.slug(code);
    if (!id) return setMsg('#prod-msg', 'Please enter a product code with letters or numbers.', 'err');
    if (!old && (ctx.products[id] || prods.added.some((x) => x.id === id))) return setMsg('#prod-msg', 'A product with this code already exists.', 'err');
    if (!old && !prodImg) return setMsg('#prod-msg', 'Please choose a picture.', 'err');
    const p = { id, family: pf.family.value, code, image: old ? old.image : '',
      variants: $$('#variants tr').map((r) => $$('input', r).map((i) => E.norm(i.value))).filter((v) => v.some(Boolean)),
      en: { title: val(pf, 'en_title'), bullets: lines('en_bullets') }, nl: dutch({ title: val(pf, 'nl_title'), bullets: lines('nl_bullets') }) };
    if (prodImg) { if (old) pics.delete(old.image); p.image = `assets/img/prod/${id}-${stamp()}.jpg`; pics.set(p.image, prodImg); }
    $('#dlg-prod').close();
    await change(() => { const i = ops.findIndex((o) => o.type === 'product' && o.data.id === id); if (i > -1) ops[i] = { type: 'product', data: p }; else ops.push({ type: 'product', data: p }); }, { done: old ? 'Product changed.' : 'Product added. Preview it, then publish.' });
  });
  /* ---------- history ---------- */
  async function loadHistory() {
    try {
      const { list } = await api('history'); if (tab !== 'history') return;
      $('#groups').innerHTML = list.length ? `<ul class="rows">${list.map((c) => `<li><span><b>${esc(c.message)}</b><br><span class="muted small">${esc(new Date(c.date).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }))}</span></span>${act('undo-publish', c.sha, 'Undo', 'link danger')}</li>`).join('')}</ul>` : '<p class="empty">Nothing has been published from this admin yet.</p>';
    } catch (e) { if (tab === 'history') $('#groups').innerHTML = `<p class="empty">${esc(e.message)}</p>`; }
  }
  async function undoPublish(sha, b) {
    if (count()) return toast('Publish or discard your unpublished changes first.', true);
    if (!await confirmBox({ title: 'Undo this publish?', text: 'The live website goes back to how it was before this change, in about a minute.', ok: 'Undo on the live site', danger: true })) return;
    b.disabled = true;
    try { const r = await api('history', { undo: sha }); base.clear(); live.clear(); toast('Undone. The live site updates in about a minute.'); loadHistory(); watch(r.last); } catch (e) { toast('Not undone: ' + e.message, true); b.disabled = false; }
  }

  /* ---------- publish ---------- */
  function summary() {
    const n = (...t) => ops.filter((o) => t.includes(o.type)).length, out = [], im = [...pics.keys()].filter((p) => images[p]).length;
    if (im) out.push(plural(im, 'image'));
    if (n('text')) out.push(plural(n('text'), 'text'));
    if (n('cats')) out.push('catalogues');
    if (n('hide', 'product', 'product-del')) out.push(plural(n('hide', 'product', 'product-del'), 'product'));
    return out.join(', ');
  }
  async function publish() {
    if (!count() || publishing) return;
    const n = count(), title = summary();
    if (!await confirmBox({ title: 'Publish to the live website?', text: `${plural(n, 'change')} will go live for every visitor in about a minute. You can undo it later under History.`, ok: 'Publish now' })) return;
    const say = (t) => { publishing = t; renderStatus(); };
    going = null; say('Publishing…');
    try {
      await rebuild();
      const id = 'p-' + stamp() + Math.random().toString(36).slice(2, 6);
      const log = JSON.parse((await read(E.EDITS)).text || '{"ops":[],"off":[]}');
      log.ops.push(...ops.map((o) => ({ ...o, pub: id }))); log.last = id;
      const out = new Map(work); out.set(E.EDITS, JSON.stringify(log, null, 1) + '\n');
      const files = [], shots = []; let i = 0;
      for (const [path, content] of out) { const b = await read(path); if (content !== b.text) files.push({ path, content, base: b.sha }); }
      for (const [path, v] of pics) { say(`Publishing: image ${++i} of ${pics.size}…`); shots.push({ path, sha: (await api('upload', { path, data: v.b64 })).sha }); }
      const parts = [[]]; let bytes = 0;
      for (const f of files) {
        const size = f.content ? f.content.length * 1.15 : 100;
        if (bytes + size > PART && parts[parts.length - 1].length) { parts.push([]); bytes = 0; }
        parts[parts.length - 1].push(f); bytes += size;
      }
      let part;
      for (let k = 0; k < parts.length; k++) {
        const last = k === parts.length - 1; if (parts.length > 1) say(`Publishing: part ${k + 1} of ${parts.length}…`);
        part = (await api('publish', { files: parts[k], images: last ? shots : [], part, last, id, title })).part;
      }
      // what was just saved is the new starting point, even before it is live
      for (const f of files) base.set(f.path, Promise.resolve({ text: f.content, sha: f.content === null ? null : await gitSha(new TextEncoder().encode(f.content)), local: true }));
      for (const [p, v] of pics) { live.set(p, v); if (!images[p]) images[p] = { n: 2, p: 'downloads.html', g: p.includes('/covers/') ? 'cover' : 'product', t: p.split('/').pop(), s: 'New image' }; }
      ops = []; pics.clear(); publishing = ''; await rebuild(); saveDraft();
      if (tab === 'history') loadHistory();
      toast('Published. Vercel is updating the live site; the changes show in about a minute.');
      watch(id);
    } catch (e) { toast('Not published: ' + e.message, true); } finally { publishing = ''; renderStatus(); }
  }
  $('#publishBtn').onclick = publish;
  $('#pvPublish').onclick = publish;

  // Say when the live site really shows the change, and say so if it does not.
  let watching = 0;
  async function watch(id) {
    const me = ++watching, t0 = Date.now();
    going = { text: 'Published. The live site is updating…' }; renderStatus();
    while (me === watching) {
      await new Promise((r) => setTimeout(r, 8000)); if (me !== watching) return;
      const now = await fetch(new URL(E.EDITS, ROOT), { cache: 'no-store' }).then((r) => (r.ok ? r.json() : {})).catch(() => ({}));
      if (me !== watching) return;
      if (now.last === id) {
        going = null;
        if (!count() && !publishing) { base.clear(); live.clear(); await rebuild(); if (!$('#pv').hidden) renderFrame(true); } else renderStatus();
        return toast('The changes are live.');
      }
      if (Date.now() - t0 > 6 * 60000) { going = { bad: true, text: 'Saved, but the live site has not updated. Check in Vercel that the project is connected to the GitHub repository and the last deployment succeeded.' }; return renderStatus(); }
    }
  }

  api('session').then((r) => (r.signedIn ? start() : showLogin())).catch((e) => showLogin(e.status === 400 ? '' : e.message));
})();
