(function () {
  'use strict';
  var CFG = window.OP_CONFIG || {};

  /* Nagłówek */
  var header = document.querySelector('[data-header]');
  function onScroll() { if (header) header.classList.toggle('is-solid', window.scrollY > 24); }
  onScroll();
  window.addEventListener('scroll', onScroll, { passive: true });

  /* Menu mobilne */
  var burger = document.querySelector('[data-burger]');
  var nav = document.querySelector('[data-nav]');
  function setMenu(open) {
    if (!burger || !nav) return;
    burger.setAttribute('aria-expanded', String(open));
    nav.classList.toggle('is-open', open);
    if (header) header.classList.toggle('is-menu', open);
  }
  if (burger) {
    burger.addEventListener('click', function () { setMenu(burger.getAttribute('aria-expanded') !== 'true'); });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && burger.getAttribute('aria-expanded') === 'true') { setMenu(false); burger.focus(); }
    });
    nav.addEventListener('click', function (e) { if (e.target.closest('a')) setMenu(false); });
  }

  /* Linki z konfiguracji */
  document.querySelectorAll('[data-cfg-href]').forEach(function (a) {
    var v = CFG[a.getAttribute('data-cfg-href')];
    if (v) a.setAttribute('href', v);
    else if (a.hasAttribute('data-cfg-hide')) a.hidden = true;
  });

  /* Atrybucja kampanii: tylko sessionStorage (bez ciasteczek), zapis przy pierwszej wizycie w sesji */
  var ATTR_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'gclid', 'fbclid'];
  function readAttr() {
    try { return JSON.parse(sessionStorage.getItem('op_attr') || '{}') || {}; } catch (err) { return {}; }
  }
  (function captureAttr() {
    try {
      var q = new URLSearchParams(window.location.search);
      var a = readAttr();
      var changed = false;
      if (!a.landing_url) { a.landing_url = window.location.href; changed = true; }
      ATTR_KEYS.forEach(function (k) {
        var v = q.get(k);
        if (v) { a[k] = v.slice(0, 255); changed = true; }
      });
      if (changed) sessionStorage.setItem('op_attr', JSON.stringify(a));
    } catch (err) { /* sessionStorage niedostępne: formularz działa bez atrybucji */ }
  })();
  function newEventId() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') return window.crypto.randomUUID();
    var s = '';
    for (var i = 0; i < 32; i++) s += Math.floor(Math.random() * 16).toString(16);
    return s.slice(0, 8) + '-' + s.slice(8, 12) + '-' + s.slice(12, 16) + '-' + s.slice(16, 20) + '-' + s.slice(20);
  }
  /* Korzeń serwisu liczony z adresu tego skryptu (assets/js/main.js), nie z adresu strony:
     strony w /mieszkania/ mają inny katalog niż strony w korzeniu. */
  var SITE_ROOT = (function () {
    var src = '';
    var cs = document.currentScript;
    if (cs && cs.getAttribute) { src = cs.getAttribute('src') || ''; }
    if (!/assets\/js\/main\.js/.test(src)) {
      var all = document.getElementsByTagName('script');
      for (var i = 0; i < all.length; i++) {
        var s = all[i].getAttribute('src') || '';
        if (/assets\/js\/main\.js/.test(s)) { src = s; break; }
      }
    }
    var m = /^(.*?)assets\/js\/main\.js/.exec(src);
    return new URL(m ? m[1] : '', document.baseURI).href;
  })();
  var API_LEAD = new URL('api/lead', SITE_ROOT).href;

  /* Formularz kontaktowy */
  document.querySelectorAll('form[data-contact]').forEach(function (form) {
    var msg = form.querySelector('.op-form__msg');
    var counter = form.querySelector('[data-count]');
    var ta = form.querySelector('textarea');
    var lok = (window.location.search.match(/[?&]lokal=([A-Za-z0-9-]{1,12})/) || [])[1];
    if (ta && lok && !ta.value) { ta.value = 'Pytam o mieszkanie ' + lok.replace('-', '') + '.'; }
    if (ta && counter) { counter.textContent = ta.value.length + '/180'; }
    if (ta && counter) ta.addEventListener('input', function () { counter.textContent = ta.value.length + '/180'; });

    var startedAt = Date.now();
    var eventId = newEventId();
    var sending = false;
    var submitBtn = form.querySelector('[type="submit"]');
    form.addEventListener('focusin', function once() { startedAt = Date.now(); form.removeEventListener('focusin', once); });

    function setSending(on) {
      sending = on;
      if (submitBtn) { submitBtn.disabled = on; submitBtn.setAttribute('aria-busy', on ? 'true' : 'false'); }
    }
    function mailtoFallback(data) {
      var body = 'Imię i nazwisko: ' + data.get('name') + '\nE-mail: ' + data.get('email') + '\nTelefon: ' + data.get('phone') +
        '\nSkąd wiem o inwestycji: ' + (data.get('source') || '—') + '\nZgoda marketingowa: ' + (data.get('marketing') ? 'tak' : 'nie') +
        '\n\n' + (data.get('message') || '');
      window.location.href = 'mailto:' + (CFG.email || 'biuro@olsztynekpark.pl') + '?subject=' + encodeURIComponent('Zapytanie ze strony Olsztynek Park') + '&body=' + encodeURIComponent(body);
      show('ok', 'Otwieramy Twój program pocztowy z gotową wiadomością. Jeśli się nie otworzył, napisz na ' + (CFG.email || 'biuro@olsztynekpark.pl') + '.');
    }
    function leadPayload(data) {
      var p = {
        name: data.get('name') || '', email: data.get('email') || '', phone: data.get('phone') || '',
        message: data.get('message') || '', source: data.get('source') || '',
        consent: !!data.get('consent'), marketing: !!data.get('marketing'), website: data.get('website') || '',
        started_at: startedAt, submitted_at: Date.now(), event_id: eventId, unit_code: lok || ''
      };
      var a = readAttr();
      Object.keys(a).forEach(function (k) { if (typeof a[k] === 'string') p[k] = a[k]; });
      return p;
    }
    function sendLead(data) {
      setSending(true);
      var done = false;
      fetch(API_LEAD, {
        method: 'POST', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(leadPayload(data))
      }).then(function (r) {
        if (r.status >= 500) throw new Error('server');
        return r.json().then(function (j) { return { status: r.status, json: j }; });
      }).then(function (res) {
        done = true;
        var j = res.json;
        if (j && j.ok === true) {
          var sentEventId = eventId;
          form.reset();
          if (ta && counter) counter.textContent = '0/180';
          eventId = newEventId();
          try { document.dispatchEvent(new CustomEvent('op:lead', { detail: { event_id: sentEventId } })); } catch (e) { /* stare przeglądarki */ }
          show('ok', 'Dziękujemy. Wiadomość została wysłana — oddzwonimy najszybciej, jak to możliwe.');
        } else if (j && j.errors && typeof j.errors === 'object') {
          var parts = Object.keys(j.errors).map(function (k) { return String(j.errors[k]); });
          show('err', parts.join(' ') || 'Nie udało się wysłać wiadomości. Spróbuj ponownie.');
        } else if (res.status === 429) {
          show('err', 'Zbyt wiele prób. Spróbuj ponownie za kilka minut lub zadzwoń: 515 033 333.');
        } else {
          throw new Error('response');
        }
      }).catch(function () {
        // Błąd sieci, odpowiedź nie-JSON albo 5xx: awaryjnie mailto, żeby nie zgubić zapytania.
        if (!done) mailtoFallback(data);
      }).then(function () { setSending(false); });
    }

    function show(kind, text) {
      msg.className = 'op-form__msg op-form__msg--' + kind;
      msg.textContent = text;
      msg.hidden = false;
      msg.focus();
    }
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      if (form.website && form.website.value) return;
      if (!form.checkValidity()) {
        form.reportValidity();
        show('err', 'Uzupełnij imię i nazwisko, poprawny e-mail, telefon oraz zaznacz zgodę na kontakt.');
        return;
      }
      if (sending) return;
      var data = new FormData(form);
      if (CFG.formEndpoint) {
        fetch(CFG.formEndpoint, { method: 'POST', body: data, headers: { Accept: 'application/json' } })
          .then(function (r) { if (!r.ok) throw new Error(); form.reset(); show('ok', 'Dziękujemy. Wiadomość została wysłana — oddzwonimy najszybciej, jak to możliwe.'); })
          .catch(function () { show('err', 'Nie udało się wysłać wiadomości. Spróbuj ponownie lub zadzwoń: 515 033 333.'); });
      } else {
        sendLead(data);
      }
    });
  });
})();

/* Film w tle hero: najpierw lokalny plik (assets/video/hero.webm / hero.mp4), awaryjnie YouTube bez ciasteczek */
(function () {
  'use strict';
  var media = document.querySelector('[data-hero-media]');
  if (!media) return;
  var id = media.getAttribute('data-video');
  var local = media.getAttribute('data-video-local');
  var ctrl = document.querySelector('[data-hero-ctrl]');
  var label = document.querySelector('[data-hero-ctrl-label]');
  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var saver = navigator.connection && navigator.connection.saveData;
  var node = null;

  function setCtrl(playing) {
    if (!ctrl) return;
    ctrl.hidden = false;
    ctrl.setAttribute('aria-pressed', playing ? 'false' : 'true');
    label.textContent = playing ? 'Zatrzymaj film' : 'Włącz film';
  }

  function startYouTube() {
    if (!id) return;
    var f = document.createElement('iframe');
    f.src = 'https://www.youtube-nocookie.com/embed/' + id + '?autoplay=1&mute=1&controls=0&loop=1&playlist=' + id +
      '&playsinline=1&modestbranding=1&rel=0&disablekb=1&iv_load_policy=3&fs=0';
    f.title = 'Film z osiedla w tle (bez dźwięku)';
    f.setAttribute('aria-hidden', 'true');
    f.setAttribute('tabindex', '-1');
    f.allow = 'autoplay; encrypted-media';
    f.referrerPolicy = 'strict-origin-when-cross-origin';
    f.addEventListener('load', function () { setTimeout(function () { f.classList.add('is-ready'); }, 600); });
    media.appendChild(f);
    node = f;
    setCtrl(true);
  }

  function startLocal() {
    var v = document.createElement('video');
    v.muted = true; v.defaultMuted = true; v.loop = true; v.autoplay = true; v.playsInline = true;
    v.setAttribute('playsinline', ''); v.setAttribute('muted', '');
    v.setAttribute('aria-hidden', 'true'); v.tabIndex = -1;
    v.preload = 'auto';
    var failed = 0, types = [['webm', 'video/webm'], ['mp4', 'video/mp4']];
    types.forEach(function (t) {
      var src = document.createElement('source');
      src.src = local + '.' + t[0]; src.type = t[1];
      src.addEventListener('error', function () {
        failed++;
        if (failed === types.length && node === v) { v.remove(); node = null; startYouTube(); }
      });
      v.appendChild(src);
    });
    v.addEventListener('canplay', function () {
      v.classList.add('is-ready');
      var p = v.play(); if (p && p.catch) p.catch(function () {});
    });
    media.appendChild(v);
    node = v;
    setCtrl(true);
  }

  function start() {
    if (node) return;
    if (local) startLocal(); else startYouTube();
  }
  function stop() {
    if (node) { if (node.pause) node.pause(); node.remove(); node = null; }
    setCtrl(false);
  }
  if (ctrl) ctrl.addEventListener('click', function () { node ? stop() : start(); });

  if (reduce || saver) { setCtrl(false); return; }
  function go() { (window.requestIdleCallback || function (f) { setTimeout(f, 200); })(start); }
  if (document.readyState === 'complete') go(); else window.addEventListener('load', go);
})();

/* Galeria: rozwijanie + powiększenie (strzałki, Esc). Działa też przy ograniczonym ruchu. */
(function () {
  'use strict';
  var gal = document.querySelector('[data-gallery]');
  if (!gal) return;
  var total = gal.querySelectorAll('figure').length;
  if (total > 9) {
    var wrap = document.createElement('div'), more = document.createElement('button');
    wrap.className = 'op-gallery-more';
    more.type = 'button';
    more.className = 'op-btn op-btn--outline';
    more.setAttribute('aria-expanded', 'false');
    more.textContent = 'Zobacz wszystkie wizualizacje (' + total + ')';
    wrap.appendChild(more);
    gal.classList.add('is-collapsed');
    gal.parentNode.insertBefore(wrap, gal.nextSibling);
    more.addEventListener('click', function () {
      var collapsed = gal.classList.toggle('is-collapsed');
      more.setAttribute('aria-expanded', String(!collapsed));
      more.textContent = collapsed ? 'Zobacz wszystkie wizualizacje (' + total + ')' : 'Zwiń galerię';
      if (collapsed) gal.scrollIntoView({ block: 'start' });
    });
  }
  if (!window.HTMLDialogElement) return;
  function svg(d) { return '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="' + d + '"/></svg>'; }
  var dlg = document.createElement('dialog');
  dlg.className = 'op-lightbox';
  dlg.setAttribute('aria-label', 'Powiększone zdjęcie');
  dlg.innerHTML = '<img class="op-lightbox__bg" alt="" aria-hidden="true">' +
    '<div class="op-lightbox__top"><p class="op-lightbox__count" role="status"></p>' +
    '<button type="button" class="op-lightbox__x" aria-label="Zamknij">' + svg('M6 6l12 12M18 6L6 18') + '</button></div>' +
    '<div class="op-lightbox__stage"><img class="op-lightbox__img" alt="">' +
    '<button type="button" class="op-lightbox__prev" aria-label="Poprzednie zdjęcie">' + svg('M15 5l-7 7 7 7') + '</button>' +
    '<button type="button" class="op-lightbox__next" aria-label="Następne zdjęcie">' + svg('M9 5l7 7-7 7') + '</button></div>' +
    '<div class="op-lightbox__thumbs"></div>';
  document.body.appendChild(dlg);
  var stage = dlg.querySelector('.op-lightbox__stage'), img = dlg.querySelector('.op-lightbox__img'), bg = dlg.querySelector('.op-lightbox__bg');
  var count = dlg.querySelector('.op-lightbox__count'), strip = dlg.querySelector('.op-lightbox__thumbs');
  var i = 0, trigger = null, links = [], thumbs = [], startX = null, swiped = false;
  function build() {
    if (thumbs.length) return;
    links = [].slice.call(gal.querySelectorAll('figure a'));
    links.forEach(function (a, n) {
      var b = document.createElement('button'), t = document.createElement('img');
      b.type = 'button'; b.setAttribute('aria-label', 'Zdjęcie ' + (n + 1));
      t.alt = ''; t.loading = 'lazy';
      t.onerror = function () { t.onerror = null; t.src = a.href; };
      t.src = a.getAttribute('href').replace(/assets\/img\/.*\//, 'assets/img/thumbs/');
      b.appendChild(t); b.addEventListener('click', function () { show(n); });
      strip.appendChild(b); thumbs.push(b);
    });
  }
  function show(n) {
    i = (n + links.length) % links.length;
    var a = links[i], im = a.querySelector('img');
    img.classList.add('is-loading');
    img.onload = function () { img.classList.remove('is-loading'); };
    img.src = a.href; img.alt = im ? im.alt : ''; bg.src = thumbs[i].firstChild.src;
    count.textContent = (i + 1) + ' / ' + links.length;
    thumbs.forEach(function (b, k) { b.setAttribute('aria-current', String(k === i)); });
    var t = thumbs[i];
    strip.scrollTo({ left: t.offsetLeft - (strip.clientWidth - t.offsetWidth) / 2 });
    [1, -1].forEach(function (d) { new Image().src = links[(i + d + links.length) % links.length].href; });
  }
  gal.addEventListener('click', function (e) {
    var a = e.target.closest('a'); if (!a || !gal.contains(a)) return;
    e.preventDefault(); trigger = a; build(); dlg.showModal(); show(links.indexOf(a));
  });
  dlg.querySelector('.op-lightbox__x').addEventListener('click', function () { dlg.close(); });
  dlg.querySelector('.op-lightbox__prev').addEventListener('click', function () { show(i - 1); });
  dlg.querySelector('.op-lightbox__next').addEventListener('click', function () { show(i + 1); });
  stage.addEventListener('click', function (e) { if (e.target === stage && !swiped) dlg.close(); });
  // przesunięcie palcem: zdjęcie idzie za palcem, po puszczeniu przeskakuje dalej
  stage.addEventListener('pointerdown', function (e) { if (e.target.closest('button')) return; startX = e.clientX; swiped = false; });
  stage.addEventListener('pointermove', function (e) {
    if (startX === null) return;
    var dx = e.clientX - startX;
    if (Math.abs(dx) > 8) swiped = true;
    img.style.transform = 'translateX(' + dx + 'px)';
  });
  function drop(e) {
    if (startX === null) return;
    var dx = e.clientX - startX; startX = null; img.style.transform = '';
    if (e.type === 'pointerup' && Math.abs(dx) > 50) show(i + (dx < 0 ? 1 : -1));
  }
  stage.addEventListener('pointerup', drop);
  stage.addEventListener('pointercancel', drop);
  stage.addEventListener('pointerleave', drop);
  dlg.addEventListener('keydown', function (e) { if (e.key === 'ArrowLeft') show(i - 1); else if (e.key === 'ArrowRight') show(i + 1); });
  dlg.addEventListener('close', function () { img.removeAttribute('src'); if (trigger) trigger.focus({ preventScroll: true }); });
})();

/* Ruch i interakcje strony głównej: pasek postępu, przyklejony pasek, liczniki, hero na żywo, kalkulator raty */
(function () {
  'use strict';
  var header = document.querySelector('[data-header]');
  var sticky = document.querySelector('[data-sticky]');
  var ticking = false;
  function onScroll() {
    var h = document.documentElement, max = h.scrollHeight - h.clientHeight;
    if (header) header.style.setProperty('--prog', max > 0 ? Math.min(1, window.scrollY / max).toFixed(4) : 0);
    if (sticky) sticky.classList.toggle('is-on', window.scrollY > window.innerHeight * 0.6);
    ticking = false;
  }
  window.addEventListener('scroll', function () { if (!ticking) { ticking = true; requestAnimationFrame(onScroll); } }, { passive: true });
  onScroll();

  var formEl = document.querySelector('form[data-contact]');
  if (sticky && formEl && 'IntersectionObserver' in window) {
    new IntersectionObserver(function (es) { sticky.classList.toggle('is-hidden', es[0].isIntersecting); }, { threshold: 0.05 }).observe(formEl);
  }

  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var nums = document.querySelectorAll('[data-count-to]');
  if (nums.length && 'IntersectionObserver' in window && !reduce) {
    var io = new IntersectionObserver(function (es) {
      es.forEach(function (e) {
        if (!e.isIntersecting) return;
        io.unobserve(e.target);
        var el = e.target, to = +el.getAttribute('data-count-to'), t0 = performance.now(), dur = 1400;
        (function step(t) {
          var p = Math.min(1, (t - t0) / dur), k = 1 - Math.pow(1 - p, 3);
          el.textContent = Math.round(to * k);
          if (p < 1) requestAnimationFrame(step);
        })(t0);
      });
    }, { threshold: .6 });
    nums.forEach(function (n) { io.observe(n); });
  }

  if (!window.OPJC) return;
  var J = window.OPJC;
  var live = document.querySelector('[data-hero-live]');
  var sel = document.querySelector('[data-c="unit"]');
  if (!live && !sel) return;
  Promise.all([J.load('units'), J.load('rowhouses').catch(function () { return { items: [] }; })]).then(function (r) {
    var units = r[0].items, rows = r[1].items;
    var offers = units.filter(function (x) { return x.status === 'available' && x.price; });
    if (live && offers.length) rotateOffers(offers.sort(function (a, b) { return a.price - b.price; }));
    if (sel) initCalc(units.filter(function (i) { return i.status === 'available' && i.price; }).concat(rows.filter(function (i) { return i.status === 'available' && i.price; })));
  }).catch(function () { if (sel) sel.innerHTML = '<option value="">Lista chwilowo niedostępna</option>'; });

  /* Hero: co 4 s inne wolne mieszkanie; pauza po najechaniu i fokusie, bez rotacji przy ograniczonym ruchu */
  function rotateOffers(list) {
    var kicker = live.querySelector('[data-live-kicker]'), value = live.querySelector('[data-live-value]');
    var n = 0, paused = false;
    // na zmianę różne metraże (od najtańszej oferty), żeby kolejne karty się różniły
    var groups = {};
    list.forEach(function (x) { (groups[x.area] = groups[x.area] || []).push(x); });
    var queues = Object.keys(groups).map(function (k) { return groups[k]; }).sort(function (a, b) { return a[0].price - b[0].price; });
    list = [];
    while (queues.length) { queues.forEach(function (q) { list.push(q.shift()); }); queues = queues.filter(function (q) { return q.length; }); }
    function draw() {
      var it = list[n];
      kicker.textContent = 'Mieszkanie ' + it.code.replace('-', '');
      value.textContent = String(it.area.toFixed(2)).replace('.', ',') + ' m² · ' + J.money(it.price);
      live.href = 'mieszkania/' + it.code.toLowerCase() + '.html';
    }
    draw();
    live.hidden = false;
    if (list.length < 2 || (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches)) return;
    ['mouseenter', 'focus'].forEach(function (e) { live.addEventListener(e, function () { paused = true; }); });
    ['mouseleave', 'blur'].forEach(function (e) { live.addEventListener(e, function () { paused = false; }); });
    setInterval(function () {
      if (paused || document.hidden) return;
      live.classList.add('is-swap');
      setTimeout(function () { n = (n + 1) % list.length; draw(); live.classList.remove('is-swap'); }, 250);
    }, 4000);
  }

  function initCalc(list) {
    var form = document.querySelector('[data-calc]');
    list.sort(function (a, b) { return a.price - b.price; });
    if (!list.length) { sel.innerHTML = '<option value="">Brak dostępnych lokali</option>'; return; }
    sel.innerHTML = list.map(function (i, n) {
      return '<option value="' + n + '">' + i.code + ' · ' + String(i.area).replace('.', ',') + ' m² · ' + J.money(i.price) + '</option>';
    }).join('');
    var q = function (n) { return form.querySelector('[data-c="' + n + '"]'); };
    var o = function (n) { return form.querySelector('[data-o="' + n + '"]'); };
    var fmt = function (v) { return Math.round(v).toLocaleString('pl-PL').replace(/\u00a0/g, ' ') + ' zł'; };
    function calc() {
      var it = list[+sel.value] || list[0];
      var down = +q('down').value, years = +q('years').value, rate = +q('rate').value;
      [['down', down], ['years', years], ['rate', rate]].forEach(function (p) {
        var el = q(p[0]), pct = (el.value - el.min) / (el.max - el.min) * 100;
        el.style.setProperty('--fill', pct + '%');
      });
      o('down').textContent = down + '%';
      o('years').textContent = years + ' lat';
      o('rate').textContent = rate.toFixed(1).replace('.', ',') + '%';
      var loan = it.price * (1 - down / 100), m = years * 12, r = rate / 100 / 12;
      var pmt = r ? loan * r / (1 - Math.pow(1 + r, -m)) : loan / m;
      o('pmt').textContent = fmt(pmt) + ' / mies.';
      o('sum').textContent = 'Kredyt ' + fmt(loan) + ' · wkład własny ' + fmt(it.price - loan);
      o('cta').setAttribute('href', 'kontakt.html?lokal=' + encodeURIComponent(it.code));
      o('cta').textContent = 'Zapytaj o ' + it.code;
    }
    form.addEventListener('submit', function (e) { e.preventDefault(); });
    form.addEventListener('input', calc);
    calc();
  }
})();
