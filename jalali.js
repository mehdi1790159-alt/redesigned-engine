'use strict';
// تبدیل تاریخ شمسی و میلادی (الگوریتم jalaali) — هم در مرورگر و هم در Node
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Jalali = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  var div = function (a, b) { return ~~(a / b); };
  var mod = function (a, b) { return a - ~~(a / b) * b; };
  var BREAKS = [-61, 9, 38, 199, 426, 686, 756, 818, 1111, 1181, 1210, 1635, 2060, 2097, 2192, 2262, 2324, 2394, 2456, 3178];

  function jalCal(jy, withoutLeap) {
    var bl = BREAKS.length, gy = jy + 621, leapJ = -14, jp = BREAKS[0], jm, jump = 0, leap, leapG, march, n, i;
    if (jy < jp || jy >= BREAKS[bl - 1]) throw new Error('سال شمسی نامعتبر');
    for (i = 1; i < bl; i += 1) {
      jm = BREAKS[i]; jump = jm - jp;
      if (jy < jm) break;
      leapJ = leapJ + div(jump, 33) * 8 + div(mod(jump, 33), 4);
      jp = jm;
    }
    n = jy - jp;
    leapJ = leapJ + div(n, 33) * 8 + div(mod(n, 33) + 3, 4);
    if (mod(jump, 33) === 4 && jump - n === 4) leapJ += 1;
    leapG = div(gy, 4) - div((div(gy, 100) + 1) * 3, 4) - 150;
    march = 20 + leapJ - leapG;
    if (withoutLeap) return { gy: gy, march: march };
    if (jump - n < 6) n = n - jump + div(jump + 4, 33) * 33;
    leap = mod(mod(n + 1, 33) - 1, 4);
    if (leap === -1) leap = 4;
    return { leap: leap, gy: gy, march: march };
  }
  function g2d(gy, gm, gd) {
    var d = div((gy + div(gm - 8, 6) + 100100) * 1461, 4) + div(153 * mod(gm + 9, 12) + 2, 5) + gd - 34840408;
    return d - div(div(gy + 100100 + div(gm - 8, 6), 100) * 3, 4) + 752;
  }
  function d2g(jdn) {
    var j = 4 * jdn + 139361631;
    j = j + div(div(4 * jdn + 183187720, 146097) * 3, 4) * 4 - 3908;
    var i = div(mod(j, 1461), 4) * 5 + 308;
    var gd = div(mod(i, 153), 5) + 1, gm = mod(div(i, 153), 12) + 1, gy = div(j, 1461) - 100100 + div(8 - gm, 6);
    return { gy: gy, gm: gm, gd: gd };
  }
  function j2d(jy, jm, jd) {
    var r = jalCal(jy, true);
    return g2d(r.gy, 3, r.march) + (jm - 1) * 31 - div(jm, 7) * (jm - 7) + jd - 1;
  }
  function d2j(jdn) {
    var gy = d2g(jdn).gy, jy = gy - 621, r = jalCal(jy, false), jdn1f = g2d(gy, 3, r.march), jd, jm, k;
    k = jdn - jdn1f;
    if (k >= 0) {
      if (k <= 185) { jm = 1 + div(k, 31); jd = mod(k, 31) + 1; return { jy: jy, jm: jm, jd: jd }; }
      k -= 186;
    } else {
      jy -= 1; k += 179;
      if (r.leap === 1) k += 1;
    }
    jm = 7 + div(k, 30); jd = mod(k, 30) + 1;
    return { jy: jy, jm: jm, jd: jd };
  }
  function isLeapJalali(jy) { return jalCal(jy, false).leap === 0; }
  function monthLength(jy, jm) { return jm <= 6 ? 31 : (jm <= 11 ? 30 : (isLeapJalali(jy) ? 30 : 29)); }

  var p2 = function (n) { return (n < 10 ? '0' : '') + n; };
  function toJalali(gy, gm, gd) { return d2j(g2d(gy, gm, gd)); }
  function toGregorian(jy, jm, jd) { return d2g(j2d(jy, jm, jd)); }

  // «YYYY-MM-DD» میلادی ← شمسی «{jy,jm,jd}»
  function isoToJalali(iso) {
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
    return m ? toJalali(Number(m[1]), Number(m[2]), Number(m[3])) : null;
  }
  function jalaliToIso(j) {
    var g = toGregorian(j.jy, j.jm, j.jd);
    return g.gy + '-' + p2(g.gm) + '-' + p2(g.gd);
  }
  var FA = '۰۱۲۳۴۵۶۷۸۹';
  var toFa = function (s) { return String(s).replace(/[0-9]/g, function (d) { return FA[d]; }); };
  function latin(s) {
    return String(s || '').replace(/[۰-۹]/g, function (d) { return FA.indexOf(d); })
      .replace(/[٠-٩]/g, function (d) { return '٠١٢٣٤٥٦٧٨٩'.indexOf(d); });
  }
  // نمایش «۱۴۰۵/۰۹/۲۴»
  function format(iso) {
    var j = isoToJalali(iso);
    return j ? toFa(j.jy + '/' + p2(j.jm) + '/' + p2(j.jd)) : '';
  }
  // ورودی کاربر مثل «۱۴۰۵/۹/۲۴» یا «1405-09-24» ← «YYYY-MM-DD» میلادی (یا null)
  function parseToIso(text) {
    var m = /^\s*(\d{4})\s*[\/\-.]\s*(\d{1,2})\s*[\/\-.]\s*(\d{1,2})\s*$/.exec(latin(text));
    if (!m) return null;
    var jy = Number(m[1]), jm = Number(m[2]), jd = Number(m[3]);
    if (jy < 1300 || jy > 1500 || jm < 1 || jm > 12 || jd < 1 || jd > monthLength(jy, jm)) return null;
    return jalaliToIso({ jy: jy, jm: jm, jd: jd });
  }
  // افزودن ماه شمسی به تاریخ میلادی ISO (روز اگر در ماه مقصد نباشد به آخر ماه می‌رود)
  function addMonthsIso(iso, months) {
    var j = isoToJalali(iso);
    var idx = j.jy * 12 + (j.jm - 1) + months;
    var jy = div(idx, 12), jm = mod(idx, 12) + 1;
    var jd = Math.min(j.jd, monthLength(jy, jm));
    return jalaliToIso({ jy: jy, jm: jm, jd: jd });
  }
  function todayIso() {
    // امروز به وقت تهران
    var s = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Tehran' });
    return s;
  }
  function monthKey(iso) { var j = isoToJalali(iso); return j ? j.jy + '/' + p2(j.jm) : ''; }
  var MONTHS = ['فروردین', 'اردیبهشت', 'خرداد', 'تیر', 'مرداد', 'شهریور', 'مهر', 'آبان', 'آذر', 'دی', 'بهمن', 'اسفند'];
  function monthLabel(key) {
    var m = /^(\d{4})\/(\d{2})$/.exec(key);
    return m ? MONTHS[Number(m[2]) - 1] + ' ' + toFa(m[1]) : key;
  }
  return { toJalali: toJalali, toGregorian: toGregorian, isoToJalali: isoToJalali, jalaliToIso: jalaliToIso, format: format,
    parseToIso: parseToIso, addMonthsIso: addMonthsIso, todayIso: todayIso, monthKey: monthKey, monthLabel: monthLabel, monthLength: monthLength, latin: latin };
});
