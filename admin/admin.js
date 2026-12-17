/* Carl Fitch India: image admin.
   Pick a picture in the live preview (or in "All images"), choose a new file, see it in place on every page,
   then publish: each image goes to /api/admin/upload, then one commit via /api/admin/publish. */
(() => {
  'use strict';
  const $ = (s, el = document) => el.querySelector(s);
  const ROOT = new URL('../', location.href);          // site root
  const MAX_BYTES = 2.9 * 1024 * 1024;                 // one upload must fit a serverless request
  const MAX_SIDE = 2400;
  const EDITABLE = /\.(jpe?g|png|webp)$/i;

  const pending = new Map();   // path -> {url, b64, w, h, bytes, type}
  let pages = [], images = {}, current = 'index.html', mode = 'pick';

  // ---------- server ----------
  async function api(name, body) {
    const r = await fetch(`../api/admin/${name}`, {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-CF-Admin': '1' },
      body: JSON.stringify(body || {}),
    });
    let data = {};
    try { data = await r.json(); } catch (_) { /* not JSON */ }
    if (!r.ok) {
      const e = new Error(data.error || (r.status === 404 ? 'The admin server is not available here. It works on the published website (Vercel).' : `Error ${r.status}`));
      e.status = r.status; throw e;
    }
    return data;
  }

  // ---------- sign in ----------
  const show = (signed) => { $('#login').hidden = signed; $('#app').hidden = !signed; if (signed) start(); };

  $('#login-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const f = ev.target, msg = $('#login-msg'), btn = f.querySelector('button');
    msg.textContent = ''; msg.className = 'msg'; btn.disabled = true; btn.textContent = 'Signing in…';
    try {
      await api('login', { email: f.email.value, password: f.password.value });
      f.password.value = '';
      show(true);
    } catch (e) {
      msg.textContent = e.message; msg.className = 'msg err';
    } finally { btn.disabled = false; btn.textContent = 'Sign in'; }
  });

  $('#logout').addEventListener('click', async () => {
    if (pending.size && !confirm('You have changes that are not published. Sign out anyway?')) return;
    try { await api('session', { logout: true }); } catch (_) {}
    pending.clear(); location.reload();
  });

  // ---------- data ----------
  let started = false;
  async function start() {
    if (started) return; started = true;
    const [p, i] = await Promise.all([
      fetch('pages.json', { cache: 'no-store' }).then((r) => r.json()),
      fetch('images.json', { cache: 'no-store' }).then((r) => r.json()),
    ]);
    pages = p; images = i;
    renderPages(); renderImages();
    const f = $('#frame');
    f.addEventListener('load', onFrameLoad);
    if (f.contentDocument && f.contentDocument.readyState === 'complete') onFrameLoad();
  }

  const relPath = (url) => {
    const u = new URL(url, ROOT);
    if (u.origin !== ROOT.origin || !u.pathname.startsWith(ROOT.pathname)) return null;
    return decodeURIComponent(u.pathname.slice(ROOT.pathname.length));
  };
  const imgPath = (img) => relPath(img.dataset.cfOrig || img.currentSrc || img.src);

  // ---------- side lists ----------
  function renderPages() {
    const box = $('#pages'), q = $('#filter').value.trim().toLowerCase();
    box.innerHTML = '';
    let group = '';
    for (const p of pages) {
      if (q && !(p.t.toLowerCase().includes(q) || p.u.toLowerCase().includes(q))) continue;
      if (p.g !== group) { group = p.g; const h = document.createElement('h3'); h.textContent = group; box.append(h); }
      const b = document.createElement('button');
      b.type = 'button'; b.textContent = p.t; b.title = p.u; b.dataset.u = p.u;
      if (p.u === current) b.className = 'is-on';
      b.addEventListener('click', () => go(p.u));
      box.append(b);
    }
  }

  function renderImages() {
    const box = $('#images'), q = $('#filter').value.trim().toLowerCase();
    box.innerHTML = '';
    const list = Object.keys(images).filter((k) => !q || k.toLowerCase().includes(q)).sort((a, b) => images[b].n - images[a].n || a.localeCompare(b));
    for (const path of list.slice(0, 400)) {
      const b = document.createElement('button');
      b.type = 'button'; b.title = `${path}\nUsed on ${images[path].n} page(s)`;
      if (pending.has(path)) b.classList.add('changed');
      const im = document.createElement('img');
      im.loading = 'lazy'; im.alt = ''; im.src = pending.has(path) ? pending.get(path).url : new URL(path, ROOT).href;
      const s = document.createElement('span'); s.textContent = path.split('/').pop();
      b.append(im, s);
      b.addEventListener('click', () => { const pg = images[path].p; if (pg && pg !== current) go(pg, path); openDialog(path); });
      box.append(b);
    }
    if (list.length > 400) { const m = document.createElement('p'); m.className = 'small muted'; m.textContent = `Showing 400 of ${list.length}. Type in the filter to find others.`; box.append(m); }
  }

  let tab = 'pages';
  document.querySelectorAll('.tabs button').forEach((b) => b.addEventListener('click', () => {
    tab = b.dataset.tab;
    document.querySelectorAll('.tabs button').forEach((x) => x.classList.toggle('is-on', x === b));
    $('#pages').hidden = tab !== 'pages'; $('#images').hidden = tab !== 'images';
    $('#filter').placeholder = tab === 'pages' ? 'Filter pages' : 'Filter by file name';
  }));
  $('#filter').addEventListener('input', () => (tab === 'pages' ? renderPages() : renderImages()));

  // ---------- preview frame ----------
  let flashPath = null;
  function go(u, flash) { flashPath = flash || null; $('#frame').src = new URL(u, ROOT).href; }

  document.querySelectorAll('.bar-size button').forEach((b) => b.addEventListener('click', () => {
    document.querySelectorAll('.bar-size button').forEach((x) => x.classList.toggle('is-on', x === b));
    $('#frame').style.width = b.dataset.w ? b.dataset.w + 'px' : '100%';
    $('.frame-box').classList.toggle('narrow', !!b.dataset.w);
  }));
  document.querySelectorAll('.bar-mode button').forEach((b) => b.addEventListener('click', () => {
    mode = b.dataset.mode;
    document.querySelectorAll('.bar-mode button').forEach((x) => x.classList.toggle('is-on', x === b));
    $('#hint').textContent = mode === 'pick' ? 'Click any picture in the preview to replace it.' : 'Links work normally. Switch back to "Pick images" to change a picture.';
    const d = $('#frame').contentDocument; if (d && d.body) d.body.classList.toggle('cf-pick', mode === 'pick');
    if (mode !== 'pick') hideBox();
  }));

  let box = null;
  function hideBox() { if (box) box.style.display = 'none'; }

  function onFrameLoad() {
    const f = $('#frame'); let d;
    try { d = f.contentDocument; } catch (_) { return; }
    if (!d || !d.body) return;
    const rel = relPath(f.contentWindow.location.href) || 'index.html';
    current = rel || 'index.html';
    const pg = pages.find((p) => p.u === current);
    $('#page-name').textContent = pg ? pg.t : current;
    $('#open-live').href = new URL(current, ROOT).href;
    renderPages();
    const on = $('#pages .is-on'); if (on) on.scrollIntoView({ block: 'nearest' });

    const st = d.createElement('style');
    st.textContent = `body.cf-pick img{cursor:pointer}
      .cf-box{position:fixed;z-index:2147483647;pointer-events:none;border:3px solid #ae1c28;box-shadow:0 0 0 9999px rgba(0,0,0,.25);display:none}
      .cf-box span{position:absolute;left:-3px;top:-26px;background:#ae1c28;color:#fff;font:600 12px/1 Segoe UI,Arial,sans-serif;padding:6px 8px;white-space:nowrap}
      @keyframes cfflash{0%,100%{outline:4px solid rgba(174,28,40,0)}50%{outline:4px solid #ae1c28}} .cf-flash{animation:cfflash .7s 3;outline-offset:-4px}`;
    d.head.append(st);
    d.body.classList.toggle('cf-pick', mode === 'pick');
    box = d.createElement('div'); box.className = 'cf-box'; box.innerHTML = '<span>Click to replace</span>';
    d.body.append(box);

    applyAll(d);

    const findImg = (x, y) => {
      for (const el of d.elementsFromPoint(x, y)) {
        if (el.tagName === 'IMG' && EDITABLE.test(imgPath(el) || '') && el.getBoundingClientRect().width > 8) return el;
      }
      return null;
    };
    d.addEventListener('mousemove', (ev) => {
      if (mode !== 'pick') return;
      const im = findImg(ev.clientX, ev.clientY);
      if (!im) return hideBox();
      const r = im.getBoundingClientRect();
      Object.assign(box.style, { display: 'block', left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
      box.firstChild.textContent = pending.has(imgPath(im)) ? 'Changed. Click to change again' : 'Click to replace';
      box.firstChild.style.top = r.top < 30 ? '3px' : '-26px';
    }, { passive: true });
    d.addEventListener('mouseleave', hideBox);
    d.addEventListener('scroll', hideBox, { passive: true });
    d.addEventListener('click', (ev) => {
      if (mode !== 'pick') return;
      // buttons (slider tabs, arrows, menus) keep working; links and pictures do not
      if (ev.target.closest && ev.target.closest('button, [role=button], summary, input, select, textarea, label')) return;
      const im = findImg(ev.clientX, ev.clientY);
      ev.preventDefault(); ev.stopPropagation();
      if (im) openDialog(imgPath(im), im);
    }, true);

    if (flashPath) {
      const target = [...d.images].find((im) => imgPath(im) === flashPath);
      if (target) { target.scrollIntoView({ block: 'center' }); target.classList.add('cf-flash'); }
      flashPath = null;
    }
  }

  // Show pending pictures in place of the originals in the preview.
  function applyAll(d) {
    for (const im of d.images) {
      const p = imgPath(im);
      if (!p) continue;
      if (pending.has(p)) {
        if (!im.dataset.cfOrig) im.dataset.cfOrig = im.currentSrc || im.src;
        im.removeAttribute('srcset'); im.loading = 'eager';
        im.src = pending.get(p).url;
      } else if (im.dataset.cfOrig) {
        im.src = im.dataset.cfOrig; delete im.dataset.cfOrig;
      }
    }
  }
  const refreshFrame = () => { try { applyAll($('#frame').contentDocument); } catch (_) {} };

  // ---------- replace dialog ----------
  const dlg = $('#dlg');
  let dlgPath = null, dlgOrig = null, dlgFile = null, dlgResult = null;

  function openDialog(path, el) {
    if (!path || !EDITABLE.test(path)) return;
    dlgPath = path; dlgFile = null; dlgResult = null;
    $('#dlg-path').textContent = path;
    const n = images[path] ? images[path].n : 0;
    $('#dlg-used').textContent = n > 1 ? `This picture is used on ${n} pages. It will change on all of them.` : 'This picture is used on 1 page.';
    const old = $('#dlg-old');
    old.src = new URL(path, ROOT).href + '?v=' + Date.now();
    $('#dlg-old-size').textContent = '';
    dlgOrig = null;
    old.onload = () => { dlgOrig = { w: old.naturalWidth, h: old.naturalHeight }; $('#dlg-old-size').textContent = `${old.naturalWidth} × ${old.naturalHeight} px`; refreshNew(); };
    $('#dlg-new').hidden = true; $('#drop-text').hidden = false; $('#dlg-new-size').textContent = '';
    $('#file').value = ''; $('#dlg-apply').disabled = true; setMsg('#dlg-msg', '');
    if (pending.has(path)) { $('#dlg-new').src = pending.get(path).url; $('#dlg-new').hidden = false; $('#drop-text').hidden = true; $('#dlg-new-size').textContent = 'Chosen earlier. Choose another to change it.'; }
    dlg.showModal();
  }
  $('#dlg-cancel').addEventListener('click', () => dlg.close());

  const drop = $('#drop');
  ['dragenter', 'dragover'].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach((t) => drop.addEventListener(t, () => drop.classList.remove('over')));
  drop.addEventListener('drop', (e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) { dlgFile = f; refreshNew(); } });
  $('#file').addEventListener('change', (e) => { const f = e.target.files[0]; if (f) { dlgFile = f; refreshNew(); } });
  $('#keep-shape').addEventListener('change', refreshNew);

  async function refreshNew() {
    if (!dlgFile) return;
    if (!/^image\/(jpeg|png|webp)$/.test(dlgFile.type)) { setMsg('#dlg-msg', 'Please choose a JPG, PNG or WebP picture.', 'err'); return; }
    setMsg('#dlg-msg', 'Preparing the picture…');
    $('#dlg-apply').disabled = true;
    try {
      dlgResult = await prepare(dlgFile, dlgPath, $('#keep-shape').checked ? dlgOrig : null);
      $('#dlg-new').src = dlgResult.url; $('#dlg-new').hidden = false; $('#drop-text').hidden = true;
      $('#dlg-new-size').textContent = `${dlgResult.w} × ${dlgResult.h} px, ${(dlgResult.bytes / 1024).toFixed(0)} KB`;
      setMsg('#dlg-msg', dlgResult.w < 600 ? 'This picture is quite small and may look blurry on large screens.' : '', dlgResult.w < 600 ? 'err' : '');
      $('#dlg-apply').disabled = false;
    } catch (e) { setMsg('#dlg-msg', e.message, 'err'); }
  }

  $('#dlg-apply').addEventListener('click', () => {
    if (!dlgResult) return;
    const old = pending.get(dlgPath); if (old) URL.revokeObjectURL(old.url);
    pending.set(dlgPath, dlgResult);
    dlg.close(); refreshFrame(); renderChanges(); if (tab === 'images') renderImages();
  });

  // Decode, crop to the old shape if asked, shrink, and encode in the old file's format.
  async function prepare(file, path, shape) {
    const bmp = await createImageBitmap(file);
    let sx = 0, sy = 0, sw = bmp.width, sh = bmp.height;
    if (shape && shape.w && shape.h) {
      const want = shape.w / shape.h;
      if (sw / sh > want) { const nw = Math.round(sh * want); sx = Math.round((sw - nw) / 2); sw = nw; }
      else { const nh = Math.round(sw / want); sy = Math.round((sh - nh) / 2); sh = nh; }
    }
    const ext = path.split('.').pop().toLowerCase();
    const type = ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg';
    let scale = Math.min(1, MAX_SIDE / Math.max(sw, sh)), quality = 0.86, blob;
    for (let i = 0; i < 8; i++) {
      const w = Math.max(1, Math.round(sw * scale)), h = Math.max(1, Math.round(sh * scale));
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      const g = c.getContext('2d');
      if (type === 'image/jpeg') { g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); }
      g.imageSmoothingQuality = 'high';
      g.drawImage(bmp, sx, sy, sw, sh, 0, 0, w, h);
      blob = await new Promise((r) => c.toBlob(r, type, quality));
      if (!blob) throw new Error('This browser could not prepare the picture.');
      if (type !== 'image/webp' || blob.type === 'image/webp') {
        if (blob.size <= MAX_BYTES) {
          const b64 = await toB64(blob);
          return { url: URL.createObjectURL(blob), b64, w, h, bytes: blob.size, type };
        }
      } else throw new Error('This browser cannot save WebP pictures. Please use Chrome or Edge.');
      scale *= 0.8; quality = Math.max(0.72, quality - 0.04);
    }
    throw new Error('The picture is too large even after shrinking. Please choose a smaller one.');
  }
  const toB64 = (blob) => new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result).split(',')[1]); r.onerror = rej; r.readAsDataURL(blob);
  });

  // ---------- changes list ----------
  function renderChanges() {
    const ul = $('#change-list'); ul.innerHTML = '';
    $('#count').textContent = pending.size;
    $('#changes-empty').hidden = pending.size > 0;
    $('#publish').disabled = pending.size === 0;
    for (const [path, v] of pending) {
      const li = document.createElement('li');
      const a = document.createElement('img'); a.src = new URL(path, ROOT).href; a.alt = 'Now'; a.title = 'Now';
      const ar = document.createElement('span'); ar.className = 'arrow'; ar.textContent = '→';
      const b = document.createElement('img'); b.src = v.url; b.alt = 'New'; b.title = 'Click to change again';
      b.addEventListener('click', () => openDialog(path));
      const info = document.createElement('div'); info.className = 'info';
      const n = images[path] ? images[path].n : 1;
      info.innerHTML = `<b></b><span class="muted">${n} page${n > 1 ? 's' : ''}</span> · `;
      info.querySelector('b').textContent = path.split('/').pop(); info.title = path;
      const u = document.createElement('button'); u.type = 'button'; u.className = 'undo'; u.textContent = 'Undo';
      u.addEventListener('click', () => { URL.revokeObjectURL(v.url); pending.delete(path); refreshFrame(); renderChanges(); if (tab === 'images') renderImages(); });
      info.append(u);
      li.append(a, ar, b, info); ul.append(li);
    }
  }

  function setMsg(sel, text, kind) { const m = $(sel); m.textContent = text; m.className = 'msg' + (kind ? ' ' + kind : ''); }

  // ---------- publish ----------
  $('#publish').addEventListener('click', async () => {
    if (!pending.size) return;
    const n = pending.size;
    if (!confirm(`Publish ${n} picture${n > 1 ? 's' : ''} to the live website?`)) return;
    const btn = $('#publish'); btn.disabled = true;
    try {
      const files = []; let i = 0;
      for (const [path, v] of pending) {
        i++; setMsg('#publish-msg', `Uploading ${i} of ${n}…`);
        const r = await api('upload', { path, data: v.b64 });
        files.push({ path, sha: r.sha });
      }
      setMsg('#publish-msg', 'Saving…');
      await api('publish', { files, note: $('#note').value });
      for (const v of pending.values()) setTimeout(() => URL.revokeObjectURL(v.url), 600000);
      const done = new Map(pending); pending.clear(); $('#note').value = '';
      renderChanges();
      setMsg('#publish-msg', `Published. The live website shows the new picture${n > 1 ? 's' : ''} in about 1–2 minutes (press Ctrl+F5 to reload without cache).`, 'ok');
      keepShowing(done);
    } catch (e) {
      setMsg('#publish-msg', e.status === 401 ? 'Your sign-in has expired. Please sign in again; your changes are kept until you reload.' : 'Not published: ' + e.message, 'err');
      if (e.status === 401) { $('#login').hidden = false; $('#app').hidden = true; }
    } finally { btn.disabled = pending.size === 0; }
  });

  // Until the new version is live, keep showing the published pictures in the preview.
  function keepShowing(done) {
    for (const [p, v] of done) pending.set(p, v);
    refreshFrame();
    for (const p of done.keys()) pending.delete(p);
    const frame = $('#frame');
    const reapply = () => { try { const d = frame.contentDocument; for (const im of d.images) { const p = imgPath(im); if (done.has(p)) { im.removeAttribute('srcset'); im.src = done.get(p).url; } } } catch (_) {} };
    frame.addEventListener('load', reapply);
    setTimeout(() => frame.removeEventListener('load', reapply), 180000);
  }

  window.addEventListener('beforeunload', (e) => { if (pending.size) { e.preventDefault(); e.returnValue = ''; } });

  // ---------- go ----------
  api('session').then((r) => show(!!r.signedIn)).catch((e) => {
    show(false);
    if (e.status !== 400) setMsg('#login-msg', e.message, 'err');
  });
})();
