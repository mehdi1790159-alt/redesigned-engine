'use strict';
(function () {
  var $ = function (id) { return document.getElementById(id); };
  var KEY = 'miaad_cheque_layout_v1';
  // موقعیت‌ها به میلی‌متر: right = فاصله از لبهٔ راست برگ، top = فاصله از بالا، w = عرض ناحیه
  var DEFAULT = {
    W: 175, H: 87, dx: 0, dy: 0,
    fields: {
      date: { label: 'تاریخ سررسید', right: 26, top: 11, w: 40, size: 4.2 },
      words: { label: 'مبلغ به حروف (ریال)', right: 43, top: 33, w: 112, size: 3.8 },
      payee: { label: 'در وجه', right: 26, top: 46, w: 66, size: 3.8 },
      nid: { label: 'شناسهٔ ملی', right: 103, top: 46, w: 52, size: 3.8 },
      digits: { label: 'مبلغ به عدد (ریال)', right: 101, top: 60, w: 66, size: 4.2, boxes: 12 }
    }
  };
  function loadLayout() {
    try { var s = JSON.parse(localStorage.getItem(KEY) || 'null'); if (s && s.fields) return merge(DEFAULT, s); } catch (e) { /* ignore */ }
    return JSON.parse(JSON.stringify(DEFAULT));
  }
  function merge(a, b) { var o = JSON.parse(JSON.stringify(a)); Object.keys(b).forEach(function (k) { if (k === 'fields') Object.keys(b.fields).forEach(function (f) { o.fields[f] = Object.assign({}, o.fields[f], b.fields[f]); }); else o[k] = b[k]; }); return o; }
  function saveLayout(l) { try { localStorage.setItem(KEY, JSON.stringify(l)); } catch (e) { /* ignore */ } }

  // عدد به حروف فارسی
  var ONES = ['', 'یک', 'دو', 'سه', 'چهار', 'پنج', 'شش', 'هفت', 'هشت', 'نه', 'ده', 'یازده', 'دوازده', 'سیزده', 'چهارده', 'پانزده', 'شانزده', 'هفده', 'هجده', 'نوزده'];
  var TENS = ['', '', 'بیست', 'سی', 'چهل', 'پنجاه', 'شصت', 'هفتاد', 'هشتاد', 'نود'];
  var HUN = ['', 'صد', 'دویست', 'سیصد', 'چهارصد', 'پانصد', 'ششصد', 'هفتصد', 'هشتصد', 'نهصد'];
  var SC = ['', 'هزار', 'میلیون', 'میلیارد', 'هزار میلیارد'];
  function b1000(n) { var p = [], h = Math.floor(n / 100), r = n % 100; if (h) p.push(HUN[h]); if (r) { if (r < 20) p.push(ONES[r]); else { p.push(TENS[Math.floor(r / 10)]); if (r % 10) p.push(ONES[r % 10]); } } return p.join(' و '); }
  function words(n) {
    n = Math.round(Number(n)); if (!n) return 'صفر';
    var g = [], x = n; while (x > 0 && g.length < SC.length) { g.push(x % 1000); x = Math.floor(x / 1000); }
    var p = []; for (var i = g.length - 1; i >= 0; i--) { if (!g[i]) continue; p.push(SC[i] ? (i === 1 && g[i] === 1 ? 'هزار' : b1000(g[i]) + ' ' + SC[i]) : b1000(g[i])); }
    return p.join(' و ');
  }
  var fa = function (s) { return String(s).replace(/\d/g, function (d) { return '۰۱۲۳۴۵۶۷۸۹'[d]; }); };

  function chequeValues(c) {
    var rial = Math.round(Number(c.amount) * 10);
    var j = Jalali.isoToJalali(c.due);
    var p2 = function (n) { return (n < 10 ? '0' : '') + n; };
    return {
      date: j ? fa(j.jy + '/' + p2(j.jm) + '/' + p2(j.jd)) : '',
      words: words(rial) + ' ریال',
      payee: c.payee || '', nid: fa(c.nid || ''), digits: fa(String(rial))
    };
  }

  function sheetHtml(l, v, test) {
    var sh = el('div', { class: 'ck-sheet' });
    sh.style.width = l.W + 'mm'; sh.style.height = l.H + 'mm';
    Object.keys(l.fields).forEach(function (k) {
      var f = l.fields[k], txt = test ? (k === 'digits' ? fa('123456789000').slice(-f.boxes) : f.label) : v[k];
      var d = el('div', { class: 'ck-f' });
      d.style.right = (f.right + (+l.dx || 0) * -1) + 'mm';
      d.style.top = (f.top + (+l.dy || 0)) + 'mm';
      d.style.width = f.w + 'mm'; d.style.fontSize = f.size + 'mm';
      if (k === 'digits') {
        var pitch = f.w / f.boxes, s = String(txt), pad = f.boxes - s.length;
        d.style.direction = 'ltr'; d.style.width = f.w + 'mm';
        for (var i = 0; i < f.boxes; i++) {
          var ch = el('span', { text: i >= pad ? s[i - pad] : '' });
          ch.style.display = 'inline-block'; ch.style.width = pitch + 'mm'; ch.style.textAlign = 'center';
          d.appendChild(ch);
        }
      } else { d.textContent = txt; if (k === 'words') d.style.whiteSpace = 'normal'; }
      sh.appendChild(d);
    });
    return sh;
  }

  function printSheets(l, list, test) {
    var st = $('stage'); st.textContent = '';
    st.className = 'ck-stage' + (test ? ' ck-test' : '');
    document.documentElement.style.setProperty('--ck-w', l.W + 'mm');
    document.documentElement.style.setProperty('--ck-h', l.H + 'mm');
    list.forEach(function (c) { st.appendChild(sheetHtml(l, test ? {} : chequeValues(c), test)); });
    setTimeout(function () { window.print(); }, 150);
  }

  var state = { layout: loadLayout(), cheques: [] };

  function field(label, ctrl) { return el('label', { class: 'rf-field' }, [el('span', { class: 'f-label', text: label }), ctrl]); }
  function num(val, cb) { var i = el('input', { type: 'text', inputmode: 'decimal', dir: 'ltr' }); i.value = val; i.addEventListener('change', function () { var n = Number(String(i.value).replace(/[۰-۹]/g, function (d) { return '۰۱۲۳۴۵۶۷۸۹'.indexOf(d); })); if (Number.isFinite(n)) { cb(n); saveLayout(state.layout); } }); return i; }

  function drawLayout(box) {
    box.textContent = '';
    var l = state.layout;
    var card = el('div', { class: 'card stack' }, [el('strong', { text: 'تنظیم موقعیت فیلدها (میلی‌متر)' }),
      el('p', { class: 'muted', text: 'اندازهٔ برگ چک و فاصلهٔ هر فیلد از لبهٔ راست و بالای برگ. «جابه‌جایی کلی» برای اصلاح سریع همهٔ فیلدها بعد از چاپ آزمایشی است.' })]);
    card.appendChild(field('عرض برگ', num(l.W, function (n) { l.W = n; })));
    card.appendChild(field('ارتفاع برگ', num(l.H, function (n) { l.H = n; })));
    card.appendChild(field('جابه‌جایی کلی افقی (مثبت = به راست)', num(l.dx, function (n) { l.dx = n; })));
    card.appendChild(field('جابه‌جایی کلی عمودی (مثبت = پایین)', num(l.dy, function (n) { l.dy = n; })));
    Object.keys(l.fields).forEach(function (k) {
      var f = l.fields[k];
      card.appendChild(el('strong', { text: f.label }));
      card.appendChild(field('فاصله از راست', num(f.right, function (n) { f.right = n; })));
      card.appendChild(field('فاصله از بالا', num(f.top, function (n) { f.top = n; })));
      card.appendChild(field('عرض', num(f.w, function (n) { f.w = n; })));
      card.appendChild(field('اندازهٔ حروف', num(f.size, function (n) { f.size = n; })));
    });
    var row = el('div', { class: 'row' });
    var t = el('button', { type: 'button', class: 'btn', text: 'چاپ آزمایشی (کاغذ ساده)' }); t.addEventListener('click', function () { printSheets(state.layout, [{}], true); });
    var r = el('button', { type: 'button', class: 'btn', text: 'بازنشانی به پیش‌فرض' }); r.addEventListener('click', function () { state.layout = JSON.parse(JSON.stringify(DEFAULT)); saveLayout(state.layout); drawLayout(box); });
    row.appendChild(t); row.appendChild(r); card.appendChild(row);
    box.appendChild(card);
  }

  function drawList(box) {
    box.textContent = '';
    var card = el('div', { class: 'card stack' }, [el('strong', { text: 'چک‌های پرونده' })]);
    var idIn = el('input', { type: 'text', inputmode: 'numeric', dir: 'ltr', placeholder: 'شمارهٔ پرونده' });
    var msg = el('div', { role: 'status' });
    var go = el('button', { type: 'button', class: 'btn primary', text: 'خواندن از قرارداد' });
    var tb = el('div', { class: 'stack' });
    function draw() {
      tb.textContent = '';
      state.cheques.forEach(function (c, i) {
        var cb = el('input', { type: 'checkbox' }); cb.checked = c.on !== false; cb.addEventListener('change', function () { c.on = cb.checked; });
        var v = chequeValues(c);
        tb.appendChild(el('label', { class: 'row' }, [cb, el('span', { text: 'قسط ' + fa(c.no) + ' — ' + v.date + ' — ' + fa(Number(c.amount).toLocaleString('en-US')) + ' تومان' + (c.cheque ? ' — چک ' + fa(c.cheque) : '') })]));
      });
      if (state.cheques.length) {
        var pr = el('button', { type: 'button', class: 'btn primary', text: 'چاپ چک‌های انتخاب‌شده' });
        pr.addEventListener('click', function () { printSheets(state.layout, state.cheques.filter(function (c) { return c.on !== false; }), false); });
        tb.appendChild(pr);
      }
    }
    go.addEventListener('click', function () {
      msg.textContent = '';
      var id = String(idIn.value).replace(/[۰-۹]/g, function (d) { return '۰۱۲۳۴۵۶۷۸۹'.indexOf(d); }).trim();
      if (!/^\d+$/.test(id)) { msg.appendChild(el('div', { class: 'error', text: 'شمارهٔ پرونده را درست وارد کنید.' })); return; }
      api('/api/admin/applications/' + id + '/case').then(function (d) {
        var ct = (d.contracts || []).filter(function (c) { return c.kind === 'final' && c.body && c.body.scheduleRaw && c.body.scheduleRaw.length; })[0];
        if (!ct) { msg.appendChild(el('div', { class: 'error', text: 'قرارداد نهایی اقساطی با جدول اقساط پیدا نشد. ابتدا قرارداد نهایی را صادر کنید.' })); return; }
        state.cheques = ct.body.scheduleRaw.map(function (r) { return Object.assign({}, r, { payee: ct.body.payeeName, nid: ct.body.payeeNid }); });
        msg.appendChild(el('div', { class: 'ok', text: fa(state.cheques.length) + ' چک از قرارداد نسخهٔ ' + fa(ct.version) + ' خوانده شد (وضعیت: ' + ct.status + ').' }));
        draw();
      }).catch(function (e) { msg.appendChild(el('div', { class: 'error', text: e.message })); });
    });
    card.appendChild(el('div', { class: 'row' }, [idIn, go]));
    card.appendChild(msg); card.appendChild(tb);
    box.appendChild(card);
  }

  function denied(text) { $('app').hidden = true; $('denied').hidden = false; $('denied-text').textContent = text; }
  $('logout').addEventListener('click', function () { api('/api/auth/logout', { method: 'POST', body: {} }).then(function () { location.href = '/login.html?portal=staff'; }); });
  api('/api/me').then(function (m) {
    var ok = m.portal === 'staff' && (m.role === 'admin' || (m.permissions || []).indexOf('contracts') !== -1 || (m.permissions || []).indexOf('payments') !== -1);
    if (!ok) { denied('برای این بخش دسترسی ندارید.'); return; }
    $('logout').hidden = false; $('app').hidden = false;
    var a = el('div'), b = el('div');
    $('app').appendChild(a); $('app').appendChild(b);
    drawList(a); drawLayout(b);
  }).catch(function () { denied('برای دیدن این صفحه ابتدا وارد بخش کارکنان شوید.'); });
})();
