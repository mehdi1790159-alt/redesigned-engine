'use strict';
(function () {
  var $ = Kit.$, txt = Kit.txt, field = Kit.field, btn = Kit.btn, money = Kit.money, fd = Kit.fd;
  var API = '/api/admin/receivables';
  var me = { permissions: [] };
  var ST = { open: 'باز', promised: 'قول داده', legal: 'در اقدام حقوقی', paid: 'وصول‌شده', written_off: 'سوخت‌شده' };
  var KIND = [['call', 'تماس'], ['sms', 'پیامک'], ['whatsapp', 'واتساپ'], ['notice', 'اخطار'], ['visit', 'مراجعه'], ['promise', 'قول‌وقرار'], ['note', 'یادداشت']];
  function N(v) { return Number(String(v || '').replace(/[۰-۹]/g, function (x) { return '۰۱۲۳۴۵۶۷۸۹'.indexOf(x); }).replace(/[,٬\s]/g, '')) || 0; }

  function itemRow(it, open) {
    var a = el('a', { href: '#', text: it.party.name + ' — ' + it.title });
    a.addEventListener('click', function (e) { e.preventDefault(); detail(it.id); });
    return a;
  }
  function itemTable(items) {
    return Kit.table([
      { h: 'مطالبه', f: itemRow },
      { h: 'مانده', num: true, f: function (x) { return Kit.num(x.remaining); } },
      { h: 'سررسید', f: function (x) { return fd(x.dueDate) + (x.overdueDays ? ' (' + Kit.num(x.overdueDays) + ' روز دیرکرد)' : ''); } },
      { h: 'قول', f: function (x) { return fd(x.promiseDate); } },
      { h: 'وضعیت', f: function (x) { return ST[x.status] || x.status; } }
    ], items, 'مطالبه‌ای نیست.');
  }

  function loadToday() {
    var root = Kit.clear($('tab-today'));
    api(API + '/report/today').then(function (r) {
      root.appendChild(Kit.card([txt('strong', 'مواردی که امروز باید پیگیری شوند (' + Kit.num(r.items.length) + ')'), txt('p', 'سررسید گذشته و در ۷ روز اخیر اقدامی نشده، یا زمان قول مشتری رسیده است.', 'muted'), itemTable(r.items)]));
    }).catch(function (e) { root.appendChild(txt('div', e.message, 'error')); });
  }

  function loadList() {
    var root = Kit.clear($('tab-list'));
    var st = Kit.select([['', 'همه'], ['open', 'باز'], ['promised', 'قول داده'], ['legal', 'اقدام حقوقی'], ['paid', 'وصول‌شده'], ['written_off', 'سوخت‌شده']]);
    var q = Kit.input('نام یا عنوان');
    var out = el('div', { class: 'stack' });
    root.appendChild(Kit.card([Kit.row([field('وضعیت', st), field('جستجو', q), btn('نمایش', 'primary', run)])]));
    root.appendChild(out);
    function run() {
      Kit.clear(out);
      api(API + '/?status=' + st.value + '&q=' + encodeURIComponent(q.value)).then(function (r) {
        out.appendChild(txt('p', 'جمع مانده باز: ' + money(r.totalRemaining) + ' — از آن سررسید گذشته: ' + money(r.overdueRemaining), 'muted'));
        out.appendChild(Kit.card([itemTable(r.items)]));
      }).catch(function (e) { out.appendChild(txt('div', e.message, 'error')); });
    }
    run();
  }

  function loadAging() {
    var root = Kit.clear($('tab-aging'));
    api(API + '/report/aging').then(function (r) {
      root.appendChild(Kit.card([txt('strong', 'جمع مطالبات باز: ' + money(r.total)), Kit.table([{ h: 'بازه', f: function (b) { return b.title; } }, { h: 'تعداد', f: function (b) { return Kit.num(b.count); } }, { h: 'مبلغ', num: true, f: function (b) { return Kit.num(b.total); } }], r.buckets)]));
      root.appendChild(Kit.card([txt('strong', 'بیشترین بدهکاران'), Kit.table([{ h: 'نام', f: function (p) { return p.name; } }, { h: 'تعداد', f: function (p) { return Kit.num(p.count); } }, { h: 'مانده', num: true, f: function (p) { return Kit.num(p.total); } }], r.parties)]));
    }).catch(function (e) { root.appendChild(txt('div', e.message, 'error')); });
  }

  function loadNew() {
    var root = Kit.clear($('tab-new'));
    var name = Kit.input('نام بدهکار (مشتری یا شخص دیگر)'), phone = Kit.numIn('موبایل'), title = Kit.input('بابت چه؟ مثلاً چک برگشتی / بقایای پورسانت'), amount = Kit.numIn('مبلغ (تومان)'), due = Kit.dateIn(), notes = Kit.input('یادداشت');
    var box = Kit.box();
    root.appendChild(Kit.card([txt('strong', 'مطالبهٔ جدید'), Kit.row([field('بدهکار', name), field('موبایل', phone)]), Kit.row([field('عنوان', title), field('مبلغ', amount), field('سررسید', due)]), field('یادداشت', notes),
      btn('ثبت', 'primary', function () {
        api(API + '/', { method: 'POST', body: { partyName: name.value, partyPhone: phone.value, title: title.value, amount: N(amount.value), dueDate: due.value, notes: notes.value } })
          .then(function (r) { detail(r.id); }).catch(function (e) { Kit.say(box, 'error', e.message); });
      }), box]));
  }

  function detail(id) {
    show('list');
    var root = Kit.clear($('tab-list'));
    api(API + '/' + id).then(function (r) {
      var it = r.item;
      root.appendChild(Kit.btn('← بازگشت', '', loadList));
      root.appendChild(Kit.card([Kit.row([txt('strong', it.party.name + ' — ' + it.title), Kit.badge(ST[it.status] || it.status, it.status === 'paid')]),
        txt('p', 'مبلغ ' + money(it.amount) + ' — وصول‌شده ' + money(it.paid) + ' — مانده ' + money(it.remaining) + (it.dueDate ? ' — سررسید ' + fd(it.dueDate) : '') + (it.party.phone ? ' — موبایل ' + it.party.phone : '')),
        it.notes ? txt('p', it.notes, 'muted') : txt('span', ''),
        it.legalCaseId ? el('a', { href: '/admin/legal.html#case-' + it.legalCaseId, text: 'پروندهٔ حقوقی مرتبط' }) : txt('span', '')]));
      var closed = it.status === 'paid' || it.status === 'written_off';
      if (!closed) {
        var kind = Kit.select(KIND), text = Kit.input('چه شد؟ (مثلاً: تماس گرفتم، گفت پنجشنبه می‌پردازد)'), pd = Kit.dateIn(), pa = Kit.numIn('مبلغ قول'), sms = el('input', { type: 'checkbox' }), abox = Kit.box();
        root.appendChild(Kit.card([txt('strong', 'ثبت اقدام پیگیری'), Kit.row([field('نوع', kind), field('شرح', text)]), Kit.row([field('تاریخ قول', pd), field('مبلغ قول', pa), field('ارسال همین متن پیامک', sms)]),
          btn('ثبت اقدام', 'primary', function () {
            api(API + '/' + id + '/actions', { method: 'POST', body: { kind: kind.value, text: text.value, promiseDate: pd.value, promiseAmount: N(pa.value), sendSms: sms.checked } }).then(function () { detail(id); }).catch(function (e) { Kit.say(abox, 'error', e.message); });
          }), abox]));
        var am = Kit.numIn('مبلغ وصول'), dt = Kit.dateIn(), meth = Kit.input('روش (نقد/کارت/چک)'), bank = Kit.input('کد حساب بانک/صندوق برای پیش‌نویس سند (اختیاری، مثل ۱۱۰۲)'), pbox = Kit.box();
        root.appendChild(Kit.card([txt('strong', 'ثبت وصول'), Kit.row([field('مبلغ', am), field('تاریخ', dt), field('روش', meth)]), field('حساب بانک', bank),
          btn('ثبت وصول', 'primary', function () {
            api(API + '/' + id + '/payments', { method: 'POST', body: { amount: N(am.value), date: dt.value, method: meth.value, bankAccount: bank.value } }).then(function (x) { detail(id); if (x.draftEntryId) alert('پیش‌نویس سند حسابداری ساخته شد؛ در بخش حسابداری تأیید کنید.'); }).catch(function (e) { Kit.say(pbox, 'error', e.message); });
          }), pbox]));
        var wbox = Kit.box();
        if (me.role === 'admin' || me.permissions.indexOf('ledger_approve') !== -1) root.appendChild(Kit.card([Kit.row([btn('سوخت‌شده اعلام شود', '', function () {
          var why = prompt('دلیل:'); if (!why) return;
          api(API + '/' + id + '/write-off', { method: 'POST', body: { reason: why } }).then(function () { detail(id); }).catch(function (e) { Kit.say(wbox, 'error', e.message); });
        })]), wbox]));
      }
      root.appendChild(Kit.card([txt('strong', 'سابقهٔ پیگیری'), Kit.table([{ h: 'زمان', f: function (a) { return fd((a.at || '').slice(0, 10)); } }, { h: 'نوع', f: function (a) { return a.kind; } }, { h: 'شرح', f: function (a) { return a.text + (a.promiseDate ? ' — قول: ' + fd(a.promiseDate) : ''); } }, { h: 'ثبت‌کننده', f: function (a) { return a.by; } }], r.actions)]));
      root.appendChild(Kit.card([txt('strong', 'وصولی‌ها'), Kit.table([{ h: 'تاریخ', f: function (p) { return fd(p.paidOn); } }, { h: 'مبلغ', num: true, f: function (p) { return Kit.num(p.amount); } }, { h: 'روش', f: function (p) { return p.method; } }], r.payments)]));
    }).catch(function (e) { root.appendChild(txt('div', e.message, 'error')); });
  }

  var show = Kit.tabs({ today: loadToday, list: loadList, aging: loadAging, new: loadNew });
  Kit.boot(['receivables'], function (m) { me = m; me.permissions = m.permissions || []; loadToday(); });
})();
