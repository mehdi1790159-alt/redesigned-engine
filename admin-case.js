'use strict';
// ابزار مراحل پرونده برای کارکنان (مدارک، قرارداد، مراجعه، کارشناسی، پرداخت‌ها، دفترخانه، تحویل)
window.CaseTools = (function () {
  var money = function (n) { return Labels.format(n); };

  function field(label, input) { return el('label', { text: label }, [input]); }
  function btn(text, cls, fn) {
    var b = el('button', { type: 'button', class: 'btn small ' + (cls || ''), text: text });
    b.addEventListener('click', function () { fn(b); });
    return b;
  }

  // نمایش مدرک داخل همین صفحه (بدون باز کردن تب جدید)
  function showDoc(f, box, btn) {
    btn.disabled = true;
    box.textContent = '';
    fetch('/api/admin/applications/' + f.appId + '/documents/' + f.id + '/file', { credentials: 'same-origin' })
      .then(function (r) {
        if (!r.ok) throw new Error('مدرک باز نشد (کد ' + r.status + ').');
        return r.blob();
      })
      .then(function (blob) {
        if (f.mime === 'application/pdf') {
          var u = URL.createObjectURL(new Blob([blob], { type: 'application/pdf' }));
          box.appendChild(el('a', { class: 'btn small primary', href: u, download: (f.name || 'document') + '.pdf', text: 'دانلود PDF' }));
          return;
        }
        return new Promise(function (resolve, reject) {
          var rd = new FileReader();
          rd.onload = function () { resolve(rd.result); };
          rd.onerror = function () { reject(new Error('خواندن تصویر انجام نشد.')); };
          rd.readAsDataURL(blob);
        }).then(function (data) {
          var img = el('img', { alt: f.slotTitle, class: 'doc-img' });
          img.src = data;
          box.appendChild(img);
        });
      })
      .catch(function (e) { box.appendChild(el('div', { class: 'error', text: e.message })); })
      .then(function () { btn.disabled = false; });
  }

  function build(a, can, reload) {
    var root = el('section', { class: 'stack' });
    var msg = el('div', { role: 'status' });
    var url = '/api/admin/applications/' + a.id;
    function post(path, body, b) {
      if (b) b.disabled = true;
      msg.textContent = '';
      return api(url + path, { method: 'POST', body: body || {} })
        .then(function (r) {
          if (r && r.smsSent === false) window.alert('ثبت شد ولی پیامک به مشتری ارسال نشد.');
          return reload();
        })
        .catch(function (e) { msg.appendChild(el('div', { class: 'error', text: e.message })); if (b) b.disabled = false; });
    }
    var open = btn('مراحل و مدارک پرونده', '', function (b) {
      b.disabled = true;
      api(url + '/case').then(function (d) { d.documents.forEach(function (x) { x.appId = a.id; }); b.hidden = true; draw(d); }).catch(function (e) { b.disabled = false; msg.appendChild(el('div', { class: 'error', text: e.message })); });
    });
    root.appendChild(open);
    var area = el('div', { class: 'stack' });
    root.appendChild(area);
    root.appendChild(msg);

    function draw(d) {
      var ap = d.application;
      area.textContent = '';
      // مدارک
      if (d.documents.length) {
        var dl = el('ul', { class: 'stack' });
        d.documents.forEach(function (f) {
          var view = el('div', { class: 'stack' });
          var open = el('button', { class: 'btn small', type: 'button', text: f.slotTitle + ' — ' + (f.name || 'فایل') + ' (نمایش)' });
          open.addEventListener('click', function () { showDoc(f, view, open); });
          dl.appendChild(el('li', { class: 'stack' }, [open, view]));
        });
        area.appendChild(el('div', { class: 'stack' }, [el('strong', { text: 'مدارک بارگذاری‌شده' }), dl]));
      }
      // سندها
      d.contracts.forEach(function (c) {
        var total = c.items.reduce(function (s, i) { return s + i.amount; }, 0);
        area.appendChild(el('p', { text: (c.kind === 'final' ? 'قرارداد نهایی' : 'پیش‌فاکتور') + ' نسخه ' + toFa(c.version) + ' — ' + money(total) + ' تومان — ' +
          ({ sent: 'ارسال‌شده', approved: 'تأییدشده', superseded: 'جایگزین‌شده' })[c.status] + ' — ' + c.hash.slice(0, 12) }));
      });
      // صدور سند
      var kind = null;
      if (ap.stage === 'contract') kind = 'preinvoice';
      if (ap.stage === 'payment' && ap.status === 'in_progress') kind = 'final';
      if (kind && can('contracts')) {
        var rows = el('div', { class: 'stack' });
        var items = [];
        function addRow(t, v) {
          var ti = el('input', { type: 'text', maxlength: '80', placeholder: 'عنوان (مثلاً قیمت خودرو)' });
          var am = el('input', { type: 'number', min: '0', placeholder: 'مبلغ به تومان', dir: 'ltr' });
          ti.value = t || ''; am.value = v || '';
          items.push([ti, am]);
          rows.appendChild(el('div', { class: 'row' }, [ti, am]));
        }
        addRow('قیمت خودرو', ap.terms && ap.paymentType === 'installment' ? '' : '');
        var more = btn('ردیف جدید', '', function () { if (items.length < 12) addRow(); });
        var days = el('input', { type: 'number', min: '1', max: '30', value: '3', dir: 'ltr' });
        var note = el('input', { type: 'text', maxlength: '500', placeholder: 'توضیحات سند' });
        var send = btn(kind === 'final' ? 'صدور قرارداد نهایی' : 'صدور پیش‌فاکتور', 'primary', function (b) {
          post('/contracts', {
            kind: kind, validDays: Number(days.value), note: note.value,
            items: items.map(function (p) { return { title: p[0].value, amount: Number(p[1].value) }; })
          }, b);
        });
        area.appendChild(el('div', { class: 'stack' }, [el('strong', { text: kind === 'final' ? 'قرارداد نهایی' : 'پیش‌فاکتور' }), rows, more, field('اعتبار (روز)', days), note, send]));
      }
      // مراجعه
      if (ap.stage === 'appointment' && (can('operations') || can('scheduling'))) {
        if (ap.reservedUntil) area.appendChild(el('p', { text: 'رزرو تا ' + new Date(ap.reservedUntil).toLocaleString('fa-IR') }));
        if (ap.appointmentAt) area.appendChild(el('p', { text: 'زمان مراجعه: ' + new Date(ap.appointmentAt).toLocaleString('fa-IR') }));
        var at = el('input', { type: 'datetime-local', dir: 'ltr' });
        var an = el('input', { type: 'text', maxlength: '300', placeholder: 'توضیح (آدرس، مدارک همراه...)' });
        var hrs = el('input', { type: 'number', min: '1', max: '168', value: '24', dir: 'ltr' });
        area.appendChild(el('div', { class: 'stack' }, [
          field('تاریخ و ساعت مراجعه (به وقت تهران)', at), an,
          btn('ثبت و پیامک زمان مراجعه', 'primary', function (b) { post('/appointment', { at: at.value, note: an.value }, b); }),
          btn('مشتری آمد؛ شروع کارشناسی', '', function (b) { post('/start-inspection', {}, b); }),
          field('تمدید رزرو (ساعت)', hrs),
          btn('تمدید رزرو', '', function (b) { post('/extend-reservation', { hours: Number(hrs.value) }, b); })
        ]));
      }
      // کارشناسی
      if (ap.stage === 'inspection' && can('operations')) {
        var inn = el('input', { type: 'text', maxlength: '500', placeholder: 'توضیح نتیجه' });
        area.appendChild(el('div', { class: 'stack' }, [
          el('strong', { text: 'نتیجهٔ کارشناسی' }), inn,
          btn('خودرو تأیید شد', 'primary', function (b) { post('/inspection', { result: 'approved', note: inn.value }, b); }),
          btn('مشتری انصراف داد', '', function (b) { post('/inspection', { result: 'declined', note: inn.value }, b); })
        ]));
      }
      // پرداخت‌ها
      if (d.payments.length || ap.stage === 'payment') {
        var pl = el('div', { class: 'stack' }, [el('strong', { text: 'پرداخت‌ها' })]);
        d.payments.forEach(function (p) {
          var line = el('div', { class: 'row' }, [el('span', { text: p.title + ': ' + money(p.amount) + ' تومان — ' + (p.status === 'confirmed' ? 'تأیید، رسید ' + p.receiptNo : 'در انتظار') })]);
          if (p.status === 'pending' && can('payments')) {
            var rc = el('input', { type: 'text', maxlength: '40', placeholder: 'شمارهٔ رسید رسمی', dir: 'ltr' });
            line.appendChild(rc);
            line.appendChild(btn('تأیید پرداخت', 'primary', function (b) { post('/payments/' + p.id + '/confirm', { receiptNo: rc.value }, b); }));
            line.appendChild(btn('حذف', '', function (b) {
              b.disabled = true;
              api(url + '/payments/' + p.id, { method: 'DELETE', body: {} }).then(reload).catch(function (e) { b.disabled = false; msg.appendChild(el('div', { class: 'error', text: e.message })); });
            }));
          }
          pl.appendChild(line);
        });
        if (ap.stage === 'payment' && can('payments')) {
          var pt = el('input', { type: 'text', maxlength: '80', placeholder: 'عنوان (مثلاً پیش‌پرداخت)' });
          var pa = el('input', { type: 'number', min: '1', placeholder: 'مبلغ به تومان', dir: 'ltr' });
          pl.appendChild(el('div', { class: 'row' }, [pt, pa, btn('افزودن پرداخت', '', function (b) { post('/payments', { title: pt.value, amount: Number(pa.value) }, b); })]));
        }
        area.appendChild(pl);
      }
      // پیشروی
      var adv = { payment: 'پرداخت‌ها کامل شد؛ برو دفترخانه', notary: 'دفترخانه و پلاک انجام شد؛ برو تحویل', delivery: 'خودرو تحویل شد؛ بستن پرونده' }[ap.stage];
      var need = ap.stage === 'payment' ? 'payments' : 'operations';
      if (adv && ap.status === 'in_progress' && can(need)) {
        area.appendChild(btn(adv, 'primary', function (b) { post('/advance', {}, b); }));
      }
      // فرم‌های داخلی
      if (window.Checklists) area.appendChild(window.Checklists.box(ap.id));
      if (window.Costs && can('finance')) area.appendChild(window.Costs.box(ap.id, can('finance_approve')));
      // توقف و تغییر مرحله
      if (can('operations')) {
        var why = el('input', { type: 'text', maxlength: '500', placeholder: 'دلیل (برای توقف یا تغییر مرحله لازم است)' });
        var sel = el('select', {}, ['forms', 'documents', 'contract', 'appointment', 'inspection', 'payment', 'notary', 'delivery'].map(function (k) {
          return el('option', { value: k, text: Labels.stageLabel(k) });
        }));
        area.appendChild(el('div', { class: 'stack' }, [
          why,
          btn('توقف پرونده', '', function (b) {
            if (window.confirm('پرونده متوقف شود؟')) post('/halt', { note: why.value }, b);
          }),
          field('انتقال به مرحله', sel),
          btn('انتقال (برگشت یا ادامه)', '', function (b) {
            if (window.confirm('پرونده به مرحلهٔ «' + Labels.stageLabel(sel.value) + '» منتقل شود؟')) post('/set-stage', { stage: sel.value, note: why.value }, b);
          })
        ]));
      }
    }
    return root;
  }
  return { build: build };
})();
