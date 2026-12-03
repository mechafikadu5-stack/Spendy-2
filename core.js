/* Spendly core: CBE SMS parsing, categorization, balances, budgets and analytics.
   Pure functions only (no DOM, no storage) so it can be tested on its own. */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Core = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* ---------------- small helpers ---------------- */
  function r2(n) { return Math.round((+n + Number.EPSILON) * 100) / 100; }
  function isNum(v) { return v !== null && v !== undefined && v !== '' && !isNaN(+v); }
  function num(s) { return parseFloat(String(s).replace(/,/g, '')); }

  // cyrb53 string hash -> stable fingerprint for duplicate detection
  function hash(str) {
    var h1 = 0xdeadbeef, h2 = 0x41c6ce57;
    for (var i = 0; i < str.length; i++) {
      var ch = str.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return 'h' + (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
  }

  function fingerprint(text) {
    return hash(String(text).toLowerCase()
      .replace(/https?:\/\/\S+/g, '')
      .replace(/[^a-z0-9.]/g, ''));
  }

  /* ---------------- money extraction ---------------- */
  var NUM = '([0-9]{1,3}(?:,[0-9]{3})+(?:\\.[0-9]+)?|[0-9]+(?:\\.[0-9]+)?)';
  var MONEY_RE = new RegExp(
    '(?<![A-Za-z])(?:ETB|Birr|Br\\.?)\\s*' + NUM + '|' + NUM + '\\s*(?:ETB|Birr|Br)(?![A-Za-z])', 'gi');

  function labelFor(seg) {
    var s = seg.toLowerCase();
    if (/balance|\bbal\b|available/.test(s)) return 'balance';
    if (/\bvat\b|\btax\b/.test(s)) return 'vat';
    if (/\btotal\b/.test(s)) return 'total';
    if (/fee|charge|commission|s\.?\s?chg|levy/.test(s)) return 'fee';
    return 'amount';
  }

  function extractMoney(text) {
    var out = [], m, prevEnd = 0;
    MONEY_RE.lastIndex = 0;
    while ((m = MONEY_RE.exec(text))) {
      var raw = m[1] || m[2];
      var seg = text.slice(prevEnd, m.index);
      if (seg.length > 70) seg = seg.slice(-70);
      out.push({ value: num(raw), index: m.index, end: m.index + m[0].length, seg: seg, label: labelFor(seg) });
      prevEnd = m.index + m[0].length;
    }
    return out;
  }

  /* ---------------- dates ---------------- */
  var MON = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
  var MON_RE = '(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\.?';

  function validYMD(y, mo, d) {
    if (!(mo >= 1 && mo <= 12 && d >= 1 && d <= 31 && y >= 2000 && y <= 2100)) return false;
    var dt = new Date(y, mo - 1, d);
    return dt.getMonth() === mo - 1;
  }

  function extractDate(t, now) {
    var y, mo, d, m;
    if ((m = t.match(/\b(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})\b/))) { y = +m[1]; mo = +m[2]; d = +m[3]; }
    else if ((m = t.match(/\b(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{4}|\d{2})\b/))) {
      d = +m[1]; mo = +m[2]; y = +m[3];
      if (y < 100) y += 2000;
      if (mo > 12 && d <= 12) { var tmp = d; d = mo; mo = tmp; }
    }
    else if ((m = t.match(new RegExp('\\b(\\d{1,2})(?:st|nd|rd|th)?[\\s\\-\\/]*' + MON_RE + '[\\s\\-\\/,]*(\\d{4}|\\d{2})\\b', 'i')))) {
      d = +m[1]; mo = MON[m[2].toLowerCase()]; y = +m[3]; if (y < 100) y += 2000;
    }
    else if ((m = t.match(new RegExp('\\b' + MON_RE + '\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})\\b', 'i')))) {
      mo = MON[m[1].toLowerCase()]; d = +m[2]; y = +m[3];
    }
    if (!y || !validYMD(y, mo, d)) return null;
    var hh = 12, mi = 0, ss = 0, hasTime = false;
    var tm = t.match(/\b(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\s*([AaPp])\.?[Mm]\.?)?/);
    if (tm && +tm[1] < 24 && +tm[2] < 60) {
      hh = +tm[1]; mi = +tm[2]; ss = tm[3] ? +tm[3] : 0; hasTime = true;
      if (tm[4]) { var pm = tm[4].toLowerCase() === 'p'; if (pm && hh < 12) hh += 12; if (!pm && hh === 12) hh = 0; }
    }
    var date = new Date(y, mo - 1, d, hh, mi, ss);
    // a date in the future is probably month/day swapped
    if (now && date.getTime() > now.getTime() + 864e5 && d <= 12 && validYMD(y, d, mo)) {
      date = new Date(y, d - 1, mo, hh, mi, ss);
    }
    return { date: date, hasTime: hasTime };
  }

  /* ---------------- type / kind / party ---------------- */
  function detectType(l) {
    var c = l.search(/\bcredited\b/), d = l.search(/\bdebited\b/);
    if (c >= 0 || d >= 0) {
      if (c < 0) return 'debit';
      if (d < 0) return 'credit';
      return c < d ? 'credit' : 'debit';
    }
    if (/\b(?:to|into) your (?:account|a\/c)\b|\byou(?: have)? received\b|\breceived\b|\bdeposit(?:ed)?\b|\brefund|\brevers(?:ed|al)\b|\bincoming\b/.test(l)) return 'credit';
    if (/\bwithdrawn\b|\bwithdrawal\b|\btransferr?ed\b|\btransfer\b|\bsent\b|\bpaid\b|\bpayment\b|\bpurchase|\bfrom your (?:account|a\/c)\b|\bcharged\b/.test(l)) return 'debit';
    return null;
  }

  function detectKind(l) {
    if (/\batm\b|withdr/.test(l)) return 'withdrawal';
    if (/deposit/.test(l)) return 'deposit';
    if (/airtime|top ?-?up|recharge|mobile package/.test(l)) return 'airtime';
    if (/telebirr|m-?pesa|wallet|cbe ?birr/.test(l)) return 'wallet';
    if (/\bpos\b|purchase|merchant|\bpaid\b|payment|\bbill\b/.test(l)) return 'payment';
    if (/transf|\bsent\b|\bfrom\s+[a-z]/.test(l)) return 'transfer';
    return 'other';
  }

  var STOP = "(?=\\s+(?:on|at|with|from|to|via|ref|for|using|and|your|has|is|by|in)\\b|\\s*[,;(]|\\.(?:\\s|$)|\\s*$)";
  var NAME = "([A-Za-z][A-Za-z.'&-]*(?:\\s+[A-Za-z][A-Za-z.'&-]*){0,4}?)";
  var FROM_RE = new RegExp("\\bfrom\\s+(?!your\\b|account\\b|a\\/c\\b|the\\b)" + NAME + STOP, 'i');
  var TO_RE = new RegExp("\\bto\\s+(?!your\\b|account\\b|a\\/c\\b|the\\b|be\\b)" + NAME + STOP, 'i');
  var AT_RE = new RegExp("\\bat\\s+(?!\\d)" + NAME + STOP, 'i');
  var TO_ACC_RE = /\bto\s+(?:account|a\/c)?\s*(?:no\.?\s*)?(\d[\d*xX]{5,})/i;

  function cleanName(s) {
    if (!s) return '';
    s = s.replace(/\s+/g, ' ').trim().replace(/[.,;:\-]+$/, '');
    if (s.length < 2) return '';
    if (/^(your|you|the|customer|account|a\/c|banking|cbe|us|me|it|this|that|his|her)\b/i.test(s)) return '';
    return s;
  }

  function extractParty(t, type) {
    var m;
    if (type === 'credit') {
      m = t.match(FROM_RE); if (m) return cleanName(m[1]);
    } else {
      m = t.match(TO_RE); if (m && cleanName(m[1])) return cleanName(m[1]);
      m = t.match(TO_ACC_RE); if (m) return 'A/C ' + m[1];
      m = t.match(AT_RE); if (m) return cleanName(m[1]);
    }
    return '';
  }

  function extractRef(t) {
    var m = t.match(/\bRef(?:erence)?\.?\s*(?:No\.?|Number|#|ID)?\s*[:\-]?\s*([A-Z0-9]{6,})/i);
    if (m && /\d/.test(m[1])) return m[1].toUpperCase();
    m = t.match(/\b(?:Txn|Transaction)\s*(?:ID|No\.?|Ref)\s*[:\-]?\s*([A-Z0-9]{6,})/i);
    if (m && /\d/.test(m[1])) return m[1].toUpperCase();
    m = t.match(/[?&]id=([A-Z0-9]{6,})/i);
    if (m) return m[1].toUpperCase();
    m = t.match(/\b(FT[A-Z0-9]{8,})\b/i);
    if (m) return m[1].toUpperCase();
    return '';
  }

  function describe(kind, type, party) {
    switch (kind) {
      case 'withdrawal': return 'Cash withdrawal' + (party ? ' · ' + party : '');
      case 'deposit': return 'Cash deposit';
      case 'airtime': return 'Airtime / mobile top-up';
      case 'wallet': return type === 'credit' ? 'From mobile wallet' : 'To mobile wallet' + (party ? ' · ' + party : '');
      case 'payment': return 'Payment' + (party ? ' to ' + party : '');
      case 'transfer': return type === 'credit' ? (party ? 'Received from ' + party : 'Incoming transfer') : (party ? 'Transfer to ' + party : 'Outgoing transfer');
      default:
        if (party) return (type === 'credit' ? 'From ' : 'To ') + party;
        return type === 'credit' ? 'Money received' : 'Account debit';
    }
  }

  /* ---------------- the SMS parser ---------------- */
  function normalize(text) {
    return String(text || '').replace(/ /g, ' ').replace(/[‘’]/g, "'").replace(/\s+/g, ' ').trim();
  }

  function parseSms(text, opts) {
    opts = opts || {};
    var now = opts.now || new Date();
    var raw = String(text || '').trim();
    var t = normalize(raw);
    var res = {
      raw: raw, hash: fingerprint(t), type: null, kind: 'other', amount: null, fee: 0, total: null,
      balance: null, date: null, dateEstimated: true, ref: '', party: '', account: '',
      description: '', warnings: [], recognized: false
    };
    var ref = extractRef(t);
    var body = t.replace(/https?:\/\/\S+/g, ' ').replace(/\s+/g, ' ');
    var l = body.toLowerCase();

    var money = extractMoney(body);
    var amount = null, fee = 0, total = null, balance = null, feeIncluded = false;
    money.forEach(function (m) {
      if (m.label === 'amount' && amount === null) amount = m.value;
      else if (m.label === 'fee' || m.label === 'vat') { fee += m.value; if (/includ/i.test(m.seg)) feeIncluded = true; }
      else if (m.label === 'total' && total === null) total = m.value;
      else if (m.label === 'balance') balance = m.value;
    });
    fee = r2(fee);
    if (amount === null && total !== null) amount = r2(total - fee);
    if (amount !== null && total !== null && fee === 0 && total > amount) fee = r2(total - amount);
    if (feeIncluded && total === null && amount !== null && fee > 0 && amount > fee) amount = r2(amount - fee);
    if (amount !== null && amount <= 0 && money.length) { res.warnings.push('Amount is zero'); }

    res.type = detectType(l);
    res.kind = detectKind(l);
    res.amount = amount !== null ? r2(amount) : null;
    res.fee = fee;
    res.total = total;
    res.balance = balance !== null ? r2(balance) : null;
    res.ref = ref;
    res.party = res.type ? extractParty(body, res.type) : '';
    var acc = body.match(/\b(\d{1,4}[*xX]{3,}\d{2,6})\b/);
    res.account = acc ? acc[1] : '';

    var dt = extractDate(body, now);
    if (dt) { res.date = dt.date.toISOString(); res.hasTime = dt.hasTime; res.dateEstimated = false; }
    else { res.date = (opts.receivedAt || now).toISOString(); res.dateEstimated = true; }

    if (!money.length) res.warnings.push('No ETB amount found');
    else if (res.amount === null) res.warnings.push('Could not tell which number is the transaction amount');
    if (!res.type) res.warnings.push('Could not tell if money came in or went out');
    if (res.dateEstimated) res.warnings.push('No date in message, using today');
    if (res.balance === null && money.length) res.warnings.push('No balance in message');
    if (res.amount !== null && res.balance !== null && res.amount === res.balance && money.filter(function (m) { return m.label === 'amount'; }).length === 0) {
      res.amount = null; res.warnings.push('Only the balance was found');
    }
    res.recognized = res.amount !== null && res.amount > 0 && !!res.type;
    res.description = res.recognized ? describe(res.kind, res.type, res.party) : 'Unrecognized message';
    return res;
  }

  // Split pasted text that may contain several SMS messages.
  function splitMessages(text) {
    text = String(text || '').replace(/\r/g, '').trim();
    if (!text) return [];
    var chunks = [];
    text.split(/\n\s*\n+/).forEach(function (p) {
      p.split(/(?=\bDear\s)/i).forEach(function (s) { s = s.trim(); if (s) chunks.push(s); });
    });
    // short lines without money (e.g. a sender name "CBE" or a date line) are merged into the next message;
    // longer non-bank texts stay separate so they can be shown as "not recognized"
    var out = [], carry = '';
    chunks.forEach(function (c) {
      MONEY_RE.lastIndex = 0;
      if (!MONEY_RE.test(c)) {
        if (c.length <= 20) carry += (carry ? ' ' : '') + c;
        else out.push(c);
        return;
      }
      out.push((carry ? carry + ' ' : '') + c); carry = '';
    });
    if (carry) { if (out.length) out[out.length - 1] += ' ' + carry; else out.push(carry); }
    MONEY_RE.lastIndex = 0;
    return out;
  }

  /* ---------------- duplicates ---------------- */
  function findDuplicate(p, list) {
    for (var i = 0; i < list.length; i++) {
      var t = list[i];
      if (t.hash && p.hash && t.hash === p.hash) return { tx: t, reason: 'This exact SMS was already imported' };
    }
    if (p.ref) for (i = 0; i < list.length; i++) {
      if (list[i].ref && list[i].ref === p.ref) return { tx: list[i], reason: 'Same reference number (' + p.ref + ')' };
    }
    if (isNum(p.balance) && isNum(p.amount)) for (i = 0; i < list.length; i++) {
      t = list[i];
      if (t.type === p.type && r2(t.amount) === r2(p.amount) && isNum(t.balance) && r2(t.balance) === r2(p.balance))
        return { tx: t, reason: 'Same amount and same balance after' };
    }
    if (!p.dateEstimated && isNum(p.amount)) for (i = 0; i < list.length; i++) {
      t = list[i];
      if (t.type === p.type && r2(t.amount) === r2(p.amount) && Math.abs(new Date(t.date) - new Date(p.date)) < 120000)
        return { tx: t, reason: 'Same amount at the same time' };
    }
    return null;
  }

  /* ---------------- categories ---------------- */
  var DEFAULT_CATEGORIES = [
    { id: 'food', name: 'Food', icon: '🍽️', color: '#E8833A', kind: 'expense' },
    { id: 'transport', name: 'Transportation', icon: '🚌', color: '#3B82C4', kind: 'expense' },
    { id: 'education', name: 'Education', icon: '📚', color: '#7C5CC4', kind: 'expense' },
    { id: 'internet', name: 'Internet & Mobile Data', icon: '📶', color: '#1AA3A3', kind: 'expense' },
    { id: 'care', name: 'Personal Care', icon: '🧴', color: '#D15C8B', kind: 'expense' },
    { id: 'clothing', name: 'Clothing', icon: '👕', color: '#B0794A', kind: 'expense' },
    { id: 'health', name: 'Healthcare', icon: '💊', color: '#D64545', kind: 'expense' },
    { id: 'entertainment', name: 'Entertainment', icon: '🎬', color: '#C4A21A', kind: 'expense' },
    { id: 'accommodation', name: 'Accommodation', icon: '🏠', color: '#4F7A5A', kind: 'expense' },
    { id: 'family', name: 'Family', icon: '👪', color: '#C46A5C', kind: 'expense' },
    { id: 'shopping', name: 'Shopping', icon: '🛍️', color: '#5B6EE1', kind: 'expense' },
    { id: 'cash', name: 'Cash Withdrawal', icon: '🏧', color: '#6B7A8F', kind: 'expense' },
    { id: 'other', name: 'Other', icon: '📦', color: '#8A94A6', kind: 'expense' },
    { id: 'allowance', name: 'Allowance & Family Support', icon: '💝', color: '#12936B', kind: 'income' },
    { id: 'scholarship', name: 'Scholarship', icon: '🎓', color: '#2E8B57', kind: 'income' },
    { id: 'work', name: 'Work Income', icon: '💼', color: '#1F9E89', kind: 'income' },
    { id: 'income_other', name: 'Other Income', icon: '💰', color: '#3FA34D', kind: 'income' }
  ];

  var KEYWORDS = [
    ['cash', ['atm', 'withdrawal', 'withdrawn', 'cash withdrawal']],
    ['internet', ['airtime', 'top up', 'topup', 'top-up', 'recharge', 'ethio telecom', 'ethiotelecom', 'safaricom', 'data package', 'internet', 'wifi', 'wi-fi', 'mobile data', 'mobile package', 'bundle']],
    ['transport', ['taxi', 'ride', 'feres', 'zayride', 'bus', 'fuel', 'petrol', 'benzine', 'transport', 'bajaj', 'railway', 'lrt', 'ethiopian airlines', 'parking']],
    ['food', ['restaurant', 'cafe', 'café', 'coffee', 'pizza', 'burger', 'food', 'bakery', 'juice', 'injera', 'kitchen', 'lounge', 'canteen', 'cafeteria', 'meal', 'lunch', 'dinner', 'breakfast', 'buna', 'shai', 'snack', 'grocery', 'groceries']],
    ['education', ['university', 'college', 'school', 'tuition', 'registration fee', 'library', 'book', 'books', 'stationery', 'photocopy', 'printing', 'course', 'exam', 'academy', 'institute', 'udemy', 'coursera']],
    ['health', ['pharmacy', 'clinic', 'hospital', 'medical', 'medicine', 'drug store', 'health', 'laboratory', 'dental']],
    ['accommodation', ['rent', 'dorm', 'dormitory', 'apartment', 'guest house', 'pension', 'lodging', 'condominium', 'house rent']],
    ['care', ['salon', 'barber', 'beauty', 'cosmetic', 'cosmetics', 'spa', 'soap', 'shampoo', 'hair']],
    ['clothing', ['cloth', 'clothes', 'clothing', 'fashion', 'boutique', 'shoe', 'shoes', 'tailor', 'wear']],
    ['entertainment', ['cinema', 'movie', 'netflix', 'dstv', 'canal', 'game', 'games', 'gym', 'club', 'music', 'concert', 'spotify', 'youtube', 'football', 'betting']],
    ['shopping', ['supermarket', 'market', 'shop', 'store', 'mall', 'mart', 'minimarket', 'electronics', 'jumia']],
    ['family', ['family', 'mom', 'mother', 'father', 'dad', 'brother', 'sister']]
  ];
  var INCOME_KEYWORDS = [
    ['scholarship', ['scholarship', 'stipend', 'grant', 'bursary']],
    ['work', ['salary', 'payroll', 'wage', 'wages', 'freelance', 'payment for work']],
    ['allowance', ['allowance', 'pocket money', 'family', 'mom', 'dad']]
  ];

  function escRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
  function hasWord(text, kw) { return new RegExp('(?:^|[^a-z0-9])' + escRe(kw.toLowerCase()) + '(?![a-z0-9])').test(text); }

  // Returns a category id. User rules always win over built-in keywords.
  function categorize(info, rules, categories) {
    var text = [info.raw, info.party, info.description, info.notes].filter(Boolean).join(' ').toLowerCase();
    var valid = {};
    (categories || DEFAULT_CATEGORIES).forEach(function (c) { valid[c.id] = c; });
    var wantKind = info.type === 'credit' ? 'income' : 'expense';
    var rs = rules || [];
    for (var i = 0; i < rs.length; i++) {
      var r = rs[i];
      if (!r.keyword || !valid[r.category]) continue;
      if (text.indexOf(String(r.keyword).toLowerCase()) >= 0 && valid[r.category].kind === wantKind) return r.category;
    }
    var list = info.type === 'credit' ? INCOME_KEYWORDS : KEYWORDS;
    if (info.type !== 'credit' && info.kind === 'withdrawal') return 'cash';
    if (info.type !== 'credit' && info.kind === 'airtime') return 'internet';
    for (i = 0; i < list.length; i++) {
      for (var j = 0; j < list[i][1].length; j++) if (hasWord(text, list[i][1][j])) return list[i][0];
    }
    return info.type === 'credit' ? 'income_other' : 'other';
  }

  /* ---------------- dates helpers ---------------- */
  function startOfDay(d) { d = new Date(d); d.setHours(0, 0, 0, 0); return d; }
  function addDays(d, n) { d = new Date(d); d.setDate(d.getDate() + n); return d; }
  function startOfWeek(d) { d = startOfDay(d); var wd = (d.getDay() + 6) % 7; return addDays(d, -wd); }
  function startOfMonth(d) { d = new Date(d); return new Date(d.getFullYear(), d.getMonth(), 1); }
  function addMonths(d, n) { d = new Date(d); return new Date(d.getFullYear(), d.getMonth() + n, 1); }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function dayKey(d) { d = new Date(d); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function monthKey(d) { d = new Date(d); return d.getFullYear() + '-' + pad(d.getMonth() + 1); }
  function inRange(t, from, to) { var x = new Date(t.date).getTime(); return (!from || x >= +from) && (!to || x < +to); }

  /* ---------------- money flows ---------------- */
  function inflow(t) { return t.type === 'credit' ? (+t.amount || 0) : 0; }
  function outflow(t) { return (t.type === 'debit' ? (+t.amount || 0) : 0) + (+t.fee || 0); }
  // income | expense | transfer (cash withdrawals are transfers when the cash wallet is tracked)
  function flowKind(t, opts) {
    if (opts && opts.trackCash && t.category === 'cash' && t.type === 'debit' && t.account !== 'cash') return 'transfer';
    return t.type === 'credit' ? 'income' : 'expense';
  }
  function sortAsc(txs) {
    return txs.slice().sort(function (a, b) {
      return (new Date(a.date) - new Date(b.date)) || ((a.createdAt || 0) - (b.createdAt || 0));
    });
  }

  function totals(txs, opts) {
    var r = { income: 0, expense: 0, fees: 0, spent: 0, count: 0, transfers: 0 };
    txs.forEach(function (t) {
      r.count++;
      r.fees += +t.fee || 0;
      var k = flowKind(t, opts);
      if (k === 'income') r.income += +t.amount || 0;
      else if (k === 'expense') r.expense += +t.amount || 0;
      else r.transfers += +t.amount || 0;
    });
    r.income = r2(r.income); r.expense = r2(r.expense); r.fees = r2(r.fees);
    r.spent = r2(r.expense + r.fees); r.net = r2(r.income - r.spent);
    return r;
  }
  function spentOf(t, opts) { return (flowKind(t, opts) === 'expense' ? (+t.amount || 0) : 0) + (+t.fee || 0); }

  // Balance: the bank's own reported balance is the source of truth whenever an SMS includes one.
  function computeBalances(txs, st) {
    st = st || {};
    var trackCash = !!st.trackCash;
    var bank = isNum(st.openingBalance) ? +st.openingBalance : 0;
    var cash = isNum(st.openingCash) ? +st.openingCash : 0;
    var after = {}, lastHadBalance = false, anyReported = false, asOf = null, bankCount = 0;
    sortAsc(txs).forEach(function (t) {
      if (t.account === 'cash') {
        cash += inflow(t) - outflow(t);
        after[t.id] = r2(cash);
        return;
      }
      bankCount++;
      if (isNum(t.balance)) { bank = +t.balance; lastHadBalance = true; anyReported = true; asOf = t.date; }
      else { bank += inflow(t) - outflow(t); lastHadBalance = false; }
      after[t.id] = r2(bank);
      if (trackCash && t.category === 'cash' && t.type === 'debit') cash += +t.amount || 0;
    });
    return {
      bank: r2(bank), cash: r2(cash), total: r2(bank + (trackCash ? cash : 0)),
      source: bankCount === 0 ? 'opening' : lastHadBalance ? 'bank' : anyReported ? 'mixed' : 'calculated',
      asOf: asOf, after: after
    };
  }

  // Check whether a new SMS balance agrees with the previous transaction (detects missed SMS).
  function balanceCheck(p, txs) {
    if (!isNum(p.balance) || !isNum(p.amount) || !p.type) return null;
    var pd = new Date(p.date), prev = null;
    sortAsc(txs).forEach(function (t) { if (t.account !== 'cash' && new Date(t.date) <= pd && isNum(t.balance)) prev = t; });
    if (!prev) return null;
    var expected = r2(+prev.balance + (p.type === 'credit' ? +p.amount : -(+p.amount)) - (+p.fee || 0));
    var diff = r2(+p.balance - expected);
    return { ok: Math.abs(diff) < 0.05, expected: expected, diff: diff };
  }

  /* ---------------- analytics ---------------- */
  function analyze(txs, o) {
    o = o || {};
    var now = o.now || new Date();
    var list = txs.filter(function (t) { return inRange(t, o.from, o.to); });
    var tot = totals(list, o);
    var byCat = {}, byIncome = {}, daily = {}, weekday = [0, 0, 0, 0, 0, 0, 0];
    list.forEach(function (t) {
      var k = flowKind(t, o), s = spentOf(t, o);
      if (k === 'expense') byCat[t.category] = (byCat[t.category] || 0) + (+t.amount || 0);
      if (k === 'income') byIncome[t.category] = (byIncome[t.category] || 0) + (+t.amount || 0);
      if (+t.fee) byCat._fees = (byCat._fees || 0) + (+t.fee);
      if (s > 0) {
        var dk = dayKey(t.date);
        daily[dk] = (daily[dk] || 0) + s;
        weekday[(new Date(t.date).getDay() + 6) % 7] += s;
      }
    });
    function toArr(m) {
      return Object.keys(m).map(function (k) { return { id: k, amount: r2(m[k]) }; })
        .filter(function (x) { return x.amount > 0; }).sort(function (a, b) { return b.amount - a.amount; });
    }
    var highestDay = null;
    Object.keys(daily).forEach(function (k) { if (!highestDay || daily[k] > highestDay.amount) highestDay = { day: k, amount: r2(daily[k]) }; });
    var first = list.length ? sortAsc(list)[0].date : null;
    var start = o.from ? new Date(o.from) : (first ? startOfDay(first) : startOfDay(now));
    if (first && !o.from) start = startOfDay(first);
    var end = o.to && +o.to < +now ? new Date(o.to) : addDays(startOfDay(now), 1);
    var days = Math.max(1, Math.round((end - startOfDay(start)) / 864e5));
    var avgDaily = tot.spent / days;
    var cats = toArr(byCat);
    var topCat = cats.filter(function (c) { return c.id !== '_fees'; })[0] || null;
    return {
      list: list, totals: tot, byCategory: cats, byIncome: toArr(byIncome), daily: daily, weekday: weekday.map(r2),
      highestDay: highestDay, topCategory: topCat, days: days,
      avgDaily: r2(avgDaily), avgWeekly: r2(avgDaily * 7), avgMonthly: r2(avgDaily * 30.44)
    };
  }

  function monthlySeries(txs, n, now, opts) {
    var out = [];
    for (var i = n - 1; i >= 0; i--) {
      var from = addMonths(startOfMonth(now), -i), to = addMonths(from, 1);
      var tt = totals(txs.filter(function (t) { return inRange(t, from, to); }), opts);
      out.push({ key: monthKey(from), from: from, income: tt.income, spent: tt.spent });
    }
    return out;
  }

  function dailySeries(txs, n, now, opts) {
    var out = [], map = {};
    txs.forEach(function (t) { var s = spentOf(t, opts); if (s) { var k = dayKey(t.date); map[k] = (map[k] || 0) + s; } });
    for (var i = n - 1; i >= 0; i--) { var d = addDays(startOfDay(now), -i); out.push({ day: d, amount: r2(map[dayKey(d)] || 0) }); }
    return out;
  }

  /* ---------------- budgets ---------------- */
  function budgetStatus(txs, b, now, opts) {
    b = b || {};
    var warnAt = (b.warnAt || 80) / 100;
    var mFrom = startOfMonth(now), mTo = addMonths(mFrom, 1);
    var wFrom = startOfWeek(now), wTo = addDays(wFrom, 7);
    var month = txs.filter(function (t) { return inRange(t, mFrom, mTo); });
    var week = txs.filter(function (t) { return inRange(t, wFrom, wTo); });
    function st(limit, spent) {
      limit = +limit || 0; spent = r2(spent);
      var pct = limit > 0 ? spent / limit : 0;
      return { limit: limit, spent: spent, left: r2(limit - spent), pct: pct, state: !limit ? 'none' : pct >= 1 ? 'over' : pct >= warnAt ? 'near' : 'ok' };
    }
    var mt = totals(month, opts), wt = totals(week, opts);
    var cats = Object.keys(b.categories || {}).filter(function (k) { return +b.categories[k] > 0; }).map(function (id) {
      var spent = 0;
      month.forEach(function (t) { if (t.category === id && flowKind(t, opts) === 'expense') spent += +t.amount || 0; });
      var s = st(b.categories[id], spent); s.id = id; return s;
    });
    return { monthly: st(b.monthly, mt.spent), weekly: st(b.weekly, wt.spent), categories: cats, monthTotals: mt, weekTotals: wt };
  }

  function safeToSpend(bal, bs, b, now) {
    b = b || {};
    var reserve = +b.reserve || 0;
    var available = bal.total - reserve;
    var safe = available, limitedBy = 'balance';
    if (bs.monthly.limit > 0 && bs.monthly.left < safe) { safe = bs.monthly.left; limitedBy = 'monthly budget'; }
    safe = Math.max(0, r2(safe));
    var eom = addMonths(startOfMonth(now), 1);
    var daysLeft = Math.max(1, Math.round((eom - startOfDay(now)) / 864e5));
    var perDay = safe / daysLeft;
    if (bs.weekly.limit > 0) {
      var eow = addDays(startOfWeek(now), 7);
      var wDays = Math.max(1, Math.round((eow - startOfDay(now)) / 864e5));
      var wPer = Math.max(0, bs.weekly.left) / wDays;
      if (wPer < perDay) { perDay = wPer; limitedBy = 'weekly budget'; }
    }
    return { safe: safe, perDay: r2(perDay), daysLeft: daysLeft, reserve: reserve, available: r2(available), limitedBy: limitedBy };
  }

  function alerts(txs, bs, now, opts, catName) {
    var out = [];
    function push(level, text) { out.push({ level: level, text: text }); }
    [['monthly', 'monthly'], ['weekly', 'weekly']].forEach(function (p) {
      var s = bs[p[0]];
      if (s.state === 'over') push('danger', 'You have exceeded your ' + p[1] + ' budget by ETB ' + fmt(-s.left) + '.');
      else if (s.state === 'near') push('warn', 'You have used ' + Math.round(s.pct * 100) + '% of your ' + p[1] + ' budget.');
    });
    bs.categories.forEach(function (c) {
      var n = catName ? catName(c.id) : c.id;
      if (c.state === 'over') push('danger', n + ' is over budget by ETB ' + fmt(-c.left) + '.');
      else if (c.state === 'near') push('warn', n + ' has used ' + Math.round(c.pct * 100) + '% of its budget.');
    });
    // unusual spending: today vs. average of the previous 30 days
    var today = startOfDay(now);
    var prev = txs.filter(function (t) { return inRange(t, addDays(today, -30), today); });
    var activeDays = {};
    prev.forEach(function (t) { if (spentOf(t, opts) > 0) activeDays[dayKey(t.date)] = 1; });
    if (Object.keys(activeDays).length >= 5) {
      var avg = totals(prev, opts).spent / 30;
      var todaySpent = totals(txs.filter(function (t) { return inRange(t, today, addDays(today, 1)); }), opts).spent;
      if (todaySpent > Math.max(avg * 2.5, 100)) push('warn', 'Unusually high spending today: ETB ' + fmt(todaySpent) + ' (your daily average is ETB ' + fmt(avg) + ').');
    }
    return out;
  }

  function fmt(n) {
    n = +n || 0;
    var s = Math.abs(n).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return (n < 0 ? '-' : '') + s;
  }

  /* ---------------- recommendations ---------------- */
  function recommendations(txs, ctx) {
    var now = ctx.now || new Date(), opts = ctx.opts || {}, b = ctx.budgets || {};
    var name = ctx.catName || function (x) { return x; };
    var out = [];
    function add(level, text) { out.push({ level: level, text: text }); }
    var spending = txs.filter(function (t) { return spentOf(t, opts) > 0; });
    if (spending.length < 3) { add('info', 'Add or import a few more transactions and Spendly will start giving you personal recommendations.'); return out; }

    var mFrom = startOfMonth(now), lmFrom = addMonths(mFrom, -1);
    var thisM = analyze(txs, { from: mFrom, to: addMonths(mFrom, 1), now: now, trackCash: opts.trackCash });
    var lastM = analyze(txs, { from: lmFrom, to: mFrom, now: now, trackCash: opts.trackCash });
    var last90 = analyze(txs, { from: addDays(startOfDay(now), -90), now: now, trackCash: opts.trackCash });
    var base = thisM.totals.spent > 0 ? thisM : last90;

    var top = base.topCategory;
    if (top && base.totals.spent > 0) {
      var share = top.amount / base.totals.spent;
      if (share >= 0.4) add('warn', name(top.id) + ' takes ' + Math.round(share * 100) + '% of your spending. Small cuts here will have the biggest effect.');
      else add('info', 'Most of your money goes to ' + name(top.id) + ' (' + Math.round(share * 100) + '% of spending).');
    }
    if (lastM.totals.spent > 0 && thisM.totals.spent > 0) {
      var dayOfMonth = now.getDate();
      var dim = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
      var projected = thisM.totals.spent / dayOfMonth * dim;
      var ch = (projected - lastM.totals.spent) / lastM.totals.spent;
      if (ch > 0.2) add('warn', 'At your current pace you will spend about ETB ' + fmt(projected) + ' this month, ' + Math.round(ch * 100) + '% more than last month.');
      else if (ch < -0.1) add('good', 'You are on track to spend ' + Math.round(-ch * 100) + '% less than last month. Well done.');
      // category that grew the most
      var lastMap = {}; lastM.byCategory.forEach(function (c) { lastMap[c.id] = c.amount; });
      var grow = null;
      thisM.byCategory.forEach(function (c) {
        if (c.id === '_fees') return;
        var d = c.amount - (lastMap[c.id] || 0);
        if (d > 0 && (!grow || d > grow.d)) grow = { id: c.id, d: d };
      });
      if (grow && grow.d > 100) add('info', 'You have already spent ETB ' + fmt(grow.d) + ' more on ' + name(grow.id) + ' than in all of last month.');
    }
    var m = thisM.totals;
    if (m.income > 0 && m.spent > m.income) add('warn', 'This month you have spent ETB ' + fmt(m.spent - m.income) + ' more than you received.');
    else if (m.income > 0 && m.spent < m.income) add('good', 'You have kept ETB ' + fmt(m.income - m.spent) + ' of what you received this month (' + Math.round((1 - m.spent / m.income) * 100) + '%).');
    var f = last90.totals;
    if (f.fees > 0 && f.spent > 0 && (f.fees >= 50 || f.fees / f.spent > 0.02)) add('info', 'You paid ETB ' + fmt(f.fees) + ' in bank fees in the last 90 days. Combining several small transfers into fewer larger ones can reduce fees.');
    var small = last90.list.filter(function (t) { return flowKind(t, opts) === 'expense' && +t.amount < 50; });
    var smallSum = small.reduce(function (s, t) { return s + (+t.amount); }, 0);
    if (small.length >= 8 && f.spent > 0 && smallSum / f.spent > 0.15) add('info', small.length + ' small purchases under ETB 50 add up to ETB ' + fmt(smallSum) + ' in 90 days. Small spends add up.');
    var wd = last90.weekday, wkend = wd[5] + wd[6], wkday = wd[0] + wd[1] + wd[2] + wd[3] + wd[4];
    if (wkend / 2 > (wkday / 5) * 1.5 && wkend > 200) add('info', 'You spend more on weekends (avg ETB ' + fmt(wkend / 2) + ' per weekend day vs ETB ' + fmt(wkday / 5) + ' on weekdays).');
    if (!(+b.monthly > 0) && last90.avgMonthly > 0) add('info', 'Set a monthly budget to see how much you can safely spend. A good start is about ETB ' + fmt(Math.ceil(last90.avgMonthly * 0.9 / 50) * 50) + ' (10% below your average).');
    if (ctx.safe && ctx.safe.perDay <= 0 && (+b.monthly > 0 || +b.weekly > 0)) add('warn', 'You have reached your ' + ctx.safe.limitedBy + '. Try to pause non-essential spending until it resets.');
    else if (ctx.safe && ctx.safe.perDay > 0 && +b.monthly > 0) add('good', 'To stay within budget, keep daily spending under ETB ' + fmt(ctx.safe.perDay) + ' for the next ' + ctx.safe.daysLeft + ' days.');
    return out;
  }

  return {
    r2: r2, fmt: fmt, hash: hash, fingerprint: fingerprint, isNum: isNum,
    parseSms: parseSms, splitMessages: splitMessages, extractMoney: extractMoney, findDuplicate: findDuplicate,
    DEFAULT_CATEGORIES: DEFAULT_CATEGORIES, categorize: categorize,
    startOfDay: startOfDay, startOfWeek: startOfWeek, startOfMonth: startOfMonth, addDays: addDays, addMonths: addMonths,
    dayKey: dayKey, monthKey: monthKey, inRange: inRange, sortAsc: sortAsc,
    inflow: inflow, outflow: outflow, flowKind: flowKind, spentOf: spentOf, totals: totals,
    computeBalances: computeBalances, balanceCheck: balanceCheck, analyze: analyze,
    monthlySeries: monthlySeries, dailySeries: dailySeries, budgetStatus: budgetStatus,
    safeToSpend: safeToSpend, alerts: alerts, recommendations: recommendations
  };
});
