/* Carl Fitch India: navigation, mega menu, carousels, finish filter, catalogue page viewer.
   No search, chat or booking features by design. */
(function () {
  'use strict';
  var header = document.querySelector('.site-header');
  // texts the script writes; the Dutch pages (lang="nl") get their own
  var NL = document.documentElement.lang === 'nl';
  var TXT = NL ? {
    play: 'Dia’s afspelen', pause: 'Dia’s pauzeren', sending: 'Uw bericht wordt verzonden…',
    thanks: 'Bedankt, uw bericht is verzonden. U gaat terug naar de homepage…',
    fail: 'Sorry, het bericht kon niet worden verzonden. ', answered: 'De formulierdienst antwoordde ',
    retry: 'Controleer uw verbinding en probeer het opnieuw.', close: 'Sluiten', menu: 'Menu',
    product: 'product', products: 'producten'
  } : {
    play: 'Play slides', pause: 'Pause slides', sending: 'Sending your message…',
    thanks: 'Thank you, your message has been sent. Taking you to the home page…',
    fail: 'Sorry, the message could not be sent. ', answered: 'The form service answered ',
    retry: 'Please check your connection and try again.', close: 'Close', menu: 'Menu',
    product: 'product', products: 'products'
  };
  document.documentElement.classList.add('js');

  // header: transparent over the hero, white once the page scrolls (or a menu opens)
  var onScroll = function () { header.classList.toggle('scrolled', window.scrollY > 40); };
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  // scroll reveal: blocks fade and slide up as they enter the screen
  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var targets = document.querySelectorAll(
    'main .section-head, main .tagline, main .lead, main .prose, main .split > *, main .teaser-media, main .teaser-text > *,' +
    'main .grid > *, main .pillars > *, main .icon-row > a, main .carousel-track > *, main .product-top > *,' +
    'main .layout-side > div > *, main .filterbar, main .office, main .doc-row, main .note-box, .cta-band .wrap > *');
  if (!reduce && 'IntersectionObserver' in window) {
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (!en.isIntersecting) return;
        en.target.classList.add('in');
        io.unobserve(en.target);
      });
    }, { rootMargin: '0px 0px -8% 0px', threshold: 0.08 });
    targets.forEach(function (el) {
      if (el.closest('.hero')) return;
      // stagger siblings in the same row
      var sibs = el.parentElement ? Array.prototype.indexOf.call(el.parentElement.children, el) : 0;
      el.style.transitionDelay = Math.min(sibs % 6, 5) * 90 + 'ms';
      el.classList.add('reveal');
      io.observe(el);
    });
  }

  // home hero: sliding banner (autoplay, pause on hover/focus, arrows, dots, swipe)
  var hero = document.querySelector('.hero[data-slider]');
  if (hero) {
    var slides = hero.querySelectorAll('.slide'), dots = hero.querySelectorAll('.hero-dot');
    var TIME = 6500, cur = 0, timer = null, stopped = reduce, hold = false;
    hero.style.setProperty('--hero-time', TIME / 1000 + 's');
    var go = function (i) {
      i = (i + slides.length) % slides.length;
      slides[cur].classList.remove('is-active'); slides[cur].setAttribute('aria-hidden', 'true');
      dots[cur].classList.remove('is-active');
      cur = i;
      slides[cur].classList.add('is-active'); slides[cur].removeAttribute('aria-hidden');
      // restart the progress bar animation
      var bar = dots[cur].querySelector('.bar i'); bar.style.animation = 'none'; void bar.offsetWidth; bar.style.animation = '';
      dots[cur].classList.add('is-active');
      schedule();
    };
    var schedule = function () {
      clearTimeout(timer);
      if (!stopped && !hold && !document.hidden) timer = setTimeout(function () { go(cur + 1); }, TIME);
    };
    var setHold = function (h) { hold = h; hero.classList.toggle('is-paused', h || stopped); if (h) clearTimeout(timer); else go(cur); };
    hero.classList.toggle('no-auto', stopped);
    hero.classList.toggle('is-stopped', stopped);
    dots.forEach(function (d, i) { d.addEventListener('click', function () { go(i); }); });
    hero.querySelector('.hero-prev').addEventListener('click', function () { go(cur - 1); });
    hero.querySelector('.hero-next').addEventListener('click', function () { go(cur + 1); });
    var pauseBtn = hero.querySelector('.hero-pause');
    pauseBtn.addEventListener('click', function () {
      stopped = !stopped;
      hero.classList.toggle('is-stopped', stopped); hero.classList.toggle('no-auto', stopped);
      pauseBtn.setAttribute('aria-label', stopped ? TXT.play : TXT.pause);
      go(cur);
    });
    var nav = hero.querySelector('.hero-nav');
    nav.addEventListener('mouseenter', function () { setHold(true); });
    nav.addEventListener('mouseleave', function () { setHold(false); });
    hero.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowLeft') go(cur - 1); else if (e.key === 'ArrowRight') go(cur + 1);
    });
    var x0 = null;
    hero.addEventListener('touchstart', function (e) { x0 = e.touches[0].clientX; }, { passive: true });
    hero.addEventListener('touchend', function (e) {
      if (x0 === null) return;
      var dx = e.changedTouches[0].clientX - x0; x0 = null;
      if (Math.abs(dx) > 45) go(dx < 0 ? cur + 1 : cur - 1);
    });
    document.addEventListener('visibilitychange', schedule);
    schedule();
  }

  // contact page: enquiry cards pick the topic; the form sends by email (FormSubmit) without leaving the page
  var form = document.querySelector('.contact-form');
  if (form) {
    var topic = document.getElementById('topic'), cardsE = document.querySelectorAll('.enquiry-card');
    cardsE.forEach(function (c) {
      c.addEventListener('click', function () {
        cardsE.forEach(function (x) { x.classList.toggle('is-picked', x === c); });
        topic.value = c.dataset.topic;
        document.getElementById('message').scrollIntoView({ behavior: reduce ? 'auto' : 'smooth' });
        setTimeout(function () { form.querySelector('[name="Name"]').focus({ preventScroll: true }); }, reduce ? 0 : 600);
      });
    });
    var status = form.querySelector('.form-status'), sendBtn = form.querySelector('button[type="submit"]');
    form.addEventListener('submit', function (e) {
      if (!window.fetch || !window.FormData) return;   // fall back to a normal form post
      e.preventDefault();
      // The form service (FormSubmit) can take up to a minute to answer, but the message is delivered.
      // keepalive lets the request finish even after the visitor leaves the page, so after 7 seconds
      // we thank the visitor and take them back to the home page.
      sendBtn.disabled = true; status.className = 'form-status'; status.textContent = TXT.sending;
      var done = false;
      var finish = function () {
        if (done) return; done = true;
        status.className = 'form-status ok';
        status.textContent = TXT.thanks;
        setTimeout(function () { window.location.href = 'index.html'; }, 2500);
      };
      var thanks = setTimeout(finish, 7000);
      fetch(form.dataset.ajax, { method: 'POST', headers: { 'Accept': 'application/json' }, body: new FormData(form), keepalive: true })
        .then(function (r) {
          return r.json().catch(function () { return {}; }).then(function (d) {
            if (!r.ok || String(d.success) === 'false') throw new Error(d.message || (TXT.answered + r.status + '.'));
          });
        })
        .then(function () { clearTimeout(thanks); finish(); })
        .catch(function (err) {
          if (done) return;   // already thanked the visitor; the message was handed over
          clearTimeout(thanks);
          sendBtn.disabled = false;
          status.className = 'form-status err';
          status.textContent = TXT.fail + (err && err.message && !/fetch/i.test(err.message) ? err.message : TXT.retry);
        });
    });
  }

  // mobile menu
  var toggle = document.querySelector('.menu-toggle');
  if (toggle) toggle.addEventListener('click', function () {
    var open = header.classList.toggle('nav-open');
    header.classList.toggle('menu-open', open);
    toggle.setAttribute('aria-expanded', open);
    toggle.textContent = open ? TXT.close : TXT.menu;
  });

  // mega menu
  var mega = document.querySelector('.has-mega');
  if (mega) {
    var btn = mega.querySelector(':scope > button');
    var setOpen = function (open) {
      mega.classList.toggle('open', open);
      header.classList.toggle('menu-open', open);
      btn.setAttribute('aria-expanded', open);
    };
    btn.addEventListener('click', function (e) { e.stopPropagation(); setOpen(!mega.classList.contains('open')); });
    document.addEventListener('click', function (e) { if (!mega.contains(e.target)) setOpen(false); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') { setOpen(false); closeLightbox(); } });
    var tabs = mega.querySelectorAll('.mega-groups a');
    var show = function (t) {
      tabs.forEach(function (x) { x.setAttribute('aria-selected', x === t); });
      mega.querySelectorAll('.mega-panel').forEach(function (p) { p.classList.toggle('active', p.id === t.dataset.panel); });
    };
    tabs.forEach(function (t) {
      t.addEventListener('mouseenter', function () { if (window.innerWidth > 980) show(t); });
      t.addEventListener('focus', function () { show(t); });
    });
    // the picture follows the product being pointed at (its page banner), and goes back to the group's own
    mega.querySelectorAll('.mega-panel').forEach(function (p) {
      var feat = p.querySelector('.mega-feature'), links = p.querySelectorAll('a[data-hero]');
      if (!feat || !links.length) return;
      var img = feat.querySelector('img'), cap = feat.querySelector('span'), want = '';
      var own = { src: img.getAttribute('src'), text: cap.textContent, href: feat.getAttribute('href') };
      var set = function (d) {
        want = d.src;
        var pre = new Image();   // change picture and name together, once the picture is ready
        pre.onload = function () {
          if (want !== d.src) return;
          img.setAttribute('src', d.src); cap.textContent = d.text; feat.setAttribute('href', d.href);
        };
        pre.src = d.src;
      };
      links.forEach(function (a) {
        var d = { src: a.dataset.hero, text: a.textContent, href: a.getAttribute('href') };
        ['mouseenter', 'focus'].forEach(function (ev) { a.addEventListener(ev, function () { if (window.innerWidth > 980) set(d); }); });
      });
      tabs.forEach(function (t) { ['mouseenter', 'focus'].forEach(function (ev) { t.addEventListener(ev, function () { set(own); }); }); });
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
        card.hidden = !hit; if (hit) { n++; card.classList.add('in'); }
      });
      var count = document.querySelector('[data-count]');
      if (count) count.textContent = n + ' ' + (n === 1 ? TXT.product : TXT.products);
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
