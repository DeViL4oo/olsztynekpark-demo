/*
 * Anonimowa analityka strony (bez ciasteczek, bez usług zewnętrznych).
 *
 * Zdarzenia są wysyłane WYŁĄCZNIE gdy window.OPConsent zgłasza analytics === true
 * (od razu po wczytaniu, jeśli zgoda padła wcześniej, albo po decyzji w banerze).
 * Przed decyzją i po wycofaniu zgody skrypt nic nie wysyła, nie tworzy identyfikatora
 * sesji i nie nasłuchuje zdarzeń strony. Identyfikator sesji (losowe 32 znaki hex)
 * żyje tylko w sessionStorage["op_sid"] i znika po zamknięciu karty.
 *
 * Zdarzenia: page_view, unit_view (strony /mieszkania/<kod>.html), compare_add
 * (CustomEvent "op:compare" z porownywarka.js), form_start (pierwszy fokus w formularzu
 * kontaktowym na stronie), lead (CustomEvent "op:lead" z main.js).
 * Wysyłka: navigator.sendBeacon (Blob application/json), a bez niego fetch z keepalive;
 * błędy są ciche. Adres: api/event względem strony (ten sam origin).
 */
(function () {
  'use strict';

  var SID_KEY = 'op_sid';
  var ATTR_KEY = 'op_attr';
  var active = false;       // czy zgoda na analitykę jest teraz udzielona
  var started = false;      // czy page_view/unit_view tej odsłony już poszły
  var formSent = false;     // form_start najwyżej raz na odsłonę
  var memSid = '';          // identyfikator, gdy sessionStorage niedostępny

  /* Korzeń serwisu liczony z adresu tego skryptu (assets/js/track.js), nie z adresu strony:
     strony w /mieszkania/ mają inny katalog niż strony w korzeniu. */
  var SITE_ROOT = (function () {
    var src = '';
    var cs = document.currentScript;
    if (cs && cs.getAttribute) { src = cs.getAttribute('src') || ''; }
    if (!/assets\/js\/track\.js/.test(src)) {
      var all = document.getElementsByTagName('script');
      for (var i = 0; i < all.length; i++) {
        var s = all[i].getAttribute('src') || '';
        if (/assets\/js\/track\.js/.test(s)) { src = s; break; }
      }
    }
    var m = /^(.*?)assets\/js\/track\.js/.exec(src);
    return new URL(m ? m[1] : '', document.baseURI).href;
  })();

  function randomHex() {
    var s = '', i;
    try {
      var buf = new Uint8Array(16);
      window.crypto.getRandomValues(buf);
      for (i = 0; i < buf.length; i++) { s += (buf[i] < 16 ? '0' : '') + buf[i].toString(16); }
      return s;
    } catch (e) {
      for (i = 0; i < 32; i++) { s += Math.floor(Math.random() * 16).toString(16); }
      return s;
    }
  }

  function sessionId() {
    try {
      var v = window.sessionStorage.getItem(SID_KEY);
      if (v && /^[a-f0-9]{32}$/.test(v)) { return v; }
      v = randomHex();
      window.sessionStorage.setItem(SID_KEY, v);
      return v;
    } catch (e) {
      if (!memSid) { memSid = randomHex(); }
      return memSid;
    }
  }

  function readAttr() {
    try { return JSON.parse(window.sessionStorage.getItem(ATTR_KEY) || '{}') || {}; } catch (e) { return {}; }
  }

  function referrerHost() {
    try {
      if (!document.referrer) { return ''; }
      var a = document.createElement('a');
      a.href = document.referrer;
      if (!a.hostname || a.hostname === window.location.hostname) { return ''; }
      return a.hostname;
    } catch (e) { return ''; }
  }

  function endpoint() {
    return new URL('api/event', SITE_ROOT).href;
  }

  function send(name, extra) {
    if (!active) { return; }
    try {
      var attr = readAttr();
      var body = {
        session: sessionId(),
        name: name,
        path: window.location.pathname
      };
      var k;
      if (extra) { for (k in extra) { if (Object.prototype.hasOwnProperty.call(extra, k)) { body[k] = extra[k]; } } }
      if (typeof attr.utm_source === 'string') { body.utm_source = attr.utm_source; }
      if (typeof attr.utm_medium === 'string') { body.utm_medium = attr.utm_medium; }
      if (typeof attr.utm_campaign === 'string') { body.utm_campaign = attr.utm_campaign; }
      var ref = referrerHost();
      if (ref) { body.referrer = ref; }
      var json = JSON.stringify(body);
      var url = endpoint();
      if (navigator.sendBeacon && typeof Blob === 'function') {
        if (navigator.sendBeacon(url, new Blob([json], { type: 'application/json' }))) { return; }
      }
      if (typeof fetch === 'function') {
        fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: json,
          credentials: 'omit',
          keepalive: true
        }).then(function () {}, function () {});
      }
    } catch (e) { /* analityka nigdy nie przeszkadza stronie */ }
  }

  function unitCode() {
    var m = /\/mieszkania\/([A-Za-z0-9-]{1,40})\.html$/.exec(window.location.pathname);
    return m ? m[1].toUpperCase() : '';
  }

  /* Nasłuchy zdarzeń strony są stałe, ale każdy sprawdza `active` w momencie zdarzenia. */
  document.addEventListener('op:compare', function (ev) {
    var code = ev && ev.detail && ev.detail.code;
    if (typeof code === 'string' && /^[A-Za-z0-9-]{1,40}$/.test(code)) { send('compare_add', { unit_code: code.toUpperCase() }); }
  });
  document.addEventListener('op:lead', function () { send('lead'); });
  document.addEventListener('focusin', function (ev) {
    if (formSent || !active) { return; }
    var t = ev.target;
    while (t && t !== document) {
      if (t.nodeType === 1 && t.tagName === 'FORM' && t.hasAttribute('data-contact')) { formSent = true; send('form_start'); return; }
      t = t.parentNode;
    }
  });

  function onConsent(state) {
    var on = !!(state && state.analytics === true);
    if (!on) {
      active = false; // zgoda cofnięta lub jej brak: koniec wysyłki
      memSid = '';
      try { window.sessionStorage.removeItem(SID_KEY); } catch (e) { /* ignoruj */ }
      return;
    }
    active = true;
    if (started) { return; } // idempotentne: page_view tylko raz na odsłonę
    started = true;
    send('page_view');
    var u = unitCode();
    if (u) { send('unit_view', { unit_code: u }); }
  }

  function start() {
    if (window.OPConsent && typeof window.OPConsent.onChange === 'function') {
      window.OPConsent.onChange(onConsent);
      return true;
    }
    return false;
  }

  if (!start()) {
    // consent.js też ładuje się z defer; poczekaj na niego chwilę
    var tries = 0;
    var timer = window.setInterval(function () {
      tries++;
      if (start() || tries > 40) { window.clearInterval(timer); }
    }, 50);
  }
})();
