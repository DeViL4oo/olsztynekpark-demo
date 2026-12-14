/**
 * Porównywarka mieszkań: do trzech lokali obok siebie.
 * Przyciski: <button data-cmp="C-1">. Wybór zapamiętywany w przeglądarce (localStorage).
 * Ceny i statusy w porównaniu pochodzą z wtyczki Jawność Cen (przez assets/js/jawnosc-cen.js).
 * Rzuty: window.OP_PLANS (data/plans.js).
 */
(function () {
  'use strict';
  var KEY = 'op-porownanie-v1', MAX = 3, saved = [];
  var me = document.currentScript;
  var base = me ? (me.getAttribute('src') || '').replace(/assets\/js\/porownywarka\.js.*$/, '') : '';
  try { saved = JSON.parse(localStorage.getItem(KEY) || '[]'); if (!Array.isArray(saved)) saved = []; } catch (e) { saved = []; }
  saved = saved.filter(function (c, i, a) { return typeof c === 'string' && /^[A-Z]-\d{1,3}$/.test(c) && a.indexOf(c) === i; }).slice(0, MAX);

  function persist() { try { localStorage.setItem(KEY, JSON.stringify(saved)); } catch (e) {} }
  function h(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
  function disp(c) { return c.replace('-', ''); }
  function floorName(f) { return f === 0 ? 'Parter' : f + '. piętro'; }

  var tray, count, names, note, dialog, grid;
  function build() {
    if (tray) return;
    tray = h('aside', 'cmp-tray'); tray.hidden = true; tray.setAttribute('aria-label', 'Mieszkania do porównania');
    count = h('span', 'cmp-tray__count', '0');
    names = h('span', 'cmp-tray__names');
    var open = h('button', 'op-btn op-btn--amber cmp-tray__open', 'Porównaj'); open.type = 'button';
    open.appendChild(h('span', 'cmp-long', ' mieszkania'));
    var clear = h('button', 'cmp-tray__clear', '×'); clear.type = 'button'; clear.setAttribute('aria-label', 'Wyczyść porównanie');
    note = h('span', 'cmp-tray__note screen-reader-text'); note.setAttribute('role', 'status');
    var lab = h('span', 'cmp-tray__label', 'Do porównania:');
    tray.append(count, lab, names, open, clear, note);
    document.body.appendChild(tray);

    dialog = h('dialog', 'cmp-dialog'); dialog.setAttribute('aria-labelledby', 'cmp-title');
    var head = h('header', 'cmp-dialog__head');
    var t = h('h2', '', 'Porównanie mieszkań'); t.id = 'cmp-title';
    var x = h('button', 'cmp-dialog__x', '×'); x.type = 'button'; x.setAttribute('aria-label', 'Zamknij porównanie');
    head.append(t, x);
    grid = h('div', 'cmp-grid');
    var foot = h('p', 'cmp-dialog__note', 'Ceny brutto, pobierane na bieżąco z jawnego cennika. Miejsce postojowe płatne dodatkowo. Rzuty i wizualizacje mają charakter poglądowy.');
    dialog.append(head, grid, foot);
    document.body.appendChild(dialog);

    open.addEventListener('click', function () { if (!saved.length) return; render(); dialog.showModal(); });
    clear.addEventListener('click', function () { saved = []; commit(); });
    x.addEventListener('click', function () { dialog.close(); });
    dialog.addEventListener('click', function (e) { if (e.target === dialog) dialog.close(); });
  }

  function sync() {
    document.querySelectorAll('[data-cmp]').forEach(function (b) {
      var on = saved.indexOf(b.getAttribute('data-cmp')) !== -1;
      b.setAttribute('aria-pressed', on);
      b.classList.toggle('is-on', on);
      var big = b.hasAttribute('data-cmp-long');
      var label = on ? (big ? '✓ W porównaniu – usuń' : '✓ W porównaniu') : (big ? '＋ Dodaj do porównania' : 'Porównaj');
      var tn = b.firstChild;
      if (!tn || tn.nodeType !== 3) { tn = document.createTextNode(''); b.insertBefore(tn, b.firstChild); }
      if (tn.nodeValue !== label) tn.nodeValue = label;
    });
    if (tray) {
      tray.hidden = saved.length === 0;
      count.textContent = String(saved.length);
      names.textContent = saved.map(disp).join(' · ');
    }
  }
  function commit() { persist(); build(); sync(); if (!saved.length && dialog && dialog.open) dialog.close(); }

  function toggle(code) {
    build();
    var i = saved.indexOf(code);
    if (i !== -1) saved.splice(i, 1);
    else if (saved.length >= MAX) { note.textContent = 'W porównaniu są już ' + MAX + ' mieszkania. Usuń jedno, aby dodać kolejne.'; tray.hidden = false; tray.classList.add('is-full'); setTimeout(function () { tray.classList.remove('is-full'); }, 1600); return; }
    else { saved.push(code); try { document.dispatchEvent(new CustomEvent('op:compare', { detail: { code: code } })); } catch (e) { /* stare przeglądarki */ } }
    note.textContent = '';
    commit();
  }

  function render() {
    grid.replaceChildren(); grid.style.setProperty('--cols', String(saved.length));
    grid.appendChild(h('p', 'cmp-loading', 'Wczytuję aktualne ceny…'));
    var api = window.OPJC;
    if (!api) { grid.replaceChildren(h('p', 'cmp-loading', 'Nie udało się wczytać danych. Zadzwoń: 515 033 333.')); return; }
    api.load('units').then(function (d) {
      var by = {}; d.items.forEach(function (u) { by[u.code] = u; });
      var list = saved.map(function (c) { return by[c]; }).filter(Boolean);
      var minPrice = Math.min.apply(null, list.map(function (u) { return u.price == null ? Infinity : u.price; }));
      var minPpm = Math.min.apply(null, list.map(function (u) { return u.ppm2 == null ? Infinity : u.ppm2; }));
      var maxArea = Math.max.apply(null, list.map(function (u) { return u.area || 0; }));
      grid.replaceChildren();
      list.forEach(function (u) {
        var card = h('article', 'cmp-card');
        var pl = (window.OP_PLANS || {})[u.code] || [];
        var fig = h('div', 'cmp-card__img');
        if (pl[0]) { var im = h('img'); im.src = /^(https?:)?\//.test(pl[0]) ? pl[0] : base + pl[0]; im.alt = 'Wizualizacja mieszkania ' + disp(u.code); im.loading = 'lazy'; fig.appendChild(im); }
        else fig.appendChild(h('p', '', 'Rzut dostępny u sprzedawcy'));
        var title = h('h3'); title.append(h('span', 'cmp-long', 'Mieszkanie '), disp(u.code));
        var badge = h('span', 'jc-badge is-' + u.status, api.STATUS[u.status]);
        var top = h('div', 'cmp-card__top'); top.append(title, badge);
        var dl = h('dl', 'cmp-specs');
        function row(k, v, best) { var r = h('div', best ? 'is-best' : ''); r.append(h('dt', '', k), h('dd', '', v)); if (best) r.querySelector('dd').append(h('small', '', ' najkorzystniej')); dl.appendChild(r); }
        function differs(fn) { var v = list.map(fn); return v.some(function (x) { return x !== v[0]; }); }
        var dP = differs(function (x) { return x.price; }), dM = differs(function (x) { return x.ppm2; }), dA = differs(function (x) { return x.area; });
        row('Cena brutto', api.money(u.price), dP && u.price === minPrice);
        row('Cena za m²', u.ppm2 == null ? '—' : api.money(u.ppm2), dM && u.ppm2 === minPpm);
        row('Powierzchnia', api.num(u.area) + ' m²', dA && u.area === maxArea);
        row('Pokoje', u.rooms == null ? '—' : String(u.rooms));
        row('Piętro', u.floor == null ? '—' : floorName(u.floor));
        row('Miejsce postojowe', u.parking ? api.money(u.parking) : 'Brak w ofercie lokalu');
        var more = h('a', 'op-btn op-btn--primary', 'Karta mieszkania'); more.href = base + 'mieszkania/' + u.code.toLowerCase() + '.html';
        var rm = h('button', 'cmp-card__rm', 'Usuń'); rm.type = 'button';
        rm.appendChild(h('span', 'cmp-long', ' z porównania'));
        rm.setAttribute('aria-label', 'Usuń mieszkanie ' + disp(u.code) + ' z porównania');
        rm.addEventListener('click', function () { toggle(u.code); if (saved.length) render(); });
        card.append(fig, top, dl, more, rm);
        grid.appendChild(card);
      });
      if (!list.length) grid.appendChild(h('p', 'cmp-loading', 'Nie znaleziono wybranych mieszkań w cenniku.'));
    }).catch(function () { grid.replaceChildren(h('p', 'cmp-loading', 'Nie udało się wczytać cen. Zadzwoń: 515 033 333.')); });
  }

  document.addEventListener('click', function (e) {
    var b = e.target.closest('[data-cmp]');
    if (b) toggle(b.getAttribute('data-cmp'));
  });
  var pending = false;
  new MutationObserver(function () { if (pending) return; pending = true; requestAnimationFrame(function () { pending = false; sync(); }); })
    .observe(document.documentElement, { childList: true, subtree: true });
  function init() { if (saved.length) build(); sync(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
