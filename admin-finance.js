'use strict';
(function () {
  var $ = function (id) { return document.getElementById(id); };
  var money = function (n) { return Number(n || 0).toLocaleString('fa-IR') + ' تومان'; };
  var API = '/api/admin/finance';
  var me = { permissions: [] };
  var accounts = [];
  var STATUS = { pending: 'در انتظار سررسید', submitted: 'ثبت‌شده برای وصول', cleared: 'وصول شد', bounced: 'برگشتی', replaced: 'تعویض شد' };
  var KIND = { sayad: 'صیاد', paper: 'کاغذی' };
  var EXP = { recorded: 'ثبت شد', pending: 'منتظر تأیید مدیر', approved: 'تأیید شد', rejected: 'رد شد' };

  function can(k) { return me.permissions.indexOf(k) !== -1; }
  function txt(tag, text, cls) { return el(tag, cls ? { class: cls, text: text } : { text: text }); }
  function field(label, ctrl) { return el('label', { class: 'rf-field' }, [el('span', { class: 'f-label', text: label }), ctrl]); }
  function input(ph, type, extra) {
    var i = el('input', Object.assign({ type: type || 'text', placeholder: ph || '' }, extra || {}));
    return i;
  }
  function select(opts, valueKey) {
    var s = el('select', {});
    opts.forEach(function (o) { s.appendChild(el('option', { value: o[0], text: o[1] })); });
    return s;
  }
  function msgBox() { return el('div', { role: 'status' }); }
  function say(box, kind, text) { box.textContent = ''; box.appendChild(el('div', { class: kind, text: text })); }
  function btn(text, cls, fn) {
    var b = el('button', { type: 'button', class: 'btn small' + (cls ? ' ' + cls : ''), text: text });
    b.addEventListener('click', function () { fn(b); });
    return b;
  }
  function badge(text, on) { return el('span', { class: 'badge' + (on ? ' on' : ''), text: text }); }
  function dateIn(label) { var i = input('۱۴۰۵/۰۹/۲۴'); i.setAttribute('dir', 'ltr'); i.setAttribute('inputmode', 'numeric'); return i; }
  function numIn(ph) { var i = input(ph, 'text'); i.setAttribute('dir', 'ltr'); i.setAttribute('inputmode', 'numeric'); return i; }
  function accountSelect() {
    var s = select([['', 'انتخاب حساب']].concat(accounts.filter(function (a) { return a.active; }).map(function (a) { return [String(a.id), a.title + (a.bank ? ' — ' + a.bank : '')]; })));
    return s;
  }

  // ---------- داشبورد ----------
  function loadDash() {
    var box = $('tab-dash'); box.textContent = '';
    return api(API + '/summary').then(function (s) {
      function stat(title, p, warn) {
        return el('div', { class: 'card stack' }, [txt('strong', title), txt('p', money(p.amount) + ' — ' + toFa(p.count) + ' چک', warn && p.count ? 'error' : '')]);
      }
      box.appendChild(el('div', { class: 'stack' }, [
        txt('p', 'امروز: ' + Jalali.format(s.today), 'muted'),
        stat('عقب‌افتاده (سررسید گذشته و هنوز وصول نشده)', s.overdue, true),
        stat('سررسید امروز', s.dueToday), stat('تا ۷ روز آینده', s.next7), stat('تا ۳۰ روز آینده', s.next30), stat('کل چک‌های وصول‌نشده', s.open),
        stat('چک‌های برگشتی', s.bounced, true)
      ]));
      if (s.pendingExpenses) box.appendChild(el('div', { class: 'card' }, [txt('p', toFa(s.pendingExpenses) + ' هزینهٔ جاری منتظر تأیید مدیر است.', 'error')]));
      var mt = el('div', { class: 'card stack' }, [txt('strong', 'وصولی‌های پیش‌رو به تفکیک ماه')]);
      if (!s.months.length) mt.appendChild(txt('p', 'چک وصول‌نشده‌ای ثبت نشده است.', 'muted'));
      s.months.forEach(function (m) { mt.appendChild(el('div', { class: 'row' }, [txt('span', m.label + ': '), txt('strong', money(m.amount)), txt('span', ' (' + toFa(m.count) + ' چک)', 'muted')])); });
      box.appendChild(mt);
      var ct = el('div', { class: 'card stack' }, [txt('strong', 'وصول‌شده به تفکیک حساب')]);
      if (!s.clearedByAccount.length) ct.appendChild(txt('p', 'هنوز چکی وصول نشده است.', 'muted'));
      s.clearedByAccount.forEach(function (c) { ct.appendChild(txt('p', c.title + ': ' + money(c.amount) + ' (' + toFa(c.count) + ' چک)')); });
      box.appendChild(ct);
    }).catch(function (e) { box.appendChild(txt('div', e.message, 'error')); });
  }

  // ---------- چک‌ها ----------
  function chequeFields(init, withBatch) {
    var f = {
      kind: select([['sayad', 'صیاد (الکترونیک)'], ['paper', 'کاغذی']]),
      app: numIn('شمارهٔ پرونده (اختیاری)'), no: numIn('شمارهٔ چک'), sayad: numIn('شناسهٔ صیاد (۱۶ رقم)'),
      bank: input('بانک'), issuer: input('نام صادرکننده'), amount: numIn('مبلغ (تومان)'), due: dateIn(),
      count: numIn('تعداد چک'), interval: numIn('فاصله (ماه)'), location: input('محل نگهداری (چک کاغذی)'), holder: input('نزد چه کسی'), note: input('توضیح')
    };
    f.count.value = '1'; f.interval.value = '2';
    if (init) {
      f.kind.value = init.kind; f.app.value = init.applicationId || ''; f.no.value = init.chequeNo; f.sayad.value = init.sayadId;
      f.bank.value = init.bank; f.issuer.value = init.issuer; f.amount.value = init.amount; f.due.value = Jalali.format(init.dueDate); f.note.value = init.note;
    }
    var rows = [field('نوع چک', f.kind), field('شمارهٔ پرونده', f.app), field('شمارهٔ چک', f.no), field('شناسهٔ صیاد', f.sayad), field('بانک', f.bank), field('صادرکننده', f.issuer),
      field('مبلغ هر چک (تومان)', f.amount), field('تاریخ سررسید (شمسی)', f.due)];
    if (withBatch) rows.push(field('تعداد چک (برای ثبت دسته‌ای اقساط)', f.count), field('فاصلهٔ ماه بین چک‌ها', f.interval), field('محل نگهداری', f.location), field('تحویل‌گیرنده / نزد', f.holder));
    rows.push(field('توضیح', f.note));
    return { f: f, rows: rows };
  }
  function chequeBody(f, withBatch) {
    var b = { kind: f.kind.value, applicationId: f.app.value, chequeNo: f.no.value, sayadId: f.sayad.value, bank: f.bank.value, issuer: f.issuer.value,
      amount: f.amount.value, dueDate: f.due.value, note: f.note.value };
    if (withBatch) { b.count = f.count.value; b.intervalMonths = f.interval.value; b.location = f.location.value; b.holder = f.holder.value; }
    return b;
  }

  function chequeCard(c, reload) {
    var details = el('div', { class: 'stack', hidden: 'hidden' });
    var m = msgBox();
    var info = [KIND[c.kind], c.bank, c.chequeNo ? 'شمارهٔ ' + toFa(c.chequeNo) : '', c.sayadId ? 'صیاد ' + toFa(c.sayadId) : '', c.applicationId ? 'پروندهٔ ' + toFa(c.applicationId) : '',
      c.location ? 'محل: ' + c.location + (c.holder ? ' / ' + c.holder : '') : '', c.clearedOn ? 'وصول: ' + Jalali.format(c.clearedOn) + (c.accountTitle ? ' به ' + c.accountTitle : '') : ''].filter(Boolean).join(' — ');
    var head = el('div', { class: 'row' }, [txt('strong', Jalali.format(c.dueDate)), txt('span', money(c.amount)), txt('span', c.issuer || ''), badge(STATUS[c.status], c.status === 'cleared')]);
    var toggle = btn('عملیات', '', function () { details.hidden = !details.hidden; if (!details.hidden && !details.dataset.ready) { build(); details.dataset.ready = '1'; } });
    function build() {
      // وضعیت
      var next = { pending: ['submitted', 'cleared', 'bounced', 'replaced'], submitted: ['pending', 'cleared', 'bounced'], bounced: ['pending', 'replaced'], cleared: [], replaced: [] }[c.status];
      if (next.length) {
        var st = select(next.map(function (k) { return [k, STATUS[k]]; }));
        var acc = accountSelect(), dt = dateIn(), nt = input('توضیح (برای برگشتی و تعویض الزامی است)');
        var accF = field('حساب واریز (برای وصول)', acc), dtF = field('تاریخ وصول (شمسی)', dt);
        function sync() { var v = st.value === 'cleared'; accF.hidden = !v; dtF.hidden = !v; }
        st.addEventListener('change', sync); sync();
        details.appendChild(el('div', { class: 'stack' }, [txt('strong', 'تغییر وضعیت'), field('وضعیت جدید', st), accF, dtF, nt,
          btn('ثبت وضعیت', 'primary', function (b) {
            b.disabled = true;
            api(API + '/cheques/' + c.id + '/status', { method: 'POST', body: { status: st.value, accountId: acc.value, date: dt.value, note: nt.value } })
              .then(reload).catch(function (e) { say(m, 'error', e.message); b.disabled = false; });
          })]));
      }
      // نگهداری
      var loc = input('محل نگهداری'), who = input('تحویل‌گیرنده / نزد'), cn = input('توضیح'); loc.value = c.location; who.value = c.holder;
      details.appendChild(el('div', { class: 'stack' }, [txt('strong', 'محل نگهداری و تحویل‌گیرنده'), field('محل', loc), field('نزد', who), cn,
        btn('ثبت جابه‌جایی', '', function (b) {
          b.disabled = true;
          api(API + '/cheques/' + c.id + '/custody', { method: 'POST', body: { location: loc.value, holder: who.value, note: cn.value } })
            .then(reload).catch(function (e) { say(m, 'error', e.message); b.disabled = false; });
        })]));
      // ویرایش
      if (['pending', 'submitted', 'bounced'].indexOf(c.status) !== -1) {
        var ed = chequeFields(c, false);
        var edBox = el('div', { class: 'stack', hidden: 'hidden' }, ed.rows.concat([btn('ذخیره ویرایش', 'primary', function (b) {
          b.disabled = true;
          api(API + '/cheques/' + c.id, { method: 'PUT', body: chequeBody(ed.f, false) }).then(reload).catch(function (e) { say(m, 'error', e.message); b.disabled = false; });
        })]));
        details.appendChild(btn('ویرایش مشخصات چک', '', function () { edBox.hidden = !edBox.hidden; }));
        details.appendChild(edBox);
      }
      // تاریخچه
      var hist = el('div', { class: 'stack' });
      details.appendChild(btn('تاریخچهٔ چک', '', function (b) {
        b.disabled = true; hist.textContent = '';
        api(API + '/cheques/' + c.id + '/events').then(function (r) {
          r.events.forEach(function (e) { hist.appendChild(txt('p', new Date(e.at).toLocaleString('fa-IR') + ' — ' + (e.who || '') + ' — ' + e.detail, 'muted')); });
        }).catch(function (e) { say(m, 'error', e.message); }).then(function () { b.disabled = false; });
      }));
      details.appendChild(hist);
      details.appendChild(m);
    }
    return el('article', { class: 'card stack' }, [head, txt('p', info, 'muted'), c.note ? txt('p', c.note, 'muted') : el('span', {}), toggle, details]);
  }

  function loadCheques() {
    var box = $('tab-cheques'); box.textContent = '';
    var add = chequeFields(null, true);
    var addMsg = msgBox();
    var addBox = el('div', { class: 'card stack', hidden: 'hidden' }, [txt('strong', 'ثبت چک جدید (برای چند چک اقساط، تعداد و فاصله را بنویسید)')].concat(add.rows, [
      btn('ثبت', 'primary', function (b) {
        b.disabled = true;
        api(API + '/cheques', { method: 'POST', body: chequeBody(add.f, true) }).then(function (r) { say(addMsg, 'ok', toFa(r.ids.length) + ' چک ثبت شد.'); return list(); })
          .catch(function (e) { say(addMsg, 'error', e.message); }).then(function () { b.disabled = false; });
      }), addMsg]));
    box.appendChild(btn('+ ثبت چک جدید', 'primary', function () { addBox.hidden = !addBox.hidden; }));
    box.appendChild(addBox);
    var fs = select([['open', 'وصول‌نشده'], ['', 'همه'], ['pending', STATUS.pending], ['submitted', STATUS.submitted], ['cleared', STATUS.cleared], ['bounced', STATUS.bounced], ['replaced', STATUS.replaced]]);
    var fFrom = dateIn(), fTo = dateIn(), fQ = input('جستجو: نام، شمارهٔ چک یا صیاد'), fApp = numIn('شمارهٔ پرونده');
    box.appendChild(el('div', { class: 'card stack' }, [txt('strong', 'فیلتر'), field('وضعیت', fs), field('سررسید از', fFrom), field('تا', fTo), fQ, fApp, btn('نمایش', 'primary', function () { list(); })]));
    var out = el('div', { class: 'stack' });
    box.appendChild(out);
    function list() {
      out.textContent = '';
      var q = '?status=' + encodeURIComponent(fs.value) + (fFrom.value ? '&from=' + encodeURIComponent(fFrom.value) : '') + (fTo.value ? '&to=' + encodeURIComponent(fTo.value) : '') +
        (fQ.value ? '&q=' + encodeURIComponent(fQ.value) : '') + (fApp.value ? '&app=' + encodeURIComponent(fApp.value) : '');
      return api(API + '/cheques' + q).then(function (r) {
        if (!r.cheques.length) out.appendChild(txt('p', 'چکی پیدا نشد.', 'muted'));
        else out.appendChild(txt('p', toFa(r.cheques.length) + ' چک — جمع ' + money(r.cheques.reduce(function (s, c) { return s + c.amount; }, 0)), 'muted'));
        r.cheques.forEach(function (c) { out.appendChild(chequeCard(c, list)); });
      }).catch(function (e) { out.appendChild(txt('div', e.message, 'error')); });
    }
    return list();
  }

  // ---------- هزینه‌های جاری ----------
  function loadExpenses() {
    var box = $('tab-expenses'); box.textContent = '';
    var title = input('عنوان هزینه (مثلاً اجارهٔ دفتر)'), amount = numIn('مبلغ (تومان)'), cat = input('دسته (مثلاً اجاره، حقوق، تبلیغات)'), dt = dateIn(), acc = accountSelect(), app = numIn('شمارهٔ پرونده (اختیاری)'), note = input('توضیح');
    cat.setAttribute('list', 'cats');
    var dl = el('datalist', { id: 'cats' }, ['اجاره', 'حقوق', 'تبلیغات', 'حمل', 'قبوض', 'بیمه', 'پلاک و دفترخانه', 'پذیرایی', 'تعمیرات', 'سایر'].map(function (c) { return el('option', { value: c }); }));
    var m = msgBox();
    box.appendChild(el('div', { class: 'card stack' }, [txt('strong', 'ثبت هزینهٔ جدید'), dl, field('عنوان', title), field('مبلغ', amount), field('دسته', cat), field('تاریخ (شمسی؛ خالی = امروز)', dt), field('پرداخت از حساب', acc), field('پروندهٔ مرتبط', app), note,
      btn('ثبت هزینه', 'primary', function (b) {
        b.disabled = true;
        api(API + '/expenses', { method: 'POST', body: { title: title.value, amount: amount.value, category: cat.value, spentOn: dt.value, accountId: acc.value, applicationId: app.value, note: note.value } })
          .then(function (r) { say(m, 'ok', r.status === 'pending' ? 'ثبت شد و منتظر تأیید مدیر است.' : 'هزینه ثبت شد.'); title.value = ''; amount.value = ''; note.value = ''; return list(); })
          .catch(function (e) { say(m, 'error', e.message); }).then(function () { b.disabled = false; });
      }), m]));
    var fFrom = dateIn(), fTo = dateIn(), fs = select([['', 'همه'], ['pending', EXP.pending], ['recorded', EXP.recorded], ['approved', EXP.approved], ['rejected', EXP.rejected]]);
    box.appendChild(el('div', { class: 'card stack' }, [txt('strong', 'فیلتر'), field('از تاریخ', fFrom), field('تا تاریخ', fTo), field('وضعیت', fs), btn('نمایش', 'primary', function () { list(); })]));
    var out = el('div', { class: 'stack' });
    box.appendChild(out);
    function list() {
      out.textContent = '';
      var q = '?status=' + encodeURIComponent(fs.value) + (fFrom.value ? '&from=' + encodeURIComponent(fFrom.value) : '') + (fTo.value ? '&to=' + encodeURIComponent(fTo.value) : '');
      return api(API + '/expenses' + q).then(function (r) {
        var tot = r.expenses.filter(function (x) { return x.status !== 'rejected'; }).reduce(function (s, x) { return s + x.amount; }, 0);
        out.appendChild(txt('p', 'جمع: ' + money(tot) + ' — ' + toFa(r.expenses.length) + ' ردیف', 'muted'));
        r.byCategory.forEach(function (c) { out.appendChild(txt('p', c.category + ': ' + money(c.amount), 'muted')); });
        r.expenses.forEach(function (x) {
          var row = el('article', { class: 'card stack' }, [
            el('div', { class: 'row' }, [txt('strong', x.title), txt('span', money(x.amount)), badge(EXP[x.status], x.status === 'approved')]),
            txt('p', [Jalali.format(x.spentOn), x.category, x.accountTitle ? 'از ' + x.accountTitle : '', x.applicationId ? 'پروندهٔ ' + toFa(x.applicationId) : '', x.by ? 'ثبت: ' + x.by : '', x.note].filter(Boolean).join(' — '), 'muted')
          ]);
          if (x.status === 'pending' && can('finance_approve')) {
            row.appendChild(el('div', { class: 'row' }, [
              btn('تأیید', 'primary', function (b) { b.disabled = true; api(API + '/expenses/' + x.id + '/decision', { method: 'POST', body: { approve: true } }).then(list).catch(function (e) { out.appendChild(txt('div', e.message, 'error')); }); }),
              btn('رد', '', function (b) { b.disabled = true; api(API + '/expenses/' + x.id + '/decision', { method: 'POST', body: { approve: false } }).then(list).catch(function (e) { out.appendChild(txt('div', e.message, 'error')); }); })
            ]));
          }
          out.appendChild(row);
        });
      }).catch(function (e) { out.appendChild(txt('div', e.message, 'error')); });
    }
    return list();
  }

  // ---------- حساب‌ها ----------
  function loadAccounts() {
    var box = $('tab-accounts'); box.textContent = '';
    return api(API + '/accounts').then(function (r) {
      accounts = r.accounts;
      var m = msgBox();
      if (can('finance_approve')) {
        var t = input('عنوان (مثلاً ملت — حساب اصلی)'), bk = input('بانک'), no = numIn('شمارهٔ حساب یا شبا');
        box.appendChild(el('div', { class: 'card stack' }, [txt('strong', 'افزودن حساب شرکت'), field('عنوان', t), field('بانک', bk), field('شماره', no),
          btn('افزودن', 'primary', function (b) {
            b.disabled = true;
            api(API + '/accounts', { method: 'POST', body: { title: t.value, bank: bk.value, accountNo: no.value } }).then(loadAccounts).catch(function (e) { say(m, 'error', e.message); b.disabled = false; });
          }), m]));
      }
      if (!accounts.length) box.appendChild(txt('p', 'هنوز حسابی ثبت نشده است. برای ثبت وصول چک، اول حساب شرکت را اضافه کنید.', 'muted'));
      accounts.forEach(function (a) {
        var row = el('article', { class: 'card row' }, [txt('strong', a.title), txt('span', [a.bank, a.accountNo].filter(Boolean).join(' — '), 'muted'), badge(a.active ? 'فعال' : 'غیرفعال', a.active)]);
        if (can('finance_approve')) row.appendChild(btn(a.active ? 'غیرفعال کن' : 'فعال کن', '', function (b) {
          b.disabled = true;
          api(API + '/accounts/' + a.id + '/active', { method: 'POST', body: { active: !a.active } }).then(loadAccounts).catch(function (e) { say(m, 'error', e.message); b.disabled = false; });
        }));
        box.appendChild(row);
      });
    }).catch(function (e) { box.appendChild(txt('div', e.message, 'error')); });
  }

  // ---------- تنظیمات ----------
  function loadSettings() {
    var box = $('tab-settings'); box.textContent = '';
    return api(API + '/settings').then(function (r) {
      var s = r.settings, m = msgBox();
      var f = { poaFee: numIn(''), copyPageFee: numIn(''), caseFee: numIn(''), basePct: numIn(''), commissionPct: numIn(''), remindDays: numIn(''), approvalOver: numIn('') };
      Object.keys(f).forEach(function (k) { f[k].value = s[k]; });
      var reveal = select([['delivery', 'روز تحویل و اعلام هزینه‌ها'], ['preinvoice', 'از مرحلهٔ پیش‌فاکتور و قرارداد']]); reveal.value = s.revealAt;
      var card = el('div', { class: 'card stack' }, [
        txt('strong', 'تعرفه‌ها و قواعد'),
        field('هزینهٔ هر وکالت در دفترخانه (تومان)', f.poaFee), field('هزینهٔ هر برگ برابر اصل (تومان)', f.copyPageFee), field('هزینهٔ تشکیل پرونده (تومان)', f.caseFee),
        field('درصد پایهٔ کمیسیون (از مبلغ تسهیلات)', f.basePct), field('درصد کمیسیون اعمال‌شده (پس از تخفیف)', f.commissionPct),
        field('نمایش هزینه‌ها به مشتری از', reveal),
        field('یادآوری پیامکی سررسید چک به مشتری: چند روز قبل (۰ = خاموش)', f.remindDays),
        field('هزینهٔ جاری بالاتر از این مبلغ منتظر تأیید مدیر بماند (۰ = خاموش)', f.approvalOver)
      ]);
      if (can('finance_approve')) {
        card.appendChild(btn('ذخیره تنظیمات', 'primary', function (b) {
          b.disabled = true;
          var body = { revealAt: reveal.value };
          Object.keys(f).forEach(function (k) { body[k] = f[k].value; });
          api(API + '/settings', { method: 'PUT', body: body }).then(function () { say(m, 'ok', 'تنظیمات ذخیره شد.'); }).catch(function (e) { say(m, 'error', e.message); }).then(function () { b.disabled = false; });
        }));
      } else card.appendChild(txt('p', 'فقط مدیر مالی می‌تواند تنظیمات را تغییر دهد.', 'muted'));
      card.appendChild(m);
      box.appendChild(card);
    }).catch(function (e) { box.appendChild(txt('div', e.message, 'error')); });
  }

  var loaders = { dash: loadDash, cheques: loadCheques, expenses: loadExpenses, accounts: loadAccounts, settings: loadSettings };
  function show(tab) {
    Array.prototype.forEach.call($('tabs').children, function (b) { b.className = 'btn small' + (b.getAttribute('data-tab') === tab ? ' primary' : ''); });
    Object.keys(loaders).forEach(function (k) { $('tab-' + k).hidden = k !== tab; });
    (tab === 'cheques' || tab === 'expenses' ? loadAccounts() : Promise.resolve()).then(function () { return loaders[tab](); });
  }
  Array.prototype.forEach.call($('tabs').children, function (b) { b.addEventListener('click', function () { show(b.getAttribute('data-tab')); }); });

  function denied(text) { $('app').hidden = true; $('denied').hidden = false; $('denied-text').textContent = text; }
  $('logout').addEventListener('click', function () { api('/api/auth/logout', { method: 'POST', body: {} }).then(function () { location.href = '/login.html?portal=staff'; }); });

  api('/api/me').then(function (m) {
    me = m;
    if (m.portal !== 'staff' || (m.permissions || []).indexOf('finance') === -1) { denied('برای این بخش دسترسی ندارید.'); return; }
    $('logout').hidden = false; $('app').hidden = false;
    return loadAccounts().then(loadDash);
  }).catch(function () { denied('برای دیدن این صفحه ابتدا وارد بخش کارکنان شوید.'); });
})();
