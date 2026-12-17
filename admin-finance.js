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
        field('نمایش هزینه‌ها به متقاضی از', reveal),
        field('یادآوری پیامکی سررسید چک به متقاضی: چند روز قبل (۰ = خاموش)', f.remindDays),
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

  // ---------- خرید خودرو ----------
  var PUR = { planned: 'منتظر تأیید مدیر', approved: 'تأیید شد', cancelled: 'لغو شد' };
  function loadPurchases() {
    var box = $('tab-purchases'); box.textContent = '';
    var title = input('مشخصات خودرو (مثلاً پژو ۲۰۷ سفید)'), seller = input('نام فروشنده / مالک'), total = numIn('مبلغ خرید (تومان)'), dt = dateIn(), note = input('توضیح');
    var model = select([['direct', 'خرید مستقیم'], ['poa', 'با وکالت از مالک']]);
    var m = msgBox();
    box.appendChild(el('div', { class: 'card stack' }, [txt('strong', 'ثبت خرید جدید'), field('خودرو', title), field('فروشنده', seller), field('نوع', model), field('مبلغ', total), field('تاریخ برنامه‌ریزی‌شدهٔ پرداخت (شمسی)', dt), note,
      btn('ثبت و ارسال برای تأیید', 'primary', function (b) {
        b.disabled = true;
        api(API + '/purchases', { method: 'POST', body: { title: title.value, seller: seller.value, model: model.value, total: total.value, plannedOn: dt.value, note: note.value } })
          .then(function () { say(m, 'ok', 'ثبت شد و منتظر تأیید مدیر مالی است.'); title.value = ''; total.value = ''; return list(); })
          .catch(function (e) { say(m, 'error', e.message); }).then(function () { b.disabled = false; });
      }), m]));
    var out = el('div', { class: 'stack' });
    box.appendChild(out);
    function list() {
      out.textContent = '';
      return api(API + '/purchases').then(function (r) {
        if (!r.purchases.length) out.appendChild(txt('p', 'خریدی ثبت نشده است.', 'muted'));
        r.purchases.forEach(function (p) {
          var msg = msgBox();
          var row = el('article', { class: 'card stack' }, [
            el('div', { class: 'row' }, [txt('strong', p.title), badge(PUR[p.status], p.status === 'approved')]),
            txt('p', [p.seller, p.model === 'poa' ? 'با وکالت' : 'مستقیم', p.plannedOn ? 'پرداخت: ' + Jalali.format(p.plannedOn) : ''].filter(Boolean).join(' — '), 'muted'),
            txt('p', 'مبلغ ' + money(p.total) + ' — پرداخت‌شده ' + money(p.paid) + ' — باقی‌مانده ' + money(p.remaining))
          ]);
          if (p.status === 'planned' && can('finance_approve')) {
            row.appendChild(el('div', { class: 'row' }, [
              btn('تأیید خرید', 'primary', function (b) { b.disabled = true; api(API + '/purchases/' + p.id + '/approve', { method: 'POST', body: {} }).then(list).catch(function (e) { say(msg, 'error', e.message); b.disabled = false; }); }),
              btn('لغو', '', function (b) { b.disabled = true; api(API + '/purchases/' + p.id + '/cancel', { method: 'POST', body: {} }).then(list).catch(function (e) { say(msg, 'error', e.message); b.disabled = false; }); })
            ]));
          }
          if (p.status === 'approved' && p.remaining > 0) {
            var amt = numIn('مبلغ پرداخت'), acc = accountSelect(), ref = input('شمارهٔ پیگیری / رسید'), pd = dateIn();
            var form = el('div', { class: 'stack', hidden: true }, [field('مبلغ', amt), field('از حساب', acc), field('شمارهٔ پیگیری', ref), field('تاریخ (خالی = امروز)', pd),
              btn('ثبت پرداخت', 'primary', function (b) {
                b.disabled = true;
                api(API + '/purchases/' + p.id + '/payments', { method: 'POST', body: { amount: amt.value, accountId: acc.value, ref: ref.value, paidOn: pd.value } }).then(list).catch(function (e) { say(msg, 'error', e.message); b.disabled = false; });
              })]);
            form.hidden = true;
            row.appendChild(btn('+ ثبت پرداخت به فروشنده', '', function () { form.hidden = !form.hidden; }));
            row.appendChild(form);
          }
          if (p.paid > 0) {
            var hist = el('div', { class: 'stack', hidden: true });
            row.appendChild(btn('تاریخچهٔ پرداخت‌ها', '', function () {
              hist.hidden = !hist.hidden; if (hist.hidden) return;
              hist.textContent = '';
              api(API + '/purchases/' + p.id + '/payments').then(function (x) {
                x.payments.forEach(function (y) { hist.appendChild(txt('p', Jalali.format(y.paidOn) + ' — ' + money(y.amount) + ' — ' + (y.account || '') + ' — رسید ' + y.ref, 'muted')); });
              });
            }));
            row.appendChild(hist);
          }
          row.appendChild(msg);
          out.appendChild(row);
        });
      }).catch(function (e) { out.appendChild(txt('div', e.message, 'error')); });
    }
    return list();
  }

  // ---------- امانی پرونده‌ها (بیمه و دفترخانه) ----------
  var TK = { insurance: 'بیمه', notary: 'دفترخانه', other: 'سایر' };
  function loadTrust() {
    var box = $('tab-trust'); box.textContent = '';
    var out = el('div', { class: 'stack' });
    box.appendChild(el('div', { class: 'card stack' }, [txt('strong', 'دفتر امانی هزینه‌های پرونده'),
      txt('p', 'بیمه و دفترخانه را از متقاضی می‌گیریم و عیناً پرداخت می‌کنیم؛ این مبالغ درآمد یا هزینهٔ شرکت نیست. ابتدا «دریافت از متقاضی» را ثبت کنید، بعد «پرداخت». اگر مانده منفی شود، یعنی شرکت از پول خودش پرداخته است.', 'muted')]));
    box.appendChild(out);
    function entryForm(appId, reload) {
      var dir = select([['in', 'دریافت از متقاضی'], ['out', 'پرداخت به بیمه‌گر / دفترخانه']]);
      var kind = select([['insurance', 'بیمه'], ['notary', 'دفترخانه'], ['other', 'سایر']]);
      var amt = numIn('مبلغ (تومان)'), acc = accountSelect(), ref = input('شمارهٔ پیگیری / رسید'), dt = dateIn(), m = msgBox();
      var over = false;
      var form = el('div', { class: 'stack', hidden: true }, [field('نوع', dir), field('بابت', kind), field('مبلغ', amt), field('حساب', acc), field('شمارهٔ پیگیری', ref), field('تاریخ (خالی = امروز)', dt),
        btn('ثبت', 'primary', function (b) {
          b.disabled = true;
          api(API + '/trust', { method: 'POST', body: { applicationId: appId, direction: dir.value, kind: kind.value, amount: amt.value, accountId: acc.value, ref: ref.value, date: dt.value, confirmOverdraw: over } })
            .then(function () { reload(); })
            .catch(function (e) {
              say(m, 'error', e.message);
              if (can('finance_approve') && dir.value === 'out' && /بیشتر است/.test(e.message)) {
                m.appendChild(btn('تأیید می‌کنم: پرداخت از پول شرکت', '', function (b2) { over = true; b2.disabled = true; b.click(); }));
              }
              b.disabled = false;
            });
        }), m]);
      return form;
    }
    function list() {
      out.textContent = '';
      return api(API + '/trust').then(function (r) {
        out.appendChild(el('div', { class: 'card stack' }, [
          txt('p', 'موجودی امانی نزد شرکت: ' + money(r.heldTotal)),
          txt('p', 'هنوز باید از متقاضی‌ها دریافت شود (صورت‌حساب اعلام‌شده): ' + money(r.toCollectTotal)),
          r.overdrawn ? txt('p', 'پرونده با مانده منفی: ' + toFa(r.overdrawn), 'error') : txt('span', '')
        ]));
        var findBox = numIn('شمارهٔ پرونده برای ثبت جدید'), findMsg = msgBox(), slot = el('div', { class: 'stack' });
        out.appendChild(el('div', { class: 'card stack' }, [field('پروندهٔ بدون ردیف', findBox), btn('ثبت برای این پرونده', '', function () {
          var id = parseInt(findBox.value, 10);
          if (!id) { say(findMsg, 'error', 'شمارهٔ پرونده را بنویسید.'); return; }
          slot.textContent = ''; var f = entryForm(id, list); f.hidden = false; slot.appendChild(f);
        }), findMsg, slot]));
        if (!r.rows.length) out.appendChild(txt('p', 'هنوز پرونده‌ای صورت‌حساب هزینه یا ردیف امانی ندارد.', 'muted'));
        r.rows.forEach(function (x) {
          var card = el('article', { class: 'card stack' + (x.balance < 0 ? ' error' : '') }, [
            el('div', { class: 'row' }, [txt('strong', 'پرونده ' + toFa(x.applicationId) + ' — ' + (x.carTitle || '')), badge(x.balance < 0 ? 'مانده منفی' : 'مانده ' + money(x.balance), x.balance >= 0)]),
            txt('p', 'مبلغ لازم: ' + money(x.expected) + ' — دریافت‌شده: ' + money(x.received) + ' — پرداخت‌شده: ' + money(x.paid), 'muted')
          ]);
          if (x.announced && x.toCollect > 0) card.appendChild(txt('p', 'هنوز باید از متقاضی دریافت شود: ' + money(x.toCollect), 'muted'));
          var f = entryForm(x.applicationId, list), hist = el('div', { class: 'stack', hidden: true });
          card.appendChild(btn('+ ثبت دریافت / پرداخت', '', function () { f.hidden = !f.hidden; }));
          card.appendChild(f);
          card.appendChild(btn('ردیف‌ها', '', function () {
            hist.hidden = !hist.hidden; if (hist.hidden) return; hist.textContent = '';
            api(API + '/trust/' + x.applicationId).then(function (d) {
              d.entries.forEach(function (y) { hist.appendChild(txt('p', Jalali.format(y.date) + ' — ' + (y.direction === 'in' ? 'دریافت' : 'پرداخت') + ' ' + TK[y.kind] + ' — ' + money(y.amount) + ' — ' + y.account + ' — رسید ' + y.ref + (y.overdraw ? ' — از پول شرکت' : ''), 'muted')); });
            });
          }));
          card.appendChild(hist);
          out.appendChild(card);
        });
      }).catch(function (e) { out.appendChild(txt('div', e.message, 'error')); });
    }
    return list();
  }

  // ---------- پیش‌بینی نقدینگی ----------
  function loadForecast() {
    var box = $('tab-forecast'); box.textContent = '';
    var opening = numIn('موجودی نقد فعلی همهٔ حساب‌ها (تومان)');
    try { opening.value = localStorage.getItem('fin_opening') || ''; } catch (e) { /* بدون ذخیره */ }
    var out = el('div', { class: 'stack' });
    box.appendChild(el('div', { class: 'card stack' }, [txt('strong', 'پیش‌بینی ماهانه'), txt('p', 'ورودی = چک‌های وصول‌نشده در ماه سررسید + پورسانت شرکت (روز تحویل؛ برای پرونده‌های مراحل پرداخت/دفترخانه/تحویل در ماه جاری). بیمه و دفترخانه امانی است و در محاسبه نیست. خروجی = باقی‌ماندهٔ خریدهای تأییدشده در ماه برنامه‌ریزی‌شده. موجودی را خودتان وارد کنید.', 'muted'), field('موجودی فعلی', opening), btn('محاسبه', 'primary', function () { run(); })]));
    box.appendChild(out);
    function run() {
      out.textContent = '';
      try { localStorage.setItem('fin_opening', opening.value); } catch (e) { /* بدون ذخیره */ }
      return api(API + '/forecast?opening=' + encodeURIComponent(opening.value || '0')).then(function (r) {
        out.appendChild(el('div', { class: 'card stack' }, [
          txt('strong', r.peakGap > 0 ? 'کمبود نقدینگی: حداکثر ' + money(r.peakGap) : 'کمبود نقدینگی پیش‌بینی نمی‌شود'),
          txt('p', 'موجودی پایان دوره: ' + money(r.endBalance)),
          r.commission && (r.commission.actual || r.commission.planned) ? txt('p', 'پورسانت: دریافت‌شده ' + money(r.commission.actual) + ' — پیش‌بینی ' + money(r.commission.planned), 'muted') : txt('span', ''),
          r.awaitingApproval ? txt('p', 'خریدهای منتظر تأیید (در محاسبه نیست): ' + money(r.awaitingApproval), 'muted') : txt('span', '')
        ]));
        if (r.peakGap > 0) out.lastChild.className += ' error';
        r.rows.forEach(function (x) {
          var lines = [];
          if (x.actualIn || x.actualOut) lines.push('واقعی: ورودی ' + money(x.actualIn) + ' | خروجی ' + money(x.actualOut));
          if (x.future) lines.push('برنامه: ورودی ' + money(x.planIn) + ' | خروجی ' + money(x.planOut));
          var c = el('article', { class: 'card stack' }, [el('div', { class: 'row' }, [txt('strong', x.label), x.future ? badge('مانده ' + money(x.balance), x.balance >= 0) : badge('گذشته')])]);
          lines.forEach(function (l) { c.appendChild(txt('p', l, 'muted')); });
          out.appendChild(c);
        });
      }).catch(function (e) { out.appendChild(txt('div', e.message, 'error')); });
    }
    return run();
  }

  var loaders = { dash: loadDash, cheques: loadCheques, purchases: loadPurchases, trust: loadTrust, forecast: loadForecast, expenses: loadExpenses, accounts: loadAccounts, settings: loadSettings };
  function show(tab) {
    Array.prototype.forEach.call($('tabs').children, function (b) { b.className = 'btn small' + (b.getAttribute('data-tab') === tab ? ' primary' : ''); });
    Object.keys(loaders).forEach(function (k) { $('tab-' + k).hidden = k !== tab; });
    (tab === 'cheques' || tab === 'expenses' || tab === 'purchases' || tab === 'trust' ? loadAccounts() : Promise.resolve()).then(function () { return loaders[tab](); });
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
