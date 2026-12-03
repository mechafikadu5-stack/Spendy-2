/* Spendly app: storage, UI, import, budgets, analytics, backups, PIN. Works fully offline. */
(function () {
  'use strict';
  var C = window.Core;
  var VERSION = '1.0.0';
  var $ = function (s, el) { return (el || document).querySelector(s); };
  var $$ = function (s, el) { return Array.prototype.slice.call((el || document).querySelectorAll(s)); };
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
  var nf = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  function m(n) { return nf.format(+n || 0); }
  function m0(n) { return new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(+n || 0); }
  function parseMoney(v) { v = String(v == null ? '' : v).replace(/[^0-9.\-]/g, ''); if (v === '' || v === '-' || v === '.') return null; var n = parseFloat(v); return isNaN(n) ? null : C.r2(n); }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function toLocalInput(iso) { var d = new Date(iso); if (isNaN(d)) d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + 'T' + pad(d.getHours()) + ':' + pad(d.getMinutes()); }
  function fromLocalInput(v) { var d = new Date(v); return isNaN(d) ? new Date().toISOString() : d.toISOString(); }
  function fmtTime(iso) { var d = new Date(iso); return pad(d.getHours()) + ':' + pad(d.getMinutes()); }
  function fmtDate(iso, withYear) { return new Date(iso).toLocaleDateString('en-GB', withYear ? { day: 'numeric', month: 'short', year: 'numeric' } : { day: 'numeric', month: 'short' }); }
  function fmtDT(iso) { return fmtDate(iso, true) + ', ' + fmtTime(iso); }
  function dayLabel(dk) {
    var today = C.dayKey(new Date()), y = C.dayKey(C.addDays(new Date(), -1));
    if (dk === today) return 'Today';
    if (dk === y) return 'Yesterday';
    var p = dk.split('-'); var d = new Date(+p[0], +p[1] - 1, +p[2]);
    return d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
  }

  var ICON = {
    close: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>',
    warn: '<svg viewBox="0 0 24 24"><path d="M12 3l10 18H2z"/><path d="M12 10v4M12 17.5v.5"/></svg>',
    info: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/></svg>',
    good: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M8 12.5l2.5 2.5L16 9.5"/></svg>',
    search: '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/></svg>',
    sms: '<svg viewBox="0 0 24 24"><path d="M4 5h16v11H8l-4 4z"/><path d="M9 10.5h6M12 7.5v6"/></svg>',
    plus: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
    download: '<svg viewBox="0 0 24 24"><path d="M12 4v11M7 10l5 5 5-5M5 20h14"/></svg>',
    upload: '<svg viewBox="0 0 24 24"><path d="M12 20V9M7 14l5-5 5 5M5 4h14"/></svg>',
    share: '<svg viewBox="0 0 24 24"><circle cx="18" cy="5" r="2.5"/><circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="19" r="2.5"/><path d="M8.2 10.8l7.6-4.4M8.2 13.2l7.6 4.4"/></svg>',
    chevron: '<svg viewBox="0 0 24 24" style="width:18px;height:18px;color:var(--faint)"><path d="M9 6l6 6-6 6"/></svg>',
    edit: '<svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16z"/></svg>'
  };

  /* =========================================================
     STORAGE (IndexedDB, with localStorage fallback + mirror)
     ========================================================= */
  var Store = (function () {
    var db = null, fallback = false, mem = null, LS = 'spendly-fallback-db';
    function open() {
      return new Promise(function (resolve) {
        var req;
        try { req = indexedDB.open('spendly', 1); } catch (e) { fallback = true; return resolve(); }
        req.onupgradeneeded = function () {
          var d = req.result;
          if (!d.objectStoreNames.contains('tx')) d.createObjectStore('tx', { keyPath: 'id' });
          if (!d.objectStoreNames.contains('kv')) d.createObjectStore('kv');
          if (!d.objectStoreNames.contains('snapshots')) d.createObjectStore('snapshots', { keyPath: 'id' });
        };
        req.onsuccess = function () { db = req.result; resolve(); };
        req.onerror = function () { fallback = true; resolve(); };
        req.onblocked = function () { fallback = true; resolve(); };
      });
    }
    function memLoad() {
      if (!mem) { try { mem = JSON.parse(localStorage.getItem(LS)); } catch (e) { mem = null; } mem = mem || { tx: {}, kv: {}, snapshots: {} }; }
      return mem;
    }
    function memSave() { try { localStorage.setItem(LS, JSON.stringify(mem)); } catch (e) { toast('Storage is full — export a backup.'); } }
    function done(t) { return new Promise(function (res, rej) { t.oncomplete = function () { res(); }; t.onerror = function () { rej(t.error); }; t.onabort = function () { rej(t.error); }; }); }
    return {
      open: open,
      get isFallback() { return fallback; },
      all: function (store) {
        if (fallback) return Promise.resolve(Object.keys(memLoad()[store]).map(function (k) { return memLoad()[store][k]; }));
        return new Promise(function (res, rej) { var r = db.transaction(store).objectStore(store).getAll(); r.onsuccess = function () { res(r.result); }; r.onerror = function () { rej(r.error); }; });
      },
      kvAll: function () {
        if (fallback) return Promise.resolve(memLoad().kv);
        return new Promise(function (res, rej) {
          var out = {}, r = db.transaction('kv').objectStore('kv').openCursor();
          r.onsuccess = function () { var c = r.result; if (c) { out[c.key] = c.value; c.continue(); } else res(out); };
          r.onerror = function () { rej(r.error); };
        });
      },
      put: function (store, val, key) {
        if (fallback) { memLoad()[store][key !== undefined ? key : val.id] = val; memSave(); return Promise.resolve(); }
        var t = db.transaction(store, 'readwrite'); if (key !== undefined) t.objectStore(store).put(val, key); else t.objectStore(store).put(val); return done(t);
      },
      putMany: function (store, vals) {
        if (fallback) { var mm = memLoad(); vals.forEach(function (v) { mm[store][v.id] = v; }); memSave(); return Promise.resolve(); }
        var t = db.transaction(store, 'readwrite'), os = t.objectStore(store); vals.forEach(function (v) { os.put(v); }); return done(t);
      },
      del: function (store, key) {
        if (fallback) { delete memLoad()[store][key]; memSave(); return Promise.resolve(); }
        var t = db.transaction(store, 'readwrite'); t.objectStore(store).delete(key); return done(t);
      },
      clear: function (store) {
        if (fallback) { memLoad()[store] = {}; memSave(); return Promise.resolve(); }
        var t = db.transaction(store, 'readwrite'); t.objectStore(store).clear(); return done(t);
      }
    };
  })();

  /* =========================================================
     STATE
     ========================================================= */
  var DEFAULT_SETTINGS = { theme: 'system', openingBalance: '', openingCash: '', trackCash: false, pin: null, autoLockSec: 60, lastExport: null, lastSnapshot: null };
  var DEFAULT_BUDGETS = { monthly: 0, weekly: 0, categories: {}, reserve: 0, warnAt: 80 };
  var S = {
    tx: [], settings: {}, categories: [], rules: [], budgets: {}, goals: [],
    ui: { route: 'dashboard', dashPeriod: 'month', q: '', type: 'all', cat: 'all', period: 'all', from: '', to: '', sort: 'date-desc', anPeriod: 'month', review: [], edit: null, sheetOpen: false }
  };
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function opts() { return { trackCash: !!S.settings.trackCash }; }
  var FEES_CAT = { id: '_fees', name: 'Bank fees', icon: '🏦', color: '#94A3B8', kind: 'expense' };
  function catById(id) {
    if (id === '_fees') return FEES_CAT;
    for (var i = 0; i < S.categories.length; i++) if (S.categories[i].id === id) return S.categories[i];
    return { id: id, name: 'Other', icon: '📦', color: '#8A94A6', kind: 'expense' };
  }
  function catName(id) { return catById(id).name; }
  function catsOfKind(kind) { return S.categories.filter(function (c) { return c.kind === kind; }); }

  var mirrorTimer = null;
  function mirrorSoon() {
    clearTimeout(mirrorTimer);
    mirrorTimer = setTimeout(function () { try { localStorage.setItem('spendly-mirror', JSON.stringify(exportData())); } catch (e) { /* too big for mirror, IndexedDB still has it */ } }, 1200);
  }
  function saveKV(key) { mirrorSoon(); return Store.put('kv', S[key], key); }
  function saveTx(t) {
    t.updatedAt = Date.now();
    var i = S.tx.findIndex(function (x) { return x.id === t.id; });
    if (i >= 0) S.tx[i] = t; else S.tx.push(t);
    mirrorSoon();
    return Store.put('tx', t);
  }
  function saveTxs(list) {
    list.forEach(function (t) { t.updatedAt = Date.now(); var i = S.tx.findIndex(function (x) { return x.id === t.id; }); if (i >= 0) S.tx[i] = t; else S.tx.push(t); });
    mirrorSoon();
    return Store.putMany('tx', list);
  }
  function removeTx(id) { S.tx = S.tx.filter(function (t) { return t.id !== id; }); mirrorSoon(); return Store.del('tx', id); }

  function exportData() {
    var st = clone(S.settings); st.pin = null;
    return { app: 'Spendly', format: 1, version: VERSION, exportedAt: new Date().toISOString(), transactions: S.tx, categories: S.categories, rules: S.rules, budgets: S.budgets, goals: S.goals, settings: st };
  }

  async function snapshot(reason) {
    if (!S.tx.length) return;
    var snap = { id: Date.now(), createdAt: new Date().toISOString(), reason: reason, count: S.tx.length, data: exportData() };
    await Store.put('snapshots', snap);
    var all = (await Store.all('snapshots')).sort(function (a, b) { return b.id - a.id; });
    for (var i = 12; i < all.length; i++) await Store.del('snapshots', all[i].id);
    S.settings.lastSnapshot = Date.now();
    await saveKV('settings');
  }

  async function load() {
    await Store.open();
    var kv = await Store.kvAll();
    S.tx = await Store.all('tx');
    S.settings = Object.assign({}, DEFAULT_SETTINGS, kv.settings || {});
    S.budgets = Object.assign({}, DEFAULT_BUDGETS, kv.budgets || {});
    S.rules = kv.rules || [];
    S.goals = kv.goals || [];
    var cats = kv.categories || [];
    // make sure all built-in categories exist (keeps user edits)
    C.DEFAULT_CATEGORIES.forEach(function (d) { if (!cats.some(function (c) { return c.id === d.id; })) cats.push(Object.assign({ builtin: true }, d)); });
    S.categories = cats;
    if (!kv.categories) await saveKV('categories');
  }

  /* =========================================================
     THEME
     ========================================================= */
  var darkMQ = window.matchMedia ? matchMedia('(prefers-color-scheme: dark)') : null;
  function applyTheme() {
    var t = S.settings.theme || 'system';
    var mode = t === 'system' ? (darkMQ && darkMQ.matches ? 'dark' : 'light') : t;
    document.documentElement.setAttribute('data-theme', mode);
    var meta = $('meta[name="theme-color"]'); if (meta) meta.setAttribute('content', mode === 'dark' ? '#0A0F14' : '#F3F5F7');
  }
  if (darkMQ && darkMQ.addEventListener) darkMQ.addEventListener('change', applyTheme);

  /* =========================================================
     TOAST / SHEET / DIALOG
     ========================================================= */
  var toastTimer;
  function toast(msg, o) {
    o = o || {};
    var el = $('#toast');
    el.innerHTML = '<span>' + esc(msg) + '</span>' + (o.action ? '<button id="toastAct">' + esc(o.action) + '</button>' : '');
    el.hidden = false;
    clearTimeout(toastTimer);
    if (o.action) $('#toastAct').onclick = function () { el.hidden = true; o.onAction(); };
    toastTimer = setTimeout(function () { el.hidden = true; }, o.ms || (o.action ? 6000 : 2600));
  }

  function openSheet(html) {
    $('#sheet').innerHTML = '<div class="grab"></div>' + html;
    if (!S.ui.sheetOpen) {
      S.ui.sheetOpen = true;
      $('#sheetWrap').hidden = false;
      document.body.style.overflow = 'hidden';
      try { history.pushState({ sheet: 1 }, ''); } catch (e) { }
    }
    $('#sheet').scrollTop = 0;
  }
  function closeSheet(fromPop) {
    if (!S.ui.sheetOpen) return;
    S.ui.sheetOpen = false;
    $('#sheetWrap').hidden = true;
    $('#sheet').innerHTML = '';
    document.body.style.overflow = '';
    if (!fromPop && history.state && history.state.sheet) { S.ui.ignorePop = true; history.back(); }
  }
  window.addEventListener('popstate', function () {
    if (S.ui.ignorePop) { S.ui.ignorePop = false; return; }
    if (S.ui.sheetOpen) closeSheet(true);
  });
  function sheetHead(title) { return '<div class="sheet-head"><h2>' + esc(title) + '</h2><button class="icon-btn" data-action="close-sheet" aria-label="Close">' + ICON.close + '</button></div>'; }

  // Small confirmation dialog on top of everything
  function dialog(o) {
    return new Promise(function (resolve) {
      var wrap = document.createElement('div');
      wrap.className = 'dlg-wrap';
      wrap.innerHTML = '<div class="dlg"><h3>' + esc(o.title) + '</h3><div class="prose">' + (o.html || '<p>' + esc(o.text || '') + '</p>') + '</div>' +
        (o.input ? '<input id="dlgInput" autocomplete="off" placeholder="Type ' + esc(o.input) + '">' : '') +
        '<div class="btns"><button class="btn" data-r="0">' + esc(o.cancel || 'Cancel') + '</button><button class="btn ' + (o.danger ? 'danger' : 'primary') + '" data-r="1"' + (o.input ? ' disabled' : '') + '>' + esc(o.ok || 'OK') + '</button></div></div>';
      document.body.appendChild(wrap);
      var okBtn = wrap.querySelector('[data-r="1"]');
      if (o.input) { var inp = wrap.querySelector('#dlgInput'); inp.addEventListener('input', function () { okBtn.disabled = inp.value.trim().toUpperCase() !== o.input; }); setTimeout(function () { inp.focus(); }, 50); }
      wrap.addEventListener('click', function (e) {
        var b = e.target.closest('[data-r]');
        if (!b) return;
        var vals = {};
        $$('input,select', wrap).forEach(function (i) {
          if (!i.name) return;
          if (i.type === 'radio') { if (i.checked) vals[i.name] = i.value; }
          else vals[i.name] = i.type === 'checkbox' ? i.checked : i.value;
        });
        wrap.remove(); resolve(b.getAttribute('data-r') === '1' ? (vals) : null);
      });
    });
  }

  /* =========================================================
     CHARTS (pure SVG, offline)
     ========================================================= */
  function barChart(points, o) {
    o = o || {};
    var W = 340, H = o.h || 130, bottom = 18, top = 14, n = points.length || 1;
    var max = Math.max.apply(null, points.map(function (p) { return p.v; }).concat([1]));
    var bw = W / n, out = '';
    points.forEach(function (p, i) {
      var h = (p.v / max) * (H - bottom - top);
      var x = i * bw + bw * 0.18, w = bw * 0.64, y = H - bottom - Math.max(h, 2);
      var col = p.v === 0 ? 'var(--line)' : (i === o.highlight ? 'var(--primary)' : (o.color || 'color-mix(in srgb, var(--primary) 55%, var(--surface))'));
      out += '<rect x="' + x.toFixed(1) + '" y="' + y.toFixed(1) + '" width="' + w.toFixed(1) + '" height="' + Math.max(h, 2).toFixed(1) + '" rx="' + Math.min(4, w / 2).toFixed(1) + '" style="fill:' + col + '"><title>' + esc(p.title || p.label) + ': ETB ' + m(p.v) + '</title></rect>';
      if (!o.labelEvery || i % o.labelEvery === 0 || i === n - 1) out += '<text x="' + (i * bw + bw / 2).toFixed(1) + '" y="' + (H - 4) + '" text-anchor="middle">' + esc(p.label) + '</text>';
      if (p.v === max && p.v > 0) out += '<text x="' + (i * bw + bw / 2).toFixed(1) + '" y="' + (y - 4).toFixed(1) + '" text-anchor="middle" style="fill:var(--muted);font-weight:700">' + m0(p.v) + '</text>';
    });
    return '<div class="chart"><svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + esc(o.aria || 'Bar chart') + '">' + out + '</svg></div>';
  }

  function pairChart(rows) {
    var W = 340, H = 150, bottom = 18, top = 16, n = rows.length || 1;
    var max = Math.max.apply(null, rows.map(function (r) { return Math.max(r.a, r.b); }).concat([1]));
    var gw = W / n, out = '';
    rows.forEach(function (r, i) {
      var bw = gw * 0.3, x0 = i * gw + gw * 0.18;
      [[r.a, 'var(--credit)', 'Received'], [r.b, 'var(--debit)', 'Spent']].forEach(function (s, j) {
        var h = Math.max(2, (s[0] / max) * (H - bottom - top));
        out += '<rect x="' + (x0 + j * (bw + 2)).toFixed(1) + '" y="' + (H - bottom - h).toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + h.toFixed(1) + '" rx="3" style="fill:' + (s[0] ? s[1] : 'var(--line)') + '"><title>' + r.label + ' ' + s[2] + ': ETB ' + m(s[0]) + '</title></rect>';
      });
      out += '<text x="' + (i * gw + gw / 2).toFixed(1) + '" y="' + (H - 4) + '" text-anchor="middle">' + esc(r.label) + '</text>';
    });
    return '<div class="chart"><svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Received versus spent by month">' + out + '</svg></div>' +
      '<div class="row small muted" style="gap:14px;margin-top:6px"><span class="row" style="gap:6px"><i class="dot" style="background:var(--credit)"></i>Received</span><span class="row" style="gap:6px"><i class="dot" style="background:var(--debit)"></i>Spent</span></div>';
  }

  function donut(segs, centerTop, centerBottom) {
    var size = 200, r = 76, c = 2 * Math.PI * r, acc = 0, total = segs.reduce(function (s, x) { return s + x.value; }, 0) || 1, out = '';
    segs.forEach(function (s) {
      var len = s.value / total * c, gap = segs.length > 1 && len > 4 ? 2 : 0;
      out += '<circle cx="100" cy="100" r="' + r + '" fill="none" stroke-width="26" style="stroke:' + s.color + '" stroke-dasharray="' + Math.max(0, len - gap).toFixed(2) + ' ' + (c - Math.max(0, len - gap)).toFixed(2) + '" stroke-dashoffset="' + (-acc).toFixed(2) + '" transform="rotate(-90 100 100)"><title>' + esc(s.label) + ': ETB ' + m(s.value) + '</title></circle>';
      acc += len;
    });
    if (!segs.length) out = '<circle cx="100" cy="100" r="' + r + '" fill="none" stroke-width="26" style="stroke:var(--line)"/>';
    return '<div class="donut-wrap"><svg viewBox="0 0 ' + size + ' ' + size + '" style="width:190px;height:190px">' + out +
      '<text x="100" y="96" text-anchor="middle" style="fill:var(--muted);font-size:12px">' + esc(centerTop) + '</text>' +
      '<text x="100" y="118" text-anchor="middle" style="fill:var(--text);font-size:19px;font-weight:750">' + esc(centerBottom) + '</text></svg></div>';
  }

  function ring(pct, label, color) {
    var r = 26, c = 2 * Math.PI * r, p = Math.max(0, Math.min(1, pct));
    return '<svg class="ring" viewBox="0 0 64 64" style="width:64px;height:64px"><circle cx="32" cy="32" r="' + r + '" fill="none" stroke-width="7" style="stroke:var(--surface-2)"/>' +
      '<circle cx="32" cy="32" r="' + r + '" fill="none" stroke-width="7" stroke-linecap="round" style="stroke:' + (color || 'var(--primary)') + '" stroke-dasharray="' + (p * c).toFixed(1) + ' ' + c.toFixed(1) + '" transform="rotate(-90 32 32)"/>' +
      '<text x="32" y="36" text-anchor="middle" style="fill:var(--text);font-size:12px;font-weight:700">' + esc(label) + '</text></svg>';
  }

  function progress(state, pct) { return '<div class="bar ' + state + '"><i style="width:' + Math.min(100, Math.max(0, pct * 100)).toFixed(1) + '%"></i></div>'; }
  function seg(action, options, current, full) {
    return '<div class="seg' + (full ? ' full' : '') + '">' + options.map(function (o) { return '<button type="button" data-action="' + action + '" data-v="' + o[0] + '" class="' + (o[0] === current ? 'on' : '') + '">' + esc(o[1]) + '</button>'; }).join('') + '</div>';
  }
  function alertBox(a) {
    var ic = a.level === 'danger' || a.level === 'warn' ? ICON.warn : a.level === 'good' ? ICON.good : ICON.info;
    return '<div class="alert ' + a.level + '">' + ic + '<p>' + esc(a.text) + (a.actionHtml || '') + '</p></div>';
  }

  /* =========================================================
     TRANSACTION ROW
     ========================================================= */
  function txRow(t, after) {
    var c = catById(t.category);
    var sub = [esc(c.name), fmtTime(t.date)];
    if (t.source === 'sms') sub.push('SMS');
    if (t.account === 'cash') sub.push('Cash');
    var b = [];
    if (+t.fee) b.push('fee ' + m(t.fee));
    if (after && after[t.id] != null) b.push((t.account === 'cash' ? 'Cash ' : 'Bal ') + m(after[t.id]));
    return '<div class="tx" data-action="edit-tx" data-id="' + t.id + '"><div class="tx-ico" style="background:' + c.color + '22">' + c.icon + '</div>' +
      '<div class="tx-main"><div class="tx-title">' + esc(t.description || c.name) + '</div><div class="tx-sub">' + sub.join(' · ') + '</div></div>' +
      '<div class="tx-amt"><div class="a num ' + t.type + '">' + (t.type === 'credit' ? '+' : '−') + m(t.amount) + '</div><div class="b num">' + b.join(' · ') + '</div></div></div>';
  }
  function sortDesc(list) { return list.slice().sort(function (a, b) { return (new Date(b.date) - new Date(a.date)) || ((b.createdAt || 0) - (a.createdAt || 0)); }); }

  /* =========================================================
     DASHBOARD
     ========================================================= */
  function renderDashboard() {
    var now = new Date(), o = opts();
    var bal = C.computeBalances(S.tx, S.settings);
    var bs = C.budgetStatus(S.tx, S.budgets, now, o);
    var safe = C.safeToSpend(bal, bs, S.budgets, now);
    var al = C.alerts(S.tx, bs, now, o, catName);
    var per = S.ui.dashPeriod;
    var tot = per === 'month' ? bs.monthTotals : C.totals(S.tx, o);
    var today = C.startOfDay(now);
    var tDay = C.totals(S.tx.filter(function (t) { return C.inRange(t, today, C.addDays(today, 1)); }), o);
    var srcLabel = { bank: 'From CBE SMS', mixed: 'SMS + manual', calculated: 'Calculated', opening: 'Starting balance' }[bal.source];
    var h = '';

    h += '<section class="hero"><div class="row between"><div class="label">Available balance</div><span class="badge onhero">' + srcLabel + '</span></div>' +
      '<div class="big num"><small>ETB</small>' + m(bal.total) + '</div>' +
      '<div class="sub">' + (S.settings.trackCash ? 'CBE ' + m(bal.bank) + ' · Cash ' + m(bal.cash) + ' · ' : '') +
      (bal.asOf ? 'Bank balance as of ' + fmtDT(bal.asOf) : (S.tx.length ? 'Based on your entries' : 'Import a CBE SMS to load your real balance')) + '</div>' +
      '<div class="row between" style="margin-top:14px"><span class="sub">' + (per === 'month' ? new Date().toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }) : 'All time') + '</span>' +
      '<div class="seg" style="background:rgba(255,255,255,.08);border-color:transparent">' +
      [['month', 'Month'], ['all', 'All time']].map(function (x) { return '<button data-action="dash-period" data-v="' + x[0] + '" class="' + (per === x[0] ? 'on' : '') + '" style="color:' + (per === x[0] ? 'var(--text)' : '#CFE7E1') + '">' + x[1] + '</button>'; }).join('') + '</div></div>' +
      '<div class="split"><div class="pill"><div class="k"><i class="dot" style="background:#5EE0A8"></i>Received</div><div class="v num">' + m(tot.income) + '</div></div>' +
      '<div class="pill"><div class="k"><i class="dot" style="background:#FF9C90"></i>Spent</div><div class="v num">' + m(tot.spent) + '</div></div></div></section>';

    if (!S.tx.length) return h + welcomeHTML();

    al.forEach(function (a) { h += alertBox(a); });
    if (S.tx.length >= 10 && (!S.settings.lastExport || Date.now() - S.settings.lastExport > 14 * 864e5)) {
      h += '<div class="alert info">' + ICON.info + '<p>' + (S.settings.lastExport ? 'Your last backup file is over 2 weeks old.' : 'You have not saved a backup file yet.') + ' <button class="link" data-action="export-json">Back up now</button></p></div>';
    }

    // safe to spend
    var mb = bs.monthly;
    h += '<div class="card"><div class="safe">' + ring(mb.limit ? 1 - Math.min(1, mb.pct) : (safe.available > 0 ? 1 : 0), mb.limit ? Math.max(0, Math.round((1 - mb.pct) * 100)) + '%' : '∞', mb.state === 'over' ? 'var(--debit)' : mb.state === 'near' ? 'var(--warn)' : 'var(--primary)') +
      '<div style="flex:1;min-width:0"><div class="muted small" style="font-weight:600">You can safely spend</div><div class="v num">ETB ' + m(safe.perDay) + ' <span class="muted small" style="font-weight:600">/ day</span></div>' +
      '<div class="small muted">ETB ' + m(safe.safe) + ' for the next ' + safe.daysLeft + ' day' + (safe.daysLeft > 1 ? 's' : '') + ' · limited by ' + safe.limitedBy + (safe.reserve ? ' (keeping ETB ' + m0(safe.reserve) + ' reserve)' : '') + '</div></div></div>' +
      (mb.limit ? '<div style="margin-top:12px">' + progress(mb.state, mb.pct) + '<div class="row between small muted" style="margin-top:6px"><span>Spent ' + m(mb.spent) + ' of ' + m(mb.limit) + '</span><span>' + (mb.left >= 0 ? m(mb.left) + ' left' : m(-mb.left) + ' over') + '</span></div></div>'
        : '<div style="margin-top:10px" class="small muted">No monthly budget yet. <a class="link" href="#budgets">Set a budget</a> for a more accurate daily limit.</div>') + '</div>';

    h += '<div class="grid2">' +
      stat('Today', tDay.spent, tDay.count + ' transaction' + (tDay.count === 1 ? '' : 's')) +
      stat('This week', bs.weekTotals.spent, bs.weekly.limit ? m0(bs.weekly.left) + ' left of ' + m0(bs.weekly.limit) : 'since Monday') +
      stat('This month', bs.monthTotals.spent, 'incl. fees') +
      stat('Bank fees', tot.fees, per === 'month' ? 'this month' : 'all time') + '</div>';

    // chart
    var series = C.dailySeries(S.tx, 14, now, o);
    h += '<div class="card" style="margin-top:14px"><div class="row between"><h3 style="margin:0">Last 14 days</h3><span class="small muted">ETB spent per day</span></div><div style="margin-top:8px">' +
      barChart(series.map(function (p, i) { return { v: p.amount, label: String(p.day.getDate()), title: fmtDate(p.day) }; }), { highlight: 13, aria: 'Spending over the last 14 days' }) + '</div></div>';

    // top category this month
    var an = C.analyze(S.tx, { from: C.startOfMonth(now), to: C.addMonths(C.startOfMonth(now), 1), now: now, trackCash: o.trackCash });
    if (an.topCategory) {
      var tc = catById(an.topCategory.id);
      h += '<div class="card row" style="gap:14px"><div class="tx-ico" style="background:' + tc.color + '22;width:48px;height:48px;font-size:22px">' + tc.icon + '</div><div style="flex:1"><div class="small muted" style="font-weight:600">Most expensive category this month</div><div style="font-weight:700">' + esc(tc.name) + '</div></div><div class="num" style="font-weight:750">' + m(an.topCategory.amount) + '</div></div>';
    }

    // recent
    var after = bal.after;
    h += '<div class="section-title"><span>Recent transactions</span><a href="#transactions">See all</a></div><div class="list-card">' + sortDesc(S.tx).slice(0, 6).map(function (t) { return txRow(t, after); }).join('') + '</div>';
    return h;
  }
  function stat(k, v, s) { return '<div class="stat"><div class="k">' + esc(k) + '</div><div class="v num">' + m(v) + '</div><div class="s">' + esc(s) + '</div></div>'; }
  function welcomeHTML() {
    return '<div class="card empty"><div class="big-ico">👋</div><h3>Welcome to Spendly</h3><p class="muted">Copy a CBE SMS from your Messages app and import it here. Spendly reads the amount, fee, balance and date for you. Everything stays on this phone.</p>' +
      '<div style="display:grid;gap:10px;margin-top:14px"><button class="btn primary block" data-action="open-import">' + ICON.sms + 'Import CBE SMS</button>' +
      '<button class="btn block" data-action="add-tx">' + ICON.plus + 'Add a transaction manually</button>' +
      '<button class="btn ghost block" data-action="set-opening">Set my starting balance</button></div></div>' +
      '<div class="card prose small"><h4 style="margin-top:0">Tip: fastest way to import</h4><p>Install Spendly to your home screen (Settings → Install guide). Then in Messages, long-press a CBE message → <b>Share</b> → <b>Spendly</b>.</p></div>';
  }

  /* =========================================================
     TRANSACTIONS
     ========================================================= */
  function periodRange(p, from, to) {
    var now = new Date(), som = C.startOfMonth(now), today = C.startOfDay(now);
    switch (p) {
      case 'today': return [today, C.addDays(today, 1)];
      case 'week': return [C.startOfWeek(now), C.addDays(C.startOfWeek(now), 7)];
      case 'month': return [som, C.addMonths(som, 1)];
      case 'lastmonth': return [C.addMonths(som, -1), som];
      case '30': return [C.addDays(today, -29), C.addDays(today, 1)];
      case 'custom': return [from ? new Date(from + 'T00:00') : null, to ? C.addDays(new Date(to + 'T00:00'), 1) : null];
      default: return [null, null];
    }
  }
  function filteredTx() {
    var u = S.ui, q = u.q.trim().toLowerCase(), r = periodRange(u.period, u.from, u.to);
    var list = S.tx.filter(function (t) {
      if (u.type !== 'all' && t.type !== u.type) return false;
      if (u.cat !== 'all' && t.category !== u.cat) return false;
      if (!C.inRange(t, r[0], r[1])) return false;
      if (q) {
        var hay = [t.description, t.party, t.notes, t.ref, catName(t.category), String(t.amount), m(t.amount), t.raw].join(' ').toLowerCase();
        if (hay.indexOf(q) < 0) return false;
      }
      return true;
    });
    var s = u.sort;
    list.sort(function (a, b) {
      if (s === 'amount-desc') return b.amount - a.amount;
      if (s === 'amount-asc') return a.amount - b.amount;
      if (s === 'date-asc') return new Date(a.date) - new Date(b.date);
      return (new Date(b.date) - new Date(a.date)) || ((b.createdAt || 0) - (a.createdAt || 0));
    });
    return list;
  }
  function renderTransactions() {
    var u = S.ui;
    var catOpts = '<option value="all">All categories</option>' + S.categories.map(function (c) { return '<option value="' + c.id + '"' + (u.cat === c.id ? ' selected' : '') + '>' + c.icon + ' ' + esc(c.name) + '</option>'; }).join('');
    var perOpts = [['all', 'All time'], ['today', 'Today'], ['week', 'This week'], ['month', 'This month'], ['lastmonth', 'Last month'], ['30', 'Last 30 days'], ['custom', 'Custom dates…']]
      .map(function (p) { return '<option value="' + p[0] + '"' + (u.period === p[0] ? ' selected' : '') + '>' + p[1] + '</option>'; }).join('');
    var sortOpts = [['date-desc', 'Newest first'], ['date-asc', 'Oldest first'], ['amount-desc', 'Largest amount'], ['amount-asc', 'Smallest amount']]
      .map(function (p) { return '<option value="' + p[0] + '"' + (u.sort === p[0] ? ' selected' : '') + '>' + p[1] + '</option>'; }).join('');
    return '<div class="filters"><div class="search">' + ICON.search + '<input type="search" id="txSearch" data-input="tx-search" placeholder="Search description, name, amount, ref…" value="' + esc(u.q) + '"></div>' +
      '<div class="chips">' + [['all', 'All'], ['debit', 'Money out'], ['credit', 'Money in']].map(function (c) { return '<button class="chip' + (u.type === c[0] ? ' on' : '') + '" data-action="tx-type" data-v="' + c[0] + '">' + c[1] + '</button>'; }).join('') + '</div>' +
      '<div class="grid3" style="grid-template-columns:1.2fr 1fr 1fr"><select data-change="tx-cat" aria-label="Category">' + catOpts + '</select><select data-change="tx-period" aria-label="Period">' + perOpts + '</select><select data-change="tx-sort" aria-label="Sort">' + sortOpts + '</select></div>' +
      (u.period === 'custom' ? '<div class="grid2"><label class="f" style="margin:0"><span>From</span><input type="date" data-change="tx-from" value="' + esc(u.from) + '"></label><label class="f" style="margin:0"><span>To</span><input type="date" data-change="tx-to" value="' + esc(u.to) + '"></label></div>' : '') +
      '</div><div id="txList">' + txListHTML() + '</div>';
  }
  function txListHTML() {
    var list = filteredTx(), o = opts();
    if (!S.tx.length) return welcomeHTML();
    var t = C.totals(list, o);
    var h = '<div class="row between small muted" style="margin:12px 4px 0"><span>' + list.length + ' transaction' + (list.length === 1 ? '' : 's') + '</span><span class="num"><span class="credit">+' + m(t.income) + '</span> · <span class="debit">−' + m(t.spent) + '</span></span></div>';
    if (!list.length) return h + '<div class="card empty" style="margin-top:12px"><div class="big-ico">🔍</div><h3>No matches</h3><p class="muted">Try a different search or filter.</p></div>';
    var after = C.computeBalances(S.tx, S.settings).after;
    if (S.ui.sort.indexOf('date') === 0) {
      var groups = [], cur = null;
      list.forEach(function (x) { var k = C.dayKey(x.date); if (!cur || cur.k !== k) { cur = { k: k, items: [] }; groups.push(cur); } cur.items.push(x); });
      groups.forEach(function (g) {
        var sp = g.items.reduce(function (s, x) { return s + C.spentOf(x, o); }, 0);
        h += '<div class="day-head"><span>' + dayLabel(g.k) + '</span><span class="num">' + (sp ? '−' + m(sp) : '') + '</span></div><div class="list-card">' + g.items.map(function (x) { return txRow(x, after); }).join('') + '</div>';
      });
    } else {
      h += '<div class="list-card" style="margin-top:10px">' + list.map(function (x) { return txRow(x, after); }).join('') + '</div>';
    }
    return h;
  }

  /* =========================================================
     TRANSACTION EDITOR
     ========================================================= */
  function openEditor(t) {
    var isNew = !t;
    t = t ? clone(t) : { id: uid(), type: 'debit', amount: null, fee: 0, balance: null, date: new Date().toISOString(), description: '', category: 'food', purpose: 'personal', account: 'bank', notes: '', party: '', ref: '', source: 'manual', createdAt: Date.now() };
    t.isNew = isNew;
    t.origCategory = t.category;
    S.ui.edit = t;
    renderEditor();
  }
  function catGridHTML() {
    var e = S.ui.edit, kind = e.type === 'credit' ? 'income' : 'expense';
    return '<div class="cat-grid">' + catsOfKind(kind).map(function (c) { return '<button type="button" class="cat-opt' + (e.category === c.id ? ' on' : '') + '" data-action="pick-cat" data-id="' + c.id + '"><span>' + c.icon + '</span><span>' + esc(c.name) + '</span></button>'; }).join('') + '</div>';
  }
  function renderEditor() {
    var e = S.ui.edit;
    var h = sheetHead(e.isNew ? 'Add transaction' : 'Edit transaction') + '<form id="txForm" autocomplete="off">' +
      '<div id="edType">' + seg('edit-type', [['debit', 'Money out'], ['credit', 'Money in']], e.type, true) + '</div>' +
      '<label class="f" style="margin-top:12px"><span>Amount (ETB)</span><input class="amount-input num" name="amount" inputmode="decimal" placeholder="0.00" value="' + (e.amount != null ? e.amount : '') + '"></label>' +
      '<label class="f"><span>Description</span><input name="description" maxlength="80" placeholder="e.g. Lunch at campus cafe" value="' + esc(e.description) + '"></label>' +
      '<div class="f"><span class="lbl">Category</span><div id="catGrid">' + catGridHTML() + '</div></div>' +
      '<div class="grid2"><label class="f"><span>Date & time</span><input type="datetime-local" name="date" value="' + toLocalInput(e.date) + '"></label>' +
      '<label class="f"><span>Bank fee (ETB)</span><input name="fee" inputmode="decimal" placeholder="0.00" value="' + (+e.fee ? e.fee : '') + '"></label></div>' +
      '<div class="f"><span class="lbl">Purpose</span><div id="edPurpose">' + seg('edit-purpose', [['personal', 'Personal'], ['education', 'Educational'], ['other', 'Other']], e.purpose || 'personal', true) + '</div></div>' +
      '<div class="f"><span class="lbl">Account</span><div id="edAccount">' + seg('edit-account', [['bank', 'CBE account'], ['cash', 'Cash']], e.account || 'bank', true) + '</div></div>' +
      '<details' + (e.source === 'sms' ? ' open' : '') + '><summary>More details</summary><div style="margin-top:10px">' +
      '<label class="f"><span>Balance after this transaction (ETB, optional)</span><input name="balance" inputmode="decimal" placeholder="Leave empty to calculate" value="' + (C.isNum(e.balance) ? e.balance : '') + '"></label>' +
      '<div class="grid2"><label class="f"><span>' + (e.type === 'credit' ? 'Sender' : 'Recipient') + '</span><input name="party" value="' + esc(e.party) + '"></label><label class="f"><span>Reference no.</span><input name="ref" value="' + esc(e.ref) + '"></label></div>' +
      '<label class="f"><span>Notes</span><textarea name="notes" rows="2" style="min-height:70px">' + esc(e.notes) + '</textarea></label>' +
      (e.raw ? '<div class="small muted" style="font-weight:600">Original SMS</div><div class="review"><div class="raw" style="margin:0">' + esc(e.raw) + '</div></div>' : '') +
      '</div></details>' +
      '<div class="btns" style="margin-top:14px">' + (e.isNew ? '' : '<button type="button" class="btn danger" data-action="delete-tx">Delete</button>') + '<button type="submit" class="btn primary">Save</button></div></form>';
    openSheet(h);
    if (e.isNew) setTimeout(function () { var a = $('#txForm [name=amount]'); if (a) a.focus(); }, 250);
  }
  function readEditorForm() {
    var f = $('#txForm'), e = S.ui.edit;
    e.amount = parseMoney(f.amount.value);
    e.fee = parseMoney(f.fee.value) || 0;
    e.balance = parseMoney(f.balance.value);
    e.description = f.description.value.trim();
    // keep full precision (seconds) unless the user actually changed the date
    if (f.date.value !== toLocalInput(e.date)) e.date = fromLocalInput(f.date.value);
    e.party = f.party.value.trim();
    e.ref = f.ref.value.trim();
    e.notes = f.notes.value.trim();
  }
  async function saveEditor() {
    readEditorForm();
    var e = S.ui.edit;
    if (!(e.amount > 0)) { toast('Please enter an amount greater than 0'); return; }
    var t = clone(e); var isNew = t.isNew, orig = t.origCategory;
    delete t.isNew; delete t.origCategory;
    if (!t.description) t.description = catName(t.category);
    await saveTx(t);
    closeSheet();
    render();
    if (!isNew && t.source === 'sms' && t.party && orig !== t.category && !S.rules.some(function (r) { return r.keyword.toLowerCase() === t.party.toLowerCase(); })) {
      toast('Always put “' + t.party + '” in ' + catName(t.category) + '?', { action: 'Yes', onAction: async function () { S.rules.unshift({ id: uid(), keyword: t.party, category: t.category }); await saveKV('rules'); toast('Rule saved'); } });
    } else toast(isNew ? 'Transaction added' : 'Saved');
  }

  /* =========================================================
     SMS IMPORT
     ========================================================= */
  var SAMPLE = 'Dear Customer, your account has been debited with ETB 45.00. Your transaction fee is ETB 0.00. Your current balance is ETB 625.37.';
  function openImport(prefill, auto) {
    S.ui.review = [];
    var h = sheetHead('Import CBE SMS') +
      '<div class="card prose small" style="margin-bottom:12px"><ol style="margin:0"><li>Open <b>Messages</b> and long-press a CBE message.</li><li>Tap <b>Copy</b> (or select several and copy them all).</li><li>Come back here and tap <b>Paste</b>, then <b>Read messages</b>.</li></ol><p style="margin:6px 0 0" class="muted">Installed app? Use <b>Share → Spendly</b> from Messages to skip copying.</p></div>' +
      '<textarea id="smsInput" placeholder="Paste one or more CBE SMS messages here…">' + esc(prefill || '') + '</textarea>' +
      '<div class="btns"><button class="btn" data-action="paste-clip">Paste</button><button class="btn primary" data-action="analyze-sms">Read messages</button></div>' +
      '<div class="row between" style="margin:10px 2px 0"><button class="link" data-action="sample-sms">Try the sample SMS</button><button class="link" data-action="clear-sms" style="color:var(--muted)">Clear</button></div>' +
      '<div id="reviewArea" style="margin-top:14px"></div>';
    openSheet(h);
    if (prefill && auto) analyzeSms();
  }
  function analyzeSms() {
    var text = $('#smsInput').value;
    var chunks = C.splitMessages(text);
    if (!chunks.length) { toast('Paste at least one SMS first'); return; }
    var now = new Date(), accepted = [];
    S.ui.review = chunks.map(function (chunk) {
      var p = C.parseSms(chunk, { now: now });
      p.category = C.categorize(p, S.rules, S.categories);
      p.purpose = p.category === 'education' ? 'education' : 'personal';
      var dup = C.findDuplicate(p, S.tx.concat(accepted));
      var r = { p: p, dup: dup, include: p.recognized && !dup, check: C.balanceCheck(p, S.tx) };
      if (r.include) accepted.push(p);
      return r;
    });
    renderReview();
  }
  function renderReview() {
    var area = $('#reviewArea'); if (!area) return;
    var rv = S.ui.review, n = rv.filter(function (r) { return r.include; }).length;
    var h = '<div class="row between" style="margin-bottom:10px"><b>' + rv.length + ' message' + (rv.length > 1 ? 's' : '') + ' found</b><span class="small muted">Check, fix if needed, then save</span></div>';
    rv.forEach(function (r, i) {
      var p = r.p;
      var badge = r.dup ? '<span class="badge warn">Duplicate</span>' : !p.recognized ? '<span class="badge danger">Not recognized</span>' : p.warnings.length > 1 ? '<span class="badge warn">Check</span>' : '<span class="badge good">Ready</span>';
      var kind = p.type === 'credit' ? 'income' : 'expense';
      h += '<div class="review' + (r.include ? '' : ' skip') + '"><div class="head"><label class="check"><input type="checkbox" data-change="rv-include" data-i="' + i + '"' + (r.include ? ' checked' : '') + '>Save this</label>' + badge + '</div>' +
        (r.dup ? '<div class="alert warn" style="margin-bottom:8px">' + ICON.warn + '<p>' + esc(r.dup.reason) + '. Already saved: ' + esc(r.dup.tx.description || '') + ' (' + m(r.dup.tx.amount) + '). Tick “Save this” only if it is really a new transaction.</p></div>' : '') +
        (!p.recognized ? '<div class="alert danger" style="margin-bottom:8px">' + ICON.warn + '<p>' + esc(p.warnings.join('. ')) + '. Fill in the details below if this is a real transaction.</p></div>' : '') +
        '<div class="grid2"><label class="f"><span>Type</span><select data-change="rv-field" data-f="type" data-i="' + i + '"><option value="debit"' + (p.type !== 'credit' ? ' selected' : '') + '>Money out</option><option value="credit"' + (p.type === 'credit' ? ' selected' : '') + '>Money in</option></select></label>' +
        '<label class="f"><span>Amount</span><input inputmode="decimal" data-change="rv-field" data-f="amount" data-i="' + i + '" value="' + (p.amount != null ? p.amount : '') + '"></label>' +
        '<label class="f"><span>Fee</span><input inputmode="decimal" data-change="rv-field" data-f="fee" data-i="' + i + '" value="' + (p.fee || 0) + '"></label>' +
        '<label class="f"><span>Balance after</span><input inputmode="decimal" data-change="rv-field" data-f="balance" data-i="' + i + '" value="' + (p.balance != null ? p.balance : '') + '"></label></div>' +
        '<label class="f"><span>Date & time' + (p.dateEstimated ? ' <span class="badge warn">not in SMS — check</span>' : '') + '</span><input type="datetime-local" data-change="rv-field" data-f="date" data-i="' + i + '" value="' + toLocalInput(p.date) + '"></label>' +
        '<label class="f"><span>Description</span><input data-change="rv-field" data-f="description" data-i="' + i + '" value="' + esc(p.description === 'Unrecognized message' ? '' : p.description) + '"></label>' +
        '<label class="f"><span>Category</span><select data-change="rv-field" data-f="category" data-i="' + i + '">' + catsOfKind(kind).map(function (c) { return '<option value="' + c.id + '"' + (p.category === c.id ? ' selected' : '') + '>' + c.icon + ' ' + esc(c.name) + '</option>'; }).join('') + '</select></label>' +
        '<div class="small muted">' + [p.ref ? 'Ref ' + esc(p.ref) : '', p.party ? esc(p.party) : '', p.account ? 'A/C ' + esc(p.account) : ''].filter(Boolean).join(' · ') + '</div>' +
        (r.check ? '<div class="small" style="margin-top:4px;color:' + (r.check.ok ? 'var(--credit)' : 'var(--warn)') + '">' + (r.check.ok ? '✓ Balance matches your previous transaction' : '⚠ Balance differs by ETB ' + m(Math.abs(r.check.diff)) + ' from what we expected — you may have a missing SMS') + '</div>' : '') +
        '<details style="margin-top:8px"><summary>Original message</summary><div class="raw">' + esc(p.raw) + '</div></details></div>';
    });
    h += '<button class="btn primary block" data-action="save-import"' + (n ? '' : ' disabled') + '>Save ' + n + ' transaction' + (n === 1 ? '' : 's') + '</button>';
    area.innerHTML = h;
  }
  async function saveImport() {
    var now = Date.now(), list = [], bad = 0;
    S.ui.review.forEach(function (r, i) {
      if (!r.include) return;
      var p = r.p;
      if (!(p.amount > 0) || !p.type) { bad++; return; }
      list.push({
        id: uid() + i, type: p.type, amount: C.r2(p.amount), fee: C.r2(p.fee || 0), balance: C.isNum(p.balance) ? C.r2(p.balance) : null,
        date: p.date, description: p.description && p.description !== 'Unrecognized message' ? p.description : catName(p.category),
        category: p.category, purpose: p.purpose || 'personal', account: 'bank', party: p.party || '', ref: p.ref || '', notes: '',
        source: 'sms', raw: p.raw, hash: p.hash, createdAt: now + i
      });
    });
    if (bad) { toast(bad + ' message(s) need an amount and type before saving'); return; }
    if (!list.length) return;
    await saveTxs(list);
    closeSheet();
    location.hash = '#dashboard';
    render();
    requestPersist();
    toast('Imported ' + list.length + ' transaction' + (list.length > 1 ? 's' : ''));
  }

  /* =========================================================
     ANALYTICS
     ========================================================= */
  function renderAnalytics() {
    var now = new Date(), o = opts(), som = C.startOfMonth(now), p = S.ui.anPeriod;
    var range = { month: [som, C.addMonths(som, 1)], '3m': [C.addMonths(som, -2), C.addMonths(som, 1)], year: [new Date(now.getFullYear(), 0, 1), new Date(now.getFullYear() + 1, 0, 1)], all: [null, null] }[p];
    var an = C.analyze(S.tx, { from: range[0], to: range[1], now: now, trackCash: o.trackCash });
    var t = an.totals;
    var h = '<div style="margin:6px 0 14px">' + seg('an-period', [['month', 'Month'], ['3m', '3 months'], ['year', 'Year'], ['all', 'All']], p, true) + '</div>';
    if (!S.tx.length) return h + welcomeHTML();

    var mx = Math.max(t.income, t.spent, 1);
    h += '<div class="card"><h3>Income vs expenses</h3><div class="ivse">' +
      '<div><div class="lab"><span>Received</span><b class="num credit">' + m(t.income) + '</b></div><div class="bar"><i style="width:' + (t.income / mx * 100) + '%;background:var(--credit)"></i></div></div>' +
      '<div><div class="lab"><span>Spent (incl. ETB ' + m(t.fees) + ' fees)</span><b class="num debit">' + m(t.spent) + '</b></div><div class="bar"><i style="width:' + (t.spent / mx * 100) + '%;background:var(--debit)"></i></div></div>' +
      '</div><div class="kv" style="margin-top:8px"><span>Net ' + (t.net >= 0 ? 'saved' : 'overspent') + '</span><b class="num ' + (t.net >= 0 ? 'credit' : 'debit') + '">' + (t.net >= 0 ? '+' : '−') + m(Math.abs(t.net)) + '</b></div></div>';

    // where money goes
    var cats = an.byCategory, tops = cats.slice(0, 7), rest = cats.slice(7).reduce(function (s, c) { return s + c.amount; }, 0);
    var segs = tops.map(function (c) { var k = catById(c.id); return { value: c.amount, color: k.color, label: k.name, id: c.id }; });
    if (rest > 0) segs.push({ value: rest, color: '#B8C2CC', label: 'Everything else', id: '' });
    h += '<div class="card"><h3>Where your money goes</h3>' + donut(segs, 'Spent', m0(t.spent)) + '<div class="legend">' +
      (segs.length ? segs.map(function (s) { return '<div class="li"><i class="sw" style="background:' + s.color + '"></i><span class="nm">' + esc(s.label) + '</span><b class="num">' + m(s.value) + '</b><span class="pc">' + Math.round(s.value / (t.spent || 1) * 100) + '%</span></div>'; }).join('') : '<p class="muted small">No spending in this period.</p>') + '</div></div>';

    // averages
    h += '<div class="grid2">' + stat('Avg per day', an.avgDaily, 'over ' + an.days + ' day' + (an.days > 1 ? 's' : '')) + stat('Avg per week', an.avgWeekly, 'estimated') +
      stat('Avg per month', an.avgMonthly, 'estimated') +
      '<div class="stat"><div class="k">Highest day</div><div class="v num">' + (an.highestDay ? m(an.highestDay.amount) : '—') + '</div><div class="s">' + (an.highestDay ? dayLabel(an.highestDay.day) : 'no spending') + '</div></div></div>';
    if (an.topCategory) {
      var tc = catById(an.topCategory.id);
      h += '<div class="card row" style="gap:12px;margin-top:14px"><div class="tx-ico" style="background:' + tc.color + '22">' + tc.icon + '</div><div style="flex:1"><div class="small muted" style="font-weight:600">Highest spending category</div><b>' + esc(tc.name) + '</b></div><b class="num">' + m(an.topCategory.amount) + '</b></div>';
    }

    // month to month
    var ms = C.monthlySeries(S.tx, 6, now, o);
    h += '<div class="card" style="margin-top:' + (an.topCategory ? 0 : 14) + 'px"><h3>Month by month</h3>' + pairChart(ms.map(function (x) { return { label: x.from.toLocaleDateString('en-GB', { month: 'short' }), a: x.income, b: x.spent }; })) + '</div>';
    var cur = ms[5], prev = ms[4];
    var thisA = C.analyze(S.tx, { from: som, to: C.addMonths(som, 1), now: now, trackCash: o.trackCash });
    var lastA = C.analyze(S.tx, { from: C.addMonths(som, -1), to: som, now: now, trackCash: o.trackCash });
    var lastMap = {}; lastA.byCategory.forEach(function (c) { lastMap[c.id] = c.amount; });
    var thisMap = {}; thisA.byCategory.forEach(function (c) { thisMap[c.id] = c.amount; });
    var ids = Object.keys(Object.assign({}, lastMap, thisMap));
    var changes = ids.map(function (id) { return { id: id, now: thisMap[id] || 0, before: lastMap[id] || 0, d: (thisMap[id] || 0) - (lastMap[id] || 0) }; })
      .sort(function (a, b) { return Math.abs(b.d) - Math.abs(a.d); }).slice(0, 6);
    h += '<div class="card"><h3>This month vs last month</h3><div class="kv"><span>Total spent</span><b class="num">' + m(cur.spent) + ' <span class="small ' + (cur.spent > prev.spent ? 'debit' : 'credit') + '">' + pctChange(cur.spent, prev.spent) + '</span></b></div>' +
      changes.map(function (c) { var k = catById(c.id); return '<div class="kv"><span>' + k.icon + ' ' + esc(k.name) + '</span><span class="num"><span class="muted small">' + m0(c.before) + ' → </span><b>' + m0(c.now) + '</b> <span class="small ' + (c.d > 0 ? 'debit' : 'credit') + '">' + (c.d > 0 ? '▲' : '▼') + m0(Math.abs(c.d)) + '</span></span></div>'; }).join('') +
      (changes.length ? '' : '<p class="muted small">Not enough data yet.</p>') + '<p class="small muted" style="margin:8px 0 0">This month is still in progress (day ' + now.getDate() + ').</p></div>';

    // weekday
    var wd = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
    var maxI = an.weekday.indexOf(Math.max.apply(null, an.weekday));
    h += '<div class="card"><h3>Spending by day of week</h3>' + barChart(an.weekday.map(function (v, i) { return { v: v, label: wd[i] }; }), { h: 120, highlight: maxI, aria: 'Spending by weekday' }) + '</div>';

    // insights
    var bal = C.computeBalances(S.tx, S.settings), bs = C.budgetStatus(S.tx, S.budgets, now, o);
    var recs = C.recommendations(S.tx, { now: now, opts: o, budgets: S.budgets, catName: catName, safe: C.safeToSpend(bal, bs, S.budgets, now) });
    h += '<div class="section-title"><span>Insights & recommendations</span></div>' + recs.map(alertBox).join('');
    return h;
  }
  function pctChange(a, b) { if (!b) return a ? 'new' : ''; var p = Math.round((a - b) / b * 100); return (p > 0 ? '▲' : p < 0 ? '▼' : '') + Math.abs(p) + '%'; }

  /* =========================================================
     BUDGETS
     ========================================================= */
  function renderBudgets() {
    var now = new Date(), o = opts(), b = S.budgets, bs = C.budgetStatus(S.tx, b, now, o);
    var bal = C.computeBalances(S.tx, S.settings), safe = C.safeToSpend(bal, bs, b, now);
    function block(title, s, sub) {
      return '<div class="budget-line"><div class="row between"><b>' + title + '</b><span class="num small">' + (s.limit ? m(s.spent) + ' / ' + m(s.limit) : '<span class="muted">Not set</span>') + '</span></div>' +
        (s.limit ? progress(s.state, s.pct) + '<div class="row between small muted" style="margin-top:6px"><span>' + sub + '</span><span class="' + (s.state === 'over' ? 'debit' : '') + '">' + (s.left >= 0 ? m(s.left) + ' left' : m(-s.left) + ' over') + '</span></div>' : '') + '</div>';
    }
    var h = '<div class="card"><div class="row between"><h3 style="margin:0">Spending limits</h3><button class="link" data-action="edit-budgets">' + (b.monthly || b.weekly ? 'Edit' : 'Set up') + '</button></div>' +
      block('This month', bs.monthly, Math.round(bs.monthly.pct * 100) + '% used · ' + safe.daysLeft + ' days left') +
      block('This week', bs.weekly, Math.round(bs.weekly.pct * 100) + '% used · resets Monday') +
      '<p class="small muted" style="margin:10px 0 0">You will see a warning at ' + (b.warnAt || 80) + '% and when you go over.</p></div>';

    h += '<div class="card"><div class="row between"><h3 style="margin:0">Category budgets (monthly)</h3><button class="link" data-action="add-cat-budget">+ Add</button></div>';
    if (!bs.categories.length) h += '<p class="small muted" style="margin:10px 0 0">Set a limit for categories like Food or Transportation to keep them under control.</p>';
    bs.categories.forEach(function (c) {
      var k = catById(c.id);
      h += '<div class="budget-line" data-action="edit-cat-budget" data-id="' + c.id + '" style="cursor:pointer"><div class="row between"><span>' + k.icon + ' <b>' + esc(k.name) + '</b></span><span class="num small">' + m(c.spent) + ' / ' + m(c.limit) + '</span></div>' + progress(c.state, c.pct) + '</div>';
    });
    h += '</div>';

    h += '<div class="card"><div class="row between"><h3 style="margin:0">Savings</h3><button class="link" data-action="edit-goal">+ Goal</button></div>' +
      '<div class="budget-line" data-action="edit-budgets" style="cursor:pointer"><div class="row between"><span><b>Untouchable reserve</b><div class="small muted">Money kept aside and never counted as “safe to spend”</div></span><b class="num">' + m(b.reserve || 0) + '</b></div></div>';
    S.goals.forEach(function (g) {
      var pct = g.target ? g.saved / g.target : 0, note = '';
      if (g.deadline && g.saved < g.target) {
        var weeks = Math.max(1, Math.ceil((new Date(g.deadline + 'T23:59') - now) / (7 * 864e5)));
        note = 'Save ETB ' + m((g.target - g.saved) / weeks) + ' per week to reach it by ' + fmtDate(g.deadline + 'T12:00', true);
      } else if (g.saved >= g.target) note = 'Goal reached 🎉';
      h += '<div class="budget-line" data-action="edit-goal" data-id="' + g.id + '" style="cursor:pointer"><div class="row between"><b>' + esc(g.name) + '</b><span class="num small">' + m(g.saved) + ' / ' + m(g.target) + '</span></div>' + progress(pct >= 1 ? 'ok' : 'ok', pct) + '<div class="small muted" style="margin-top:6px">' + esc(note) + '</div></div>';
    });
    if (!S.goals.length) h += '<p class="small muted" style="margin:10px 0 0">Add a goal (e.g. a new laptop) and track your progress towards it.</p>';
    h += '</div>';
    var al = C.alerts(S.tx, bs, now, o, catName);
    if (al.length) h += '<div class="section-title"><span>Alerts</span></div>' + al.map(alertBox).join('');
    return h;
  }
  function openBudgetSheet() {
    var b = S.budgets;
    openSheet(sheetHead('Spending limits') + '<form id="budgetForm">' +
      '<label class="f"><span>Monthly spending limit (ETB)</span><input name="monthly" inputmode="decimal" placeholder="e.g. 3000" value="' + (b.monthly || '') + '"></label>' +
      '<label class="f"><span>Weekly spending limit (ETB)</span><input name="weekly" inputmode="decimal" placeholder="e.g. 700" value="' + (b.weekly || '') + '"></label>' +
      '<label class="f"><span>Untouchable reserve (ETB)</span><input name="reserve" inputmode="decimal" placeholder="e.g. 500" value="' + (b.reserve || '') + '"></label>' +
      '<label class="f"><span>Warn me when I reach (%)</span><input name="warnAt" inputmode="numeric" value="' + (b.warnAt || 80) + '"></label>' +
      '<p class="small muted">Leave a field empty to turn it off. Limits include bank fees.</p><button class="btn primary block" type="submit">Save limits</button></form>');
  }
  function openCatBudget(id) {
    var used = Object.keys(S.budgets.categories || {});
    var choices = catsOfKind('expense').filter(function (c) { return c.id === id || used.indexOf(c.id) < 0 || !(+S.budgets.categories[c.id] > 0); });
    openSheet(sheetHead(id ? 'Edit category budget' : 'Add category budget') + '<form id="catBudgetForm" data-id="' + (id || '') + '">' +
      '<label class="f"><span>Category</span><select name="cat"' + (id ? ' disabled' : '') + '>' + choices.map(function (c) { return '<option value="' + c.id + '"' + (c.id === id ? ' selected' : '') + '>' + c.icon + ' ' + esc(c.name) + '</option>'; }).join('') + '</select></label>' +
      '<label class="f"><span>Monthly limit (ETB)</span><input name="limit" inputmode="decimal" value="' + (id ? S.budgets.categories[id] : '') + '"></label>' +
      '<div class="btns">' + (id ? '<button type="button" class="btn danger" data-action="remove-cat-budget" data-id="' + id + '">Remove</button>' : '') + '<button class="btn primary" type="submit">Save</button></div></form>');
  }
  function openGoal(id) {
    var g = S.goals.find(function (x) { return x.id === id; }) || { id: '', name: '', target: '', saved: 0, deadline: '' };
    openSheet(sheetHead(id ? 'Savings goal' : 'New savings goal') + '<form id="goalForm" data-id="' + (id || '') + '">' +
      '<label class="f"><span>Goal name</span><input name="name" maxlength="40" placeholder="e.g. New laptop" value="' + esc(g.name) + '"></label>' +
      '<div class="grid2"><label class="f"><span>Target (ETB)</span><input name="target" inputmode="decimal" value="' + (g.target || '') + '"></label><label class="f"><span>Saved so far (ETB)</span><input name="saved" inputmode="decimal" value="' + (g.saved || 0) + '"></label></div>' +
      (id ? '<label class="f"><span>Add to saved amount (ETB)</span><input name="add" inputmode="decimal" placeholder="e.g. 200"></label>' : '') +
      '<label class="f"><span>Target date (optional)</span><input type="date" name="deadline" value="' + esc(g.deadline || '') + '"></label>' +
      '<div class="btns">' + (id ? '<button type="button" class="btn danger" data-action="delete-goal" data-id="' + id + '">Delete</button>' : '') + '<button class="btn primary" type="submit">Save goal</button></div></form>');
  }

  /* =========================================================
     SETTINGS
     ========================================================= */
  function renderSettings() {
    var s = S.settings;
    var h = '<div class="card"><h3>Appearance</h3>' + seg('theme', [['system', 'Auto'], ['light', 'Light'], ['dark', 'Dark']], s.theme, true) + '</div>';
    h += '<div class="card"><h3>Security</h3>' +
      '<button class="set-item" data-action="pin"><div><div class="t">App PIN</div><div class="d">' + (s.pin ? 'On — Spendly asks for your PIN when opened' : 'Off — anyone with your unlocked phone can open Spendly') + '</div></div>' + ICON.chevron + '</button>' +
      (s.pin ? '<div class="set-item"><div><div class="t">Lock again after</div><div class="d">When you leave the app</div></div><select data-change="autolock" style="width:auto">' + [[0, 'Immediately'], [60, '1 minute'], [300, '5 minutes'], [900, '15 minutes']].map(function (o) { return '<option value="' + o[0] + '"' + (+s.autoLockSec === o[0] ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select></div>' : '') +
      '<button class="set-item" data-action="help" data-v="privacy"><div><div class="t">Privacy & security explained</div><div class="d">What is protected and what is not</div></div>' + ICON.chevron + '</button></div>';

    h += '<div class="card"><h3>Balance & cash</h3>' +
      '<button class="set-item" data-action="set-opening"><div><div class="t">Starting CBE balance</div><div class="d">' + (C.isNum(s.openingBalance) ? 'ETB ' + m(s.openingBalance) : 'Not set') + ' — used until an SMS with a balance is imported</div></div>' + ICON.chevron + '</button>' +
      '<div class="set-item"><div><div class="t">Track my cash wallet</div><div class="d">ATM withdrawals move money to “Cash” instead of counting as spending. Turn on only if you record your cash purchases.</div></div><label class="switch"><input type="checkbox" data-change="track-cash"' + (s.trackCash ? ' checked' : '') + '><i></i></label></div>' +
      (s.trackCash ? '<button class="set-item" data-action="set-opening-cash"><div><div class="t">Cash on hand at start</div><div class="d">ETB ' + m(s.openingCash || 0) + '</div></div>' + ICON.chevron + '</button>' : '') + '</div>';

    h += '<div class="card"><h3>Categories</h3>' +
      '<button class="set-item" data-action="manage-cats"><div><div class="t">Manage categories</div><div class="d">' + S.categories.length + ' categories · add your own</div></div>' + ICON.chevron + '</button>' +
      '<button class="set-item" data-action="manage-rules"><div><div class="t">Auto-categorization rules</div><div class="d">' + (S.rules.length ? S.rules.length + ' rule' + (S.rules.length > 1 ? 's' : '') : 'e.g. “Abebe” → Family') + '</div></div>' + ICON.chevron + '</button></div>';

    h += '<div class="card"><h3>Backup & data</h3>' +
      '<div class="small muted" id="storageStatus" style="margin-bottom:6px">' + S.tx.length + ' transactions saved on this phone · last backup file: ' + (s.lastExport ? fmtDT(new Date(s.lastExport).toISOString()) : 'never') + '</div>' +
      '<button class="set-item" data-action="export-json"><div><div class="t">Save backup file (JSON)</div><div class="d">Keep it somewhere safe, e.g. Google Drive or Telegram Saved Messages</div></div>' + ICON.download + '</button>' +
      (navigator.canShare ? '<button class="set-item" data-action="share-json"><div><div class="t">Share backup file</div><div class="d">Send the backup to Drive, Telegram or email</div></div>' + ICON.share + '</button>' : '') +
      '<button class="set-item" data-action="import-json"><div><div class="t">Restore from backup file</div><div class="d">Load a Spendly .json backup</div></div>' + ICON.upload + '</button>' +
      '<button class="set-item" data-action="snapshots"><div><div class="t">Automatic backups</div><div class="d">Spendly keeps daily copies inside the app</div></div>' + ICON.chevron + '</button>' +
      '<button class="set-item" data-action="export-csv"><div><div class="t">Export transactions (CSV)</div><div class="d">Open in Excel or Google Sheets</div></div>' + ICON.download + '</button>' +
      '<button class="set-item" data-action="clear-all"><div><div class="t debit">Clear all data</div><div class="d">Delete every transaction from this phone</div></div>' + ICON.chevron + '</button></div>';

    h += '<div class="card"><h3>Help</h3>' +
      '<button class="set-item" data-action="help" data-v="sms"><div><div class="t">How to import CBE SMS</div><div class="d">Copy & paste, Share, and why it is not automatic</div></div>' + ICON.chevron + '</button>' +
      '<button class="set-item" data-action="help" data-v="install"><div><div class="t">Install guide</div><div class="d">Add Spendly to your home screen</div></div>' + ICON.chevron + '</button></div>';
    h += '<p class="small muted" style="text-align:center">Spendly ' + VERSION + ' · works offline · your data never leaves this phone</p>';
    return h;
  }

  var HELP = {
    sms: ['Importing CBE SMS', '<p><b>Why not automatic?</b> Android only lets full native apps (installed from an APK or Play Store, with the dangerous “Read SMS” permission) read your messages. Web apps like Spendly are not allowed to read SMS at all — this is a privacy protection built into Android and Chrome. So Spendly never pretends to read your inbox.</p>' +
      '<h4>Option 1 — Share (fastest)</h4><ol><li>Install Spendly to your home screen with Chrome.</li><li>In Messages, long-press a CBE message.</li><li>Tap <b>Share</b> and choose <b>Spendly</b>. The message is read immediately.</li></ol>' +
      '<h4>Option 2 — Copy & paste</h4><ol><li>Long-press the CBE message → <b>Copy</b>. You can select several messages and copy them together.</li><li>In Spendly tap the message icon (top right) or + → <b>Import CBE SMS</b>.</li><li>Tap <b>Paste</b> → <b>Read messages</b>, check the details, then <b>Save</b>.</li></ol>' +
      '<h4>What Spendly checks</h4><ul><li>The amount is never confused with your balance (“Current Balance is…”).</li><li>Service charges and VAT are recorded as fees once, separate from the amount.</li><li>The same SMS, or one with the same reference number or same amount + balance, is flagged as a duplicate.</li><li>If the balance does not match your previous SMS, Spendly warns you that a message may be missing.</li><li>Anything it cannot read is shown for you to fill in or skip.</li></ul>'],
    install: ['Install guide', '<ol><li>Open the Spendly link in <b>Chrome</b> on your Samsung.</li><li>Tap the <b>⋮</b> menu (top right) → <b>Add to Home screen</b> → <b>Install</b>.</li><li>Spendly now has its own icon and opens full screen, even with no internet.</li></ol><p>Samsung Internet also works: menu <b>≡</b> → <b>Add page to</b> → <b>Home screen</b>. Chrome is recommended because it supports <b>Share → Spendly</b> from Messages.</p><p><b>Important:</b> do not clear Chrome\'s data or “site data” for Spendly — that would delete your transactions. Save a backup file regularly.</p>'],
    privacy: ['Privacy & security', '<p><b>What Spendly does</b></p><ul><li>All data is stored only on this phone, inside the browser\'s private storage (IndexedDB).</li><li>Spendly has no server, no account and no analytics. It is technically blocked from sending data anywhere (a Content Security Policy forbids outside connections).</li><li>The optional PIN hides the app from people who pick up your unlocked phone.</li><li>Automatic backups inside the app are kept even when you “Clear all data”, unless you choose to delete them too.</li></ul>' +
      '<p><b>Limitations you should know</b></p><ul><li>The data is <b>not encrypted</b>. Someone with full access to your unlocked phone and technical skill could read it. The PIN is a lock screen, not encryption.</li><li>If you clear Chrome\'s data, uninstall Chrome, or reset your phone, the data is deleted. Only your backup files survive that.</li><li>Backup and CSV files are plain text. Anyone who gets the file can read your transactions — store them carefully.</li><li>Android may in rare cases clear storage when the phone is very full. Spendly asks Android for “persistent storage” to reduce this risk.</li><li>Forgetting your PIN means resetting the app; you can then restore from a backup file.</li></ul>']
  };

  /* =========================================================
     CATEGORIES & RULES
     ========================================================= */
  function openCats() {
    var h = sheetHead('Categories') + '<button class="btn primary block" data-action="edit-cat">' + ICON.plus + 'New category</button>';
    [['expense', 'Spending'], ['income', 'Income']].forEach(function (k) {
      h += '<div class="section-title"><span>' + k[1] + '</span></div><div class="list-card">' + catsOfKind(k[0]).map(function (c) {
        var n = S.tx.filter(function (t) { return t.category === c.id; }).length;
        return '<div class="tx" data-action="edit-cat" data-id="' + c.id + '"><div class="tx-ico" style="background:' + c.color + '22">' + c.icon + '</div><div class="tx-main"><div class="tx-title">' + esc(c.name) + '</div><div class="tx-sub">' + n + ' transaction' + (n === 1 ? '' : 's') + (c.builtin ? '' : ' · custom') + '</div></div>' + ICON.chevron + '</div>';
      }).join('') + '</div>';
    });
    openSheet(h);
  }
  function openCatEdit(id) {
    var c = S.categories.find(function (x) { return x.id === id; }) || { id: '', name: '', icon: '🏷️', color: '#5B6EE1', kind: 'expense' };
    openSheet(sheetHead(id ? 'Edit category' : 'New category') + '<form id="catForm" data-id="' + (id || '') + '">' +
      '<div class="grid2" style="grid-template-columns:80px 1fr"><label class="f"><span>Icon</span><input name="icon" maxlength="4" value="' + esc(c.icon) + '" style="text-align:center;font-size:22px"></label><label class="f"><span>Name</span><input name="name" maxlength="30" value="' + esc(c.name) + '" placeholder="e.g. Church & Charity"></label></div>' +
      '<div class="grid2"><label class="f"><span>Color</span><input type="color" name="color" value="' + esc(c.color) + '" style="padding:4px;height:46px"></label>' +
      '<label class="f"><span>Type</span><select name="kind"' + (c.builtin ? ' disabled' : '') + '><option value="expense"' + (c.kind === 'expense' ? ' selected' : '') + '>Spending</option><option value="income"' + (c.kind === 'income' ? ' selected' : '') + '>Income</option></select></label></div>' +
      '<p class="small muted">Tip: use your phone\'s emoji keyboard for the icon.</p>' +
      '<div class="btns">' + (id && !c.builtin ? '<button type="button" class="btn danger" data-action="delete-cat" data-id="' + id + '">Delete</button>' : '') + '<button class="btn primary" type="submit">Save</button></div></form>');
  }
  function openRules() {
    var opts2 = S.categories.map(function (c) { return '<option value="' + c.id + '">' + c.icon + ' ' + esc(c.name) + (c.kind === 'income' ? ' (income)' : '') + '</option>'; }).join('');
    var h = sheetHead('Auto-categorization rules') + '<p class="small muted" style="margin-top:0">When an SMS or description contains the keyword, Spendly picks the category for you. Your rules win over the built-in ones.</p>' +
      '<form id="ruleForm" class="card"><label class="f"><span>If the message contains</span><input name="keyword" placeholder="e.g. Abebe Kebede, Feres, Shoa" maxlength="40"></label><label class="f"><span>Put it in</span><select name="category">' + opts2 + '</select></label>' +
      '<label class="check" style="margin-bottom:12px"><input type="checkbox" name="apply" checked> Also update my existing transactions</label><button class="btn primary block" type="submit">Add rule</button></form>';
    h += S.rules.length ? '<div class="list-card">' + S.rules.map(function (r) {
      var c = catById(r.category);
      return '<div class="tx" style="cursor:default"><div class="tx-ico" style="background:' + c.color + '22">' + c.icon + '</div><div class="tx-main"><div class="tx-title">“' + esc(r.keyword) + '”</div><div class="tx-sub">→ ' + esc(c.name) + '</div></div><button class="icon-btn" data-action="delete-rule" data-id="' + r.id + '" aria-label="Delete rule">' + ICON.close + '</button></div>';
    }).join('') + '</div>' : '<p class="muted small" style="text-align:center">No rules yet.</p>';
    openSheet(h);
  }

  /* =========================================================
     BACKUPS
     ========================================================= */
  function today() { return C.dayKey(new Date()); }
  function download(name, text, mime) {
    var blob = new Blob([text], { type: mime });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(url); a.remove(); }, 2000);
  }
  async function markExported() { S.settings.lastExport = Date.now(); await saveKV('settings'); }
  async function exportJSON() { download('spendly-backup-' + today() + '.json', JSON.stringify(exportData(), null, 1), 'application/json'); await markExported(); render(); toast('Backup saved to your Downloads folder'); }
  async function shareJSON() {
    var file = new File([JSON.stringify(exportData())], 'spendly-backup-' + today() + '.json', { type: 'application/json' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title: 'Spendly backup' }); await markExported(); render(); } catch (e) { if (e.name !== 'AbortError') toast('Sharing failed — use “Save backup file” instead'); }
    } else toast('Sharing files is not supported here — use “Save backup file”');
  }
  function exportCSV() {
    var after = C.computeBalances(S.tx, S.settings).after;
    var head = ['Date', 'Time', 'Type', 'Description', 'Category', 'Purpose', 'Account', 'Amount', 'Fee', 'Total out', 'Balance after', 'Reference', 'Sender/Recipient', 'Notes', 'Source'];
    var rows = sortDesc(S.tx).map(function (t) {
      return [C.dayKey(t.date), fmtTime(t.date), t.type === 'credit' ? 'Credit' : 'Debit', t.description, catName(t.category), t.purpose || '', t.account === 'cash' ? 'Cash' : 'CBE', t.amount, t.fee || 0,
        t.type === 'debit' ? C.r2(+t.amount + (+t.fee || 0)) : (t.fee || 0), after[t.id] != null ? after[t.id] : '', t.ref || '', t.party || '', t.notes || '', t.source || ''];
    });
    var csv = '﻿' + [head].concat(rows).map(function (r) { return r.map(function (v) { v = String(v == null ? '' : v); return /[",\n;]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }).join(','); }).join('\r\n');
    download('spendly-transactions-' + today() + '.csv', csv, 'text/csv');
    toast('CSV saved to your Downloads folder');
  }
  function validBackup(o) { return o && Array.isArray(o.transactions) && o.transactions.every(function (t) { return t && t.id && (t.type === 'debit' || t.type === 'credit') && C.isNum(t.amount) && t.date; }); }
  async function restoreData(o, mode) {
    if (!validBackup(o)) { toast('This file is not a valid Spendly backup'); return; }
    await snapshot(mode === 'replace' ? 'Before restore' : 'Before merge');
    if (mode === 'replace') {
      await Store.clear('tx'); S.tx = [];
      await saveTxs(clone(o.transactions));
      if (o.categories) { S.categories = o.categories; C.DEFAULT_CATEGORIES.forEach(function (d) { if (!S.categories.some(function (c) { return c.id === d.id; })) S.categories.push(Object.assign({ builtin: true }, d)); }); }
      S.rules = o.rules || []; S.budgets = Object.assign({}, DEFAULT_BUDGETS, o.budgets || {}); S.goals = o.goals || [];
      var keepPin = S.settings.pin; S.settings = Object.assign({}, DEFAULT_SETTINGS, o.settings || {}, { pin: keepPin, lastExport: S.settings.lastExport });
      await Promise.all(['categories', 'rules', 'budgets', 'goals', 'settings'].map(saveKV));
      toast('Restored ' + o.transactions.length + ' transactions');
    } else {
      var add = o.transactions.filter(function (t) { return !S.tx.some(function (x) { return x.id === t.id || (t.hash && x.hash === t.hash) || (t.ref && x.ref === t.ref); }); });
      (o.categories || []).forEach(function (c) { if (!S.categories.some(function (x) { return x.id === c.id; })) S.categories.push(c); });
      (o.rules || []).forEach(function (r) { if (!S.rules.some(function (x) { return x.keyword === r.keyword; })) S.rules.push(r); });
      await saveTxs(clone(add)); await saveKV('categories'); await saveKV('rules');
      toast('Added ' + add.length + ' new transaction' + (add.length === 1 ? '' : 's') + ' (' + (o.transactions.length - add.length) + ' already here)');
    }
    applyTheme(); closeSheet(); render();
  }
  function importJSON() {
    var inp = document.createElement('input'); inp.type = 'file'; inp.accept = '.json,application/json';
    inp.onchange = function () {
      var f = inp.files[0]; if (!f) return;
      var rd = new FileReader();
      rd.onload = async function () {
        var o; try { o = JSON.parse(rd.result); } catch (e) { toast('Could not read this file'); return; }
        if (!validBackup(o)) { toast('This file is not a valid Spendly backup'); return; }
        var r = await dialog({ title: 'Restore backup?', html: '<p>The file has <b>' + o.transactions.length + '</b> transactions' + (o.exportedAt ? ' (saved ' + fmtDT(o.exportedAt) + ')' : '') + '.</p><p><b>Merge</b> adds the ones you don\'t have. <b>Replace</b> makes Spendly exactly like the backup. A safety copy of your current data is made first either way.</p>' +
          '<label class="check"><input type="radio" name="mode" value="merge" checked style="width:18px;height:18px"> Merge</label><label class="check"><input type="radio" name="mode" value="replace" style="width:18px;height:18px"> Replace</label>', ok: 'Restore' });
        if (!r) return;
        restoreData(o, r.mode === 'replace' ? 'replace' : 'merge');
      };
      rd.readAsText(f);
    };
    inp.click();
  }
  async function openSnapshots() {
    var snaps = (await Store.all('snapshots')).sort(function (a, b) { return b.id - a.id; });
    var h = sheetHead('Automatic backups') + '<p class="small muted" style="margin-top:0">Spendly saves a copy of your data once a day and before any restore or clear. The last 12 copies are kept on this phone. These copies are lost if Chrome\'s data is cleared, so also keep backup files.</p>';
    h += snaps.length ? '<div class="list-card">' + snaps.map(function (s) {
      return '<div class="tx" style="cursor:default"><div class="tx-ico" style="background:var(--primary-soft)">🗂️</div><div class="tx-main"><div class="tx-title">' + fmtDT(s.createdAt) + '</div><div class="tx-sub">' + esc(s.reason) + ' · ' + s.count + ' transactions</div></div><button class="btn" style="min-height:36px;padding:6px 12px" data-action="restore-snap" data-id="' + s.id + '">Restore</button></div>';
    }).join('') + '</div>' : '<p class="muted small" style="text-align:center">No automatic backups yet. They start once you have transactions.</p>';
    openSheet(h);
  }

  /* =========================================================
     PIN LOCK
     ========================================================= */
  async function hashPin(pin, salt) {
    try { var buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(salt + ':' + pin + ':spendly')); return Array.prototype.map.call(new Uint8Array(buf), function (b) { return ('0' + b.toString(16)).slice(-2); }).join(''); }
    catch (e) { return C.hash(salt + ':' + pin + ':spendly') + C.hash(pin + salt); }
  }
  var pads = {};
  function keypad(id, onDone, cancelLabel) {
    pads[id] = { v: '', onDone: onDone };
    return '<div class="pin-dots" id="dots-' + id + '"><i></i><i></i><i></i><i></i></div><div class="keypad" data-pad="' + id + '">' +
      [1, 2, 3, 4, 5, 6, 7, 8, 9].map(function (n) { return '<button type="button" data-key="' + n + '">' + n + '</button>'; }).join('') +
      '<button type="button" class="plain" data-key="cancel">' + esc(cancelLabel || '') + '</button><button type="button" data-key="0">0</button><button type="button" class="plain" data-key="back" aria-label="Delete">⌫</button></div>';
  }
  function padPress(id, key) {
    var p = pads[id]; if (!p) return;
    if (key === 'back') p.v = p.v.slice(0, -1);
    else if (key === 'cancel') { if (p.onCancel) p.onCancel(); return; }
    else if (p.v.length < 4) p.v += key;
    var dots = $('#dots-' + id); if (dots) $$('i', dots).forEach(function (d, i) { d.classList.toggle('on', i < p.v.length); });
    if (p.v.length === 4) { var v = p.v; setTimeout(function () { p.v = ''; if (dots) $$('i', dots).forEach(function (d) { d.classList.remove('on'); }); p.onDone(v); }, 120); }
  }
  function shake(id) { var d = $('#dots-' + id); if (d) { d.classList.remove('shake'); void d.offsetWidth; d.classList.add('shake'); } if (navigator.vibrate) navigator.vibrate(80); }
  var fails = 0, lockedUntil = 0, afterUnlock = [];
  function showLock() {
    var el = $('#lock');
    el.innerHTML = '<img src="icon-192.png" alt=""><h2>Spendly is locked</h2><p class="muted small" id="lockMsg">Enter your 4-digit PIN</p>' + keypad('lock', async function (v) {
      if (Date.now() < lockedUntil) { $('#lockMsg').textContent = 'Too many tries. Wait ' + Math.ceil((lockedUntil - Date.now()) / 1000) + ' s'; shake('lock'); return; }
      var hsh = await hashPin(v, S.settings.pin.salt);
      if (hsh === S.settings.pin.hash) { fails = 0; el.hidden = true; el.innerHTML = ''; $('#app').hidden = false; var f = afterUnlock; afterUnlock = []; f.forEach(function (fn) { fn(); }); }
      else { fails++; shake('lock'); if (fails >= 5) { lockedUntil = Date.now() + 30000; fails = 0; $('#lockMsg').textContent = 'Too many wrong tries. Wait 30 seconds.'; } else $('#lockMsg').textContent = 'Wrong PIN, try again'; }
    }, 'Forgot?');
    pads.lock.onCancel = forgotPin;
    el.hidden = false;
    $('#app').hidden = true;
    closeSheet();
  }
  async function forgotPin() {
    var r = await dialog({ title: 'Forgot your PIN?', html: '<p>For your privacy the PIN cannot be recovered. You can reset Spendly: this <b>deletes all data on this phone</b>. Afterwards you can restore from a backup file.</p>', input: 'RESET', ok: 'Reset Spendly', danger: true });
    if (!r) return;
    await snapshot('Before PIN reset');
    await Store.clear('tx'); await Store.clear('snapshots');
    try { localStorage.removeItem('spendly-mirror'); } catch (e) { }
    S.tx = []; S.settings = Object.assign({}, DEFAULT_SETTINGS); await saveKV('settings');
    $('#lock').hidden = true; $('#app').hidden = false; render(); toast('Spendly was reset');
  }
  function openPinSetup() {
    if (S.settings.pin) {
      openSheet(sheetHead('App PIN') + '<div style="text-align:center"><p class="muted">Enter your current PIN</p>' + keypad('verify', async function (v) {
        if (await hashPin(v, S.settings.pin.salt) !== S.settings.pin.hash) { shake('verify'); return; }
        openSheet(sheetHead('App PIN') + '<div style="display:grid;gap:10px"><button class="btn primary block" data-action="pin-change">Change PIN</button><button class="btn danger block" data-action="pin-remove">Turn off PIN</button></div>');
      }) + '</div>');
      return;
    }
    newPinFlow();
  }
  function newPinFlow() {
    openSheet(sheetHead('Set a PIN') + '<div style="text-align:center"><p class="muted" id="pinMsg">Choose a 4-digit PIN</p>' + keypad('new', function (v1) {
      $('#pinMsg').textContent = 'Enter it again to confirm';
      pads.new.onDone = async function (v2) {
        if (v1 !== v2) { newPinFlow(); shake('new'); toast('PINs did not match, try again'); return; }
        var salt = uid(); S.settings.pin = { salt: salt, hash: await hashPin(v1, salt) }; await saveKV('settings');
        closeSheet(); render(); toast('PIN is on');
      };
    }) + '<p class="small muted" style="margin-top:16px">If you forget it, the only way back in is to reset the app and restore a backup file.</p></div>');
  }

  /* =========================================================
     RENDER + ROUTER
     ========================================================= */
  var ROUTES = { dashboard: ['Spendly', renderDashboard], transactions: ['Transactions', renderTransactions], analytics: ['Analytics', renderAnalytics], budgets: ['Budgets', renderBudgets], settings: ['Settings', renderSettings] };
  function render() {
    var r = ROUTES[S.ui.route] || ROUTES.dashboard;
    $('#viewTitle').textContent = r[0];
    $('#view').innerHTML = r[1]();
    $$('#nav a').forEach(function (a) { a.classList.toggle('active', a.getAttribute('data-route') === S.ui.route); });
    $('#lockBtn').hidden = !S.settings.pin;
  }
  function onRoute() {
    var r = (location.hash || '#dashboard').slice(1);
    if (r === 'import' || r === 'add') { history.replaceState(null, '', '#dashboard'); S.ui.route = 'dashboard'; render(); if (r === 'import') openImport(); else openEditor(null); return; }
    var changed = S.ui.route !== r;
    S.ui.route = ROUTES[r] ? r : 'dashboard';
    if (S.ui.sheetOpen) closeSheet(true);
    render();
    if (changed) window.scrollTo(0, 0);
  }
  window.addEventListener('hashchange', onRoute);

  /* =========================================================
     EVENTS
     ========================================================= */
  var A = {
    'close-sheet': function () { closeSheet(); },
    'fab': function () {
      openSheet(sheetHead('Add') + '<div style="display:grid;gap:10px"><button class="btn primary block" data-action="open-import">' + ICON.sms + 'Import CBE SMS</button><button class="btn block" data-action="add-tx">' + ICON.plus + 'Add manually (cash or other)</button></div>');
    },
    'open-import': function () { openImport(); },
    'add-tx': function () { openEditor(null); },
    'edit-tx': function (el) { var t = S.tx.find(function (x) { return x.id === el.getAttribute('data-id'); }); if (t) openEditor(t); },
    'pick-cat': function (el) { S.ui.edit.category = el.getAttribute('data-id'); $('#catGrid').innerHTML = catGridHTML(); },
    'edit-type': function (el) {
      readEditorForm();
      var e = S.ui.edit; e.type = el.getAttribute('data-v');
      var kind = e.type === 'credit' ? 'income' : 'expense';
      if (catById(e.category).kind !== kind) e.category = kind === 'income' ? 'allowance' : 'other';
      var y = $('#sheet').scrollTop; renderEditor(); $('#sheet').scrollTop = y;
    },
    'edit-purpose': function (el) { S.ui.edit.purpose = el.getAttribute('data-v'); $('#edPurpose').innerHTML = seg('edit-purpose', [['personal', 'Personal'], ['education', 'Educational'], ['other', 'Other']], S.ui.edit.purpose, true); },
    'edit-account': function (el) { S.ui.edit.account = el.getAttribute('data-v'); $('#edAccount').innerHTML = seg('edit-account', [['bank', 'CBE account'], ['cash', 'Cash']], S.ui.edit.account, true); },
    'delete-tx': async function () {
      var t = S.tx.find(function (x) { return x.id === S.ui.edit.id; }); if (!t) return;
      var ok = await dialog({ title: 'Delete transaction?', text: (t.description || '') + ' — ETB ' + m(t.amount), ok: 'Delete', danger: true });
      if (!ok) return;
      await removeTx(t.id); closeSheet(); render();
      toast('Transaction deleted', { action: 'Undo', onAction: async function () { await saveTx(t); render(); } });
    },
    'paste-clip': async function () {
      try { var txt = await navigator.clipboard.readText(); if (!txt) throw 0; var ta = $('#smsInput'); ta.value = (ta.value ? ta.value + '\n\n' : '') + txt; analyzeSms(); }
      catch (e) { toast('Long-press the box above and tap Paste'); $('#smsInput').focus(); }
    },
    'analyze-sms': analyzeSms,
    'sample-sms': function () { $('#smsInput').value = SAMPLE; analyzeSms(); },
    'clear-sms': function () { $('#smsInput').value = ''; S.ui.review = []; $('#reviewArea').innerHTML = ''; },
    'save-import': saveImport,
    'dash-period': function (el) { S.ui.dashPeriod = el.getAttribute('data-v'); render(); },
    'tx-type': function (el) { S.ui.type = el.getAttribute('data-v'); render(); },
    'an-period': function (el) { S.ui.anPeriod = el.getAttribute('data-v'); render(); },
    'theme': async function (el) { S.settings.theme = el.getAttribute('data-v'); applyTheme(); await saveKV('settings'); render(); },
    'edit-budgets': openBudgetSheet,
    'add-cat-budget': function () { openCatBudget(null); },
    'edit-cat-budget': function (el) { openCatBudget(el.getAttribute('data-id')); },
    'remove-cat-budget': async function (el) { delete S.budgets.categories[el.getAttribute('data-id')]; await saveKV('budgets'); closeSheet(); render(); },
    'edit-goal': function (el) { openGoal(el.getAttribute('data-id')); },
    'delete-goal': async function (el) {
      if (!(await dialog({ title: 'Delete this goal?', text: 'Your transactions are not affected.', ok: 'Delete', danger: true }))) return;
      S.goals = S.goals.filter(function (g) { return g.id !== el.getAttribute('data-id'); }); await saveKV('goals'); closeSheet(); render();
    },
    'set-opening': async function () {
      var r = await dialog({ title: 'Starting CBE balance', html: '<p>Enter your current CBE balance. It is used until you import an SMS that shows your balance — after that, the bank\'s balance is used.</p><input name="v" inputmode="decimal" placeholder="e.g. 1250.00" value="' + (C.isNum(S.settings.openingBalance) ? S.settings.openingBalance : '') + '">', ok: 'Save' });
      if (!r) return; S.settings.openingBalance = parseMoney(r.v); if (S.settings.openingBalance === null) S.settings.openingBalance = ''; await saveKV('settings'); render(); toast('Starting balance saved');
    },
    'set-opening-cash': async function () {
      var r = await dialog({ title: 'Cash on hand', html: '<p>How much cash did you have when you started tracking?</p><input name="v" inputmode="decimal" value="' + (S.settings.openingCash || '') + '">', ok: 'Save' });
      if (!r) return; S.settings.openingCash = parseMoney(r.v) || 0; await saveKV('settings'); render();
    },
    'pin': openPinSetup,
    'pin-change': function () { newPinFlow(); },
    'pin-remove': async function () { S.settings.pin = null; await saveKV('settings'); closeSheet(); render(); toast('PIN turned off'); },
    'lock-now': function () { if (S.settings.pin) showLock(); },
    'help': function (el) { var x = HELP[el.getAttribute('data-v')]; openSheet(sheetHead(x[0]) + '<div class="card prose">' + x[1] + '</div>'); },
    'manage-cats': openCats,
    'edit-cat': function (el) { openCatEdit(el.getAttribute('data-id')); },
    'delete-cat': async function (el) {
      var id = el.getAttribute('data-id'), c = catById(id), n = S.tx.filter(function (t) { return t.category === id; });
      if (!(await dialog({ title: 'Delete “' + c.name + '”?', text: n.length + ' transaction(s) will move to ' + (c.kind === 'income' ? 'Other Income' : 'Other') + '.', ok: 'Delete', danger: true }))) return;
      n.forEach(function (t) { t.category = c.kind === 'income' ? 'income_other' : 'other'; });
      await saveTxs(n);
      S.categories = S.categories.filter(function (x) { return x.id !== id; }); S.rules = S.rules.filter(function (r) { return r.category !== id; });
      delete S.budgets.categories[id];
      await saveKV('categories'); await saveKV('rules'); await saveKV('budgets'); openCats(); render();
    },
    'manage-rules': openRules,
    'delete-rule': async function (el) { S.rules = S.rules.filter(function (r) { return r.id !== el.getAttribute('data-id'); }); await saveKV('rules'); openRules(); render(); },
    'export-json': exportJSON,
    'share-json': shareJSON,
    'import-json': importJSON,
    'export-csv': exportCSV,
    'snapshots': openSnapshots,
    'restore-snap': async function (el) {
      var snaps = await Store.all('snapshots'), s = snaps.find(function (x) { return String(x.id) === el.getAttribute('data-id'); });
      if (!s) return;
      if (!(await dialog({ title: 'Restore this copy?', html: '<p>Spendly will go back to how it was on <b>' + fmtDT(s.createdAt) + '</b> (' + s.count + ' transactions). A copy of your current data is saved first, so you can undo this.</p>', ok: 'Restore' }))) return;
      restoreData(s.data, 'replace');
    },
    'clear-all': async function () {
      var r = await dialog({ title: 'Clear all data?', html: '<p>This deletes <b>all ' + S.tx.length + ' transactions</b>, budgets, goals and rules from this phone.</p><p>A final automatic backup is kept so you can undo this from Settings → Automatic backups.</p><label class="check" style="margin:8px 0"><input type="checkbox" name="snaps"> Also delete automatic backups</label>', input: 'DELETE', ok: 'Delete everything', danger: true });
      if (!r) return;
      await snapshot('Before clear all');
      await Store.clear('tx');
      if (r.snaps) await Store.clear('snapshots');
      try { localStorage.removeItem('spendly-mirror'); } catch (e) { }
      S.tx = []; S.rules = []; S.goals = []; S.budgets = Object.assign({}, DEFAULT_BUDGETS, { categories: {} });
      S.settings.openingBalance = ''; S.settings.openingCash = '';
      await Promise.all(['rules', 'goals', 'budgets', 'settings'].map(saveKV));
      render(); toast('All data cleared');
    }
  };

  document.addEventListener('click', function (e) {
    var key = e.target.closest('[data-key]');
    if (key) { var pad = key.closest('[data-pad]'); if (pad) { padPress(pad.getAttribute('data-pad'), key.getAttribute('data-key')); return; } }
    var el = e.target.closest('[data-action]');
    if (!el) return;
    var fn = A[el.getAttribute('data-action')];
    if (fn) { e.preventDefault(); fn(el, e); }
  });
  document.addEventListener('change', async function (e) {
    var el = e.target, k = el.getAttribute('data-change');
    if (!k) return;
    if (k === 'tx-cat') { S.ui.cat = el.value; $('#txList').innerHTML = txListHTML(); }
    else if (k === 'tx-period') { S.ui.period = el.value; render(); }
    else if (k === 'tx-sort') { S.ui.sort = el.value; $('#txList').innerHTML = txListHTML(); }
    else if (k === 'tx-from') { S.ui.from = el.value; $('#txList').innerHTML = txListHTML(); }
    else if (k === 'tx-to') { S.ui.to = el.value; $('#txList').innerHTML = txListHTML(); }
    else if (k === 'autolock') { S.settings.autoLockSec = +el.value; await saveKV('settings'); }
    else if (k === 'track-cash') { S.settings.trackCash = el.checked; await saveKV('settings'); render(); toast(el.checked ? 'Cash wallet is on — ATM withdrawals now go to Cash' : 'Cash wallet is off'); }
    else if (k === 'rv-include') { S.ui.review[+el.getAttribute('data-i')].include = el.checked; renderReview(); }
    else if (k === 'rv-field') {
      var r = S.ui.review[+el.getAttribute('data-i')], f = el.getAttribute('data-f'), p = r.p;
      if (f === 'amount' || f === 'fee' || f === 'balance') p[f] = parseMoney(el.value);
      else if (f === 'date') { p.date = fromLocalInput(el.value); p.dateEstimated = false; }
      else p[f] = el.value;
      if (f === 'type') { var kind = p.type === 'credit' ? 'income' : 'expense'; if (catById(p.category).kind !== kind) p.category = C.categorize(p, S.rules, S.categories); }
      if (f === 'fee') p.fee = p.fee || 0;
      p.recognized = p.amount > 0 && !!p.type;
      if (p.recognized && !r.dup && (f === 'amount' || f === 'type')) r.include = true;
      r.check = C.balanceCheck(p, S.tx);
      if (f === 'type' || f === 'amount' || f === 'balance') renderReview();
    }
  });
  document.addEventListener('input', function (e) {
    if (e.target.getAttribute('data-input') === 'tx-search') { S.ui.q = e.target.value; $('#txList').innerHTML = txListHTML(); }
  });
  document.addEventListener('submit', async function (e) {
    var f = e.target; e.preventDefault();
    if (f.id === 'txForm') return saveEditor();
    if (f.id === 'budgetForm') {
      S.budgets.monthly = parseMoney(f.monthly.value) || 0; S.budgets.weekly = parseMoney(f.weekly.value) || 0;
      S.budgets.reserve = parseMoney(f.reserve.value) || 0; S.budgets.warnAt = Math.min(100, Math.max(10, parseInt(f.warnAt.value, 10) || 80));
      await saveKV('budgets'); closeSheet(); render(); toast('Limits saved');
    }
    if (f.id === 'catBudgetForm') {
      var id = f.getAttribute('data-id') || f.cat.value, lim = parseMoney(f.limit.value);
      if (!(lim > 0)) { toast('Enter a limit greater than 0'); return; }
      S.budgets.categories = S.budgets.categories || {}; S.budgets.categories[id] = lim; await saveKV('budgets'); closeSheet(); render();
    }
    if (f.id === 'goalForm') {
      var gid = f.getAttribute('data-id'), name = f.name.value.trim(), target = parseMoney(f.target.value);
      if (!name || !(target > 0)) { toast('Enter a name and a target amount'); return; }
      var saved = (parseMoney(f.saved.value) || 0) + (f.add ? (parseMoney(f.add.value) || 0) : 0);
      var g = { id: gid || uid(), name: name, target: target, saved: C.r2(saved), deadline: f.deadline.value };
      var i = S.goals.findIndex(function (x) { return x.id === g.id; }); if (i >= 0) S.goals[i] = g; else S.goals.push(g);
      await saveKV('goals'); closeSheet(); render(); toast('Goal saved');
    }
    if (f.id === 'catForm') {
      var cid = f.getAttribute('data-id'), nm = f.name.value.trim();
      if (!nm) { toast('Enter a category name'); return; }
      var c = S.categories.find(function (x) { return x.id === cid; });
      if (c) { c.name = nm; c.icon = f.icon.value.trim() || c.icon; c.color = f.color.value; if (!c.builtin) c.kind = f.kind.value; }
      else S.categories.push({ id: 'c_' + uid(), name: nm, icon: f.icon.value.trim() || '🏷️', color: f.color.value, kind: f.kind.value, builtin: false });
      await saveKV('categories'); openCats(); render(); toast('Category saved');
    }
    if (f.id === 'ruleForm') {
      var kw = f.keyword.value.trim(); if (!kw) { toast('Enter a keyword'); return; }
      var rule = { id: uid(), keyword: kw, category: f.category.value };
      S.rules.unshift(rule); await saveKV('rules');
      var changed = [];
      if (f.apply.checked) {
        var kc = catById(rule.category).kind;
        S.tx.forEach(function (t) {
          var txt = [t.raw, t.party, t.description, t.notes].join(' ').toLowerCase();
          if (txt.indexOf(kw.toLowerCase()) >= 0 && (t.type === 'credit' ? 'income' : 'expense') === kc && t.category !== rule.category) { t.category = rule.category; changed.push(t); }
        });
        await saveTxs(changed);
      }
      openRules(); render(); toast('Rule added' + (changed.length ? ' · ' + changed.length + ' transaction(s) updated' : ''));
    }
  });

  /* =========================================================
     BOOT
     ========================================================= */
  async function requestPersist() {
    try { if (navigator.storage && navigator.storage.persist && !(await navigator.storage.persisted())) await navigator.storage.persist(); } catch (e) { }
  }
  var hiddenAt = 0;
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) { hiddenAt = Date.now(); return; }
    if (S.settings.pin && hiddenAt && Date.now() - hiddenAt >= (+S.settings.autoLockSec || 0) * 1000 && $('#lock').hidden) showLock();
    if (!S.ui.sheetOpen && $('#lock').hidden) render(); // refresh "today" etc.
  });

  async function boot() {
    try { await load(); } catch (e) { console.error(e); }
    applyTheme();
    $('#boot').remove();
    S.ui.route = ROUTES[(location.hash || '').slice(1)] ? location.hash.slice(1) : 'dashboard';
    // shared SMS (Android Share → Spendly)
    var params = new URLSearchParams(location.search);
    var shared = [params.get('title'), params.get('text'), params.get('url')].filter(Boolean).join(' ').trim();
    if (location.search) history.replaceState(null, '', location.pathname + (location.hash || ''));
    var start = function () {
      $('#app').hidden = false;
      onRoute();
      if (shared) openImport(shared, true);
    };
    if (S.settings.pin) { afterUnlock.push(start); showLock(); } else start();

    // recover from the localStorage mirror if IndexedDB lost the data
    if (!S.tx.length) {
      try {
        var mir = JSON.parse(localStorage.getItem('spendly-mirror') || 'null');
        if (validBackup(mir) && mir.transactions.length) {
          var go = function () { dialog({ title: 'Recover your data?', text: 'Spendly found a saved copy with ' + mir.transactions.length + ' transactions from ' + fmtDT(mir.exportedAt) + '. Restore it?', ok: 'Restore' }).then(function (r) { if (r) restoreData(mir, 'replace'); }); };
          if (S.settings.pin) afterUnlock.push(go); else go();
        }
      } catch (e) { }
    }
    // daily automatic backup
    if (S.tx.length && (!S.settings.lastSnapshot || Date.now() - S.settings.lastSnapshot > 864e5)) snapshot('Daily automatic backup');
    if (S.tx.length) requestPersist();
    if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) navigator.serviceWorker.register('sw.js').catch(function () { });
  }

  // expose for testing in the browser console
  window.Spendly = { state: S, store: Store, exportData: exportData, version: VERSION };
  boot();
})();
