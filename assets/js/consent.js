/*
 * Zgody na cookies i podobne technologie (RODO / ePrivacy).
 *
 * API: window.OPConsent = {
 *   get():      {analytics:boolean, marketing:boolean, decided:boolean}
 *   onChange(cb): rejestruje cb({analytics, marketing, decided, changed}); zwraca
 *               funkcje wyrejestrowującą. changed=true tylko gdy wartość faktycznie
 *               różni się od poprzedniej migawki. Subskrybenci MUSZĄ być
 *               idempotentni (callback bywa wołany ponownie, np. po zmianie z innej karty).
 *   open():     otwiera panel wyboru (np. z linku "Ustawienia cookies")
 * }
 *
 * WAŻNE DLA KOLEJNYCH ZADAŃ (9: tagi Meta/Google, 11: track.js):
 *  - ten skrypt sam NIE wykonuje żadnych zapytań do stron trzecich;
 *  - skrypty zewnętrzne i śledzące mogą być ładowane WYŁĄCZNIE po zgodzie:
 *    zasubskrybuj OPConsent.onChange (callback wołany też od razu po
 *    wczytaniu strony, jeśli decyzja już zapadła) i ładuj tag dopiero, gdy
 *    odpowiednia kategoria ma wartość true; gdy wartość spadnie do false,
 *    zatrzymaj wysyłkę (zgoda cofnięta);
 *  - przy cofnięciu zgody (true -> false) czyścimy ciasteczka _ga*, _gid*,
 *    _gcl*, _fb* ustawione przez skrypty strony (na bieżącym hoście i
 *    domenach nadrzędnych).
 *  - stan: localStorage["op_consent"] = {v:1, analytics, marketing, visitor, at};
 *    brak ciasteczek; gdy localStorage niedostępny, stan trzymany w pamięci.
 */
(function () {
  'use strict';

  var KEY = 'op_consent';
  /* Korzeń serwisu liczony z adresu tego skryptu (assets/js/consent.js), nie z adresu strony:
     strony w /mieszkania/ mają inny katalog niż strony w korzeniu. */
  var SITE_ROOT = (function () {
    var src = '';
    var cs = document.currentScript;
    if (cs && cs.getAttribute) { src = cs.getAttribute('src') || ''; }
    if (!/assets\/js\/consent\.js/.test(src)) {
      var all = document.getElementsByTagName('script');
      for (var i = 0; i < all.length; i++) {
        var s = all[i].getAttribute('src') || '';
        if (/assets\/js\/consent\.js/.test(s)) { src = s; break; }
      }
    }
    var m = /^(.*?)assets\/js\/consent\.js/.exec(src);
    return new URL(m ? m[1] : '', document.baseURI).href;
  })();
  var COOKIE_PREFIXES = {
    analytics: ['_ga', '_gid', '_gat'],
    marketing: ['_gcl', '_fb', '_fbp', '_fbc']
  };
  var state = { analytics: false, marketing: false, decided: false, visitor: '', at: '' };
  var listeners = [];
  var root = null;       // element banera
  var returnFocus = null; // element, do którego wracamy po zamknięciu
  var lastSnap = null;    // ostatnia migawka przekazana subskrybentom

  /* ---------- pamięć ---------- */
  function readStore() {
    try {
      var raw = window.localStorage.getItem(KEY);
      if (!raw) { return null; }
      var o = JSON.parse(raw);
      if (o && o.v === 1 && typeof o.analytics === 'boolean' && typeof o.marketing === 'boolean') { return o; }
    } catch (e) { /* localStorage niedostępny lub uszkodzony wpis */ }
    return null;
  }
  function writeStore() {
    try {
      window.localStorage.setItem(KEY, JSON.stringify({
        v: 1, analytics: state.analytics, marketing: state.marketing, visitor: state.visitor, at: state.at
      }));
    } catch (e) { /* zostaje stan w pamięci */ }
  }
  function makeVisitorId() {
    var a = '', i;
    try {
      var buf = new Uint8Array(16);
      window.crypto.getRandomValues(buf);
      for (i = 0; i < buf.length; i++) { a += (buf[i] < 16 ? '0' : '') + buf[i].toString(16); }
      return a;
    } catch (e) {
      for (i = 0; i < 32; i++) { a += Math.floor(Math.random() * 16).toString(16); }
      return a;
    }
  }
  function validVisitor(v) { return typeof v === 'string' && /^[A-Za-z0-9-]{16,64}$/.test(v); }

  var stored = readStore();
  if (stored) {
    state.analytics = stored.analytics;
    state.marketing = stored.marketing;
    state.decided = true;
    state.visitor = stored.visitor;
    state.at = stored.at || '';
  }
  if (!validVisitor(state.visitor)) { state.visitor = makeVisitorId(); }

  function snapshot() {
    return { analytics: state.analytics, marketing: state.marketing, decided: state.decided };
  }
  function withChanged(snap) {
    snap.changed = !lastSnap || lastSnap.analytics !== snap.analytics || lastSnap.marketing !== snap.marketing || lastSnap.decided !== snap.decided;
    return snap;
  }

  /* ---------- ciasteczka ---------- */
  /* Czyści ciasteczka tylko kategorii oznaczonych true w which: {analytics, marketing}. */
  function clearTrackingCookies(which) {
    var prefixes = [];
    if (which && which.analytics) { prefixes = prefixes.concat(COOKIE_PREFIXES.analytics); }
    if (which && which.marketing) { prefixes = prefixes.concat(COOKIE_PREFIXES.marketing); }
    if (!prefixes.length) { return; }
    var host = window.location.hostname;
    var parts = host.split('.');
    var domains = ['']; // bez atrybutu domain = host bieżący
    var i;
    for (i = 0; i < parts.length - 1; i++) {
      var d = parts.slice(i).join('.');
      domains.push(d, '.' + d);
    }
    var names = [];
    var all = document.cookie ? document.cookie.split(';') : [];
    for (i = 0; i < all.length; i++) {
      var n = all[i].split('=')[0].replace(/^\s+|\s+$/g, '');
      for (var p = 0; p < prefixes.length; p++) {
        if (n.indexOf(prefixes[p]) === 0) { names.push(n); break; }
      }
    }
    for (i = 0; i < names.length; i++) {
      for (var j = 0; j < domains.length; j++) {
        var dom = domains[j] ? '; domain=' + domains[j] : '';
        document.cookie = names[i] + '=; expires=Thu, 01 Jan 1970 00:00:00 GMT; max-age=0; path=/' + dom;
      }
    }
  }

  /* ---------- serwer (zapis dowodu zgody) ---------- */
  function report() {
    try {
      var url = new URL('api/consent', SITE_ROOT).href;
      fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
        body: JSON.stringify({ visitor_id: state.visitor, analytics: state.analytics, marketing: state.marketing }),
        credentials: 'omit',
        keepalive: true
      }).then(function () {}, function () {});
    } catch (e) { /* cicho */ }
  }

  function notify() {
    var snap = withChanged(snapshot());
    lastSnap = snapshot();
    var copy = listeners.slice();
    for (var i = 0; i < copy.length; i++) {
      try { copy[i](snap); } catch (e) { /* błąd subskrybenta nie psuje reszty */ }
    }
  }

  function decide(analytics, marketing) {
    var wd = { analytics: state.decided && state.analytics && !analytics, marketing: state.decided && state.marketing && !marketing };
    state.analytics = !!analytics;
    state.marketing = !!marketing;
    state.decided = true;
    state.at = new Date().toISOString();
    writeStore();
    clearTrackingCookies(wd);
    report();
    notify();
  }

  /* ---------- interfejs ---------- */
  function el(tag, attrs, text) {
    var e = document.createElement(tag);
    if (attrs) { for (var k in attrs) { if (Object.prototype.hasOwnProperty.call(attrs, k)) { e.setAttribute(k, attrs[k]); } } }
    if (text) { e.textContent = text; }
    return e;
  }

  function toggleRow(id, title, desc, checked, locked) {
    var row = el('div', { 'class': 'op-cc__row' });
    var box = el('input', { type: 'checkbox', id: id, 'class': 'op-cc__check' });
    if (locked) { box.checked = true; box.disabled = true; } else { box.checked = !!checked; }
    var lab = el('label', { 'for': id, 'class': 'op-cc__rowlab' });
    lab.appendChild(el('span', { 'class': 'op-cc__rowtitle' }, title));
    lab.appendChild(el('span', { 'class': 'op-cc__rowdesc' }, desc));
    row.appendChild(box);
    row.appendChild(lab);
    return row;
  }

  function build() {
    var box = el('div', { 'class': 'op-cc', id: 'op-cc', role: 'dialog', 'aria-modal': 'false', 'aria-labelledby': 'op-cc-title', 'aria-describedby': 'op-cc-desc', tabindex: '-1', hidden: '' });
    box.appendChild(el('h2', { 'class': 'op-cc__title', id: 'op-cc-title' }, 'Twoja prywatność'));
    box.appendChild(el('p', { 'class': 'op-cc__text', id: 'op-cc-desc' },
      'Używamy niezbędnej pamięci przeglądarki, aby zapamiętać Twój wybór. Pliki analityczne i marketingowe włączymy tylko za Twoją zgodą. Możesz ją zmienić lub wycofać w każdej chwili.'));

    var settings = el('div', { 'class': 'op-cc__settings', id: 'op-cc-settings', hidden: '' });
    settings.appendChild(toggleRow('op-cc-nec', 'Niezbędne', 'Zapamiętanie Twojego wyboru zgód. Zawsze włączone, nie służy do śledzenia.', true, true));
    settings.appendChild(toggleRow('op-cc-an', 'Analityka', 'Anonimowe statystyki odwiedzin, które pomagają ulepszać stronę.', false, false));
    settings.appendChild(toggleRow('op-cc-mk', 'Marketing', 'Pomiar skuteczności reklam i dopasowanie reklam (Meta, Google).', false, false));
    var save = el('button', { type: 'button', 'class': 'op-cc__btn op-cc__btn--save', 'data-cc': 'save' }, 'Zapisz wybór');
    settings.appendChild(save);
    box.appendChild(settings);

    var actions = el('div', { 'class': 'op-cc__actions' });
    actions.appendChild(el('button', { type: 'button', 'class': 'op-cc__btn', 'data-cc': 'accept' }, 'Akceptuję wszystkie'));
    actions.appendChild(el('button', { type: 'button', 'class': 'op-cc__btn', 'data-cc': 'reject' }, 'Odrzucam wszystkie'));
    box.appendChild(actions);

    var foot = el('div', { 'class': 'op-cc__foot' });
    foot.appendChild(el('button', { type: 'button', 'class': 'op-cc__link', 'data-cc': 'settings', 'aria-expanded': 'false', 'aria-controls': 'op-cc-settings' }, 'Ustawienia'));
    var pol = el('p', { 'class': 'op-cc__policy' });
    pol.appendChild(el('a', { href: new URL('polityka-prywatnosci.html', SITE_ROOT).href }, 'Polityka prywatności'));
    foot.appendChild(pol);
    box.appendChild(foot);

    box.addEventListener('click', function (ev) {
      var t = ev.target;
      while (t && t !== box && !(t.getAttribute && t.getAttribute('data-cc'))) { t = t.parentNode; }
      if (!t || t === box) { return; }
      var act = t.getAttribute('data-cc');
      if (act === 'accept') { finish(true, true); }
      else if (act === 'reject') { finish(false, false); }
      else if (act === 'save') { finish(document.getElementById('op-cc-an').checked, document.getElementById('op-cc-mk').checked); }
      else if (act === 'settings') { toggleSettings(); }
    });
    return box;
  }

  function toggleSettings(force) {
    var s = document.getElementById('op-cc-settings');
    var b = root.querySelector('[data-cc="settings"]');
    var open = typeof force === 'boolean' ? force : s.hasAttribute('hidden');
    if (open) { s.removeAttribute('hidden'); } else { s.setAttribute('hidden', ''); }
    b.setAttribute('aria-expanded', open ? 'true' : 'false');
  }

  function finish(an, mk) {
    decide(an, mk);
    close();
  }

  function close() {
    if (root) { root.setAttribute('hidden', ''); }
    document.documentElement.classList.remove('op-cc-open');
    if (returnFocus && returnFocus.focus && document.body.contains(returnFocus)) {
      try { returnFocus.focus(); } catch (e) { /* ignoruj */ }
    }
    returnFocus = null;
  }

  function open() {
    if (!root) {
      root = build();
      document.body.appendChild(root);
    }
    // Pola ustawień odzwierciedlają zapisany stan (bez zaznaczeń domyślnych przy pierwszej wizycie).
    document.getElementById('op-cc-an').checked = state.decided && state.analytics;
    document.getElementById('op-cc-mk').checked = state.decided && state.marketing;
    var already = !root.hasAttribute('hidden');
    if (!already) {
      var ae = document.activeElement;
      returnFocus = (ae && ae !== document.body) ? ae : null;
    }
    // Ponowne otwarcie (z linku) od razu pokazuje ustawienia.
    toggleSettings(state.decided);
    root.removeAttribute('hidden');
    document.documentElement.classList.add('op-cc-open');
    var first = state.decided ? document.getElementById('op-cc-an') : root;
    if (first && first.focus && (state.decided || !already)) {
      try { first.focus(); } catch (e) { /* ignoruj */ }
    }
  }

  /* Esc nie zamyka okna bez decyzji. Po wcześniejszej decyzji (ponowne
     otwarcie) zamyka je bez zmian. */
  document.addEventListener('keydown', function (ev) {
    if ((ev.key === 'Escape' || ev.key === 'Esc') && root && !root.hasAttribute('hidden') && state.decided) {
      close();
    }
  });

  /* Zmiana z innej karty: odświeżamy stan, czyścimy ciasteczka przy wycofaniu, powiadamiamy subskrybentów. */
  window.addEventListener('storage', function (ev) {
    if (ev.key !== KEY && ev.key !== null) { return; }
    var o = readStore();
    var prevA = state.analytics, prevM = state.marketing, wasDecided = state.decided;
    if (o) {
      state.analytics = o.analytics; state.marketing = o.marketing; state.decided = true;
      state.at = o.at || '';
      if (validVisitor(o.visitor)) { state.visitor = o.visitor; }
    } else {
      state.analytics = false; state.marketing = false; state.decided = false;
    }
    clearTrackingCookies({ analytics: prevA && !state.analytics, marketing: prevM && !state.marketing });
    if (state.decided) {
      if (root && !root.hasAttribute('hidden')) { close(); }
    } else if (wasDecided) {
      open();
    }
    notify();
  });

  document.addEventListener('click', function (ev) {
    var t = ev.target;
    while (t && t !== document && !(t.hasAttribute && t.hasAttribute('data-consent-open'))) { t = t.parentNode; }
    if (!t || t === document) { return; }
    ev.preventDefault();
    open();
  });

  window.OPConsent = {
    get: snapshot,
    onChange: function (cb) {
      if (typeof cb !== 'function') { return function () {}; }
      listeners.push(cb);
      // Subskrybent dostaje bieżący stan od razu (jeśli decyzja zapadła), żeby
      // mógł załadować tagi po zgodzie wyrażonej na wcześniejszej stronie.
      if (state.decided) { var sn = snapshot(); sn.changed = !lastSnap; try { cb(sn); } catch (e) { /* ignoruj */ } }
      return function () {
        var i = listeners.indexOf(cb);
        if (i !== -1) { listeners.splice(i, 1); }
      };
    },
    open: open
  };

  function init() {
    if (!state.decided) { open(); }
    else { clearTrackingCookies({ analytics: !state.analytics, marketing: !state.marketing }); }
  }
  if (document.readyState === 'loading') { document.addEventListener('DOMContentLoaded', init); } else { init(); }
})();
