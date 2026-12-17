'use strict';
(function () {
  var $ = function (id) { return document.getElementById(id); };
  var API = '/api/admin/report';
  var me = { permissions: [] };
  var fa = function (n) { return Number(n || 0).toLocaleString('fa-IR'); };
  var KIND = { weekly: 'هفتگی', monthly: 'ماهانه', seasonal: 'فصلی', custom: 'دلخواه' };
  var STAGE = { forms: 'فرم‌ها', documents: 'مدارک', contract: 'قرارداد', appointment: 'زمان مراجعه', inspection: 'کارشناسی', payment: 'پرداخت‌ها', notary: 'دفترخانه و پلاک', delivery: 'تحویل', closed: 'بسته شده' };
  var periods = null;

  function txt(tag, text, cls) { return el(tag, cls ? { class: cls, text: text } : { text: text }); }
  function field(label, ctrl) { return el('label', { class: 'rf-field' }, [el('span', { class: 'f-label', text: label }), ctrl]); }
  function input(ph) { var i = el('input', { type: 'text', placeholder: ph || '' }); return i; }
  function dateIn() { var i = input('۱۴۰۵/۰۹/۲۴'); i.setAttribute('dir', 'ltr'); i.setAttribute('inputmode', 'numeric'); return i; }
  function msgBox() { return el('div', { role: 'status' }); }
  function say(box, kind, text) { box.textContent = ''; box.appendChild(el('div', { class: kind, text: text })); }
  function btn(text, cls, fn) {
    var b = el('button', { type: 'button', class: 'btn small' + (cls ? ' ' + cls : ''), text: text });
    b.addEventListener('click', function () { fn(b); });
    return b;
  }
  function range(r) { return Jalali.format(r.from) + ' تا ' + Jalali.format(r.to); }

  // ---------- نمایش یک گزارش (برای صفحهٔ زنده و بایگانی) ----------
  function tile(label, value, warn) {
    return el('div', { class: 'tile' + (warn ? ' warn' : '') }, [el('b', { text: fa(value) }), el('span', { text: label })]);
  }
  function group(title, tiles) {
    return el('section', { class: 'card stack' }, [txt('h3', title), el('div', { class: 'tiles' }, tiles)]);
  }
  function renderReport(box, d) {
    var s = d.sales, c = d.calls, m = d.messages, f = d.followup, k = d.complaints;
    box.appendChild(group('فروش و درخواست‌ها', [
      tile('کاتالوگ ارسال‌شده', s.catalogSent), tile('درخواست ثبت‌شده (پرونده)', s.registered), tile('خودروی درخواستی', s.carRequests),
      tile('پروندهٔ تکمیل‌شده', s.completed), tile('پروندهٔ انصراف/متوقف', s.withdrawn), tile('پروندهٔ ردشده', s.rejected)
    ]));
    var stages = el('div', { class: 'tiles' }, d.cases.byStage.map(function (x) { return tile(STAGE[x.stage] || x.stage, x.count); }));
    box.appendChild(el('section', { class: 'card stack' }, [txt('h3', 'پرونده‌های در جریان: ' + fa(d.cases.inProgress)), txt('p', 'به تفکیک مرحله (وضعیت لحظهٔ گزارش‌گیری)', 'muted'), stages]));
    box.appendChild(group('تماس و پیام', [
      tile('تماس ورودی', c.inbound), tile('پاسخ‌داده‌شده', c.answered), tile('بی‌پاسخ', c.missed, c.missed > 0),
      tile('پیامک ارسالی', m.smsSent), tile('پیامک کد تأیید', m.smsOtp), tile('پیامک ناموفق', m.smsFailed, m.smsFailed > 0),
      tile('کلیک روی دکمهٔ واتساپ سایت', m.whatsappClicks), tile('پیام واتساپ (ثبت دستی)', m.whatsappSent)
    ]));
    box.appendChild(group('منتظر پیگیری و پاسخ (لحظهٔ گزارش‌گیری)', [
      tile('تماس بی‌پاسخ پیگیری‌نشده', f.missedCalls, f.missedCalls > 0), tile('درخواست خودروی بی‌پاسخ', f.newCarRequests, f.newCarRequests > 0),
      tile('کاتالوگ ارسال‌نشده', f.catalogFailed, f.catalogFailed > 0), tile('پرونده منتظر بررسی', f.casesAwaitingReview, f.casesAwaitingReview > 0)
    ]));
    box.appendChild(group('شکایات', [
      tile('ثبت‌شده در بازه', k.registered), tile('باز', k.open, k.open > 0), tile('در حال بررسی', k.inReview), tile('حل‌شده در بازه', k.resolved)
    ]));
  }

  // ---------- تب گزارش ----------
  var PRESETS = [
    ['امروز', 'custom', function () { var t = Jalali.todayIso(); return { from: t, to: t }; }],
    ['این هفته', 'weekly', function () { return periods.weekly.current; }],
    ['هفتهٔ قبل', 'weekly', function () { return periods.weekly.previous; }],
    ['این ماه', 'monthly', function () { return periods.monthly.current; }],
    ['ماه قبل', 'monthly', function () { return periods.monthly.previous; }],
    ['این فصل', 'seasonal', function () { return periods.seasonal.current; }],
    ['فصل قبل', 'seasonal', function () { return periods.seasonal.previous; }]
  ];
  function loadReport() {
    var box = $('tab-report'); box.textContent = '';
    var cur = { kind: 'weekly', from: null, to: null };
    var out = el('div', { class: 'stack' }), msg = msgBox(), title = txt('p', '', 'muted');
    var presets = el('div', { class: 'row' });
    var from = dateIn(), to = dateIn();
    function run(kind, r) {
      cur = { kind: kind, from: r.from, to: r.to };
      title.textContent = 'بازه: ' + range(r);
      out.textContent = ''; msg.textContent = '';
      return api(API + '?from=' + r.from + '&to=' + r.to).then(function (d) { renderReport(out, d); })
        .catch(function (e) { out.appendChild(txt('div', e.message, 'error')); });
    }
    PRESETS.forEach(function (p) { presets.appendChild(btn(p[0], '', function () { run(p[1], p[2]()); })); });
    var custom = el('div', { class: 'row' }, [field('از تاریخ', from), field('تا تاریخ', to), btn('نمایش', 'primary', function () {
      var f = Jalali.parseToIso(from.value), t = Jalali.parseToIso(to.value);
      if (!f || !t || f > t) { say(msg, 'error', 'تاریخ‌ها را درست وارد کنید (مثل ۱۴۰۵/۰۹/۲۴).'); return; }
      run('custom', { from: f, to: t });
    })]);
    var save = btn('ذخیره در بایگانی', '', function (b) {
      if (!cur.from) return;
      b.disabled = true;
      api(API + '/archive', { method: 'POST', body: cur }).then(function () { say(msg, 'ok', 'در بایگانی ذخیره شد.'); })
        .catch(function (e) { say(msg, 'error', e.message); }).then(function () { b.disabled = false; });
    });
    var wa = dateIn(), waN = el('input', { type: 'text', placeholder: 'تعداد', inputmode: 'numeric' }), waMsg = msgBox();
    waN.setAttribute('dir', 'ltr');
    var waBox = el('section', { class: 'card stack' }, [txt('h3', 'ثبت دستی پیام‌های واتساپ'), txt('p', 'واتساپ به سایت وصل نیست؛ سایت فقط کلیک روی دکمهٔ واتساپ را می‌شمارد. تعداد پیام‌های واقعی ارسالی هر روز را اینجا وارد کنید (خالی = امروز).', 'muted'),
      field('تاریخ', wa), field('تعداد پیام ارسال‌شده در آن روز', waN),
      btn('ثبت', 'primary', function (b) {
        var day = wa.value.trim() ? Jalali.parseToIso(wa.value) : Jalali.todayIso();
        var v = Number(Jalali.latin ? Jalali.latin(waN.value) : waN.value);
        if (!day || !Number.isInteger(v) || v < 0) { say(waMsg, 'error', 'تاریخ و تعداد را درست وارد کنید.'); return; }
        b.disabled = true;
        api(API + '/manual', { method: 'PUT', body: { day: day, value: v } }).then(function () { say(waMsg, 'ok', 'ثبت شد.'); })
          .catch(function (e) { say(waMsg, 'error', e.message); }).then(function () { b.disabled = false; });
      }), waMsg]);
    box.appendChild(el('div', { class: 'card stack' }, [presets, custom, title, el('div', { class: 'row' }, [save, btn('چاپ', '', function () { window.print(); })]), msg]));
    box.appendChild(out);
    box.appendChild(waBox);
    return api(API + '/periods').then(function (p) { periods = p; return run('weekly', p.weekly.current); });
  }

  // ---------- بایگانی ----------
  function loadArchive() {
    var box = $('tab-archive'); box.textContent = '';
    var sel = el('select', {});
    [['', 'همه'], ['weekly', 'هفتگی'], ['monthly', 'ماهانه'], ['seasonal', 'فصلی'], ['custom', 'دلخواه']].forEach(function (o) { sel.appendChild(el('option', { value: o[0], text: o[1] })); });
    var list = el('div', { class: 'stack' }), view = el('div', { class: 'stack' });
    box.appendChild(el('div', { class: 'card stack' }, [field('نوع گزارش', sel)]));
    box.appendChild(view); box.appendChild(list);
    function load() {
      list.textContent = '';
      return api(API + '/archive?kind=' + sel.value).then(function (r) {
        if (!r.items.length) list.appendChild(txt('p', 'هنوز گزارشی در بایگانی نیست. گزارش‌های هفتگی، ماهانه و فصلی بعد از پایان هر دوره خودکار ذخیره می‌شوند.', 'muted'));
        r.items.forEach(function (it) {
          var row = el('button', { type: 'button', class: 'crow' }, [
            el('span', { class: 'crow-main' }, [el('span', { class: 'crow-title', text: it.title }), el('span', { class: 'crow-sub', text: (it.auto ? 'ذخیرهٔ خودکار · ' : 'دستی · ') + new Date(it.createdAt).toLocaleDateString('fa-IR') })]),
            el('span', { class: 'badge', text: KIND[it.kind] }), el('span', { class: 'crow-go', text: '‹' })]);
          row.addEventListener('click', function () {
            view.textContent = '';
            api(API + '/archive/' + it.id).then(function (a) {
              var head = el('div', { class: 'card stack' }, [txt('h2', a.title), el('div', { class: 'row' }, [btn('چاپ', '', function () { window.print(); }), btn('بستن', '', function () { view.textContent = ''; })])]);
              view.appendChild(head); renderReport(view, a.data); view.scrollIntoView({ block: 'start' });
            }).catch(function (e) { view.appendChild(txt('div', e.message, 'error')); });
          });
          list.appendChild(row);
        });
      }).catch(function (e) { list.appendChild(txt('div', e.message, 'error')); });
    }
    sel.addEventListener('change', load);
    return load();
  }

  // ---------- عملکرد نیروها ----------
  var AUTO = { actions: 'اقدام ثبت‌شده در پرونده‌ها', casesTouched: 'پروندهٔ درگیرشده', callsHandled: 'تماس پیگیری‌شده', paymentsRecorded: 'پرداخت ثبت‌شده', chequeActions: 'اقدام روی چک‌ها' };
  function loadStaff() {
    var box = $('tab-staff'); box.textContent = '';
    var who = el('select', {}), kind = el('select', {}), which = el('select', {});
    [['weekly', 'هفتگی'], ['monthly', 'ماهانه'], ['seasonal', 'فصلی']].forEach(function (o) { kind.appendChild(el('option', { value: o[0], text: o[1] })); });
    [['previous', 'دورهٔ قبل (کامل‌شده)'], ['current', 'دورهٔ جاری']].forEach(function (o) { which.appendChild(el('option', { value: o[0], text: o[1] })); });
    var form = el('div', { class: 'stack' }), hist = el('div', { class: 'stack' });
    box.appendChild(el('div', { class: 'card stack' }, [field('نیرو', who), field('نوع فرم', kind), field('دوره', which)]));
    box.appendChild(form); box.appendChild(hist);
    var staff = [];
    function bounds() { return periods[kind.value][which.value]; }
    function loadForm() {
      form.textContent = ''; hist.textContent = '';
      var s = staff.filter(function (x) { return String(x.id) === who.value; })[0];
      if (!s) { form.appendChild(txt('p', 'نیرویی ثبت نشده است. از بخش «کارکنان» اضافه کنید.', 'muted')); return Promise.resolve(); }
      var b = bounds();
      return api(API + '/reviews?kind=' + kind.value + '&userId=' + s.id + '&from=' + b.from + '&to=' + b.to).then(function (r) {
        var selects = {};
        var card = el('div', { class: 'card stack' }, [txt('h3', 'فرم ' + KIND[kind.value] + ' — ' + s.name + (r.roleName ? ' (' + r.roleName + ')' : '')), txt('p', 'بازه: ' + range(b), 'muted'),
          txt('h3', 'آمار خودکار از سامانه'), el('div', { class: 'tiles' }, Object.keys(AUTO).map(function (k) { return tile(AUTO[k], r.auto[k]); })),
          txt('h3', 'ارزیابی مدیر'), txt('p', r.scale, 'muted')]);
        r.criteria.forEach(function (c) {
          var sc = el('select', {});
          sc.appendChild(el('option', { value: '', text: '—' }));
          [1, 2, 3, 4, 5].forEach(function (n) { sc.appendChild(el('option', { value: String(n), text: n.toLocaleString('fa-IR') })); });
          if (r.saved && r.saved.scores[c]) sc.value = String(r.saved.scores[c]);
          selects[c] = sc; card.appendChild(field(c, sc));
        });
        var note = el('textarea', { rows: '3', maxlength: '1000', placeholder: 'توضیح و نکات بهبود' });
        note.value = r.saved ? r.saved.note : '';
        var msg = msgBox();
        card.appendChild(field('توضیح', note));
        card.appendChild(btn('ذخیره فرم', 'primary', function (btn1) {
          var scores = {}; Object.keys(selects).forEach(function (c) { if (selects[c].value) scores[c] = Number(selects[c].value); });
          btn1.disabled = true;
          api(API + '/reviews', { method: 'PUT', body: { kind: kind.value, userId: s.id, from: b.from, to: b.to, scores: scores, note: note.value } })
            .then(function () { say(msg, 'ok', 'فرم ذخیره شد.'); return history(s); }).catch(function (e) { say(msg, 'error', e.message); }).then(function () { btn1.disabled = false; });
        }));
        card.appendChild(msg);
        form.appendChild(card);
        return history(s);
      }).catch(function (e) { form.appendChild(txt('div', e.message, 'error')); });
    }
    function history(s) {
      hist.textContent = '';
      return api(API + '/reviews/history?userId=' + s.id).then(function (r) {
        if (!r.items.length) return;
        hist.appendChild(txt('h3', 'سوابق ' + s.name));
        r.items.forEach(function (it) {
          hist.appendChild(el('article', { class: 'card stack' }, [el('div', { class: 'row' }, [txt('strong', KIND[it.kind] + ' — ' + range(it)), el('span', { class: 'badge' + (it.average >= 4 ? ' on' : ''), text: it.average === null ? 'بدون امتیاز' : 'میانگین ' + fa(it.average) })]),
            it.note ? txt('p', it.note, 'muted') : el('span')]));
        });
      });
    }
    [who, kind, which].forEach(function (x) { x.addEventListener('change', loadForm); });
    return api(API + '/staff').then(function (r) {
      staff = r.staff;
      staff.forEach(function (x) { who.appendChild(el('option', { value: String(x.id), text: x.name + (x.roleName ? ' — ' + x.roleName : '') })); });
      return loadForm();
    }).catch(function (e) { form.appendChild(txt('div', e.message, 'error')); });
  }

  var loaders = { report: loadReport, archive: loadArchive, staff: loadStaff };
  function show(tab) {
    Array.prototype.forEach.call($('tabs').children, function (b) { b.className = 'btn small' + (b.getAttribute('data-tab') === tab ? ' primary' : ''); });
    Object.keys(loaders).forEach(function (k) { $('tab-' + k).hidden = k !== tab; });
    return loaders[tab]();
  }
  Array.prototype.forEach.call($('tabs').children, function (b) { b.addEventListener('click', function () { show(b.getAttribute('data-tab')); }); });

  function denied(text) { $('app').hidden = true; $('denied').hidden = false; $('denied-text').textContent = text; }
  $('logout').addEventListener('click', function () { api('/api/auth/logout', { method: 'POST', body: {} }).then(function () { location.href = '/login.html?portal=staff'; }); });

  api('/api/me').then(function (m) {
    me = m;
    var ok = m.portal === 'staff' && (m.role === 'admin' || (m.permissions || []).indexOf('applications_view') !== -1 || (m.permissions || []).indexOf('finance') !== -1);
    if (!ok) { denied('برای این بخش دسترسی ندارید.'); return; }
    $('logout').hidden = false; $('app').hidden = false;
    $('tab-staff-btn').hidden = m.role !== 'admin';
    return show('report');
  }).catch(function () { denied('برای دیدن این صفحه ابتدا وارد بخش کارکنان شوید.'); });
})();
