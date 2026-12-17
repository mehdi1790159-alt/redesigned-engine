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
          if (r && r.smsSent === false) window.alert('ثبت شد ولی پیامک به متقاضی ارسال نشد.');
          if (r && r.missing && r.missing.length) window.alert('قرارداد صادر شد ولی این موارد خالی مانده و در متن نقطه‌چین است: ' + r.missing.join('، ') + '. اگر اطلاعات شرکت ناقص است از «قالب قرارداد» تکمیل کنید و قرارداد را دوباره صادر کنید.');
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
        // مشخصات تکمیلی قرارداد نهایی
        var extra = el('div', { class: 'stack' });
        var fin = {};
        if (kind === 'final') {
          fin.model = el('select'); [['', 'خودکار (اقساطی: اجاره به شرط تملیک، نقدی: خرید و فروش)'], ['lease', 'اجاره به شرط تملیک'], ['sale', 'خرید و فروش'], ['leasing', 'فروش با تأمین مالی لیزینگ']].forEach(function (o) { fin.model.appendChild(el('option', { value: o[0], text: o[1] })); });
          fin.ownership = el('select'); [['', 'سند به نام شرکت تا تسویه'], ['lessee_lien', 'سند به نام متقاضی با رهن به نفع شرکت']].forEach(function (o) { fin.ownership.appendChild(el('option', { value: o[0], text: o[1] })); });
          [['chassis', 'شمارهٔ شاسی'], ['engine', 'شمارهٔ موتور'], ['plate', 'شمارهٔ پلاک'], ['color', 'رنگ'], ['mileage', 'کارکرد (کیلومتر)'], ['firstDue', 'سررسید نخستین قسط (مثلاً ۱۴۰۵/۰۹/۲۴)'], ['deliveredItems', 'لوازم و مدارک تحویلی'],
            ['leasingName', 'لیزینگ: نام شرکت (فقط نوع لیزینگ)'], ['leasingRegNo', 'لیزینگ: شمارهٔ ثبت'], ['ownerName', 'مالک (فقط فروش با وکالت): نام'], ['ownerNationalId', 'مالک: کد ملی'], ['poaNo', 'وکالت‌نامه: شماره'], ['poaDate', 'وکالت‌نامه: تاریخ'], ['poaOffice', 'وکالت‌نامه: دفترخانه']].forEach(function (p) {
            var i = el('input', { type: 'text', maxlength: '120' }); fin[p[0]] = i; extra.appendChild(field(p[1], i));
          });
          fin.cheques = el('textarea', { rows: '3', placeholder: 'شمارهٔ چک‌های صیاد، هر خط یک چک به ترتیب اقساط' });
          extra.insertBefore(field('نوع قرارداد', fin.model), extra.firstChild);
          extra.insertBefore(field('مالکیت (فقط اجاره به شرط تملیک)', fin.ownership), extra.children[1]);
          extra.appendChild(field('چک‌ها', fin.cheques));
        }
        var send = btn(kind === 'final' ? 'صدور قرارداد نهایی' : 'صدور پیش‌فاکتور', 'primary', function (b) {
          var body = {
            kind: kind, validDays: Number(days.value), note: note.value,
            items: items.map(function (p) { return { title: p[0].value, amount: Number(p[1].value) }; })
          };
          if (kind === 'final') {
            body.model = fin.model.value;
            body.fields = { ownershipMode: fin.ownership.value, cheques: fin.cheques.value.split('\n').map(function (x) { return x.trim(); }).filter(Boolean) };
            ['chassis', 'engine', 'plate', 'color', 'mileage', 'firstDue', 'deliveredItems', 'leasingName', 'leasingRegNo', 'ownerName', 'ownerNationalId', 'poaNo', 'poaDate', 'poaOffice'].forEach(function (k) { if (fin[k].value.trim()) body.fields[k] = fin[k].value.trim(); });
          }
          post('/contracts', body, b);
        });
        area.appendChild(el('div', { class: 'stack' }, [el('strong', { text: kind === 'final' ? 'قرارداد نهایی' : 'پیش‌فاکتور' }), rows, more, field('اعتبار (روز)', days), note, extra, send]));
      }

      // اسناد پرونده (برای نمایش به متقاضی در «پرونده‌های من»)
      if (can('documents_review') || can('contracts') || can('payments') || can('operations')) {
        var fbox = el('div', { class: 'stack' }), fmsg = el('div', { role: 'status' });
        var cat = el('select'), ttl = el('input', { type: 'text', maxlength: '80', placeholder: 'عنوان (اختیاری، مثلاً چک شمارهٔ ۱)' });
        var fin = el('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp,application/pdf' });
        function compress(file) {
          return new Promise(function (ok, bad) {
            if (file.type === 'application/pdf') { var r0 = new FileReader(); r0.onload = function () { ok(r0.result); }; r0.onerror = bad; r0.readAsDataURL(file); return; }
            var im = new Image(), u = URL.createObjectURL(file);
            im.onload = function () {
              var k = Math.min(1, 1800 / Math.max(im.width, im.height)), cv = document.createElement('canvas');
              cv.width = Math.round(im.width * k); cv.height = Math.round(im.height * k);
              cv.getContext('2d').drawImage(im, 0, 0, cv.width, cv.height);
              URL.revokeObjectURL(u); ok(cv.toDataURL('image/jpeg', 0.8));
            };
            im.onerror = function () { bad(new Error('تصویر خوانده نشد.')); };
            im.src = u;
          });
        }
        function listFiles() {
          fbox.textContent = '';
          return api(url + '/files').then(function (r) {
            if (!cat.options.length) Object.keys(r.categories).forEach(function (k) { cat.appendChild(el('option', { value: k, text: r.categories[k] })); });
            r.files.forEach(function (f) {
              var view = el('div', { class: 'stack' });
              var open2 = btn(f.categoryLabel + (f.title ? ' — ' + f.title : ''), '', function (b) {
                if (view.firstChild) { view.textContent = ''; return; }
                b.disabled = true;
                fetch(url + '/files/' + f.id + '/file', { credentials: 'same-origin' }).then(function (x) { return x.blob(); }).then(function (blob) {
                  if (f.mime === 'application/pdf') { view.appendChild(el('a', { class: 'btn small primary', href: URL.createObjectURL(new Blob([blob], { type: 'application/pdf' })), download: 'document.pdf', text: 'دانلود PDF' })); return; }
                  return new Promise(function (ok2) { var rd = new FileReader(); rd.onload = function () { ok2(rd.result); }; rd.readAsDataURL(blob); }).then(function (data) { var img = el('img', { class: 'doc-img', alt: f.categoryLabel }); img.src = data; view.appendChild(img); });
                }).then(function () { b.disabled = false; });
              });
              var del = btn('حذف', '', function (b) { if (!window.confirm('این سند حذف شود؟')) return; b.disabled = true; api(url + '/files/' + f.id, { method: 'DELETE' }).then(listFiles).catch(function (e) { fmsg.textContent = e.message; b.disabled = false; }); });
              fbox.appendChild(el('div', { class: 'stack' }, [el('div', { class: 'row' }, [open2, del]), view]));
            });
          });
        }
        var upl = btn('بارگذاری سند', 'primary', function (b) {
          var f0 = fin.files && fin.files[0];
          fmsg.textContent = '';
          if (!f0) { fmsg.appendChild(el('div', { class: 'error', text: 'فایل را انتخاب کنید.' })); return; }
          b.disabled = true;
          compress(f0).then(function (data) { return api(url + '/files', { method: 'POST', body: { category: cat.value, title: ttl.value, name: f0.name, dataUrl: data } }); })
            .then(function () { fin.value = ''; ttl.value = ''; fmsg.appendChild(el('div', { class: 'ok', text: 'سند اضافه شد و متقاضی در «پرونده‌های من» می‌بیند.' })); return listFiles(); })
            .catch(function (e) { fmsg.appendChild(el('div', { class: 'error', text: e.message })); })
            .then(function () { b.disabled = false; });
        });
        area.appendChild(el('div', { class: 'stack' }, [el('strong', { text: 'اسناد پرونده (نمایش به متقاضی)' }), fbox, field('نوع سند', cat), ttl, fin, upl, fmsg]));
        listFiles();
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
          btn('متقاضی آمد؛ شروع کارشناسی', '', function (b) { post('/start-inspection', {}, b); }),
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
          btn('متقاضی انصراف داد', '', function (b) { post('/inspection', { result: 'declined', note: inn.value }, b); })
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
