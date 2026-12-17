'use strict';
(function () {
  var $ = Kit.$, txt = Kit.txt, field = Kit.field, btn = Kit.btn, money = Kit.money, fd = Kit.fd;
  var API = '/api/admin/legal';
  var meta = { kinds: [], status: {}, stepKinds: {}, eventKinds: {} };
  function N(v) { return Number(String(v || '').replace(/[۰-۹]/g, function (x) { return '۰۱۲۳۴۵۶۷۸۹'.indexOf(x); }).replace(/[,٬\s]/g, '')) || 0; }
  function opts(obj) { return Object.keys(obj).map(function (k) { return [k, obj[k]]; }); }

  function notifBar() {
    var bar = Kit.card([]);
    api(API + '/notifications').then(function (r) {
      if (!r.items.length) return;
      bar.appendChild(Kit.row([txt('strong', 'اعلان‌ها' + (r.unread ? ' (' + Kit.num(r.unread) + ' جدید)' : '')), r.unread ? btn('خواندم', '', function () { api(API + '/notifications/read', { method: 'POST', body: {} }).then(function () { Kit.clear(bar); bar.hidden = true; }); }) : txt('span', '')]));
      r.items.slice(0, 5).forEach(function (n) { bar.appendChild(txt('p', (n.read ? '' : '● ') + n.title + ' — ' + n.body, n.read ? 'muted' : '')); });
    }).catch(function () { bar.hidden = true; });
    return bar;
  }

  // ---------- فهرست پرونده‌ها ----------
  function loadCases() {
    var root = Kit.clear($('tab-cases'));
    var st = Kit.select([['', 'همه']].concat(opts(meta.status)));
    var q = Kit.input('عنوان، شمارهٔ پرونده یا طرف مقابل');
    var out = el('div', { class: 'stack' });
    root.appendChild(notifBar());
    root.appendChild(Kit.card([Kit.row([field('وضعیت', st), field('جستجو', q), btn('نمایش', 'primary', run)])]));
    root.appendChild(out);
    function run() {
      Kit.clear(out);
      api(API + '/cases?status=' + st.value + '&q=' + encodeURIComponent(q.value)).then(function (r) {
        out.appendChild(Kit.card([Kit.table([
          { h: 'پرونده', f: function (c) { var a = el('a', { href: '#case-' + c.id, text: c.title + (c.caseNo ? ' (' + c.caseNo + ')' : '') }); a.addEventListener('click', function (e) { e.preventDefault(); openCase(c.id); }); return a; } },
          { h: 'نوع', f: function (c) { return c.kind; } },
          { h: 'طرف مقابل', f: function (c) { return c.counterparty; } },
          { h: 'خواسته', num: true, f: function (c) { return c.amount === null ? '—' : Kit.num(c.amount); } },
          { h: 'مرحله', f: function (c) { return c.stage; } },
          { h: 'وضعیت', f: function (c) { return c.statusLabel; } },
          { h: 'رویداد بعدی', f: function (c) { return c.nextEvent ? c.nextEvent.kindLabel + ' ' + fd(c.nextEvent.date) + ' ' + c.nextEvent.time : ''; } }
        ], r.cases, 'پرونده‌ای نیست.')]));
      }).catch(function (e) { out.appendChild(txt('div', e.message, 'error')); });
    }
    run();
  }

  // ---------- جزئیات پرونده ----------
  function openCase(id) {
    show('cases');
    var root = Kit.clear($('tab-cases'));
    location.hash = 'case-' + id;
    api(API + '/cases/' + id).then(function (r) {
      var c = r.case, canEdit = r.canEdit;
      root.appendChild(btn('← فهرست', '', function () { location.hash = ''; loadCases(); }));
      root.appendChild(Kit.card([Kit.row([txt('strong', c.title), Kit.badge(c.statusLabel, c.status === 'open')]),
        txt('p', [c.kind, c.caseNo ? 'شماره ' + c.caseNo : '', c.court, c.ourRole ? 'نقش ما: ' + c.ourRole : '', c.counterparty ? 'طرف مقابل: ' + c.counterparty : '', c.amount ? 'خواسته ' + money(c.amount) : ''].filter(Boolean).join(' — ')),
        txt('p', 'مرحله فعلی: ' + (c.stage || '—') + ' — شروع ' + fd(c.opened) + (c.closed ? ' — ختم ' + fd(c.closed) : ''), 'muted'),
        c.summary ? txt('p', c.summary) : txt('span', ''), c.result ? txt('p', 'نتیجه: ' + c.result, 'ok') : txt('span', ''),
        r.receivable ? el('a', { href: '/admin/receivables.html', text: 'مطالبهٔ مرتبط: ' + r.receivable.title + ' — ' + money(r.receivable.amount) }) : txt('span', '')]));

      if (canEdit) {
        var again = function () { openCase(id); };
        // مرحله
        var sT = Kit.input('عنوان مرحله (مثلاً: جلسه اول برگزار شد)'), sK = Kit.select(opts(meta.stepKinds)), sD = Kit.dateIn(), sX = Kit.input('توضیح'), sG = Kit.input('مرحلهٔ جدید پرونده (اختیاری)'), sB = Kit.box();
        root.appendChild(Kit.card([txt('strong', 'ثبت مرحله / اتفاق'), Kit.row([field('نوع', sK), field('عنوان', sT), field('تاریخ', sD)]), Kit.row([field('توضیح', sX), field('مرحلهٔ جدید', sG)]),
          btn('ثبت', 'primary', function () { api(API + '/cases/' + id + '/steps', { method: 'POST', body: { kind: sK.value, title: sT.value, date: sD.value, text: sX.value, stageAfter: sG.value } }).then(again).catch(function (e) { Kit.say(sB, 'error', e.message); }); }), sB]));
        // جلسه
        var eT = Kit.input('عنوان (مثلاً: جلسه رسیدگی شعبه ۱۲)'), eK = Kit.select(opts(meta.eventKinds)), eD = Kit.dateIn(), eH = Kit.input('ساعت مثل ۱۰:۳۰'), eP = Kit.input('مکان'), eB = Kit.box();
        eH.setAttribute('dir', 'ltr');
        root.appendChild(Kit.card([txt('strong', 'افزودن جلسه / مهلت به تقویم'), txt('p', 'یادآور ۳ روز، ۱ روز و ۳ ساعت قبل در سایت و پیامک می‌رود.', 'muted'), Kit.row([field('نوع', eK), field('عنوان', eT)]), Kit.row([field('تاریخ', eD), field('ساعت', eH), field('مکان', eP)]),
          btn('افزودن', 'primary', function () { api(API + '/cases/' + id + '/events', { method: 'POST', body: { kind: eK.value, title: eT.value, date: eD.value, time: eH.value || '09:00', place: eP.value } }).then(again).catch(function (e) { Kit.say(eB, 'error', e.message); }); }), eB]));
        // ابلاغیه
        var nD = Kit.select([['received', 'دریافتی'], ['sent', 'ارسالی']]), nK = Kit.input('نوع (اخطاریه، دادنامه، ...)'), nN = Kit.input('شماره'), nDt = Kit.dateIn(), nDl = Kit.dateIn(), nS = Kit.input('خلاصه'), nB = Kit.box();
        root.appendChild(Kit.card([txt('strong', 'ثبت ابلاغیه'), Kit.row([field('جهت', nD), field('نوع', nK), field('شماره', nN)]), Kit.row([field('تاریخ ابلاغ', nDt), field('مهلت (اختیاری)', nDl)]), field('خلاصه', nS),
          btn('ثبت', 'primary', function () { api(API + '/cases/' + id + '/notices', { method: 'POST', body: { direction: nD.value, kind: nK.value, number: nN.value, noticeDate: nDt.value, deadlineDate: nDl.value, summary: nS.value } }).then(again).catch(function (e) { Kit.say(nB, 'error', e.message); }); }), nB]));
        // وضعیت
        var stS = Kit.select(opts(meta.status)); stS.value = c.status; var stR = Kit.input('نتیجه / توضیح'), stB = Kit.box();
        root.appendChild(Kit.card([txt('strong', 'وضعیت پرونده'), Kit.row([field('وضعیت', stS), field('نتیجه', stR), btn('ذخیره', 'primary', function () { api(API + '/cases/' + id, { method: 'PUT', body: { status: stS.value, result: stR.value } }).then(again).catch(function (e) { Kit.say(stB, 'error', e.message); }); })]), stB]));
        // فایل
        var fi = el('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp,application/pdf' }), fB = Kit.box();
        root.appendChild(Kit.card([txt('strong', 'پیوست (تصویر/PDF تا ۱٫۹ مگابایت)'), Kit.row([fi, btn('بارگذاری', '', function () {
          var f = fi.files[0]; if (!f) return;
          var rd = new FileReader();
          rd.onload = function () { api(API + '/cases/' + id + '/files', { method: 'POST', body: { name: f.name, mime: f.type, data: String(rd.result).split(',')[1] } }).then(again).catch(function (e) { Kit.say(fB, 'error', e.message); }); };
          rd.readAsDataURL(f);
        })]), fB]));
      }
      // تقویم پرونده
      root.appendChild(Kit.card([txt('strong', 'جلسات و مهلت‌ها'), Kit.table([
        { h: 'نوع', f: function (e) { return e.kindLabel; } }, { h: 'عنوان', f: function (e) { return e.title; } }, { h: 'زمان', f: function (e) { return fd(e.date) + ' ' + e.time; } }, { h: 'مکان', f: function (e) { return e.place; } },
        { h: '', f: function (e) { return canEdit ? Kit.row([btn(e.done ? 'بازگشایی' : 'انجام شد', '', function () { api(API + '/events/' + e.id, { method: 'PUT', body: { done: !e.done } }).then(function () { openCase(id); }); }), btn('حذف', '', function () { if (confirm('حذف شود؟')) api(API + '/events/' + e.id, { method: 'DELETE' }).then(function () { openCase(id); }); })]) : ''; } }
      ], r.events)]));
      root.appendChild(Kit.card([txt('strong', 'ابلاغیه‌ها'), Kit.table([{ h: 'جهت', f: function (n) { return n.direction === 'sent' ? 'ارسالی' : 'دریافتی'; } }, { h: 'نوع', f: function (n) { return n.kind + (n.number ? ' ' + n.number : ''); } }, { h: 'تاریخ', f: function (n) { return fd(n.date); } }, { h: 'مهلت', f: function (n) { return fd(n.deadline); } }, { h: 'خلاصه', f: function (n) { return n.summary; } }], r.notices)]));
      root.appendChild(Kit.card([txt('strong', 'سیر پرونده'), Kit.table([{ h: 'تاریخ', f: function (s) { return fd(s.date); } }, { h: 'نوع', f: function (s) { return s.kindLabel; } }, { h: 'عنوان', f: function (s) { return s.title + (s.text ? ' — ' + s.text : ''); } }, { h: 'ثبت‌کننده', f: function (s) { return s.by; } }], r.steps)]));
      root.appendChild(Kit.card([txt('strong', 'پیوست‌ها'), Kit.table([{ h: 'فایل', f: function (f) { return el('a', { href: API + '/files/' + f.id, target: '_blank', rel: 'noopener', text: f.name }); } }, { h: 'حجم', f: function (f) { return Kit.num(Math.round(f.size / 1024)) + ' KB'; } }], r.files, 'پیوستی نیست.')]));
      if (r.full && meta.isAdmin) accessCard(root, id, r.access);
    }).catch(function (e) { root.appendChild(txt('div', e.message, 'error')); });
  }

  // دسترسی وکیل (فقط مدیر)
  function accessCard(root, id, access) {
    var card = Kit.card([txt('strong', 'دسترسی وکلا به این پرونده'), txt('p', 'وکیل فقط پرونده‌هایی را می‌بیند که اینجا به او داده‌اید. نقش وکیل را در «نقش‌ها» بسازید (مجوز «وکیل») و به کاربر بدهید.', 'muted')]);
    var box = Kit.box();
    card.appendChild(Kit.table([{ h: 'وکیل', f: function (a) { return a.name; } }, { h: 'ثبت و ویرایش', f: function (a) { return a.canEdit ? 'بله' : 'فقط مشاهده'; } }, { h: 'دیدن مبالغ', f: function (a) { return a.seeMoney ? 'بله' : 'خیر'; } },
      { h: '', f: function (a) { return btn('حذف دسترسی', '', function () { api(API + '/cases/' + id + '/access', { method: 'PUT', body: { userId: a.userId, remove: true } }).then(function () { openCase(id); }); }); } }], access, 'وکیلی اضافه نشده.'));
    api(API + '/lawyers').then(function (r) {
      var sel = Kit.select([['', 'انتخاب وکیل']].concat(r.lawyers.map(function (l) { return [String(l.id), l.name]; })));
      var ed = el('input', { type: 'checkbox' }), mo = el('input', { type: 'checkbox' });
      card.appendChild(Kit.row([field('وکیل', sel), field('اجازهٔ ثبت و ویرایش', ed), field('دیدن مبالغ', mo), btn('افزودن/به‌روزرسانی', 'primary', function () {
        api(API + '/cases/' + id + '/access', { method: 'PUT', body: { userId: Number(sel.value), canEdit: ed.checked, seeMoney: mo.checked } }).then(function () { openCase(id); }).catch(function (e) { Kit.say(box, 'error', e.message); });
      })]));
      card.appendChild(box);
    });
    root.appendChild(card);
  }

  // ---------- تقویم ----------
  function loadCalendar() {
    var root = Kit.clear($('tab-calendar'));
    root.appendChild(Kit.card([Kit.row([txt('strong', 'رویدادهای ۶۰ روز آینده'), el('a', { class: 'btn small', href: API + '/calendar.ics', text: 'دریافت فایل تقویم (.ics) برای گوشی' })]), txt('p', 'فایل را در Google Calendar یا تقویم گوشی وارد کنید؛ هشدار یک روز و سه ساعت قبل دارد.', 'muted')]));
    api(API + '/calendar?days=60').then(function (r) {
      root.appendChild(Kit.card([Kit.table([{ h: 'زمان', f: function (e) { return fd(e.date) + ' ' + e.time; } }, { h: 'نوع', f: function (e) { return e.kindLabel; } }, { h: 'عنوان', f: function (e) { return e.title; } },
        { h: 'پرونده', f: function (e) { var a = el('a', { href: '#case-' + e.caseId, text: e.caseTitle }); a.addEventListener('click', function (ev) { ev.preventDefault(); openCase(e.caseId); }); return a; } }, { h: 'مکان', f: function (e) { return e.place; } }], r.events, 'رویدادی نیست.')]));
    }).catch(function (e) { root.appendChild(txt('div', e.message, 'error')); });
  }

  // ---------- دستیار حقوقی ----------
  function loadBot() {
    var root = Kit.clear($('tab-bot'));
    var inp = Kit.area('مثلاً: برای پرونده ۱۲ دادنامه آمد، تجدیدنظر باید تا ۱۴۰۵/۱۰/۱۵ ثبت شود. یا عکس ابلاغیه را بفرستید.', 3);
    var cs = Kit.select([['', 'پرونده (اختیاری — اگر در متن هست خودش تشخیص می‌دهد)']]);
    api(API + '/cases?status=open').then(function (r) { r.cases.forEach(function (c) { cs.appendChild(el('option', { value: String(c.id), text: c.title })); }); });
    var fi = el('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp' });
    var box = Kit.box(), out = el('div', { class: 'stack' });
    root.appendChild(Kit.card([txt('strong', 'متن یا عکس ابلاغیه/رأی را بدهید'), txt('p', 'دستیار فقط پیشنهاد ثبت می‌دهد؛ تا «تأیید و ثبت» نزنید چیزی ثبت نمی‌شود.', 'muted'), field('پرونده', cs), inp, field('تصویر', fi), btn('ارسال', 'primary', send), box]));
    root.appendChild(out);
    function send(b) {
      var t = inp.value.trim(), f = fi.files[0];
      if (t.length < 3 && !f) return;
      function go(img) {
        b.disabled = true; Kit.say(box, 'muted', 'در حال بررسی…');
        api(API + '/agent', { method: 'POST', body: { text: t, caseId: Number(cs.value) || 0, image: img } }).then(function (r) {
          box.textContent = ''; Kit.clear(out);
          out.appendChild(Kit.card([txt('strong', 'دستیار'), txt('p', r.reply)]));
          if (r.actions.length) out.appendChild(actionsCard(r.actions));
        }).catch(function (e) { Kit.say(box, 'error', e.message); }).then(function () { b.disabled = false; });
      }
      if (f) { var rd = new FileReader(); rd.onload = function () { go(String(rd.result)); }; rd.readAsDataURL(f); } else go('');
    }
    function actionsCard(actions) {
      var abox = Kit.box(); var checks = [];
      var c = Kit.card([txt('strong', 'اقدام‌های پیشنهادی (تیک‌دارها ثبت می‌شود)')]);
      actions.forEach(function (a) { var cb = el('input', { type: 'checkbox' }); cb.checked = true; checks.push(cb); c.appendChild(el('label', { class: 'row' }, [cb, txt('span', a.summary)])); });
      c.appendChild(btn('تأیید و ثبت', 'primary', function (b) {
        var sel = actions.filter(function (a, i) { return checks[i].checked; });
        if (!sel.length) return;
        b.disabled = true;
        api(API + '/agent/apply', { method: 'POST', body: { actions: sel.map(function (a) { return { tool: a.tool, args: a.args }; }) } }).then(function (r) {
          Kit.say(abox, r.failed.length ? 'error' : 'ok', 'ثبت شد: ' + Kit.num(r.done.length) + (r.failed.length ? ' — ناموفق: ' + r.failed.map(function (x) { return x.error; }).join('، ') : ''));
        }).catch(function (e) { Kit.say(abox, 'error', e.message); b.disabled = false; });
      }));
      c.appendChild(abox);
      return c;
    }
  }

  // ---------- پروندهٔ جدید ----------
  function loadNew() {
    var root = Kit.clear($('tab-new'));
    if (!meta.full) { root.appendChild(txt('p', 'ثبت پروندهٔ جدید فقط برای واحد حقوقی و مدیر است.', 'muted')); return; }
    var title = Kit.input('عنوان (مثلاً: چک برگشتی آقای ...)'), kind = Kit.select(meta.kinds.map(function (k) { return [k, k]; })), no = Kit.input('شمارهٔ پرونده'), court = Kit.input('مرجع/شعبه'), role = Kit.input('نقش ما (شاکی/خوانده)'), cp = Kit.input('طرف مقابل'), am = Kit.numIn('خواسته (تومان)'), sum = Kit.input('خلاصه'), box = Kit.box();
    root.appendChild(Kit.card([txt('strong', 'پروندهٔ حقوقی جدید'), Kit.row([field('عنوان', title), field('نوع', kind)]), Kit.row([field('شماره', no), field('مرجع', court), field('نقش ما', role)]), Kit.row([field('طرف مقابل', cp), field('خواسته', am)]), field('خلاصه', sum),
      btn('ثبت پرونده', 'primary', function () { api(API + '/cases', { method: 'POST', body: { title: title.value, kind: kind.value, caseNo: no.value, court: court.value, ourRole: role.value, counterparty: cp.value, amount: N(am.value), summary: sum.value } }).then(function (r) { openCase(r.id); }).catch(function (e) { Kit.say(box, 'error', e.message); }); }), box]));
  }

  var show = Kit.tabs({ cases: loadCases, calendar: loadCalendar, bot: loadBot, new: loadNew });
  Kit.boot(['legal', 'legal_lawyer'], function () {
    api(API + '/meta').then(function (m) {
      meta = m;
      var h = /^#case-(\d+)$/.exec(location.hash);
      if (h) openCase(Number(h[1])); else loadCases();
    });
  });
})();
