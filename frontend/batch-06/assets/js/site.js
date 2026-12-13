/* Carl Fitch India: navigation, mega menu, carousels, finish filter, catalogue page viewer.
   No search, chat or booking features by design. */
(function () {
  'use strict';
  var header = document.querySelector('.site-header');

  // mobile menu
  var toggle = document.querySelector('.menu-toggle');
  if (toggle) toggle.addEventListener('click', function () {
    var open = header.classList.toggle('nav-open');
    toggle.setAttribute('aria-expanded', open);
    toggle.textContent = open ? 'Close' : 'Menu';
  });

  // mega menu
  var mega = document.querySelector('.has-mega');
  if (mega) {
    var btn = mega.querySelector(':scope > button');
    var setOpen = function (open) {
      mega.classList.toggle('open', open);
      btn.setAttribute('aria-expanded', open);
    };
    btn.addEventListener('click', function (e) { e.stopPropagation(); setOpen(!mega.classList.contains('open')); });
    document.addEventListener('click', function (e) { if (!mega.contains(e.target)) setOpen(false); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') { setOpen(false); closeLightbox(); } });
    var tabs = mega.querySelectorAll('.mega-groups button');
    var show = function (t) {
      tabs.forEach(function (x) { x.setAttribute('aria-selected', x === t); });
      mega.querySelectorAll('.mega-panel').forEach(function (p) { p.classList.toggle('active', p.id === t.dataset.panel); });
    };
    tabs.forEach(function (t) {
      t.addEventListener('mouseenter', function () { if (window.innerWidth > 980) show(t); });
      t.addEventListener('focus', function () { show(t); });
      t.addEventListener('click', function () { show(t); });
    });
  }

  // carousels
  document.querySelectorAll('.section').forEach(function (sec) {
    var track = sec.querySelector('.carousel-track');
    var prev = sec.querySelector('.carousel-controls .prev');
    var next = sec.querySelector('.carousel-controls .next');
    if (!track || !prev) return;
    var step = function () { var c = track.firstElementChild; return c ? c.getBoundingClientRect().width + 24 : 300; };
    var update = function () {
      prev.disabled = track.scrollLeft < 5;
      next.disabled = track.scrollLeft + track.clientWidth > track.scrollWidth - 5;
    };
    prev.addEventListener('click', function () { track.scrollBy({ left: -step() * 2, behavior: 'smooth' }); });
    next.addEventListener('click', function () { track.scrollBy({ left: step() * 2, behavior: 'smooth' }); });
    track.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    update();
  });

  // finish filter on product lists
  var chips = document.querySelectorAll('.filterbar .chip[data-filter]');
  chips.forEach(function (c) {
    c.addEventListener('click', function () {
      chips.forEach(function (x) { x.setAttribute('aria-pressed', x === c); });
      var f = c.dataset.filter, n = 0;
      document.querySelectorAll('.product-grid .product-card').forEach(function (card) {
        var hit = !f || (' ' + card.dataset.finish + ' ').indexOf(' ' + f + ' ') > -1;
        card.hidden = !hit; if (hit) n++;
      });
      var count = document.querySelector('[data-count]');
      if (count) count.textContent = n + ' product' + (n === 1 ? '' : 's');
    });
  });

  // lightbox for catalogue pages and product images
  var box = document.getElementById('lightbox');
  var boxImg = box && box.querySelector('img');
  var lastFocus = null;
  function openLightbox(src, alt) {
    if (!box || !src) return;
    lastFocus = document.activeElement;
    boxImg.src = src; boxImg.alt = alt || '';
    box.classList.add('open');
    box.querySelector('button').focus();
  }
  function closeLightbox() {
    if (!box || !box.classList.contains('open')) return;
    box.classList.remove('open'); boxImg.src = '';
    if (lastFocus) lastFocus.focus();
  }
  if (box) {
    box.addEventListener('click', function (e) { if (e.target !== boxImg) closeLightbox(); });
    document.querySelectorAll('[data-full]').forEach(function (el) {
      el.addEventListener('click', function () {
        var img = el.querySelector('img');
        openLightbox(el.dataset.full, img ? img.alt : '');
      });
    });
  }
})();
