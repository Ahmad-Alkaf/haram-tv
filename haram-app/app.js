'use strict';

var CONFIG = {
  // The screen shows Jeddah prayer times. The azan follows the Makkah prayer times.
  // All times use Saudi time (UTC+3), not the TV clock time zone.
  jeddah: { lat: 21.4858, lng: 39.1925, cache: 'cal-' },
  makkah: { lat: 21.4225, lng: 39.8262, cache: 'mk-' },
  tz: 3,
  // Azan window around each Makkah prayer time (seconds). The live stream is about
  // 20-30 s late, so the window ends late. The Fajr azan is longer.
  azanBefore: 10,
  azanAfter: 330,
  azanAfterFajr: 420,
  // Setting 'azan + prayer': the Haram sound stays until this many minutes after the Makkah
  // azan time (the wait for the iqama + the prayer + a margin). These are estimates (no
  // official table found): a little long, so the prayer is not cut. Jumuah = Friday Dhuhr.
  prayerMin: { Fajr: 40, Dhuhr: 32, Asr: 30, Maghrib: 20, Isha: 32, Jumuah: 50 },
  fadeSec: 3,
  holdMin: 30, // a prayer stays selected on the screen until 30 min after its time
  // Live video quality ladder, best first (bw = Mbit/s needed). Like YouTube, the app starts at
  // 720p, goes up to 1080p when a speed test shows enough internet, and goes down one level
  // when the picture stops. 'sba' levels are variants of the official SBA (Aloula) stream; its
  // address has a token, so the app gets it from the Aloula player API. The API gives the DVR
  // playlist (6 h of segments, about 300 KB, loaded again every 6 s); the app uses the live
  // playlist of the same token instead (3 segments, under 1 KB).
  sbaApi: 'https://aloula.faulio.com/api/v1.1/channels/7/player',
  sbaMaxAgeH: 12, // the variant token is valid for 24 h; get a new one after 12 h
  levels: [
    { name: '1080p', sba: '_source', bw: 11.6 },
    { name: '720p', url: 'http://m.live.net.sa:1935/live/quran/playlist.m3u8', bw: 0.9 },
    { name: '480p', sba: '_480p', bw: 1.8 },
    { name: '360p', sba: '_360p', bw: 1.4 },
    { name: '256p', url: 'https://cdn-globecast.akamaized.net/live/eds/saudi_quran/hls_roku/index.m3u8', bw: 0.5 }
  ],
  startLevel: 1,
  upFactor: 1.4,        // go up to a level only if the speed test gives 1.4 x its bit rate
  upCheckMin: 10,       // minutes between tries to go up
  firstUpCheckSec: 20,  // first speed test after start
  // Quran: surah files of RECITERS (quran-data.js). The first start picks one of the first
  // 4 reciters at random, surah 1. Then the app continues from the saved position.
  firstReciters: 4,
  focusSec: 15, // the remote focus hides after this time without a key
  api: 'https://api.aladhan.com/v1/calendar/',
  reloadHour: 4 // reload the page once a day at this hour to clear memory
};

var PRAYERS = [
  { key: 'Fajr', name: 'الفجر' },
  { key: 'Sunrise', name: 'الشروق' },
  { key: 'Dhuhr', name: 'الظهر' },
  { key: 'Asr', name: 'العصر' },
  { key: 'Maghrib', name: 'المغرب' },
  { key: 'Isha', name: 'العشاء' }
];
var WEEKDAYS = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
var MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو',
  'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
var HIJRI_MONTHS = ['محرم', 'صفر', 'ربيع الأول', 'ربيع الآخر', 'جمادى الأولى', 'جمادى الآخرة',
  'رجب', 'شعبان', 'رمضان', 'شوال', 'ذو القعدة', 'ذو الحجة'];

var $ = function (id) { return document.getElementById(id); };
var startedAt = Date.now();

// ---------- Time helpers (Jeddah time through UTC getters) ----------

function jeddahNow() {
  return new Date(Date.now() + CONFIG.tz * 3600 * 1000);
}
function pad(n) { return (n < 10 ? '0' : '') + n; }
function ymKey(d) { return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1); }
function addDays(d, n) { return new Date(d.getTime() + n * 86400 * 1000); }

function fmt12(mins) {
  var h = Math.floor(mins / 60) % 24, m = Math.round(mins % 60);
  if (m === 60) { m = 0; h = (h + 1) % 24; }
  var h12 = h % 12 === 0 ? 12 : h % 12;
  return h12 + ':' + pad(m);
}

// ---------- Prayer times: API (Umm al-Qura) with cache, and local fallback ----------

function cacheGet(key) {
  try { return JSON.parse(localStorage.getItem(key)); } catch (e) { return null; }
}
function cacheSet(key, val) {
  try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) { /* storage full or blocked */ }
}

function toMins(s) {
  var m = /(\d+):(\d+)/.exec(s || '');
  return m ? (+m[1]) * 60 + (+m[2]) : null;
}

function fetchMonth(d, loc) {
  var key = loc.cache + ymKey(d);
  var url = CONFIG.api + d.getUTCFullYear() + '/' + (d.getUTCMonth() + 1) +
    '?latitude=' + loc.lat + '&longitude=' + loc.lng + '&method=4';
  return fetch(url).then(function (r) { return r.json(); }).then(function (j) {
    if (!j || j.code !== 200) throw new Error('api');
    var days = {};
    j.data.forEach(function (x) {
      var day = +x.date.gregorian.day, t = {};
      PRAYERS.forEach(function (p) { t[p.key] = toMins(x.timings[p.key]); });
      var h = x.date.hijri;
      t.hijri = { d: +h.day, m: +h.month.number, y: +h.year };
      days[day] = t;
    });
    cacheSet(key, { saved: Date.now(), days: days });
  });
}

function refreshCalendar() {
  var now = jeddahNow();
  var next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  [CONFIG.jeddah, CONFIG.makkah].forEach(function (loc) {
    [now, next].forEach(function (d) {
      var c = cacheGet(loc.cache + ymKey(d));
      if (!c || Date.now() - c.saved > 20 * 86400 * 1000) {
        fetchMonth(d, loc).then(render).catch(function () { /* retry next hour */ });
      }
    });
  });
}

// Local astronomical calculation (Umm al-Qura: Fajr 18.5 deg, Isha = Maghrib + 90 min).
function calcTimes(d, loc) {
  var rad = Math.PI / 180;
  var jd = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) / 86400000 + 2440587.5;
  var D = jd - 2451545.0;
  var g = (357.529 + 0.98560028 * D) * rad;
  var q = 280.459 + 0.98564736 * D;
  var L = (q + 1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g)) * rad;
  var e = (23.439 - 0.00000036 * D) * rad;
  var ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L)) / rad / 15;
  var decl = Math.asin(Math.sin(e) * Math.sin(L));
  var eqt = q / 15 - ra;
  eqt = eqt - 24 * Math.round(eqt / 24);
  var lat = loc.lat * rad;
  var dhuhr = 12 + CONFIG.tz - loc.lng / 15 - eqt;
  function T(alt) { // hours from noon until the sun is at altitude alt (radians)
    return Math.acos((Math.sin(alt) - Math.sin(decl) * Math.sin(lat)) /
      (Math.cos(decl) * Math.cos(lat))) / rad / 15;
  }
  var asrAlt = Math.atan(1 / (1 + Math.tan(Math.abs(lat - decl))));
  var sunset = dhuhr + T(-0.833 * rad);
  var h = {
    Fajr: dhuhr - T(-18.5 * rad),
    Sunrise: dhuhr - T(-0.833 * rad),
    Dhuhr: dhuhr,
    Asr: dhuhr + T(asrAlt),
    Maghrib: sunset,
    Isha: sunset + 1.5
  };
  var t = {};
  PRAYERS.forEach(function (p) { t[p.key] = Math.round(h[p.key] * 60); });
  return t;
}

function timesFor(d, loc) {
  loc = loc || CONFIG.jeddah;
  var c = cacheGet(loc.cache + ymKey(d));
  var t = c && c.days && c.days[d.getUTCDate()];
  return t || calcTimes(d, loc);
}

function hijriText(d, t) {
  if (t && t.hijri) return t.hijri.d + ' ' + HIJRI_MONTHS[t.hijri.m - 1] + ' ' + t.hijri.y + ' هـ';
  try {
    return new Intl.DateTimeFormat('ar-SA-u-ca-islamic-umalqura-nu-latn',
      { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(d);
  } catch (e) { return ''; }
}

// ---------- Screen ----------

function buildPrayerCells() {
  var box = $('prayers');
  PRAYERS.forEach(function (p) {
    var el = document.createElement('div');
    el.className = 'p';
    el.id = 'p-' + p.key;
    el.innerHTML = '<div class="n"></div><div class="t"></div><div class="c"></div>';
    box.appendChild(el);
  });
}

function render() {
  var now = jeddahNow();
  var mins = now.getUTCHours() * 60 + now.getUTCMinutes() + now.getUTCSeconds() / 60;
  var h = now.getUTCHours();

  $('hm').textContent = (h % 12 === 0 ? 12 : h % 12) + ':' + pad(now.getUTCMinutes());
  $('sec').textContent = pad(now.getUTCSeconds());
  $('ampm').textContent = h < 12 ? 'ص' : 'م';

  var t = timesFor(now);
  $('greg').textContent = WEEKDAYS[now.getUTCDay()] + ' ' + now.getUTCDate() + ' ' +
    MONTHS[now.getUTCMonth()] + ' ' + now.getUTCFullYear();
  $('hijri').textContent = hijriText(now, t);

  // Selected prayer: a prayer stays selected until holdMin minutes after its time (the box shows
  // the time since the azan), then the next prayer is selected (the box shows the time left).
  // Sunrise is shown but is not a prayer. After Isha + holdMin: Fajr tomorrow.
  var nextKey = null, target = null;
  for (var i = 0; i < PRAYERS.length; i++) {
    var k = PRAYERS[i].key;
    if (k !== 'Sunrise' && t[k] + CONFIG.holdMin > mins) { nextKey = k; target = t[k]; break; }
  }
  var shown = t;
  if (!nextKey) {
    shown = timesFor(addDays(now, 1));
    nextKey = 'Fajr';
    target = shown.Fajr + 24 * 60;
  }

  var isFriday = now.getUTCDay() === 5;
  PRAYERS.forEach(function (p) {
    var el = $('p-' + p.key);
    var val = (nextKey === 'Fajr' && shown !== t) ? shown[p.key] : t[p.key];
    el.querySelector('.n').textContent = (p.key === 'Dhuhr' && isFriday) ? 'الجمعة' : p.name;
    el.querySelector('.t').textContent = fmt12(val);
    var isNext = p.key === nextKey;
    el.className = 'p' + (isNext ? ' next' : (shown === t && val <= mins ? ' past' : ''));
    var c = '';
    if (isNext) {
      var d = Math.round((target - mins) * 60), a = Math.abs(d);
      c = (d > 0 ? '-' : '+') + pad(Math.floor(a / 3600)) + ':' + pad(Math.floor(a / 60) % 60) + ':' + pad(a % 60);
    }
    el.querySelector('.c').textContent = c;
  });
}

// Move the overlay a few pixels from time to time, so that fixed text does not mark the panel.
function shiftOverlay() {
  var x = Math.round(Math.random() * 12 - 6), y = Math.round(Math.random() * 8 - 4);
  $('overlay').style.transform = 'translate(' + x + 'px,' + y + 'px)';
}

// ---------- Quran through Web Audio ----------
// The TV gives a web app only one hardware media player, and the video uses it.
// So each surah MP3 file is read with fetch, cut at MP3 frame boundaries, decoded in software
// (decodeAudioData) and played with the Web Audio API. A file downloads faster than real
// time, so the reader stops while enough audio is queued (a long surah decoded at once
// would need GBs of memory). Each queued chunk keeps its byte offset in the file, so the
// app knows the position that sounds now, saves it, and can continue from it later.

var BR1 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
var BR2 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
var SR = [44100, 48000, 32000];
var OVERLAP_FRAMES = 3; // frames repeated at the start of each chunk, so the decoder starts clean
var AHEAD_SEC = 30;     // read more data only while less audio than this is queued
var CHUNK_SEC = 4;      // audio per decoded chunk
var START_SEC = 2.5;    // delay before the first chunk (safety margin against network jitter)
var BACK_SEC = 3;       // continue a saved position this much earlier

function concat(a, b) {
  var c = new Uint8Array(a.length + b.length);
  c.set(a, 0); c.set(b, a.length);
  return c;
}

// MPEG audio layer III frame header at position i, or null.
function frameInfo(b, i) {
  if (i + 4 > b.length || b[i] !== 0xFF || (b[i + 1] & 0xE0) !== 0xE0) return null;
  var ver = (b[i + 1] >> 3) & 3, layer = (b[i + 1] >> 1) & 3;
  if (ver === 1 || layer !== 1) return null;
  var bri = b[i + 2] >> 4, sri = (b[i + 2] >> 2) & 3, pad = (b[i + 2] >> 1) & 1;
  if (bri === 0 || bri === 15 || sri === 3) return null;
  var v1 = ver === 3;
  var sr = SR[sri] / (v1 ? 1 : (ver === 2 ? 2 : 4));
  var br = (v1 ? BR1 : BR2)[bri] * 1000;
  return { len: Math.floor((v1 ? 144 : 72) * br / sr) + pad, spf: v1 ? 1152 : 576, sr: sr };
}

// Split bytes into complete frames (body), the incomplete end (rest) and the last frames (tail).
// flush = end of the file: also accept a few frames, and a last frame with no frame after it.
function splitFrames(b, flush) {
  var i = 0, f;
  while (i < b.length - 4) {
    f = frameInfo(b, i);
    if (f && (frameInfo(b, i + f.len) || (flush && i + f.len <= b.length))) break;
    i++;
  }
  var start = i, ends = [], info = null;
  while ((f = frameInfo(b, i)) && i + f.len <= b.length) { info = f; i += f.len; ends.push(i); }
  if (ends.length < (flush ? 1 : OVERLAP_FRAMES + 5)) return null;
  var dur = ends.length * info.spf / info.sr;
  return {
    start: start,
    body: b.slice(start, i),
    rest: b.slice(i),
    tail: ends.length > OVERLAP_FRAMES ? b.slice(ends[ends.length - OVERLAP_FRAMES - 1], i) : null,
    tailDur: OVERLAP_FRAMES * info.spf / info.sr,
    dur: dur,
    bps: (i - start) / dur // bytes per second
  };
}

// Size of an ID3v2 tag at the start of b (it can hold a large cover image), 0 if none.
function id3Size(b) {
  if (b[0] !== 0x49 || b[1] !== 0x44 || b[2] !== 0x33) return 0; // 'ID3'
  return 10 + ((b[6] & 0x7F) << 21 | (b[7] & 0x7F) << 14 | (b[8] & 0x7F) << 7 | (b[9] & 0x7F)) +
    (b[5] & 0x10 ? 10 : 0); // footer
}

function reciterIndex(id) {
  for (var i = 0; i < RECITERS.length; i++) if (RECITERS[i].id === id) return i;
  return -1;
}
function hasSurah(rec, n) { return !rec.surahs || rec.surahs.indexOf(n) >= 0; }
// Surah n, or the next surah after it that the reciter has.
function surahFrom(rec, n) {
  for (var k = 0; k < 114; k++) {
    var m = (n - 1 + k) % 114 + 1;
    if (hasSurah(rec, m)) return m;
  }
  return 1;
}
function surahUrl(rec, n) { return rec.server + ('00' + n).slice(-3) + '.mp3'; }

// A position: { r: reciter id, s: surah, off: byte offset in the file, a: offset of the
// first audio byte (after the ID3 tag), bps: bytes per second }.
// A file being read: { rec, s, url, off: file offset of pending[0], skip: bytes to drop,
// head: ID3 tag not checked yet, a, bps, total: file size or 0, pending }.
function newFile(rec, s, off, a) {
  return { rec: rec, s: s, url: surahUrl(rec, s), off: off, skip: 0, head: off === 0,
    a: off ? (a || 0) : 0, bps: 0, total: 0, pending: new Uint8Array(0) };
}

function quiet(p) { if (p && p.catch) p.catch(function () { /* already closed */ }); }

var player = {
  ctx: null, gain: null, ctrl: null, gen: 0, rgen: 0,
  nextTime: 0, startAt: 0, decoding: 0, chain: null, sources: [], chunks: [],
  file: null, overlap: null, pos: null,
  want: false, wantSince: 0, lastData: 0, connectedAt: 0, failed: false, fails: 0,
  skips: 0, retryAt: 0,

  // Play from position pos; delay = seconds before the first sound (azan prebuffer).
  start: function (pos, delay) {
    player.stop();
    var gen = player.gen;
    if (!player.ctx) {
      player.ctx = new AudioContext();
      player.gain = player.ctx.createGain();
      player.gain.connect(player.ctx.destination);
    }
    if (player.ctx.state === 'suspended') player.ctx.resume();
    player.pos = pos;
    player.nextTime = 0;
    player.decoding = 0;
    player.startAt = player.ctx.currentTime + (delay || 0);
    player.chain = Promise.resolve();
    player.overlap = null;
    var rec = RECITERS[reciterIndex(pos.r)];
    var off = Math.round(pos.off - BACK_SEC * (pos.bps || 16000));
    player.open(gen, newFile(rec, pos.s, off > (pos.a || 0) ? off : 0, pos.a));
  },

  // Connect to the file at file.off. The queued audio continues to play meanwhile.
  open: function (gen, file) {
    var rgen = ++player.rgen;
    if (player.ctrl) player.ctrl.abort();
    player.ctrl = window.AbortController ? new AbortController() : null;
    player.file = file;
    player.failed = false;
    player.want = true;
    player.wantSince = player.connectedAt = Date.now();
    file.off += file.skip; // bytes to drop are skipped with the Range request
    file.skip = 0;
    file.pending = new Uint8Array(0);
    var opts = { signal: player.ctrl ? player.ctrl.signal : undefined, cache: 'no-store' };
    if (file.off > 0) opts.headers = { Range: 'bytes=' + file.off + '-' };
    function fail() {
      if (rgen === player.rgen) { player.failed = true; player.want = false; }
    }

    fetch(file.url, opts).then(function (r) {
      if (rgen !== player.rgen) return;
      if (r.status === 416) { player.next(gen, file); return; } // offset at the end of the file
      // A missing or refused file: go on to the next surah (not more than 3 in a row, so a
      // reciter with no files does not loop; then the watchdog retries later).
      if (r.status >= 400 && r.status < 500 && player.skips < 3) {
        player.skips++;
        log('quran HTTP ' + r.status + ', surah ' + file.s + ' skipped');
        player.next(gen, file);
        return;
      }
      if (!r.ok) throw new Error('HTTP ' + r.status);
      var cr = /\/(\d+)/.exec(r.headers.get('Content-Range') || '');
      if (r.status === 206) {
        file.total = cr ? +cr[1] : 0;
      } else {
        // 200: the server sent the full file; drop the bytes before the offset ourselves.
        file.total = +r.headers.get('Content-Length') || 0;
        file.skip = file.off;
        file.off = 0;
      }
      var reader = r.body.getReader(), done = false;
      // One step: wait while enough audio is queued, else make a chunk from the data we
      // have, else read more. At the end of the file, go on to the next surah.
      function pump() {
        if (rgen !== player.rgen) { quiet(reader.cancel()); return; }
        if (player.ahead() > AHEAD_SEC) { player.want = false; setTimeout(pump, 1000); return; }
        if (player.cut(gen, done)) { pump(); return; }
        if (done) { player.next(gen, file); return; }
        if (!player.want) { player.want = true; player.wantSince = Date.now(); }
        reader.read().then(function (x) {
          if (rgen !== player.rgen) { quiet(reader.cancel()); return; }
          if (x.done) {
            if (file.total && file.off + file.skip + file.pending.length < file.total) {
              throw new Error('file cut'); // connection closed early
            }
            done = true;
          } else {
            player.lastData = Date.now();
            player.add(x.value);
          }
          pump();
        }).catch(fail);
      }
      pump();
    }).catch(fail);
  },

  // Connect again at the byte after the last used data (after a network error).
  reconnect: function () {
    if (player.file) player.open(player.gen, player.file);
  },

  // End of the surah: the next surah goes on the same timeline, right after it.
  next: function (gen, f) {
    player.overlap = null;
    player.open(gen, newFile(f.rec, surahFrom(f.rec, f.s % 114 + 1), 0, 0));
  },

  // New bytes of the file: drop the bytes to skip and the ID3 tag, keep the rest.
  add: function (bytes) {
    var f = player.file, k;
    if (f.skip) {
      player.connectedAt = Date.now(); // dropping bytes is progress, not a failure
      k = Math.min(f.skip, bytes.length);
      f.skip -= k; f.off += k;
      bytes = bytes.subarray(k);
    }
    f.pending = concat(f.pending, bytes);
    if (f.head && f.pending.length >= 10) {
      f.head = false;
      f.a = id3Size(f.pending);
      k = Math.min(f.a, f.pending.length);
      f.skip = f.a - k; f.off += k;
      f.pending = f.pending.slice(k);
    }
  },

  // Make one chunk of about CHUNK_SEC from the data we have (by time, not by bytes: files
  // have 32-256 kbit/s; one read can hold much more after a wait). The first chunk is small;
  // it gives the bytes per second of the file. end = no more data will come.
  // Returns false when more data is needed.
  cut: function (gen, end) {
    var f = player.file, n = f.pending.length;
    var lim = f.bps ? Math.round(f.bps * CHUNK_SEC) : 16000;
    var last = end && n <= lim * 1.5; // the last chunk of the file
    if (!n || f.head || (!last && n < lim)) return false;
    var part = last ? f.pending : f.pending.subarray(0, lim);
    var s = splitFrames(part, last), used = part.length; // no frames found: drop and resync
    if (s) {
      f.bps = f.bps || s.bps;
      var o = player.overlap;
      player.schedule(o ? concat(o.bytes, s.body) : s.body, o ? o.dur : 0, s.dur,
        { f: f, off: f.off + s.start, n: s.body.length }, gen);
      player.overlap = s.tail ? { bytes: s.tail, dur: s.tailDur } : null;
      used = s.start + s.body.length;
    }
    if (last) used = n;
    f.off += used;
    f.pending = f.pending.slice(used);
    return true;
  },

  // Decode one chunk and queue it right after the previous one (decodes run in order).
  // c = { f: file, off: byte offset of the chunk audio, n: its bytes }; it gets t and d.
  schedule: function (data, skip, dur, c, gen) {
    var ctx = player.ctx;
    player.decoding += dur;
    player.chain = player.chain.then(function () {
      return ctx.decodeAudioData(data.buffer).then(function (ab) {
        if (gen !== player.gen) return;
        var now = ctx.currentTime;
        // At start or after a gap, wait START_SEC (or until startAt for the azan prebuffer).
        if (player.nextTime < now + 0.05) player.nextTime = Math.max(now + START_SEC, player.startAt);
        var src = ctx.createBufferSource();
        src.buffer = ab;
        src.connect(player.gain);
        src.start(player.nextTime, skip);
        c.t = player.nextTime;
        c.d = Math.max(0, ab.duration - skip);
        player.chunks.push(c);
        player.nextTime += c.d;
        player.fails = 0;
        player.skips = 0;
        player.retryAt = 0;
        player.sources.push(src);
        src.onended = function () {
          var k = player.sources.indexOf(src);
          if (k >= 0) player.sources.splice(k, 1);
        };
      }).catch(function () { /* damaged chunk: skip it */ }).then(function () {
        if (gen === player.gen) player.decoding -= dur;
      });
    });
  },

  stop: function () {
    player.pos = player.where();
    player.gen++;
    player.rgen++;
    if (player.ctrl) player.ctrl.abort();
    player.ctrl = null;
    player.sources.forEach(function (s) { try { s.stop(); } catch (e) { /* already stopped */ } });
    player.sources = [];
    player.chunks = [];
    player.nextTime = 0;
    player.decoding = 0;
    player.file = null;
    player.want = false;
    player.failed = false;
  },

  // Seconds of audio queued ahead (also the chunks being decoded).
  ahead: function () {
    var now = player.ctx.currentTime;
    return Math.max(player.nextTime, now) - now + player.decoding;
  },

  // The chunk that sounds now (or the last one that sounded), or null.
  current: function () {
    if (!player.ctx) return null;
    var c = player.chunks, now = player.ctx.currentTime;
    while (c.length > 1 && c[0].t + c[0].d <= now) c.shift();
    return c.length && c[0].t <= now ? c[0] : null;
  },

  // The position that sounds now (see newFile), or the last known position.
  where: function () {
    var c = player.current();
    if (c) {
      var x = Math.max(0, Math.min(1, (player.ctx.currentTime - c.t) / c.d));
      player.pos = { r: c.f.rec.id, s: c.f.s, off: Math.round(c.off + x * c.n), a: c.f.a, bps: c.f.bps };
    }
    return player.pos;
  },

  // True when sound is queued for now or the near future.
  playing: function () {
    return player.ctx && player.ctx.state === 'running' && player.nextTime > player.ctx.currentTime;
  },

  // True when the reader wants data but none came for 15 s.
  starving: function () {
    return player.want && Date.now() - Math.max(player.lastData, player.wantSince) > 15000;
  }
};

// ---------- Media with watchdogs ----------

var video = $('video');
var level = CONFIG.startLevel, videoLastT = -1, videoStall = 0, videoGen = 0, videoRetry = false;
var videoTokenAt = 0; // when the token of the playing SBA address was made
var progress = []; // [wall time ms, video time s] samples from the watchdog, for short stops
var nextUpCheck = Date.now() + CONFIG.firstUpCheckSec * 1000;
var sba = null; // { at, variants: { '_source': url, '_480p': url, ... } }
var active = true; // false while the app is in the background

function status(msg) { $('status').textContent = msg || ''; }

// Short event log (last 100 lines, Saudi time) in localStorage 'log', to read later from the PC.
function log(msg) {
  var n = jeddahNow(), list = cacheGet('log') || [];
  list.push(n.getUTCDate() + ' ' + pad(n.getUTCHours()) + ':' + pad(n.getUTCMinutes()) + ':' +
    pad(n.getUTCSeconds()) + ' ' + msg);
  if (list.length > 100) list.splice(0, list.length - 100);
  cacheSet('log', list);
}

function playSafe(el) {
  var p = el.play();
  if (p && p.catch) p.catch(function () { /* autoplay refused or source not ready: watchdog retries */ });
}

// Official SBA variant playlists. The variant addresses carry a 24 h token, so they are
// kept for sbaMaxAgeH hours and then asked again.
function sbaVariants(force) {
  if (sba && !force && Date.now() - sba.at < CONFIG.sbaMaxAgeH * 3600 * 1000) return Promise.resolve(sba.variants);
  return fetch(CONFIG.sbaApi, { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (j) {
    var master = j.streams.hls.replace('playlist_dvr.m3u8', 'playlist.m3u8');
    var base = master.slice(0, master.indexOf('playlist'));
    return fetch(master, { cache: 'no-store' }).then(function (r) { return r.text(); }).then(function (txt) {
      var v = {};
      txt.split('\n').forEach(function (line) {
        var m = /(_source|_\d+p)\//.exec(line);
        if (m && line.charAt(0) !== '#') v[m[1]] = base + line.trim();
      });
      sba = { at: Date.now(), variants: v };
      return v;
    });
  });
}

function levelUrl(i) {
  var l = CONFIG.levels[i];
  if (l.url) return Promise.resolve(l.url);
  return sbaVariants().then(function (v) {
    if (!v[l.sba]) throw new Error('no variant ' + l.sba);
    return v[l.sba];
  });
}

function startVideo(i, force) {
  var gen = ++videoGen;
  level = i;
  videoLastT = -1; videoStall = 0; progress = [];
  $('quality').textContent = CONFIG.levels[i].name;
  if (force) sba = null;
  levelUrl(i).then(function (url) {
    if (gen !== videoGen) return;
    videoTokenAt = sba ? sba.at : 0;
    video.src = url;
    playSafe(video);
  }).catch(function () { if (gen === videoGen) levelDown(); });
}

// One level down; after the last level, start again at the top.
// After going down, wait the full interval before the next try to go up.
function levelDown() {
  nextUpCheck = Date.now() + CONFIG.upCheckMin * 60 * 1000;
  startVideo((level + 1) % CONFIG.levels.length, true);
}

// Download one segment of a level and return the speed in Mbit/s.
function speedTest(i) {
  return levelUrl(i).then(function (url) {
    return fetch(url, { cache: 'no-store' }).then(function (r) { return r.text(); }).then(function (pl) {
      var segs = pl.split('\n').filter(function (s) { return s && s.charAt(0) !== '#'; });
      var seg = new URL(segs[segs.length - 1].trim(), url).href, t0 = Date.now();
      return fetch(seg, { cache: 'no-store' }).then(function (r) { return r.arrayBuffer(); }).then(function (b) {
        return b.byteLength * 8 / ((Date.now() - t0) / 1000) / 1e6;
      });
    });
  });
}

// Try to go up: to 1080p if the speed is enough, else at least back to 720p
// (720p needs the least internet, so a level below it means that its stream failed).
function tryLevelUp() {
  nextUpCheck = Date.now() + CONFIG.upCheckMin * 60 * 1000;
  if (level === 0 || azan.on) return;
  var top = CONFIG.levels[0];
  speedTest(0).then(function (mbps) {
    lastSpeed = mbps;
    if (azan.on || !active) return;
    if (mbps >= top.bw * CONFIG.upFactor) startVideo(0);
    else if (level > CONFIG.startLevel) startVideo(CONFIG.startLevel);
  }).catch(function () {
    if (level > CONFIG.startLevel && !azan.on) startVideo(CONFIG.startLevel);
  });
}
var lastSpeed = 0;

// ---------- Quran position, reciter and surah ----------
// The position that sounds is saved in localStorage 'quranPos' every 30 s and when the
// Quran stops, so the app continues the same reciter + surah after an azan, a restart
// or the daily reload.

var lastSave = 0, lastQuranLog = 0;

function savePos() {
  var p = player.where();
  if (!p) return;
  lastSave = Date.now();
  cacheSet('quranPos', p);
}

function loadPos() {
  var p = cacheGet('quranPos') || {};
  var s = p.s === (p.s | 0) && p.s >= 1 && p.s <= 114 ? p.s : 1;
  var i = reciterIndex(p.r);
  if (i >= 0 && s === surahFrom(RECITERS[i], s) && p.off === +p.off) return p;
  // First start, or bad data: a random reciter of the first ones (unless the saved one is
  // still in the list), the saved surah or surah 1, from the start.
  var n = Math.min(CONFIG.firstReciters, RECITERS.length);
  var rec = i >= 0 ? RECITERS[i] : RECITERS[Math.floor(Math.random() * n)];
  return { r: rec.id, s: surahFrom(rec, s), off: 0 };
}

// Show the reciter and the surah of position p. (A new surah is not logged: the 100-line
// log would soon hold only surahs. Picks and errors are logged.)
function showPos(p) {
  var rec = RECITERS[reciterIndex(p.r)], sur = SURAHS[p.s - 1];
  if ($('sheikh').textContent !== rec.name) $('sheikh').textContent = rec.name;
  if ($('surah').textContent !== sur.ar) $('surah').textContent = sur.ar;
}

function startAudio(silent) {
  // In the azan prebuffer, the first sound waits until the azan window ends.
  var w = azan.on && azanWindow(jeddahNow());
  player.start(player.where(), w ? w.left : 0);
  player.gain.gain.cancelScheduledValues(0);
  player.gain.gain.value = silent ? 0 : 1;
  savePos();
}

// Play position p (a pick from the lists).
// During the azan, only the saved position and the labels change.
function playFrom(p) {
  player.fails = 0;
  player.skips = 0;
  player.retryAt = 0;
  player.stop();
  player.pos = p;
  showPos(p);
  if (azanLive()) { savePos(); return; }
  startAudio(azan.on);
}

// ---------- Settings (remote: the item "الإعدادات" on the bottom line) ----------
// Saved in localStorage 'settings'. The first value of each setting is the default.

var SETTINGS = [
  { key: 'haram', title: 'صوت الحرم وقت الصلاة', values: [
    ['prayer', 'الأذان والصلاة'], ['azan', 'الأذان فقط'], ['off', 'بدون (القرآن دائمًا)']] },
  { key: 'after', title: 'القرآن بعد الأذان أو الصلاة', values: [
    ['continue', 'يكمل من حيث توقف'], ['restart', 'من بداية السورة']] }
];
var settings = {};

function loadSettings() {
  var saved = cacheGet('settings') || {};
  SETTINGS.forEach(function (s) {
    var ok = s.values.some(function (v) { return v[0] === saved[s.key]; });
    settings[s.key] = ok ? saved[s.key] : s.values[0][0];
  });
}
function settingText(s) {
  for (var i = 0; i < s.values.length; i++) if (s.values[i][0] === settings[s.key]) return s.values[i][1];
  return '';
}

// ---------- Azan from Makkah ----------
// In the azan window the Quran fades out and the live sound from Al-Masjid Al-Haram fades in.
// The window is the azan only, or the azan + the prayer, or none (setting 'haram').
// The position where the Quran stopped is kept. 20 s before the window ends, the Quran loads
// again from that position (it needs a few seconds to buffer); its first sound is set for the
// end of the window. Then the two sounds cross-fade back, without a gap.

var AZAN_NAMES = { Fajr: 'الفجر', Dhuhr: 'الظهر', Asr: 'العصر', Maghrib: 'المغرب', Isha: 'العشاء' };
var azan = { on: false, prebuffer: false, fadeTimer: null };

// True while only the Haram sound plays (the Quran is stopped).
function azanLive() { return azan.on && !azan.prebuffer; }

// The azan window now: { key, left, prayer, friday } (left = seconds until it ends, prayer =
// after the azan part), or null. mode = 'azan', 'prayer' or 'off' (default: the setting).
function azanWindow(now, mode) {
  mode = mode || settings.haram;
  if (mode === 'off') return null;
  var sec = now.getUTCHours() * 3600 + now.getUTCMinutes() * 60 + now.getUTCSeconds();
  var t = timesFor(now, CONFIG.makkah), friday = now.getUTCDay() === 5;
  for (var k in AZAN_NAMES) {
    var start = t[k] * 60;
    var azanEnd = start + (k === 'Fajr' ? CONFIG.azanAfterFajr : CONFIG.azanAfter);
    var end = mode === 'prayer' ?
      start + CONFIG.prayerMin[k === 'Dhuhr' && friday ? 'Jumuah' : k] * 60 : azanEnd;
    if (sec >= start - CONFIG.azanBefore && sec < end) {
      return { key: k, left: end - sec, prayer: sec >= azanEnd, friday: friday && k === 'Dhuhr' };
    }
  }
  return null;
}

function fadeVideo(to) {
  clearInterval(azan.fadeTimer);
  if (to > 0) { video.volume = 0; video.muted = false; }
  var from = video.muted ? 0 : video.volume, steps = CONFIG.fadeSec * 10, i = 0;
  azan.fadeTimer = setInterval(function () {
    i++;
    video.volume = Math.max(0, Math.min(1, from + (to - from) * i / steps));
    if (i >= steps) {
      clearInterval(azan.fadeTimer);
      if (to === 0) { video.muted = true; video.volume = 1; }
    }
  }, 100);
}

function fadeQuran(to) {
  if (!player.gain) return;
  var g = player.gain.gain, now = player.ctx.currentTime;
  g.cancelScheduledValues(now);
  g.setValueAtTime(g.value, now);
  g.linearRampToValueAtTime(to, now + CONFIG.fadeSec);
}

function azanTick() {
  if (!active) return;
  var w = azanWindow(jeddahNow());
  if (w && !azan.on) {
    azan.on = true;
    azan.prebuffer = false;
    fadeQuran(0);
    fadeVideo(1);
    setTimeout(function () {
      if (!azanLive()) return;
      player.stop(); // keeps the position where the fade ended
      if (settings.after === 'restart') player.pos = { r: player.pos.r, s: player.pos.s, off: 0 };
      savePos();
    }, CONFIG.fadeSec * 1000 + 300);
  } else if (w && azanLive() && w.left <= 20) {
    azan.prebuffer = true;
    startAudio(true);
  } else if (!w && azan.on) {
    if (!azan.prebuffer) startAudio(true);
    azan.on = false;
    azan.prebuffer = false;
    fadeQuran(1);
    fadeVideo(0);
  }
  $('azan').textContent = !w ? '' : (w.prayer ? 'صلاة ' : 'أذان ') +
    (w.friday ? 'الجمعة' : AZAN_NAMES[w.key]) + ' – مباشر من المسجد الحرام';
  // The line is too short for the azan text and the reciter + surah: during the azan the
  // azan text takes their place (the Quran is stopped), except while the focus is shown.
  $('info').classList.toggle('azan', !!w);
}

function watchdog() {
  if (!active) return;

  var sbaLevel = !!CONFIG.levels[level].sba;
  if (video.error) {
    // At an SBA level the error is often an old token: first try the same level with a new token.
    if (sbaLevel && !videoRetry) { videoRetry = true; log('video error ' + video.error.code + ', new token'); startVideo(level, true); }
    else { log('video error ' + video.error.code + ' at ' + CONFIG.levels[level].name); levelDown(); }
  }
  else if (video.currentTime === videoLastT || video.paused) {
    videoStall++;
    if (video.paused) playSafe(video);
    // No progress: at 1080p go down after about 10 s, at other levels after about 15 s.
    if (videoStall >= (level === 0 ? 2 : 3)) { log('video stopped at ' + CONFIG.levels[level].name); levelDown(); }
  } else {
    videoStall = 0;
    videoRetry = false;
    // Many short stops (rebuffering): over 30 s the video moves less than 85% of real time.
    progress.push([Date.now(), video.currentTime]);
    if (progress.length > 7) progress.shift();
    var p0 = progress[0], p1 = progress[progress.length - 1];
    if (progress.length === 7 && (p1[1] - p0[1]) / ((p1[0] - p0[0]) / 1000) < 0.85) { log('video slow at ' + CONFIG.levels[level].name); levelDown(); }
    else if (sbaLevel && Date.now() - videoTokenAt > CONFIG.sbaMaxAgeH * 3600 * 1000 && !azan.on) {
      log('new SBA token'); // before the 24 h token ends
      startVideo(level, true);
    }
    else if (Date.now() >= nextUpCheck) tryLevelUp();
  }
  videoLastT = video.currentTime;

  // Quran: the reader stops on purpose while 30 s of audio is queued, so a pause in the data
  // is not a failure. Failure = network error, no data while the reader wants data, or
  // nothing queued 20 s after connecting. Retry = connect again at the same byte offset (the
  // queued audio continues), with a longer wait after each failure (5 s .. 60 s). All reciters
  // are on the same server, so the reciter does not change: the user's choice is kept.
  var ctx = player.ctx;
  if (ctx && ctx.state === 'suspended') ctx.resume();
  if (azanLive()) {
    // The Quran is stopped on purpose during the azan.
  } else if (player.failed || player.starving() || (ctx && ctx.state === 'running' &&
             !player.playing() && Date.now() - player.connectedAt > 20000)) {
    if (Date.now() >= player.retryAt) {
      player.fails++;
      player.retryAt = Date.now() + Math.min(60, 5 * Math.pow(2, player.fails - 1)) * 1000;
      if (Date.now() - lastQuranLog > 10 * 60 * 1000) { // not more than 1 line in 10 min
        lastQuranLog = Date.now();
        log('quran ' + (player.failed ? 'error' : 'no data') + ', connect again');
      }
      player.reconnect();
    }
  } else if (Date.now() - lastSave > 30000 && player.playing()) {
    savePos();
  }

  status(video.currentTime > 0 && videoStall < 2 ? '' : 'جارٍ الاتصال بالبث المباشر…');
}

function setActive(on) {
  if (on === active) return;
  active = on;
  log(on ? 'app in front' : 'app hidden');
  if (on) {
    blockScreenSaver();
    // Start again in Quran mode, at the saved position. If this is in an azan window, azanTick
    // fades to the azan before the Quran has buffered enough to be heard.
    azan.on = false;
    azan.prebuffer = false;
    // Live streams: connect again at the live point, do not continue old data. The video
    // starts again at 720p, and the speed test can then go up to 1080p.
    nextUpCheck = Date.now() + CONFIG.firstUpCheckSec * 1000;
    startVideo(CONFIG.startLevel);
    startAudio();
  } else {
    clearInterval(azan.fadeTimer);
    video.muted = true;
    video.volume = 1;
    player.stop();
    savePos();
    if (player.ctx) player.ctx.suspend();
    video.pause();
  }
}

// ---------- Remote control ----------
// The reciter and the surah on the bottom line can take the focus. The first arrow or OK key
// shows the focus on the reciter (and shows the text if it was hidden). Left/Right move the
// focus as seen on the screen. OK opens the list of the focused item (picker.js). The focus
// hides after focusSec without a key. Back: closes the list, else hides the focus, else
// shows/hides the text. Back never exits the app (Home exits).

var FOCUS_ITEMS = ['itReciter', 'itSurah', 'itSettings'];
var focusEl = null, focusTimer = null, pickerShut = 0;

function setFocus(id) {
  if (focusEl) focusEl.classList.remove('focus');
  focusEl = id ? $(id) : null;
  clearTimeout(focusTimer);
  $('info').classList.toggle('nav', !!focusEl);
  if (!focusEl) return;
  focusEl.classList.add('focus');
  focusTimer = setTimeout(function () { if (!Picker.isOpen()) setFocus(null); }, CONFIG.focusSec * 1000);
}

// dir -1 = Left, 1 = Right: the nearest item on that side of the screen (the page is RTL).
function moveFocus(dir) {
  var x0 = focusEl.getBoundingClientRect().left, best = focusEl.id, bd = 1e9;
  FOCUS_ITEMS.forEach(function (id) {
    var d = ($(id).getBoundingClientRect().left - x0) * dir;
    if (d > 0 && d < bd) { best = id; bd = d; }
  });
  setFocus(best);
}

// After the list closes. A Magic Remote click can pick and close the list, and then send
// its OK keydown to the page: OK is ignored for a short time.
function refocus() {
  pickerShut = Date.now();
  setFocus(focusEl ? focusEl.id : null);
}

function openReciters() {
  var p = player.where();
  Picker.open({
    title: 'اختر القارئ',
    items: RECITERS.map(function (r) {
      return { label: r.name, sub: r.surahs ? r.surahs.length + ' سورة' : '', search: r.en + ' ' + r.alt };
    }),
    selected: reciterIndex(p.r),
    onPick: function (i) {
      var rec = RECITERS[i], q = player.where();
      refocus();
      if (rec.id === q.r) return; // the same reciter: keep the position
      log('reciter picked: ' + rec.en);
      playFrom({ r: rec.id, s: surahFrom(rec, q.s), off: 0 });
    },
    onClose: refocus
  });
}

function openSurahs() {
  var p = player.where(), rec = RECITERS[reciterIndex(p.r)];
  Picker.open({
    title: 'اختر السورة',
    items: SURAHS.map(function (x) {
      return { label: x.ar, num: x.n, search: x.en + ' ' + x.alt, disabled: !hasSurah(rec, x.n) };
    }),
    selected: p.s - 1,
    onPick: function (i) {
      var q = player.where();
      refocus();
      if (i + 1 === q.s) return; // the same surah: keep the position
      log('surah picked: ' + (i + 1));
      playFrom({ r: q.r, s: surahFrom(RECITERS[reciterIndex(q.r)], i + 1), off: 0 });
    },
    onClose: refocus
  });
}

// The settings list; OK on a setting opens its values. k = the setting that gets the focus.
function openSettings(k) {
  Picker.open({
    title: 'الإعدادات',
    noSearch: true,
    items: SETTINGS.map(function (s) { return { label: s.title, sub: settingText(s) }; }),
    selected: -1,
    focus: k || 0,
    onPick: openSetting,
    onClose: refocus
  });
}

function openSetting(k) {
  var s = SETTINGS[k];
  Picker.open({
    title: s.title,
    noSearch: true,
    items: s.values.map(function (v) { return { label: v[1] }; }),
    selected: s.values.map(function (v) { return v[0]; }).indexOf(settings[s.key]),
    onPick: function (i) {
      if (settings[s.key] !== s.values[i][0]) {
        settings[s.key] = s.values[i][0];
        cacheSet('settings', settings);
        log('setting ' + s.key + ' = ' + settings[s.key]);
      }
      openSettings(k); // azanTick uses the new value within 1 s
    },
    onClose: function () { openSettings(k); }
  });
}

var NAV_KEYS = { 13: 1, 37: 1, 38: 1, 39: 1, 40: 1 };

document.addEventListener('keydown', function (e) {
  var k = e.keyCode;
  if (k === 461) e.preventDefault(); // Back must never exit the app
  if (Picker.isOpen()) {
    Picker.key(e); // the list is modal: it gets all keys
  } else if (k === 461) {
    if (focusEl) setFocus(null);
    else $('overlay').classList.toggle('hidden');
  } else if (NAV_KEYS[k] && !(k === 13 && (e.repeat || Date.now() - pickerShut < 400))) {
    e.preventDefault();
    if (!focusEl) {
      $('overlay').classList.remove('hidden');
      setFocus('itReciter');
    } else if (k === 37 || k === 39) {
      moveFocus(k === 37 ? -1 : 1);
    } else if (k === 13) {
      if (focusEl.id === 'itReciter') openReciters();
      else if (focusEl.id === 'itSurah') openSurahs();
      else openSettings();
    } else {
      setFocus(focusEl.id); // Up/Down: keep the focus shown
    }
  }
  playSafe(video);
  if (player.ctx && player.ctx.state === 'suspended') player.ctx.resume();
});

document.addEventListener('visibilitychange', function () { setActive(!document.hidden); });
document.addEventListener('webOSRelaunch', function () { setActive(true); });

// ---------- Developer Mode session extend ----------
// The app is installed in Developer Mode, which ends after 1000 h unless it is extended.
// Once every 7 days (at night, 1-4 AM, not near a prayer) the app sets a TV alarm that starts
// it again after 30 s, then opens the Developer Mode app with extend=true (the same as its
// "Extend" button). A web app is paused in the background, so it cannot use its own timer
// to come back. After 14 days without an extend, it does it at any time the TV is on.

function luna(uri, params, cb) {
  if (typeof PalmServiceBridge === 'undefined') return;
  var b = new PalmServiceBridge();
  luna.keep.push(b); // keep a reference until the answer comes
  b.onservicecallback = function (r) {
    luna.keep.splice(luna.keep.indexOf(b), 1);
    if (cb) cb(r);
  };
  b.call(uri, JSON.stringify(params));
}
luna.keep = [];

// ---------- Keep the screen on ----------
// webOS starts its screen saver when no remote key is pressed for some time, also while live
// video plays. Before it starts, the tvpower service asks the registered apps; the answer
// ack:false stops it (the same method as Kodi on webOS). The service asks again every few
// minutes, so the subscription stays open. The service keeps a client name after its page is
// gone ("already registered"), so each registration uses its own name.

var screenSaver = null, screenSaverName = '';

function blockScreenSaver() {
  if (typeof PalmServiceBridge === 'undefined') return;
  if (screenSaver) { try { screenSaver.cancel(); } catch (e) { /* already closed */ } }
  screenSaverName = 'com.haram.live.' + Date.now();
  var b = new PalmServiceBridge();
  screenSaver = b;
  b.onservicecallback = function (r) {
    var j;
    try { j = JSON.parse(r); } catch (e) { return; }
    if (j.returnValue === false) { log('screen saver block refused: ' + (j.errorText || j.errorCode)); return; }
    if (j.state !== 'Active') return;
    log('screen saver stopped');
    luna('luna://com.webos.service.tvpower/power/responseScreenSaverRequest',
      { clientName: screenSaverName, ack: false, timestamp: j.timestamp });
  };
  b.call('luna://com.webos.service.tvpower/power/registerScreenSaverRequest',
    JSON.stringify({ subscribe: true, clientName: screenSaverName }));
}

function devmodeCheck() {
  if (!active || azan.on) return;
  var last = 0;
  try { last = +localStorage.getItem('lastExtend') || 0; } catch (e) { /* ignore */ }
  if (!last) { // first start after install: the session was just set up, so count from now
    try { localStorage.setItem('lastExtend', String(Date.now())); } catch (e) { /* ignore */ }
    return;
  }
  var days = (Date.now() - last) / 86400000, h = jeddahNow().getUTCHours();
  var soon = new Date(jeddahNow().getTime() + 120 * 1000);
  if (azanWindow(jeddahNow(), 'prayer') || azanWindow(soon, 'prayer')) return;
  if (!(days >= 7 && h >= 1 && h < 4) && !(days >= 14)) return;
  try { localStorage.setItem('lastExtend', String(Date.now())); } catch (e) { /* ignore */ }
  luna('luna://com.webos.service.alarm/set', {
    key: 'haramback', in: '00:00:30', wakeup: false,
    uri: 'luna://com.webos.applicationManager/launch', params: { id: 'com.haram.live' }
  }, function () {
    luna('luna://com.webos.applicationManager/launch',
      { id: 'com.palmdts.devmode', params: { extend: true } });
  });
}

// ---------- Start ----------

log('app start');
loadSettings();
blockScreenSaver();
buildPrayerCells();
player.pos = loadPos();
showPos(player.pos);
render();
startVideo(CONFIG.startLevel);
startAudio();
refreshCalendar();

setInterval(function () { render(); azanTick(); showPos(player.where()); }, 1000);
setInterval(watchdog, 5000);
setInterval(refreshCalendar, 3600 * 1000);
setInterval(shiftOverlay, 3 * 60 * 1000);
setInterval(devmodeCheck, 60 * 1000);
setInterval(function () {
  var now = jeddahNow();
  if (now.getUTCHours() === CONFIG.reloadHour && now.getUTCMinutes() === 0 &&
      Date.now() - startedAt > 3600 * 1000) { savePos(); location.reload(); }
}, 30 * 1000);
