'use strict';

// ---------- List picker (reciters, surahs) ----------
// A panel with a title, a search bar and a list, used with the remote control.
// app.js sends its keydown events here through Picker.key(e) while the picker is open.
//
// Picker.open({
//   title: 'اختر القارئ',
//   items: [{ label: 'البقرة', num: 2, sub: 'مرتل', search: 'al-baqarah baqara cow', disabled: false }],
//   selected: 1,                    // index of the current item (gets the mark), or -1
//   onPick: function (index) {},    // index in items; the picker is closed first
//   onClose: function () {},        // closed without a pick (Back key)
//   noSearch: false,                // true: no search bar (short lists, e.g. the settings)
//   focus: 0                        // optional: the item that gets the focus first (default: selected)
// });

var Picker = (function () {
  var ROW = 80;   // row height in px (the same as .pk-item in picker.css)
  var PAD = 8;    // padding at the top and bottom of the list (the same as .pk-list)
  var PAGE = 8;   // rows for Page Up / Page Down
  var SCROLL_MS = 160;
  var OPEN_GUARD_MS = 400; // OK / click right after open is the same press that opened the list
  var IDLE_MS = 60000;     // close without a pick after this time with no key (unattended TV)

  var root = null, titleEl, countEl, searchEl, input, listEl, emptyEl;
  var opts = null, hays = [], view = [], rows = [];
  var focus = 0;          // position in view, or -1 for the search bar
  var opened = false, listH = 0;
  var myBlur = false, autoBlurAt = 0;
  var digits = '', digitsAt = 0;
  var sc = { target: 0, from: 0, start: 0, raf: 0 };
  var lastMouse = '';
  var openedAt = 0, idleTimer = null;

  // ---------- Search text normalization ----------
  // Arabic: no tashkeel, one form of alif/ya/ta marbuta. Latin: no accents, no articles
  // ("al-", "an-", ...), no double letters, no final "h" after a vowel, q = k.
  // So "بقره" finds "البقرة", and "Al-Baqarah" finds "baqara".

  function digit(base) {
    return function (c) { return String(c.charCodeAt(0) - base); };
  }

  function norm(s) {
    s = String(s == null ? '' : s).toLowerCase();
    if (s.normalize) s = s.normalize('NFD');
    s = s.replace(/[\u0300-\u036F\u064B-\u065F\u0670\u0640\u06D6-\u06ED]/g, '');
    s = s.replace(/[\u0623\u0625\u0622\u0671]/g, '\u0627') // أ إ آ ٱ -> ا
      .replace(/\u0629/g, '\u0647')                       // ة -> ه
      .replace(/\u0649/g, '\u064A')                       // ى -> ي
      .replace(/\u0624/g, '\u0648')                       // ؤ -> و
      .replace(/\u0626/g, '\u064A');                      // ئ -> ي
    s = s.replace(/[\u0660-\u0669]/g, digit(0x660)).replace(/[\u06F0-\u06F9]/g, digit(0x6F0));
    s = s.replace(/['`\u2018\u2019\u02BE\u02BF\u00B4]/g, '');
    s = s.replace(/\b(?:al|el|ul|an|ar|as|ash|at|ath|ad|adh|az|en|er|es|et)-/g, ' ');
    s = s.replace(/[-_.]/g, '');
    s = s.replace(/[^a-z0-9\u0621-\u064A ]+/g, ' ');
    s = s.replace(/ee/g, 'i').replace(/oo|ou/g, 'u').replace(/q/g, 'k');
    s = s.replace(/([a-z])\1+/g, '$1');
    s = s.replace(/([aeiou])h\b/g, '$1');
    s = s.replace(/\b(?:al|el)(?=[a-z]{3})/g, '');                  // "albakara" -> "bakara"
    s = s.replace(/\b(?:al|el|an|ar|as|ash|at|ad|az)\b/g, ' ');     // "al bakara" -> "bakara"
    return s.replace(/\s+/g, ' ').replace(/^ | $/g, '');
  }

  // Remove the Arabic article "ال" at the start of each word.
  function bare(s) {
    return s.replace(/(^| )\u0627\u0644(?=\S\S)/g, '$1');
  }

  function prepQuery(text) {
    var q = norm(text);
    if (/^(?:\u0633\u0648\u0631\u0647|sura|surat|sure)$/.test(q)) return ''; // only the word "سورة"
    return q.replace(/^(?:\u0633\u0648\u0631\u0647|sura|surat|sure) /, '');
  }

  // 0 = exact name (or number), 1 = name starts with the query, 2 = other match.
  function rank(i, q, qb, isNum) {
    var h = hays[i];
    if (isNum) return opts.items[i].num === +q ? 0 : 2;
    if (h.name === qb) return 0;
    return h.name.indexOf(qb) === 0 ? 1 : 2;
  }

  function matches(i, q, qb, words, isNum) {
    var h = hays[i], num = opts.items[i].num;
    if (isNum && num != null && String(num).indexOf(q) === 0) return true;
    if (h.raw.indexOf(q) >= 0 || h.bare.indexOf(qb) >= 0) return true;
    // Same text without spaces: "عبدالباسط" finds "عبد الباسط", "yasin" finds "ya sin".
    if (h.tight.indexOf(q.replace(/ /g, '')) >= 0) return true;
    if (words.length < 2) return false;
    for (var w = 0; w < words.length; w++) {
      if (h.raw.indexOf(words[w]) < 0 && h.bare.indexOf(bare(words[w])) < 0) return false;
    }
    return true;
  }

  function filter(text) {
    var q = prepQuery(text), n = opts.items.length, qb = bare(q), isNum = /^\d+$/.test(q);
    var found = [];
    for (var i = 0; i < n; i++) {
      if (!q || matches(i, q, qb, q.split(' '), isNum)) found.push({ i: i, r: q ? rank(i, q, qb, isNum) : 0 });
    }
    // Best matches first ("ق" shows Qaf first), else the list order.
    found.sort(function (a, b) { return a.r - b.r || a.i - b.i; });
    view = found.map(function (x) { return x.i; });
    render();
  }

  // ---------- DOM ----------

  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function build() {
    root = document.createElement('div');
    root.id = 'picker';
    root.innerHTML =
      '<div class="pk-head"><div class="pk-title"></div><div class="pk-count"></div></div>' +
      '<div class="pk-search"><span class="pk-icon"></span>' +
      '<input type="text" dir="rtl" autocomplete="off" spellcheck="false" ' +
      'placeholder="ابحث بالعربية أو English"></div>' +
      '<div class="pk-list"></div>' +
      '<div class="pk-empty">لا توجد نتائج</div>';
    document.body.appendChild(root);
    titleEl = root.querySelector('.pk-title');
    countEl = root.querySelector('.pk-count');
    searchEl = root.querySelector('.pk-search');
    input = root.querySelector('input');
    listEl = root.querySelector('.pk-list');
    emptyEl = root.querySelector('.pk-empty');

    input.addEventListener('input', function () {
      filter(input.value);
      setFocus(-1);
    });
    input.addEventListener('focus', function () {
      searchEl.classList.add('typing');
      setFocus(-1);
    });
    input.addEventListener('blur', function () {
      searchEl.classList.remove('typing');
      // Blur that the app did not do: the system keyboard closed, maybe on a Back press.
      if (!myBlur) autoBlurAt = Date.now();
    });

    // Magic Remote pointer: hover moves the focus, click picks.
    root.addEventListener('mousemove', function (e) {
      idle();
      var pos = e.screenX + ',' + e.screenY;
      if (pos === lastMouse) return; // the list moved under a still pointer
      lastMouse = pos;
      var row = e.target.closest ? e.target.closest('.pk-item') : null;
      if (row) setFocus(+row.getAttribute('data-k'), 'none');
      else if (searchEl.contains(e.target) && document.activeElement !== input) setFocus(-1);
    });
    listEl.addEventListener('click', function (e) {
      if (Date.now() - openedAt < OPEN_GUARD_MS) return;
      var row = e.target.closest ? e.target.closest('.pk-item') : null;
      if (row) pick(view[+row.getAttribute('data-k')]);
    });
    searchEl.addEventListener('click', startTyping);
    listEl.addEventListener('wheel', stopScroll);
  }

  function render() {
    var html = [], items = opts.items;
    for (var k = 0; k < view.length; k++) {
      var i = view[k], it = items[i];
      html.push('<div class="pk-item' + (i === opts.selected ? ' sel' : '') +
        (it.disabled ? ' dis' : '') + '" data-k="' + k + '">' +
        (it.num != null ? '<span class="pk-num">' + esc(it.num) + '</span>' : '') +
        '<span class="pk-text"><span class="pk-label">' + esc(it.label) + '</span>' +
        (it.sub ? '<span class="pk-sub">' + esc(it.sub) + '</span>' : '') + '</span>' +
        '<span class="pk-mark"></span></div>');
    }
    listEl.innerHTML = html.join('');
    rows = listEl.children;
    focus = -1;
    emptyEl.style.display = view.length ? 'none' : 'block';
    countEl.textContent = view.length === items.length ? String(items.length) :
      view.length + ' / ' + items.length;
    stopScroll();
    listEl.scrollTop = 0;
    sc.target = 0;
  }

  // ---------- Focus and scroll ----------

  // how: 'near' (default) keeps the row in view with a margin, 'center' centers it,
  // 'none' does not scroll (pointer hover).
  function setFocus(k, how, instant) {
    if (focus >= 0 && rows[focus]) rows[focus].classList.remove('focus');
    focus = k;
    if (k < 0) {
      searchEl.classList.add('focus');
      if (how !== 'none') scrollTo(0);
      return;
    }
    searchEl.classList.remove('focus');
    if (!rows[k]) return;
    rows[k].classList.add('focus');
    if (how === 'none') return;
    var top = PAD + k * ROW;
    if (how === 'center') { scrollTo(top - (listH - ROW) / 2, instant); return; }
    var base = sc.raf ? sc.target : listEl.scrollTop, m = Math.min(ROW * 1.5, (listH - ROW) / 2);
    if (top - m < base) scrollTo(top - m);
    else if (top + ROW + m > base + listH) scrollTo(top + ROW + m - listH);
  }

  function scrollTo(y, instant) {
    var max = Math.max(0, PAD * 2 + view.length * ROW - listH);
    y = Math.max(0, Math.min(max, Math.round(y)));
    if (instant) { stopScroll(); listEl.scrollTop = y; sc.target = y; return; }
    if (y === sc.target && sc.raf) return;
    sc.target = y;
    sc.from = listEl.scrollTop;
    sc.start = Date.now();
    if (!sc.raf) sc.raf = requestAnimationFrame(scrollStep);
  }

  function scrollStep() {
    var p = Math.min(1, (Date.now() - sc.start) / SCROLL_MS), e = 1 - (1 - p) * (1 - p) * (1 - p);
    listEl.scrollTop = Math.round(sc.from + (sc.target - sc.from) * e);
    sc.raf = p < 1 ? requestAnimationFrame(scrollStep) : 0;
  }

  function stopScroll() {
    if (sc.raf) cancelAnimationFrame(sc.raf);
    sc.raf = 0;
  }

  // ---------- Actions ----------

  function startTyping() {
    setFocus(-1);
    input.focus();
    if (document.activeElement === input) searchEl.classList.add('typing');
  }

  function stopTyping() {
    if (document.activeElement !== input) return;
    myBlur = true;
    input.blur();
    myBlur = false;
    searchEl.classList.remove('typing');
  }

  function pick(i) {
    var it = opts && opts.items[i];
    if (!it || it.disabled) return;
    var cb = opts.onPick;
    close();
    if (cb) cb(i);
  }

  function cancel() {
    var cb = opts.onClose;
    close();
    if (cb) cb();
  }

  // Number keys: jump to the item with this num ("1", "8" within 1 s -> 18).
  function typeDigit(d) {
    var now = Date.now();
    digits = (now - digitsAt < 1000 ? digits : '') + d;
    digitsAt = now;
    var k = findNum(+digits);
    if (k < 0 && digits.length > 1) { digits = String(d); k = findNum(d); }
    if (k >= 0) setFocus(k, 'center');
  }

  function findNum(n) {
    for (var k = 0; k < view.length; k++) {
      if (opts.items[view[k]].num === n) return k;
    }
    return -1;
  }

  function idle() {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(function () { if (opened) cancel(); }, IDLE_MS);
  }

  // ---------- Public interface ----------

  function open(o) {
    if (!root) build();
    stopTyping();
    opts = o;
    opts.items = opts.items || [];
    if (opts.selected == null) opts.selected = -1;
    hays = opts.items.map(function (it) {
      var raw = norm(it.label) + ' ' + norm(it.sub) + ' ' + norm(it.search);
      return { raw: raw, bare: bare(raw), tight: raw.replace(/ /g, ''), name: bare(norm(it.label)) };
    });
    titleEl.textContent = opts.title || '';
    searchEl.style.display = opts.noSearch ? 'none' : '';
    input.value = '';
    digits = '';
    root.style.display = 'flex';
    opened = true;
    openedAt = Date.now();
    idle();
    filter('');
    listH = listEl.clientHeight;
    var k = view.indexOf(opts.focus != null ? opts.focus : opts.selected);
    setFocus(k >= 0 ? k : 0, 'center', true);
  }

  function close() {
    if (!opened) return;
    stopTyping();
    stopScroll();
    clearTimeout(idleTimer);
    opened = false;
    root.style.display = 'none';
    listEl.innerHTML = '';
    rows = [];
    view = [];
    opts = null;
  }

  function key(e) {
    if (!opened) return false;
    var c = e.keyCode;
    idle();

    // Typing in the search bar: the input gets letters, digits, Backspace and Left/Right.
    if (document.activeElement === input) {
      if (c === 13 || c === 40) {
        e.preventDefault();
        stopTyping();
        setFocus(view.length ? 0 : -1);
      } else if (c === 461 || c === 27) {
        e.preventDefault();
        stopTyping();
      }
      return true;
    }

    switch (c) {
      case 461:
      case 27:
        e.preventDefault();
        // The system keyboard closed itself on this Back press: keep the picker open.
        if (Date.now() - autoBlurAt < 500) break;
        cancel();
        break;
      case 38:
        e.preventDefault();
        if (focus > 0) setFocus(focus - 1);
        else if (focus === 0 && !opts.noSearch) setFocus(-1);
        break;
      case 40:
        e.preventDefault();
        if (focus < view.length - 1) setFocus(focus + 1);
        break;
      case 33:
        e.preventDefault();
        if (focus > 0) setFocus(Math.max(0, focus - PAGE));
        else if (focus === 0 && !opts.noSearch) setFocus(-1);
        break;
      case 34:
        e.preventDefault();
        if (view.length) setFocus(Math.min(view.length - 1, focus + PAGE));
        break;
      case 13:
        e.preventDefault();
        // A held OK (key repeat) or the press that opened the list must not pick.
        if (e.repeat || Date.now() - openedAt < OPEN_GUARD_MS) break;
        if (focus < 0) startTyping();
        else pick(view[focus]);
        break;
      default:
        if (c >= 48 && c <= 57) typeDigit(c - 48);
        else if (c >= 96 && c <= 105) typeDigit(c - 96); // number pad
    }
    return true; // the picker is modal: app.js does nothing else with the key
  }

  return {
    open: open,
    close: close,
    isOpen: function () { return opened; },
    key: key
  };
})();
