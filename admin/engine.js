/* Carl Fitch India: the edit engine.
   Applies admin edits ("ops") to the finished HTML pages. One file, used in three places:
   the admin preview, publishing (both in the browser), and rebuilds (node apply_edits.js).

   ops: {type:'text', page|all+lang, old, n, new}      one text, or that exact text on every page of a language
        {type:'cats', data}                            the full catalogue list
        {type:'hide', id, on}                          hide / show a product
        {type:'product', data} {type:'product-del', id}   products added in the admin
   io:  get(path) -> text or null, set(path, text or null); both may be async
   ctx: {pages:[{u}], families:{id:{area,group,cat,products}}, products:{id:{f,c}}}                              */
(function (root, make) {
  if (typeof module === 'object' && module.exports) module.exports = make(); else root.CFEngine = make();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', rarr: '→', larr: '←', copy: '©', middot: '·', times: '×', hellip: '…', ndash: '–', mdash: '—' };
  const decode = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, k) => {
    if (k[0] === '#') return String.fromCodePoint(k[1].toLowerCase() === 'x' ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10));
    return k in NAMED ? NAMED[k] : m;
  });
  const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#x27;');
  const norm = (s) => s.replace(/\s+/g, ' ').trim();
  const reEsc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const langOf = (p) => (p.startsWith('nl/') ? 'nl' : 'en');
  const CATS = 'content/catalogues.json', PRODS = 'content/products.json';

  // ---------- texts ----------
  // Every visible piece of text between two tags, in page order.
  function segments(html) {
    const out = [], re = /<!--[\s\S]*?-->|<(script|style|title|textarea)\b[\s\S]*?<\/\1\s*>|<[^>]*>/gi;
    let last = 0, m;
    const start = html.search(/<body\b/i); if (start > 0) { re.lastIndex = last = start; }
    while ((m = re.exec(html))) {
      if (m.index > last) {
        const text = norm(decode(html.slice(last, m.index)));
        if (text) out.push({ start: last, end: m.index, text });
      }
      last = re.lastIndex;
    }
    return out;
  }

  function replaceSegs(html, segs, value) {
    for (const s of segs.slice().reverse()) {
      const raw = html.slice(s.start, s.end), lead = raw.match(/^\s*/)[0], tail = raw.match(/\s*$/)[0];
      let before = html.slice(0, s.start);
      // a shown email or phone number: keep the link behind it in step
      const a = before.lastIndexOf('<a ');
      if (a > -1 && before.indexOf('</a>', a) < 0) {
        const end = before.indexOf('>', a) + 1; let tag = before.slice(a, end); const was = tag;
        if (/^\S+@\S+$/.test(s.text) && /^\S+@\S+$/.test(value)) tag = tag.split(s.text).join(esc(value));
        if (/href="tel:/.test(tag) && /^[+\d][\d\s()-]+$/.test(value)) tag = tag.replace(/href="tel:[^"]*"/, `href="tel:${value.replace(/[^+\d]/g, '')}"`);
        if (tag !== was) before = before.slice(0, a) + tag + before.slice(end);
      }
      html = before + lead + esc(value) + tail + html.slice(s.end);
    }
    return html;
  }

  function applyText(html, op) {
    const value = norm(op.new), hits = segments(html).filter((s) => s.text === op.old);
    const use = op.all ? hits : hits.slice(op.n || 0, (op.n || 0) + 1);
    if (!use.length || !value) return html;
    const heading = use.some((s) => /<h1[^>]*>\s*$/.test(html.slice(0, s.start)));
    html = replaceSegs(html, use, value);
    if (heading) {   // the browser-tab title follows the page heading
      html = html.replace(/<title>([\s\S]*?)<\/title>/, (m, t) => (decode(t).startsWith(op.old) ? `<title>${esc(value + decode(t).slice(op.old.length))}</title>` : m));
    }
    return html;
  }

  // ---------- catalogues ----------
  const L = {
    en: { pages: 'pages', open: 'Open', code: 'Code', codeno: 'Code no.', finish: 'Finish', material: 'Material', grade: 'Grade', ask: 'Ask about this product', pdf: 'Catalogue (PDF)', desc: (t, c) => `${t} ${c} from Carl Fitch.` },
    nl: { pages: 'pagina’s', open: 'Openen', code: 'Code', codeno: 'Codenr.', finish: 'Afwerking', material: 'Materiaal', grade: 'Kwaliteit', ask: 'Vraag over dit product', pdf: 'Catalogus (PDF)', desc: (t, c) => `${t} ${c} van Carl Fitch.` },
  };
  const tr = (o, lang, k) => (lang === 'nl' && o.nl && o.nl[k] ? o.nl[k] : o.en[k]) || '';
  const trList = (o, lang, k) => (lang === 'nl' && o.nl && o.nl[k] && o.nl[k].length ? o.nl[k] : o.en[k]) || [];
  const asset = (p, lang) => (lang === 'nl' ? '../' : '') + p;
  const size = (c, lang) => [c.pages ? `${c.pages} ${L[lang].pages}` : '', c.size ? `${c.size} MB` : ''].filter(Boolean).join(' · ');

  const catCard = (c, lang) => `<a class="cat-card" data-cat="${esc(c.id)}" href="${esc(c.url)}" target="_blank" rel="noopener"><img src="${esc(asset(c.cover, lang))}" alt="" loading="lazy">
<div><span class="eyebrow" style="margin-bottom:6px">${esc(tr(c, lang, 'sbu'))}</span><h3>${esc(tr(c, lang, 'title'))}</h3><p>${esc(tr(c, lang, 'text'))}</p>
<span class="small muted">${['PDF', size(c, lang)].filter(Boolean).join(' · ')}</span></div></a>`;

  const docRow = (c, lang) => `<div class="doc-row${c.hidden ? ' is-off' : ''}" data-cat="${esc(c.id)}"><div class="doc-meta"><span class="doc-icon">PDF</span><div><strong>${esc(tr(c, lang, 'title'))}</strong><div class="small muted">${size(c, lang)}</div></div></div><a class="arrow-link" href="${esc(c.url)}" target="_blank" rel="noopener">${L[lang].open}</a></div>`;

  // Replace what is inside an element that ends at `close` (first one after it opens).
  function fill(html, open, close, inner) {
    const i = html.indexOf(open); if (i < 0) return html;
    const s = html.indexOf('>', i) + 1, e = html.indexOf(close, s);
    return e < 0 ? html : html.slice(0, s) + inner + html.slice(e);
  }
  const GRID_END = '</div></div></section>';

  function catsOnPage(html, lang, list) {
    const shown = list.filter((c) => !c.hidden);
    html = fill(html, '<div class="grid c2" data-cats="all"', GRID_END, shown.map((c) => catCard(c, lang)).join(''));
    html = fill(html, '<div class="grid c2" data-cats="home"', GRID_END, shown.filter((c) => c.home).sort((a, b) => a.home - b.home).map((c) => catCard(c, lang)).join(''));
    html = html.replace(/(<span data-cat-count>)\d+(<\/span>)/g, `$1${shown.length}$2`);
    const by = Object.fromEntries(list.map((c) => [c.id, c]));
    html = html.replace(/<div class="doc-row(?: is-off)?" data-cat="([^"]+)">[\s\S]*?<\/a><\/div>/g, (m, id) => (by[id] ? docRow(by[id], lang) : m));
    html = html.replace(/(data-cat-link="([^"]+)" href=")[^"]*"/g, (m, a, id) => (by[id] ? a + esc(by[id].url) + '"' : m));
    html = html.replace(/(<p data-cat-name="([^"]+)">)[^<]*/g, (m, a, id) => (by[id] ? a + esc(tr(by[id], lang, 'title')) : m));
    return html;
  }

  // Pages that show range tiles of these families, and pages of the families themselves.
  function around(fams, ctx) {
    const set = new Set(['index.html']);
    for (const id of fams) {
      const f = ctx.families[id]; if (!f) continue;
      set.add(`family-${id}.html`); set.add(`area-${f.area}.html`); set.add(`group-${f.group}.html`);
      for (const [k, x] of Object.entries(ctx.families)) if (x.area === f.area) set.add(`family-${k}.html`);
    }
    return set;
  }
  const both = (set) => [...set].flatMap((p) => [p, 'nl/' + p]);

  const json = async (io, path, empty) => { const t = await io.get(path); return t ? JSON.parse(t) : empty; };
  const put = (io, path, v) => io.set(path, JSON.stringify(v, null, 1) + '\n');
  async function edit(io, path, fn) {
    const t = await io.get(path); if (t == null) return;
    const n = fn(t, langOf(path)); if (n !== t) await io.set(path, n);
  }
  const each = (list, fn) => Promise.all(list.map(fn));

  async function applyCats(op, io, ctx) {
    const was = Object.fromEntries((await json(io, CATS, { list: [] })).list.map((c) => [c.id, c]));
    const list = op.data.list, set = new Set(['index.html', 'downloads.html']);
    const key = (c) => JSON.stringify([c.url, c.pages, c.size, !!c.hidden, tr(c, 'en', 'title'), tr(c, 'nl', 'title')]);
    for (const c of list) {
      if (!was[c.id] || key(was[c.id]) === key(c)) continue;
      const fams = Object.keys(ctx.families).filter((f) => ctx.families[f].cat === c.id);
      around(fams, ctx).forEach((p) => set.add(p));
      for (const [id, p] of Object.entries(ctx.products)) if (p.cat === c.id) set.add(`product-${id}.html`);
    }
    await each(both(set), (p) => edit(io, p, (t, lang) => catsOnPage(t, lang, list)));
    await put(io, CATS, { list });
  }

  // ---------- products ----------
  const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const cardRe = (id) => new RegExp(`<a class="product-card(?: is-off)?" data-product="${reEsc(id)}"[\\s\\S]*?</a>`, 'g');
  const finishes = (p) => [...new Set((p.variants || []).map((v) => v[1]).filter(Boolean))];

  const productCard = (p, lang) => `<a class="product-card" data-product="${esc(p.id)}" href="product-${esc(p.id)}.html" data-finish="${esc(finishes(p).map(slug).join(' '))}"><div class="media"><img src="${esc(asset(p.image, lang))}" alt="${esc(tr(p, lang, 'title'))}" loading="lazy"></div>
<div class="body"><div class="code">${esc(p.code)}</div><h3>${esc(tr(p, lang, 'title'))}</h3></div></a>`;

  function productTop(p, lang, famTitle, pdf) {
    const l = L[lang], title = tr(p, lang, 'title'), b = trList(p, lang, 'bullets');
    const rows = (p.variants || []).filter((v) => v[0] || v[1] || v[2] || v[3]).map((v) => `<tr><th scope="row">${esc(v[0])}</th><td>${esc(v[1])}</td><td>${esc(v[2])}</td><td>${esc(v[3])}</td></tr>`).join('');
    const img = asset(p.image, lang);
    return `<div class="product-top">
<div><div class="gallery-main zoomable" data-full="${esc(img)}"><img src="${esc(img)}" alt="${esc(title)} ${esc(p.code)}"></div></div>
<div class="product-info"><span class="eyebrow">${famTitle}</span><h1>${esc(title)}</h1>
<p class="muted" style="font-size:18px">${l.code} ${esc(p.code)}</p>
${rows ? `<table class="spec variants"><thead><tr><th>${l.codeno}</th><th>${l.finish}</th><th>${l.material}</th><th>${l.grade}</th></tr></thead><tbody>${rows}</tbody></table>` : ''}${b.length ? `<ul class="check">${b.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
<div class="hero-actions"><a class="btn" href="contact.html">${l.ask}</a>${pdf}`;
  }

  // Number of visible products in a range, written wherever it is shown.
  async function recount(fam, io, ctx) {
    for (const pre of ['', 'nl/']) {
      const t = await io.get(`${pre}family-${fam}.html`); if (t == null) continue;
      const i = t.indexOf('product-grid"'); if (i < 0) continue;
      const n = (t.slice(i, t.indexOf(GRID_END, i)).match(/<a class="product-card"/g) || []).length;
      const re = new RegExp(`(data-fam-count="${reEsc(fam)}">)\\d+`, 'g');
      await each([...around([fam], ctx)], (p) => edit(io, pre + p, (x) => x.replace(re, `$1${n}`)));
    }
  }
  const cardPages = (fam, ctx) => both(new Set(['index.html', `family-${fam}.html`, ...ctx.families[fam].products.map((x) => `product-${x}.html`)]));

  async function applyHide(op, io, ctx) {
    const st = await json(io, PRODS, { hidden: [], added: [] }), fam = famOf(op.id, st, ctx);
    if (!fam) return;
    const re = new RegExp(`(<a class="product-card)(?: is-off)?(" data-product="${reEsc(op.id)}")`, 'g');
    await each(cardPages(fam, ctx), (p) => edit(io, p, (t) => t.replace(re, `$1${op.on ? ' is-off' : ''}$2`)));
    const tag = '\n<meta name="robots" content="noindex">';
    await each(both(new Set([`product-${op.id}.html`])), (p) => edit(io, p, (t) => {
      t = t.split(tag).join(''); return op.on ? t.replace('</title>', '</title>' + tag) : t;
    }));
    st.hidden = st.hidden.filter((x) => x !== op.id); if (op.on) st.hidden.push(op.id);
    await put(io, PRODS, st); await recount(fam, io, ctx);
  }
  const famOf = (id, st, ctx) => (ctx.products[id] || {}).f || (st.added.find((p) => p.id === id) || {}).family;

  async function applyProduct(op, io, ctx) {
    const st = await json(io, PRODS, { hidden: [], added: [] }), p = op.data, fam = ctx.families[p.family];
    if (!fam || !fam.products.length || ctx.products[p.id]) return;
    const old = st.added.find((x) => x.id === p.id), from = fam.products[0], file = `product-${p.id}.html`;
    for (const pre of ['', 'nl/']) {
      const lang = pre ? 'nl' : 'en';
      let t = await io.get(`${pre}product-${from}.html`); if (t == null) return;
      const i = t.indexOf('<div class="product-top">'), e = t.indexOf('</div></div></div></div>', i), top = t.slice(i, e);
      const famTitle = (top.match(/<span class="eyebrow">([^<]*)</) || [])[1] || '';
      const pdf = (top.match(/<a class="btn ghost" data-cat-link[\s\S]*?<\/a>/) || [''])[0];
      t = t.slice(0, i) + productTop(p, lang, famTitle, pdf) + t.slice(e);
      t = t.split(`product-${from}.html`).join(file).replace('\n<meta name="robots" content="noindex">', '');
      t = t.replace(/<title>[\s\S]*?( \| [^<|]*)<\/title>/, (m, s) => `<title>${esc(tr(p, lang, 'title') + ' ' + p.code)}${s}</title>`);
      t = t.replace(/(<meta name="description" content=")[^"]*/, (m, a) => a + esc(L[lang].desc(tr(p, lang, 'title'), p.code)));
      t = t.replace(/(<nav class="crumbs"[\s\S]*?)(<[^<>]*>)[^<>]*(<\/span>\s*<\/nav>)/, (m, a, b, c) => a + b + esc(p.code) + c);
      await io.set(pre + file, t);
      await edit(io, `${pre}family-${p.family}.html`, (x) => {
        const card = productCard(p, lang), re = cardRe(p.id);
        if (old && re.test(x)) return x.replace(cardRe(p.id), () => card);
        const g = x.indexOf('product-grid"'), end = x.indexOf(GRID_END, g);
        return g < 0 ? x : x.slice(0, end) + card + x.slice(end);
      });
    }
    st.added = st.added.filter((x) => x.id !== p.id).concat(p);
    st.hidden = st.hidden.filter((x) => x !== p.id);
    await put(io, PRODS, st); await recount(p.family, io, ctx);
  }

  async function applyProductDel(op, io, ctx) {
    const st = await json(io, PRODS, { hidden: [], added: [] }), p = st.added.find((x) => x.id === op.id);
    if (!p) return;
    for (const pre of ['', 'nl/']) {
      await io.set(`${pre}product-${p.id}.html`, null);
      await edit(io, `${pre}family-${p.family}.html`, (x) => x.replace(cardRe(p.id), ''));
    }
    st.added = st.added.filter((x) => x.id !== p.id); st.hidden = st.hidden.filter((x) => x !== p.id);
    await put(io, PRODS, st); await recount(p.family, io, ctx);
  }

  // ---------- run ----------
  async function pagesOf(lang, io, ctx) {
    const st = await json(io, PRODS, { hidden: [], added: [] });
    const extra = st.added.map((p) => (lang === 'nl' ? 'nl/' : '') + `product-${p.id}.html`);
    return [...new Set(ctx.pages.map((p) => p.u).filter((u) => langOf(u) === lang).concat(extra))];
  }
  async function apply(ops, io, ctx) {
    for (const op of ops) {
      if (op.type === 'text') await each(op.all ? await pagesOf(op.lang, io, ctx) : [op.page], (p) => edit(io, p, (t) => applyText(t, op)));
      else if (op.type === 'cats') await applyCats(op, io, ctx);
      else if (op.type === 'hide') await applyHide(op, io, ctx);
      else if (op.type === 'product') await applyProduct(op, io, ctx);
      else if (op.type === 'product-del') await applyProductDel(op, io, ctx);
      else throw new Error('Unknown edit: ' + op.type);
    }
  }
  return { apply, segments, norm, slug, langOf, CATS, PRODS, EDITS: 'content/edits.json' };
});
