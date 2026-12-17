'use strict';
// صورت هزینهٔ متقاضی داخل کارت پرونده (کمیسیون، دفترخانه، بیمه، تشکیل پرونده)
window.Costs = (function () {
  var money = function (n) { return Number(n || 0).toLocaleString('fa-IR') + ' تومان'; };
  var KIND_TO = { insurer: 'بیمه', notary: 'دفترخانه' };
  function field(label, ctrl) { return el('label', { class: 'rf-field' }, [el('span', { class: 'f-label', text: label }), ctrl]); }
  function num(v) { var i = el('input', { type: 'text', dir: 'ltr', inputmode: 'numeric' }); i.value = v === undefined || v === null ? '' : v; return i; }
  function btn(text, cls, fn) { var b = el('button', { type: 'button', class: 'btn small' + (cls ? ' ' + cls : ''), text: text }); b.addEventListener('click', function () { fn(b); }); return b; }

  function box(appId, canManage) {
    var root = el('div', { class: 'stack' });
    var api0 = '/api/admin/finance/costs/' + appId;
    function load() {
      return api(api0).then(function (d) {
        root.textContent = '';
        root.appendChild(el('strong', { text: 'صورت هزینهٔ متقاضی' }));
        var saved = d.saved, m = el('div', { role: 'status' });
        function say(kind, text) { m.textContent = ''; m.appendChild(el('div', { class: kind, text: text })); }
        var announced = saved && saved.status === 'announced';
        root.appendChild(el('p', { class: 'muted', text: 'مبلغ تسهیلات (قیمت منهای پیش‌پرداخت): ' + money(d.financed) + ' — کمیسیون پایه ' + toFa(d.settings.basePct) + '٪، اعمال‌شده ' + toFa(d.settings.commissionPct) + '٪' }));
        var pages = num(saved ? saved.pages : 0), ins = num(saved ? saved.insuranceAmount : ''), insM = num(saved ? saved.insuranceMonths : (d.preview ? d.preview.insuranceMonths : ''));
        var pct = num(saved ? saved.pct : d.settings.commissionPct), note = el('input', { type: 'text', maxlength: '200', placeholder: 'دلیل یا تأییدکنندهٔ تخفیف (اگر کمتر از درصد پایه است)' });
        if (saved) note.value = saved.discountNote;
        var ex = [0, 1].map(function () { return { t: el('input', { type: 'text', maxlength: '80', placeholder: 'عنوان ردیف اضافی' }), a: num('') }; });
        if (saved) saved.items.filter(function (i) { return i.kind === 'other'; }).forEach(function (i, k) { if (ex[k]) { ex[k].t.value = i.title; ex[k].a.value = i.amount; } });
        var locked = announced && !canManage;
        var form = el('div', { class: 'stack' }, [field('تعداد برگ مدارک برای برابر اصل', pages), field('مبلغ بیمهٔ بدنه (تومان؛ از استعلام بیمه)', ins), field('مدت بیمه (ماه)', insM), field('درصد کمیسیون', pct), note,
          el('div', { class: 'row' }, [ex[0].t, ex[0].a]), el('div', { class: 'row' }, [ex[1].t, ex[1].a])]);
        if (!locked) {
          form.appendChild(btn('ذخیره صورت هزینه', 'primary', function (b) {
            b.disabled = true;
            api(api0, { method: 'PUT', body: { pages: pages.value, insuranceAmount: ins.value, insuranceMonths: insM.value, pct: pct.value, discountNote: note.value,
              extra: ex.map(function (x) { return { title: x.t.value, amount: x.a.value }; }) } })
              .then(load).catch(function (e) { say('error', e.message); b.disabled = false; });
          }));
        } else form.appendChild(el('p', { class: 'muted', text: 'هزینه‌ها اعلام شده‌اند و فقط مدیر مالی می‌تواند تغییر دهد.' }));
        root.appendChild(form);
        var items = saved ? saved.items : (d.preview ? d.preview.items : []);
        var list = el('div', { class: 'stack' });
        if (!saved) list.appendChild(el('p', { class: 'muted', text: 'پیش‌نمایش (هنوز ذخیره نشده):' }));
        items.forEach(function (it, idx) {
          var row = el('div', { class: 'row' }, [el('span', { text: it.title + ': ' + money(it.amount) })]);
          if (it.customerPaidAt) row.appendChild(el('span', { class: 'badge on', text: 'دریافت شد — رسید ' + (it.receiptNo || '') }));
          if (it.payeePaidAt) row.appendChild(el('span', { class: 'badge on', text: 'به ' + KIND_TO[it.payee] + ' پرداخت شد' }));
          if (announced && !it.customerPaidAt) {
            var rc = el('input', { type: 'text', maxlength: '40', dir: 'ltr', placeholder: 'شمارهٔ رسید رسمی' });
            row.appendChild(rc);
            row.appendChild(btn('دریافت از متقاضی', 'primary', function (b) {
              b.disabled = true;
              api(api0 + '/items/' + idx + '/paid', { method: 'POST', body: { receiptNo: rc.value } }).then(load).catch(function (e) { say('error', e.message); b.disabled = false; });
            }));
          } else if (announced && it.customerPaidAt && it.payee !== 'company' && !it.payeePaidAt) {
            row.appendChild(btn('پرداخت به ' + KIND_TO[it.payee] + ' انجام شد', '', function (b) {
              b.disabled = true;
              api(api0 + '/items/' + idx + '/paid', { method: 'POST', body: { who: 'payee' } }).then(load).catch(function (e) { say('error', e.message); b.disabled = false; });
            }));
          }
          list.appendChild(row);
        });
        if (saved) list.appendChild(el('strong', { text: 'جمع: ' + money(saved.total) }));
        root.appendChild(list);
        if (saved && !announced) {
          root.appendChild(el('p', { class: 'muted', text: 'متقاضی تا «اعلام» نزنید این صورت را نمی‌بیند' + (d.settings.revealAt === 'preinvoice' ? ' (طبق تنظیمات از مرحلهٔ پیش‌فاکتور هم نمایش داده می‌شود).' : '.') }));
          root.appendChild(btn('اعلام هزینه‌ها به متقاضی (پیامک)', 'primary', function (b) {
            if (!window.confirm('هزینه‌ها برای متقاضی اعلام شود؟')) return;
            b.disabled = true;
            api(api0 + '/announce', { method: 'POST', body: {} }).then(function (r) { if (r.smsSent === false) window.alert('اعلام شد ولی پیامک ارسال نشد.'); return load(); }).catch(function (e) { say('error', e.message); b.disabled = false; });
          }));
        }
        root.appendChild(m);
      }).catch(function (e) { root.textContent = ''; root.appendChild(el('div', { class: 'error', text: e.message })); });
    }
    load();
    return root;
  }
  return { box: box };
})();
