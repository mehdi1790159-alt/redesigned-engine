'use strict';
(function () {
  var $ = Kit.$, txt = Kit.txt, field = Kit.field, btn = Kit.btn, money = Kit.money, fd = Kit.fd;
  var API = '/api/admin/ledger';
  var me = { permissions: [] };
  var accounts = [], groups = {}, parties = [];
  function N(v) { return Number(String(v || '').replace(/[۰-۹]/g, function (x) { return '۰۱۲۳۴۵۶۷۸۹'.indexOf(x); }).replace(/[,٬\s]/g, '')) || 0; }
  function canApprove() { return me.role === 'admin' || me.permissions.indexOf('ledger_approve') !== -1; }

  function loadRefs() {
    return Promise.all([api(API + '/accounts'), api(API + '/parties')]).then(function (r) {
      accounts = r[0].accounts; groups = r[0].groups || {}; parties = r[1].parties;
    });
  }
  function accOptions() { return [['', 'انتخاب حساب']].concat(accounts.filter(function (a) { return a.active; }).map(function (a) { return [String(a.id), a.code + ' — ' + a.name]; })); }
  function partyOptions() { return [['', '— بدون شخص —']].concat(parties.filter(function (p) { return p.active; }).map(function (p) { return [String(p.id), p.name]; })); }

  // نمایش یک سند (پیش‌نویس یا ثبت‌شده) با دکمه‌های تأیید
  function entryCard(e, onChange) {
    var st = { draft: 'پیش‌نویس', posted: 'ثبت‌شده', void: 'باطل' }[e.status] || e.status;
    var box = Kit.box();
    var head = Kit.row([txt('strong', (e.docNo ? 'سند ' + Kit.num(e.docNo) + ' — ' : '') + fd(e.date) + ' — ' + e.description), Kit.badge(st, e.status === 'posted')]);
    var tbl = Kit.table([
      { h: 'حساب', f: function (l) { return l.code + ' ' + l.account; } },
      { h: 'شخص', f: function (l) { return l.party; } },
      { h: 'بدهکار', num: true, f: function (l) { return l.debit ? Kit.num(l.debit) : ''; } },
      { h: 'بستانکار', num: true, f: function (l) { return l.credit ? Kit.num(l.credit) : ''; } },
      { h: 'شرح', f: function (l) { return l.memo; } }
    ], e.lines);
    var kids = [head, tbl];
    if (e.agentText) kids.push(txt('p', 'متن شما: ' + e.agentText, 'muted'));
    if (e.voidReason) kids.push(txt('p', 'دلیل ابطال: ' + e.voidReason, 'error'));
    var acts = Kit.row([]);
    if (e.status === 'draft') {
      if (canApprove()) acts.appendChild(btn('تأیید و ثبت قطعی', 'primary', function () {
        api(API + '/entries/' + e.id + '/post', { method: 'POST', body: {} }).then(function (r) { Kit.say(box, 'ok', 'ثبت شد؛ شمارهٔ سند ' + Kit.num(r.docNo)); onChange(); }).catch(function (x) { Kit.say(box, 'error', x.message); });
      }));
      else acts.appendChild(txt('span', 'تأیید نهایی با کاربر دارای مجوز «تأیید اسناد» است.', 'muted'));
      acts.appendChild(btn('ویرایش', '', function () { editEntry(e, card, onChange); }));
      acts.appendChild(btn('حذف پیش‌نویس', '', function () {
        if (!confirm('پیش‌نویس حذف شود؟')) return;
        api(API + '/entries/' + e.id, { method: 'DELETE' }).then(onChange).catch(function (x) { Kit.say(box, 'error', x.message); });
      }));
    } else if (e.status === 'posted' && canApprove()) {
      acts.appendChild(btn('ابطال سند', '', function () {
        var r = prompt('دلیل ابطال:');
        if (!r) return;
        api(API + '/entries/' + e.id + '/void', { method: 'POST', body: { reason: r } }).then(onChange).catch(function (x) { Kit.say(box, 'error', x.message); });
      }));
    }
    kids.push(acts, box);
    var card = Kit.card(kids);
    return card;
  }

  function editEntry(e, card, onChange) {
    Kit.clear(card);
    var date = Kit.dateIn(); date.value = fd(e.date);
    var desc = Kit.input('توضیح سند'); desc.value = e.description;
    var linesBox = el('div', { class: 'stack' });
    var box = Kit.box();
    function addLine(l) {
      var a = Kit.select(accOptions()); a.value = l ? String(l.accountId) : '';
      var p = Kit.select(partyOptions()); p.value = l && l.partyId ? String(l.partyId) : '';
      var d = Kit.numIn('بدهکار'); var c = Kit.numIn('بستانکار'); var m = Kit.input('شرح');
      if (l) { d.value = l.debit || ''; c.value = l.credit || ''; m.value = l.memo || ''; }
      var row = el('div', { class: 'row' }, [a, p, d, c, m, btn('✕', '', function () { linesBox.removeChild(row); })]);
      row._get = function () { return { accountId: Number(a.value) || 0, partyId: Number(p.value) || 0, debit: N(d.value), credit: N(c.value), memo: m.value }; };
      linesBox.appendChild(row);
    }
    (e.lines.length ? e.lines : [null, null]).forEach(addLine);
    card.appendChild(Kit.row([field('تاریخ', date), field('توضیح', desc)]));
    card.appendChild(linesBox);
    card.appendChild(Kit.row([btn('+ ردیف', '', function () { addLine(null); }), btn('ذخیره', 'primary', function () {
      var lines = Array.prototype.map.call(linesBox.children, function (r) { return r._get(); });
      api(API + '/entries' + (e.id ? '/' + e.id : ''), { method: e.id ? 'PUT' : 'POST', body: { date: date.value, description: desc.value, lines: lines } }).then(onChange).catch(function (x) { Kit.say(box, 'error', x.message); });
    }), btn('انصراف', '', onChange)]));
    card.appendChild(box);
  }

  // ---------- چت‌بات مالی ----------
  function loadBot() {
    var root = Kit.clear($('tab-bot'));
    var history = [];
    var log = el('div', { class: 'stack' });
    var inp = Kit.area('مثلاً: امروز ۵ میلیون تومان از آقای رضایی بابت پورسانت نقد گرفتم و به حساب بانک ملت واریز شد', 3);
    var box = Kit.box();
    root.appendChild(Kit.card([txt('strong', 'رویداد مالی را به زبان ساده بنویسید'), txt('p', 'دستیار فقط «پیش‌نویس سند» می‌سازد. هیچ چیز تا تأیید شما در گزارش‌ها نمی‌آید.', 'muted'), inp,
      Kit.row([btn('ارسال', 'primary', send)]), box]));
    root.appendChild(log);
    function bubble(who, text) { log.insertBefore(Kit.card([txt('strong', who), txt('p', text)]), log.firstChild); }
    function send(b) {
      var t = inp.value.trim();
      if (t.length < 3) return;
      b.disabled = true; Kit.say(box, 'muted', 'در حال بررسی…');
      api(API + '/agent', { method: 'POST', body: { text: t, history: history } }).then(function (r) {
        box.textContent = '';
        history.push({ role: 'user', content: t }, { role: 'assistant', content: r.reply });
        inp.value = '';
        r.drafts.slice().reverse().forEach(function (d) { log.insertBefore(entryCard(d, function () { loadBot(); }), log.firstChild); });
        bubble('دستیار', r.reply);
        bubble('شما', t);
      }).catch(function (e) { Kit.say(box, 'error', e.message); }).then(function () { b.disabled = false; });
    }
  }

  // ---------- اسناد ----------
  function loadEntries() {
    var root = Kit.clear($('tab-entries'));
    var st = Kit.select([['draft', 'پیش‌نویس‌ها'], ['posted', 'ثبت‌شده'], ['void', 'باطل'], ['', 'همه']]);
    var q = Kit.input('جستجو در توضیح');
    var list = el('div', { class: 'stack' });
    root.appendChild(Kit.card([Kit.row([field('وضعیت', st), field('جستجو', q), btn('نمایش', 'primary', run), btn('سند دستی جدید', '', newManual)])]));
    root.appendChild(list);
    function run() {
      Kit.clear(list);
      api(API + '/entries?status=' + st.value + '&q=' + encodeURIComponent(q.value)).then(function (r) {
        if (!r.entries.length) list.appendChild(txt('p', 'سندی نیست.', 'muted'));
        r.entries.forEach(function (e) { list.appendChild(entryCard(e, run)); });
      }).catch(function (e) { list.appendChild(txt('div', e.message, 'error')); });
    }
    function newManual() {
      var c = Kit.card([]);
      list.insertBefore(c, list.firstChild);
      editEntry({ id: 0, date: Jalali.todayIso(), description: '', lines: [] }, c, run);
    }
    run();
  }

  // ---------- سرفصل حساب‌ها ----------
  function loadAccounts() {
    var root = Kit.clear($('tab-accounts'));
    loadRefs().then(function () {
      var name = Kit.input('نام حساب جدید'), sub = Kit.input('زیرگروه (اختیاری)');
      var grp = Kit.select(Object.keys(groups).map(function (k) { return [k, groups[k]]; }));
      var pr = el('input', { type: 'checkbox' });
      var box = Kit.box();
      if (canApprove()) root.appendChild(Kit.card([txt('strong', 'افزودن حساب'), Kit.row([field('نام', name), field('گروه', grp), field('زیرگروه', sub), field('نیاز به شخص', pr), btn('افزودن', 'primary', function () {
        api(API + '/accounts', { method: 'POST', body: { name: name.value, grp: grp.value, subgrp: sub.value, partyRequired: pr.checked } }).then(loadAccounts).catch(function (e) { Kit.say(box, 'error', e.message); });
      })]), box]));
      Object.keys(groups).forEach(function (g) {
        var rows = accounts.filter(function (a) { return a.grp === g; });
        if (!rows.length) return;
        root.appendChild(Kit.card([txt('strong', groups[g]), Kit.table([
          { h: 'کد', f: function (a) { return a.code; } }, { h: 'نام', f: function (a) { return a.name + (a.active ? '' : ' (غیرفعال)'); } }, { h: 'زیرگروه', f: function (a) { return a.subgrp; } },
          { h: 'مانده', num: true, f: function (a) { return Kit.num(a.debit - a.credit); } },
          { h: '', f: function (a) { return canApprove() ? btn(a.active ? 'غیرفعال' : 'فعال', '', function () { api(API + '/accounts/' + a.id, { method: 'PUT', body: { active: !a.active } }).then(loadAccounts); }) : ''; } }
        ], rows)]));
      });
    }).catch(function (e) { root.appendChild(txt('div', e.message, 'error')); });
  }

  // ---------- اشخاص ----------
  function loadParties() {
    var root = Kit.clear($('tab-parties'));
    var name = Kit.input('نام شخص/شرکت'), phone = Kit.numIn('موبایل'), kind = Kit.select([['person', 'شخص'], ['company', 'شرکت'], ['leasing', 'لیزینگ'], ['investor', 'سرمایه‌گذار'], ['staff', 'کارمند']]);
    var box = Kit.box(); var list = el('div', { class: 'stack' });
    root.appendChild(Kit.card([txt('strong', 'شخص جدید'), Kit.row([field('نام', name), field('موبایل', phone), field('نوع', kind), btn('افزودن', 'primary', function () {
      api(API + '/parties', { method: 'POST', body: { name: name.value, phone: phone.value, kind: kind.value } }).then(loadParties).catch(function (e) { Kit.say(box, 'error', e.message); });
    })]), box]));
    root.appendChild(list);
    loadRefs().then(function () {
      list.appendChild(Kit.table([
        { h: 'نام', f: function (p) { var a = el('a', { href: '#', text: p.name }); a.addEventListener('click', function (ev) { ev.preventDefault(); partyStatement(p.id); }); return a; } },
        { h: 'موبایل', f: function (p) { return p.phone; } },
        { h: 'مانده (بدهکار +)', num: true, f: function (p) { return Kit.num(p.balance); } }
      ], parties));
    });
  }
  function partyStatement(id) {
    show('reports'); var root = Kit.clear($('tab-reports'));
    api(API + '/reports/party?id=' + id).then(function (r) {
      root.appendChild(Kit.card([txt('strong', 'صورت‌حساب ' + r.party.name), txt('p', 'مانده پایان: ' + money(r.closing) + (r.closing > 0 ? ' (از او طلب داریم)' : r.closing < 0 ? ' (به او بدهکاریم)' : ''), 'muted'),
        Kit.table([{ h: 'تاریخ', f: function (x) { return fd(x.date); } }, { h: 'سند', f: function (x) { return x.docNo || ''; } }, { h: 'شرح', f: function (x) { return x.description; } }, { h: 'حساب', f: function (x) { return x.account; } },
          { h: 'بدهکار', num: true, f: function (x) { return x.debit ? Kit.num(x.debit) : ''; } }, { h: 'بستانکار', num: true, f: function (x) { return x.credit ? Kit.num(x.credit) : ''; } }, { h: 'مانده', num: true, f: function (x) { return Kit.num(x.balance); } }], r.rows)]));
    });
  }

  // ---------- گزارش‌ها ----------
  function loadReports() {
    var root = Kit.clear($('tab-reports'));
    var from = Kit.dateIn(), to = Kit.dateIn();
    var kind = Kit.select([['pnl', 'سود و زیان'], ['balance', 'ترازنامه'], ['trial', 'تراز آزمایشی'], ['parties', 'بدهکاران و بستانکاران'], ['ledger', 'دفتر کل یک حساب']]);
    var acc = Kit.select([['', 'حساب (برای دفتر کل)']]);
    loadRefs().then(function () { accounts.forEach(function (a) { acc.appendChild(el('option', { value: a.code, text: a.code + ' ' + a.name })); }); });
    var out = el('div', { class: 'stack' });
    root.appendChild(Kit.card([Kit.row([field('گزارش', kind), field('از تاریخ', from), field('تا تاریخ', to), field('حساب', acc), btn('نمایش', 'primary', run)]), txt('p', 'فقط اسناد ثبت‌شدهٔ قطعی در گزارش‌ها می‌آید.', 'muted')]));
    root.appendChild(out);
    function qs() { var p = []; if (from.value) p.push('from=' + encodeURIComponent(from.value)); if (to.value) p.push('to=' + encodeURIComponent(to.value)); return p; }
    function run() {
      Kit.clear(out); var k = kind.value; var p = qs();
      if (k === 'ledger') { if (!acc.value) { out.appendChild(txt('div', 'حساب را انتخاب کنید.', 'error')); return; } p.push('account=' + encodeURIComponent(acc.value)); }
      api(API + '/reports/' + k + (p.length ? '?' + p.join('&') : '')).then(function (r) { out.appendChild(render(k, r)); }).catch(function (e) { out.appendChild(txt('div', e.message, 'error')); });
    }
    function sec(title, rows) { return Kit.card([txt('strong', title), Kit.table([{ h: 'کد', f: function (x) { return x.code; } }, { h: 'حساب', f: function (x) { return x.name; } }, { h: 'مبلغ', num: true, f: function (x) { return Kit.num(x.amount); } }], rows)]); }
    function render(k, r) {
      var w = el('div', { class: 'stack' });
      if (k === 'pnl') {
        w.appendChild(Kit.card([txt('strong', 'درآمد ' + money(r.revenue) + ' — هزینه ' + money(r.expense) + ' — ' + (r.profit >= 0 ? 'سود ' : 'زیان ') + money(Math.abs(r.profit)))]));
        r.sections.forEach(function (s) { w.appendChild(sec((s.grp === 'revenue' ? 'درآمد: ' : 'هزینه: ') + s.title + ' — ' + money(s.total), s.accounts)); });
      } else if (k === 'balance') {
        w.appendChild(sec('دارایی‌ها — ' + money(r.totalAssets), r.asset));
        w.appendChild(sec('بدهی‌ها — ' + money(r.totalLiabilities), r.liability));
        w.appendChild(sec('حقوق صاحبان سرمایه (با سود دوره) — ' + money(r.totalEquity), r.equity.concat([{ code: '', name: 'سود/زیان انباشته', amount: r.profit }])));
        w.appendChild(txt('p', r.totalAssets === r.totalLiabilities + r.totalEquity ? 'ترازنامه متوازن است.' : 'ترازنامه متوازن نیست!', r.totalAssets === r.totalLiabilities + r.totalEquity ? 'muted' : 'error'));
      } else if (k === 'trial') {
        w.appendChild(Kit.card([txt('strong', 'جمع بدهکار ' + money(r.totalDebit) + ' — جمع بستانکار ' + money(r.totalCredit)), Kit.table([{ h: 'کد', f: function (x) { return x.code; } }, { h: 'حساب', f: function (x) { return x.name; } }, { h: 'بدهکار', num: true, f: function (x) { return Kit.num(x.debit); } }, { h: 'بستانکار', num: true, f: function (x) { return Kit.num(x.credit); } }, { h: 'مانده', num: true, f: function (x) { return Kit.num(x.balance); } }], r.rows)]));
      } else if (k === 'parties') {
        [['بدهکاران (از آن‌ها طلب داریم) — ' + money(r.totalDebtors), r.debtors, 1], ['بستانکاران (به آن‌ها بدهکاریم) — ' + money(r.totalCreditors), r.creditors, -1]].forEach(function (g) {
          w.appendChild(Kit.card([txt('strong', g[0]), Kit.table([{ h: 'نام', f: function (x) { return x.name; } }, { h: 'موبایل', f: function (x) { return x.phone; } }, { h: 'مانده', num: true, f: function (x) { return Kit.num(Math.abs(x.balance)); } }], g[1])]));
        });
      } else {
        w.appendChild(Kit.card([txt('strong', 'دفتر کل ' + r.account.code + ' ' + r.account.name), txt('p', 'مانده ابتدا ' + money(r.opening) + ' — مانده انتها ' + money(r.closing), 'muted'),
          Kit.table([{ h: 'تاریخ', f: function (x) { return fd(x.date); } }, { h: 'سند', f: function (x) { return x.docNo || ''; } }, { h: 'شرح', f: function (x) { return x.description; } }, { h: 'شخص', f: function (x) { return x.party; } },
            { h: 'بدهکار', num: true, f: function (x) { return x.debit ? Kit.num(x.debit) : ''; } }, { h: 'بستانکار', num: true, f: function (x) { return x.credit ? Kit.num(x.credit) : ''; } }, { h: 'مانده', num: true, f: function (x) { return Kit.num(x.balance); } }], r.rows)]));
      }
      return w;
    }
  }

  var show = Kit.tabs({ bot: loadBot, entries: loadEntries, accounts: loadAccounts, parties: loadParties, reports: loadReports });
  Kit.boot(['ledger', 'ledger_approve'], function (m) { me = m; me.permissions = m.permissions || []; loadRefs().then(loadBot); });
})();
