/*
 * Piksel Meta i tag Google Ads: ładowane WYŁĄCZNIE po zgodzie marketingowej
 * i tylko gdy integracja jest włączona w panelu (data/integrations.json).
 * Przed zgodą nie ma żadnego zapytania do domen Meta/Google.
 * Po wycofaniu zgody skrypty nie dają się wyładować, ale nic więcej nie jest wysyłane,
 * a kolejne wczytanie strony ich nie ładuje.
 */
(function () {
  'use strict';

  var cfg = null;          // wczytana konfiguracja (po zgodzie)
  var fetching = false;
  var loaded = false;      // tagi wstrzyknięte
  var active = false;      // zgoda marketingowa obowiązuje
  var cfgUrl = 'data/integrations.json';

  (function () {
    var s = document.getElementsByTagName('script');
    for (var i = 0; i < s.length; i++) {
      var m = (s[i].getAttribute('src') || '').match(/^(.*?)assets\/js\/ads\.js/);
      if (m) { cfgUrl = new URL(m[1] + 'data/integrations.json', document.baseURI).href; break; }
    }
  })();

  function loadScript(src) {
    var el = document.createElement('script');
    el.async = true;
    el.src = src;
    document.head.appendChild(el);
  }

  function ok(s) { return typeof s === 'string' && s.length > 0; }

  function inject() {
    if (loaded || !active || !cfg) { return; }
    loaded = true;
    var meta = cfg.meta || {};
    var g = cfg.google || {};
    if (meta.enabled === true && /^\d{5,20}$/.test(String(meta.pixel_id || ''))) {
      /* Standardowy kod bazowy Pixela. */
      (function (f, b, e, v) {
        if (f.fbq) { return; }
        var n = f.fbq = function () { n.callMethod ? n.callMethod.apply(n, arguments) : n.queue.push(arguments); };
        if (!f._fbq) { f._fbq = n; }
        n.push = n; n.loaded = true; n.version = '2.0'; n.queue = [];
        loadScript(v);
      })(window, document, 'script', 'https://connect.facebook.net/en_US/fbevents.js');
      window.fbq('init', String(meta.pixel_id));
      window.fbq('track', 'PageView');
    }
    if (g.enabled === true && /^AW-\d{6,12}$/.test(String(g.ads_id || ''))) {
      window.dataLayer = window.dataLayer || [];
      if (typeof window.gtag !== 'function') {
        window.gtag = function () { window.dataLayer.push(arguments); };
      }
      loadScript('https://www.googletagmanager.com/gtag/js?id=' + encodeURIComponent(g.ads_id));
      window.gtag('js', new Date());
      window.gtag('config', g.ads_id);
    }
  }

  function fetchConfig() {
    if (cfg || fetching || !window.fetch) { return; }
    fetching = true;
    window.fetch(cfgUrl, { cache: 'no-cache', credentials: 'same-origin' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) {
        fetching = false;
        if (j && typeof j === 'object') { cfg = j; inject(); }
      })
      .catch(function () { fetching = false; });
  }

  function revoke() {
    active = false;
    try { if (typeof window.fbq === 'function') { window.fbq('consent', 'revoke'); } } catch (e) { /* ignoruj */ }
    try {
      if (typeof window.gtag === 'function') {
        window.gtag('consent', 'update', { ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied' });
      }
    } catch (e2) { /* ignoruj */ }
  }

  function regrant() {
    try { if (typeof window.fbq === 'function') { window.fbq('consent', 'grant'); } } catch (e) { /* ignoruj */ }
    try {
      if (typeof window.gtag === 'function') {
        window.gtag('consent', 'update', { ad_storage: 'granted', ad_user_data: 'granted', ad_personalization: 'granted' });
      }
    } catch (e2) { /* ignoruj */ }
  }

  function onConsent(state) {
    if (state && state.marketing === true) {
      if (!active) {
        active = true;
        if (loaded) { regrant(); }
      }
      if (cfg) { inject(); } else { fetchConfig(); }
    } else if (active) {
      revoke();
    }
  }

  document.addEventListener('op:lead', function (ev) {
    if (!active || !loaded || !cfg) { return; }
    var id = ev && ev.detail && ev.detail.event_id;
    var meta = cfg.meta || {};
    var g = cfg.google || {};
    try {
      if (meta.enabled === true && typeof window.fbq === 'function') {
        window.fbq('track', 'Lead', {}, ok(id) ? { eventID: id } : {});
      }
      if (g.enabled === true && ok(g.conversion_label_lead) && ok(g.ads_id) && typeof window.gtag === 'function') {
        window.gtag('event', 'conversion', { send_to: g.ads_id + '/' + g.conversion_label_lead });
      }
    } catch (e) { /* ignoruj */ }
  });

  function start() {
    if (window.OPConsent && typeof window.OPConsent.onChange === 'function') {
      window.OPConsent.onChange(onConsent);
      return true;
    }
    return false;
  }

  if (!start()) {
    // consent.js też ładuje się z defer; poczekaj na niego
    var tries = 0;
    var t = window.setInterval(function () {
      tries++;
      if (start() || tries > 100) { window.clearInterval(t); }
    }, 50);
  }
})();
