/**
 * Klient wtyczki „Jawność Cen”.
 * Czyta publiczne pliki CSV (units.csv, rowhouses.csv, storage.csv) i historię cen,
 * a następnie renderuje: paski dostępności, listy lokali z filtrami i okno historii cen.
 *
 * Znaczniki w HTML:
 *   data-jc="avail"      – paski dostępności (data-sources="units,rowhouses")
 *   data-jc="buildings"  – sekcja na budynek (data-source="units")
 *   data-jc="list"       – jedna lista (data-source="rowhouses|storage")
 *   data-jc="unit"       – karta jednego lokalu (data-code="C-1")
 *   data-jc-stat="min-m2|updated|total-available" – pojedyncze liczby
 */
(function () {
  'use strict';

  var CFG = window.OP_CONFIG || {};
  var FILES = {
    units: { file: 'units.csv', type: 'lokal', label: 'Mieszkania w budynkach wielorodzinnych' },
    rowhouses: { file: 'rowhouses.csv', type: 'lokal_szeregowy', label: 'Mieszkania w zabudowie szeregowej' },
    storage: { file: 'storage.csv', type: 'komorka', label: 'Komórki lokatorskie' }
  };
  var STATUS = {
    available: 'Dostępny',
    reserved: 'Zarezerwowany',
    sold: 'Sprzedany',
    show: 'Pokazowe'
  };

  /* ---------- narzędzia ---------- */
  var nfPLN = new Intl.NumberFormat('pl-PL', { style: 'currency', currency: 'PLN', maximumFractionDigits: 0, useGrouping: 'always' });
  var nfNum = new Intl.NumberFormat('pl-PL', { maximumFractionDigits: 2 });
  function money(v) { return v == null || isNaN(v) ? '—' : nfPLN.format(v); }
  function num(v) { return v == null || isNaN(v) ? '—' : nfNum.format(v); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function el(html) { var t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstChild; }

  function toNumber(v) {
    if (v == null) return null;
    v = String(v).trim().replace(/\s/g, '').replace(',', '.');
    if (v === '') return null;
    var n = parseFloat(v);
    return isNaN(n) ? null : n;
  }

  function normStatus(s) {
    s = String(s || '').trim().toLowerCase();
    if (/^(available|dostępn|dostepn|wolny)/.test(s)) return 'available';
    if (/^(reserved|rezerw|zarezerw)/.test(s)) return 'reserved';
    if (/^(sold|sprzed)/.test(s)) return 'sold';
    if (/^(show|pokaz)/.test(s)) return 'show';
    return 'available';
  }

  function naturalCompare(a, b) {
    return String(a).localeCompare(String(b), 'pl', { numeric: true, sensitivity: 'base' });
  }

  /* ---------- CSV ---------- */
  function parseCSV(text) {
    text = text.replace(/^﻿/, '');
    var delim = (text.split('\n')[0].split(';').length >= text.split('\n')[0].split(',').length) ? ';' : ',';
    var rows = [], row = [], cur = '', q = false, i, c;
    for (i = 0; i < text.length; i++) {
      c = text[i];
      if (q) {
        if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; }
        else cur += c;
      } else if (c === '"') q = true;
      else if (c === delim) { row.push(cur); cur = ''; }
      else if (c === '\n' || c === '\r') {
        if (c === '\r' && text[i + 1] === '\n') i++;
        row.push(cur); cur = '';
        if (row.length > 1 || row[0] !== '') rows.push(row);
        row = [];
      } else cur += c;
    }
    if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
    if (!rows.length) return [];
    var head = rows.shift().map(function (h) { return h.trim(); });
    return rows.map(function (r) {
      var o = {};
      head.forEach(function (h, idx) { o[h] = r[idx] != null ? r[idx].trim() : ''; });
      return o;
    });
  }

  function normalize(raw, kind) {
    var code = raw.kod_lokalu_lub_komorki || raw.unit_code || raw.storage_id || '';
    var price = toNumber(raw.cena_brutto_calkowita != null ? raw.cena_brutto_calkowita : raw.price_gross_total);
    var area = toNumber(raw.powierzchnia_m2 != null ? raw.powierzchnia_m2 : raw.area_m2);
    var ppm2 = toNumber(raw.cena_brutto_m2 != null ? raw.cena_brutto_m2 : raw.price_gross_per_m2);
    if (ppm2 == null && price != null && area) ppm2 = price / area;
    return {
      kind: kind,
      code: code,
      building: raw.budynek || raw.building || '',
      number: raw.numer_lokalu || raw.unit_number || '',
      floor: toNumber(raw.pietro != null ? raw.pietro : raw.floor),
      rooms: toNumber(raw.liczba_pokoi != null ? raw.liczba_pokoi : raw.rooms),
      area: area,
      price: price,
      ppm2: ppm2,
      parking: toNumber(raw.cena_miejsca_postojowego != null ? raw.cena_miejsca_postojowego : raw.parking_price),
      status: normStatus(raw.status != null ? raw.status : raw.availability)
    };
  }

  var cache = {};
  var snapshotInfo = null;
  function fetchCSV(url, timeoutMs) {
    var ctl = window.AbortController ? new AbortController() : null;
    var timer = ctl && timeoutMs ? setTimeout(function () { ctl.abort(); }, timeoutMs) : null;
    return fetch(url, { cache: 'no-cache', signal: ctl ? ctl.signal : undefined }).then(function (r) {
      if (timer) clearTimeout(timer);
      if (!r.ok) throw new Error('HTTP ' + r.status);
      var modified = r.headers.get('Last-Modified');
      return r.text().then(function (t) { return { text: t, modified: modified ? new Date(modified) : null, url: url }; });
    });
  }
  function getSnapshotInfo() {
    if (!snapshotInfo) {
      snapshotInfo = fetch((CFG.snapshotBase || 'data/') + 'meta.json').then(function (r) { return r.ok ? r.json() : {}; }).catch(function () { return {}; });
    }
    return snapshotInfo;
  }
  function load(kind) {
    if (cache[kind]) return cache[kind];
    var f = FILES[kind];
    cache[kind] = fetchCSV((CFG.csvBase || '') + f.file, 6000)
      .then(function (d) { d.snapshot = false; return d; })
      .catch(function () {
        // Plik z wtyczki niedostępny (CORS, brak pliku, praca lokalna) – zapisana kopia danych z bazy.
        var snap = window.OP_SNAPSHOT;
        if (snap && snap.files && snap.files[f.file] != null) {
          return { text: snap.files[f.file], modified: null, url: 'data/' + f.file, snapshot: true, asOf: snap.asOf ? new Date(snap.asOf) : null };
        }
        return fetchCSV((CFG.snapshotBase || 'data/') + f.file).then(function (d) {
          d.snapshot = true;
          return getSnapshotInfo().then(function (m) { d.asOf = m.asOf ? new Date(m.asOf) : null; return d; });
        });
      })
      .then(function (d) {
        return { items: parseCSV(d.text).map(function (x) { return normalize(x, kind); }).filter(function (x) { return x.code; }),
                 modified: d.modified, url: d.url, snapshot: d.snapshot, asOf: d.asOf || null };
      });
    return cache[kind];
  }

  function counts(items) {
    var c = { available: 0, reserved: 0, sold: 0, show: 0, total: items.length };
    items.forEach(function (i) { c[i.status] = (c[i.status] || 0) + 1; });
    return c;
  }

  function errorBox(kind, err) {
    var f = FILES[kind];
    var link = (CFG.csvBase || '') + f.file;
    return el('<div class="jc-error" role="alert"><strong>Nie udało się wczytać cen (' + esc(f.label.toLowerCase()) + ').</strong> ' +
      'Odśwież stronę za chwilę lub <a href="' + esc(link) + '">pobierz aktualny plik CSV</a>. Możesz też zadzwonić: ' +
      '<a href="tel:+48515033333">515 033 333</a>.</div>');
  }

  function skeleton() {
    return el('<div class="jc-skeleton" aria-hidden="true"><i></i><i></i><i></i></div>');
  }

  /* ---------- paski dostępności ---------- */
  function renderAvail(host) {
    var kinds = (host.getAttribute('data-sources') || 'units').split(',');
    host.appendChild(skeleton());
    Promise.all(kinds.map(function (k) { return load(k).then(function (d) { return { k: k, d: d }; }); }))
      .then(function (res) {
        host.innerHTML = '';
        var ul = el('<ul class="op-avail" aria-label="Dostępność lokali"></ul>');
        res.forEach(function (r) {
          if (r.k === 'units') {
            var groups = {};
            r.d.items.forEach(function (i) { (groups[i.building || '—'] = groups[i.building || '—'] || []).push(i); });
            ul.appendChild(el('<li class="op-avail__group">Mieszkania w budynkach wielorodzinnych</li>'));
            Object.keys(groups).sort(naturalCompare).forEach(function (b) {
              ul.appendChild(availRow('Budynek ' + b, counts(groups[b]), 'mieszkania.html#budynek-' + String(b).toLowerCase()));
            });
          } else if (r.k === 'rowhouses') {
            ul.appendChild(el('<li class="op-avail__group">Mieszkania w zabudowie szeregowej</li>'));
            ul.appendChild(availRow('14 budynków', counts(r.d.items), 'domy-szeregowe.html#oferta'));
          }
        });
        var box = el('<div class="op-avail-box"></div>');
        box.appendChild(ul);
        host.appendChild(box);
        var legend;
        box.appendChild(legend = el('<ul class="op-legend" aria-hidden="true"><li><i class="is-available"></i>Dostępne</li><li><i class="is-reserved"></i>Zarezerwowane</li><li><i class="is-sold"></i>Sprzedane</li></ul>'));
        if (ul.querySelector('i.is-show')) legend.appendChild(el('<li><i class="is-show"></i>Pokazowe</li>'));
      })
      .catch(function (e) { host.innerHTML = ''; host.appendChild(errorBox(kinds[0], e)); });
  }

  function availRow(label, c, href) {
    var t = Math.max(1, c.total);
    var pa = (c.available / t * 100).toFixed(1), pr = (c.reserved / t * 100).toFixed(1);
    var pw = (c.show / t * 100).toFixed(1);
    var ps = Math.max(0, 100 - pa - pr - pw).toFixed(1);
    return el('<li class="op-avail__row"><a class="op-avail__link" href="' + esc(href) + '">' +
      '<span class="op-avail__name">' + esc(label) + '</span>' +
      '<span class="op-avail__bar" role="img" aria-label="' + c.available + ' dostępnych, ' + c.reserved + ' zarezerwowanych, ' + c.sold + ' sprzedanych' + (c.show ? ', pokazowe: ' + c.show : '') + '">' +
      '<i class="is-available" style="width:' + pa + '%"></i><i class="is-reserved" style="width:' + pr + '%"></i><i class="is-sold" style="width:' + ps + '%"></i>' +
      (c.show ? '<i class="is-show" style="width:' + pw + '%"></i>' : '') + '</span>' +
      '<span class="op-avail__nums"><strong>' + c.available + '</strong> dostępnych <span class="op-avail__sub">z ' + c.total + '</span></span></a></li>');
  }

  function mobileDesc(i, kind) {
    var p = [];
    if (kind !== 'storage') {
      if (i.rooms != null) p.push(i.rooms + (i.rooms === 1 ? ' pokój' : (i.rooms % 10 > 1 && i.rooms % 10 < 5 && (i.rooms < 12 || i.rooms > 14)) ? ' pokoje' : ' pokoi'));
      if (i.floor != null) p.push(i.floor === 0 ? 'parter' : 'piętro ' + i.floor);
    }
    p.push(num(i.area) + ' m²');
    return esc(p.join(' · '));
  }

  /* ---------- lista lokali ---------- */
  function listBlock(items, kind, opts) {
    opts = opts || {};
    var state = { status: 'available', rooms: 'all', sort: 'code' };
    var roomsSet = {};
    items.forEach(function (i) { if (i.rooms) roomsSet[i.rooms] = 1; });
    var rooms = Object.keys(roomsSet).sort(function (a, b) { return a - b; });
    var showRooms = kind !== 'storage';
    var c = counts(items);

    var root = el('<div class="jc-list"></div>');
    var bar = el('<div class="jc-bar"></div>');
    var chips = el('<div class="jc-chips" role="group" aria-label="Filtr statusu"></div>');
    [['available', 'Dostępne (' + c.available + ')'], ['reserved', 'Zarezerwowane (' + c.reserved + ')'], ['sold', 'Sprzedane (' + c.sold + ')']].concat(c.show ? [['show', 'Pokazowe (' + c.show + ')']] : [], [['all', 'Wszystkie (' + c.total + ')']]).forEach(function (p) {
      var on = p[0] === state.status;
      chips.appendChild(el('<button type="button" class="jc-chip' + (on ? ' is-on' : '') + '" aria-pressed="' + on + '" data-s="' + p[0] + '">' + p[1] + '</button>'));
    });
    bar.appendChild(chips);
    var selects = el('<div class="jc-selects"></div>');
    var roomSel = null;
    if (showRooms && rooms.length > 1) {
      roomSel = el('<label class="jc-sel"><span>Pokoje</span><select><option value="all">Wszystkie</option>' +
        rooms.map(function (r) { return '<option value="' + r + '">' + r + '</option>'; }).join('') + '</select></label>');
      selects.appendChild(roomSel);
    }
    var sortSel = el('<label class="jc-sel"><span>Sortuj</span><select>' +
      '<option value="code">Numer lokalu</option><option value="price">Cena rosnąco</option><option value="area">Powierzchnia rosnąco</option>' +
      '</select></label>');
    selects.appendChild(sortSel);
    bar.appendChild(selects);
    root.appendChild(bar);

    var wrap = el('<div class="jc-table-wrap"></div>');
    root.appendChild(wrap);
    var live = el('<p class="jc-live screen-reader-text" role="status"></p>');
    root.appendChild(live);

    function draw() {
      var rows = items.filter(function (i) {
        return (state.status === 'all' || i.status === state.status) && (state.rooms === 'all' || String(i.rooms) === state.rooms);
      });
      rows.sort(function (a, b) {
        if (state.sort === 'price') return (a.price == null) - (b.price == null) || a.price - b.price;
        if (state.sort === 'area') return (a.area == null) - (b.area == null) || a.area - b.area;
        return naturalCompare(a.code, b.code);
      });
      live.textContent = 'Wyświetlono ' + rows.length + ' pozycji.';
      if (!rows.length) {
        wrap.innerHTML = '<p class="jc-empty">' + (state.status === 'available' && state.rooms === 'all' ? 'W tej chwili nie ma tu dostępnych lokali.' : 'Żaden lokal nie spełnia wybranych filtrów.') + ' <button type="button" class="jc-reset">Pokaż wszystkie lokale</button></p>';
        return;
      }
      var hasFloor = items.some(function (i) { return i.floor != null; });
      var hasParking = kind !== 'storage' && items.some(function (i) { return i.parking; });
      var h = '<table class="jc-table"><thead><tr><th scope="col">' + (kind === 'storage' ? 'Komórka' : 'Lokal') + '</th>' +
        (hasFloor ? '<th scope="col">Piętro</th>' : '') +
        (showRooms ? '<th scope="col" class="num">Pokoje</th>' : '') +
        '<th scope="col" class="num">Powierzchnia</th><th scope="col" class="num">Cena brutto</th><th scope="col" class="num">Cena za m²</th>' +
        (hasParking ? '<th scope="col" class="num col-park">Miejsce postojowe</th>' : '') +
        '<th scope="col">Status</th><th scope="col"><span class="screen-reader-text">Historia cen</span></th></tr></thead><tbody>';
      rows.forEach(function (i) {
        var href = kind === 'units' ? 'mieszkania/' + i.code.toLowerCase() + '.html' : null;
        h += '<tr class="is-' + i.status + (href ? ' is-link' : '') + '"' + (href ? ' data-href="' + esc(href) + '"' : '') + '><th scope="row" data-label="' + (kind === 'storage' ? 'Komórka' : 'Lokal') + '">' + esc(i.code) + '</th>' +
          '<td class="jc-m-desc">' + mobileDesc(i, kind) + '</td>' +
          (hasFloor ? '<td class="col-floor" data-label="Piętro">' + (i.floor == null ? '—' : i.floor === 0 ? 'parter' : i.floor) + '</td>' : '') +
          (showRooms ? '<td class="num col-rooms" data-label="Pokoje">' + (i.rooms == null ? '—' : i.rooms) + '</td>' : '') +
          '<td class="num col-area" data-label="Powierzchnia">' + num(i.area) + ' m²</td>' +
          '<td class="num price" data-label="Cena brutto">' + money(i.price) + '</td>' +
          '<td class="num col-ppm" data-label="Cena za m²">' + (i.ppm2 == null ? '—' : money(i.ppm2)) + '</td>' +
          (hasParking ? '<td class="num col-park" data-label="Miejsce postojowe">' + (i.parking ? money(i.parking) : '—') + '</td>' : '') +
          '<td class="col-status" data-label="Status"><span class="jc-badge is-' + i.status + '">' + STATUS[i.status] + '</span></td>' +
          '<td class="act">' + (kind === 'units' && i.status !== 'sold' && i.status !== 'show' ? '<button type="button" class="jc-cmp" data-cmp="' + esc(i.code) + '" aria-pressed="false">Porównaj<span class="screen-reader-text"> lokal ' + esc(i.code) + '</span></button>' : '') + (i.status === 'show' ? '' : '<button type="button" class="jc-hist" data-code="' + esc(i.code) + '" data-kind="' + i.kind + '">Historia cen<span class="screen-reader-text"> lokalu ' + esc(i.code) + '</span></button>') +
          (href ? '<a class="jc-more" href="' + esc(href) + '">Zobacz więcej<span class="screen-reader-text"> o lokalu ' + esc(i.code) + '</span><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg></a>' : '') + '</td></tr>';
      });
      wrap.innerHTML = h + '</tbody></table>';
    }

    chips.addEventListener('click', function (e) {
      var b = e.target.closest('.jc-chip'); if (!b) return;
      state.status = b.getAttribute('data-s');
      chips.querySelectorAll('.jc-chip').forEach(function (x) { var on = x === b; x.classList.toggle('is-on', on); x.setAttribute('aria-pressed', on); });
      draw();
    });
    if (roomSel) roomSel.querySelector('select').addEventListener('change', function (e) { state.rooms = e.target.value; draw(); });
    sortSel.querySelector('select').addEventListener('change', function (e) { state.sort = e.target.value; draw(); });
    root.addEventListener('click', function (e) {
      var tr = e.target.closest('tr[data-href]');
      if (tr && !e.target.closest('a,button,select,input') && !(window.getSelection && String(window.getSelection()))) { window.location.href = tr.getAttribute('data-href'); return; }
      if (e.target.closest('.jc-reset')) {
        state.status = 'all'; state.rooms = 'all';
        chips.querySelectorAll('.jc-chip').forEach(function (x) { var on = x.getAttribute('data-s') === 'all'; x.classList.toggle('is-on', on); x.setAttribute('aria-pressed', on); });
        if (roomSel) roomSel.querySelector('select').value = 'all';
        draw();
      }
    });
    draw();
    return root;
  }

  function renderList(host) {
    var kind = host.getAttribute('data-source');
    host.appendChild(skeleton());
    load(kind).then(function (d) {
      host.innerHTML = '';
      if (!d.items.length) { host.appendChild(el('<p class="jc-empty">Lista jest w tej chwili pusta.</p>')); return; }
      host.appendChild(listBlock(d.items, kind));
      var note = updatedNote(d); if (note) host.appendChild(note);
    }).catch(function (e) { host.innerHTML = ''; host.appendChild(errorBox(kind, e)); });
  }

  function updatedNote(d) {
    if (d.snapshot) return null;
    return d.modified ? el('<p class="jc-updated">Dane z pliku wygenerowanego ' + esc(d.modified.toLocaleString('pl-PL', { dateStyle: 'long', timeStyle: 'short' })) + '.</p>') : null;
  }

  function renderBuildings(host) {
    var kind = host.getAttribute('data-source') || 'units';
    host.appendChild(skeleton());
    load(kind).then(function (d) {
      host.innerHTML = '';
      var groups = {};
      d.items.forEach(function (i) { (groups[i.building || '—'] = groups[i.building || '—'] || []).push(i); });
      var keys = Object.keys(groups).sort(naturalCompare);
      if (!keys.length) { host.appendChild(el('<p class="jc-empty">Lista jest w tej chwili pusta.</p>')); return; }
      keys.forEach(function (b) {
        var c = counts(groups[b]);
        var id = 'budynek-' + String(b).toLowerCase();
        var sec = el('<section class="op-building" id="' + esc(id) + '" aria-labelledby="' + esc(id) + '-h"><div class="op-wrap">' +
          '<div class="op-building__head"><h2 id="' + esc(id) + '-h" class="op-h2">Budynek ' + esc(b) + '</h2>' +
          '<p class="op-building__count"><strong>' + c.available + '</strong> dostępnych · ' + c.reserved + ' zarezerwowanych · ' + c.sold + ' sprzedanych' + (c.show ? ' · pokazowe: ' + c.show : '') + '</p></div>' +
          '<div class="jc-slot"></div></div></section>');
        sec.querySelector('.jc-slot').appendChild(listBlock(groups[b], kind));
        host.appendChild(sec);
      });
      var note = updatedNote(d); if (note) host.lastChild.querySelector('.op-wrap').appendChild(note);
      if (location.hash) { var t = document.getElementById(location.hash.slice(1)); if (t) t.scrollIntoView(); }
    }).catch(function (e) { host.innerHTML = ''; host.appendChild(el('<div class="op-wrap"></div>')).appendChild(errorBox(kind, e)); });
  }

  /* ---------- liczby ---------- */
  function range(items, key, unit) {
    var v = items.map(function (i) { return i[key]; }).filter(function (x) { return x != null; });
    if (!v.length) return null;
    var a = Math.floor(Math.min.apply(null, v)), b = Math.ceil(Math.max.apply(null, v));
    return (a === b ? a : a + '–' + b) + (unit || '');
  }

  function renderStats() {
    var nodes = document.querySelectorAll('[data-jc-stat]');
    if (!nodes.length) return;
    Promise.all([load('units'), load('rowhouses').catch(function () { return { items: [] }; })]).then(function (r) {
      var units = r[0].items, rows = r[1].items;
      var avail = units.concat(rows).filter(function (i) { return i.status === 'available'; });
      var min = null;
      avail.forEach(function (i) { if (i.ppm2 && (min == null || i.ppm2 < min)) min = i.ppm2; });
      var out = {
        'min-m2': min != null ? 'od ' + money(Math.round(min)) + ' / m²' : null,
        'total-available': String(avail.length),
        'area-units': range(units, 'area', ' m²'),
        'area-rows': range(rows, 'area', ' m²'),
        'updated': (r[0].snapshot ? r[0].asOf : r[0].modified) ? (r[0].snapshot ? r[0].asOf : r[0].modified).toLocaleDateString('pl-PL', { dateStyle: 'long' }) : null
      };
      nodes.forEach(function (n) {
        var v = out[n.getAttribute('data-jc-stat')];
        if (v) n.textContent = v;
      });
    }).catch(function () { /* zostają teksty domyślne z HTML */ });
  }

  /* ---------- linki do plików CSV ---------- */
  function renderDownloads() {
    document.querySelectorAll('[data-jc-downloads]').forEach(function (host) {
      Object.keys(FILES).forEach(function (k) {
        var li = document.createElement('li');
        li.innerHTML = '<a href="' + esc((CFG.csvBase || '') + FILES[k].file) + '" download><svg class="op-icon" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v11M7 11l5 5 5-5M5 20h14"/></svg><span>Pobierz CSV: ' + esc(FILES[k].label.toLowerCase()) + '</span></a>';
        host.appendChild(li);
      });
    });
  }

  /* ---------- historia cen ---------- */
  var dlg, lastTrigger;
  function ensureDialog() {
    if (dlg) return dlg;
    dlg = el('<dialog class="jc-dialog" aria-labelledby="jc-dlg-h"><div class="jc-dialog__in">' +
      '<div class="jc-dialog__head"><h2 id="jc-dlg-h">Historia cen</h2><button type="button" class="jc-dialog__x" aria-label="Zamknij"><svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>' +
      '<div class="jc-dialog__body"></div></div></dialog>');
    document.body.appendChild(dlg);
    dlg.addEventListener('click', function (e) { if (e.target === dlg || e.target.closest('.jc-dialog__x')) dlg.close(); });
    dlg.addEventListener('close', function () { if (lastTrigger) lastTrigger.focus(); });
    return dlg;
  }

  function showHistory(code, kind, trigger) {
    var d = ensureDialog();
    lastTrigger = trigger;
    var body = d.querySelector('.jc-dialog__body');
    d.querySelector('h2').textContent = 'Historia cen: ' + code;
    body.innerHTML = '<p class="jc-muted">Wczytuję…</p>';
    if (!d.open) d.showModal();

    var fd = new URLSearchParams();
    fd.set('action', 'get_price_history');
    fd.set('unit_code', code);
    fd.set('price_type', FILES[kind].type);
    var hctl = window.AbortController ? new AbortController() : null;
    if (hctl) setTimeout(function () { hctl.abort(); }, 6000);
    (CFG.ajaxUrl ? fetch(CFG.ajaxUrl, { signal: hctl ? hctl.signal : undefined, method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: fd.toString() }) : Promise.reject())
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .catch(function () {
        // Historia z plików data/
        var snap = window.OP_SNAPSHOT;
        if (snap && snap.history) return { success: true, data: snap.history[FILES[kind].type + '|' + code] || [] };
        return fetch((CFG.snapshotBase || 'data/') + 'history.json')
          .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
          .then(function (all) { return { success: true, data: all[FILES[kind].type + '|' + code] || [] }; });
      })
      .then(function (j) {
        var rows = (j && j.success && j.data) ? j.data : [];
        if (!rows.length) { body.innerHTML = '<p>Cena tego lokalu nie była zmieniana od publikacji.</p>'; return; }
        var h = '<table class="jc-hist-table"><thead><tr><th scope="col">Data</th><th scope="col" class="num">Cena brutto</th><th scope="col" class="num">Zmiana</th></tr></thead><tbody>';
        rows.forEach(function (r, idx) {
          var price = toNumber(r.price), prev = rows[idx + 1] ? toNumber(rows[idx + 1].price) : null;
          var delta = prev != null && price != null ? price - prev : null;
          var dt = new Date(String(r.created_at).replace(' ', 'T'));
          h += '<tr><td>' + esc(isNaN(dt) ? r.created_at : dt.toLocaleDateString('pl-PL', { dateStyle: 'long' })) + '</td>' +
            '<td class="num">' + money(price) + '</td>' +
            '<td class="num ' + (delta > 0 ? 'up' : delta < 0 ? 'down' : '') + '">' + (delta == null ? 'cena początkowa' : delta === 0 ? 'bez zmian' : (delta > 0 ? '+' : '−') + money(Math.abs(delta))) + '</td></tr>';
        });
        body.innerHTML = h + '</tbody></table>';
      })
      .catch(function () {
        body.innerHTML = '<p>Nie udało się wczytać historii cen. Spróbuj ponownie za chwilę lub zadzwoń: <a href="tel:+48515033333">515 033 333</a>.</p>';
      });
  }

  document.addEventListener('click', function (e) {
    var b = e.target.closest('.jc-hist');
    if (b) showHistory(b.getAttribute('data-code'), b.getAttribute('data-kind'), b);
  });


  /* ---------- karta lokalu (podstrona) ---------- */
  function renderUnit(host) {
    var code = host.getAttribute('data-code');
    function q(n) { return host.querySelector('[data-u="' + n + '"]'); }
    load(host.getAttribute('data-source') || 'units').then(function (d) {
      var it = null;
      d.items.forEach(function (x) { if (x.code === code) it = x; });
      if (!it) throw new Error('brak');
      var cb = host.querySelector('[data-cmp]'); if (cb) cb.hidden = it.status === 'sold' || it.status === 'show';
      var b = q('status'); b.className = 'jc-badge is-' + it.status; b.textContent = STATUS[it.status];
      q('price').textContent = it.status === 'show' ? 'Mieszkanie pokazowe' : it.price == null ? 'Cena na zapytanie' : money(it.price);
      if (it.status === 'show') { q('ppm2').parentNode.hidden = true; var hb = host.querySelector('.jc-hist'); if (hb) hb.hidden = true; }
      q('ppm2').textContent = it.ppm2 == null ? '—' : money(it.ppm2);
      if (it.parking) { q('parking').textContent = money(it.parking); host.querySelector('[data-u-row="parking"]').hidden = false; }
      var u = q('updated');
      u.textContent = d.snapshot || !d.modified ? '' : 'Dane ze stanu na ' + d.modified.toLocaleDateString('pl-PL', { dateStyle: 'long' }) + '.';
    }).catch(function () {
      q('status').textContent = 'Brak danych';
      q('price').textContent = 'Cena na zapytanie';
      q('updated').textContent = 'Nie udało się wczytać cen. Zadzwoń: 515 033 333.';
    });
  }

  /* ---------- start ---------- */
  function init() {
    document.querySelectorAll('[data-jc="avail"]').forEach(renderAvail);
    document.querySelectorAll('[data-jc="buildings"]').forEach(renderBuildings);
    document.querySelectorAll('[data-jc="list"]').forEach(renderList);
    document.querySelectorAll('[data-jc="unit"]').forEach(renderUnit);
    renderStats();
    renderDownloads();
  }
  window.OPJC = { load: load, money: money, num: num, STATUS: STATUS };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
