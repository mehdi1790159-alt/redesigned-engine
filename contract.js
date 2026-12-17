'use strict';
(function () {
  var $ = function (id) { return document.getElementById(id); };
  var code = new URLSearchParams(location.search).get('a') || '';
  var base = '/api/my/applications/' + encodeURIComponent(code);
  var KIND = { preinvoice: 'پیش‌فاکتور (غیرالزام‌آور تا پیش از کارشناسی)', final: 'قرارداد نهایی' };
  var fmtDT = function (d) { return new Date(d).toLocaleString('fa-IR'); };

  function say(box, kind, text) {
    box.textContent = '';
    if (text) box.appendChild(el('div', { class: kind, text: text }));
  }


  function bodyView(body) {
    var box = el('div', { class: 'contract-text', tabindex: '0' });
    box.appendChild(el('h3', { text: body.title }));
    if (body.preamble) box.appendChild(el('p', { text: body.preamble }));
    (body.parties || []).forEach(function (p) {
      box.appendChild(el('p', {}, [el('strong', { text: p.title + ': ' }), document.createTextNode(p.text)]));
    });
    (body.articles || []).forEach(function (a) {
      box.appendChild(el('h4', { text: 'ماده ' + toFa(a.no) + ' — ' + a.title }));
      a.clauses.forEach(function (t, i) { box.appendChild(el('p', { text: toFa(a.no) + '-' + toFa(i + 1) + ' ' + t })); });
    });
    (body.annexes || []).forEach(function (x) {
      box.appendChild(el('h4', { text: x.title }));
      var tb = el('table', { class: 'annex' });
      if (x.header) tb.appendChild(el('tr', {}, x.header.map(function (h) { return el('th', { text: h }); })));
      x.rows.forEach(function (r) { tb.appendChild(el('tr', {}, r.map(function (c) { return el('td', { text: c }); }))); });
      box.appendChild(tb);
      if (x.note) box.appendChild(el('p', { class: 'muted', text: x.note }));
    });
    if (body.closing) box.appendChild(el('p', { text: body.closing }));
    return box;
  }

  function contractCard(id, c) {
    var total = c.items.reduce(function (s, i) { return s + i.amount; }, 0);
    var rows = c.items.map(function (i) {
      return el('li', { class: 'row' }, [el('span', { text: i.title + ': ' }), el('strong', { text: Labels.format(i.amount) + ' تومان' })]);
    });
    var msg = el('div', { role: 'status' });
    var kids = [
      el('h2', { text: (c.body && c.kind === 'final' ? c.body.title : KIND[c.kind]) + ' — نسخهٔ ' + toFa(c.version) }),
      c.body ? bodyView(c.body) : el('span'),
      el('ul', { class: 'stack' }, rows),
      el('p', {}, [el('strong', { text: 'جمع: ' + Labels.format(total) + ' تومان' })]),
      c.note ? el('p', { text: c.note }) : el('span'),
      el('p', { class: 'muted', text: 'معتبر تا ' + fmtDT(c.validUntil) }),
      el('p', { class: 'muted', dir: 'ltr', text: 'SHA-256: ' + c.hash.slice(0, 24) })
    ];
    if (c.status === 'approved') {
      kids.push(el('div', { class: 'ok', text: 'با کد پیامکی در ' + fmtDT(c.approvedAt) + ' تأیید شد.' }));
      var pr = el('button', { class: 'btn small noprint', type: 'button', text: 'چاپ یا ذخیرهٔ نسخهٔ تأییدشده (PDF)' });
      pr.addEventListener('click', function () { window.print(); });
      kids.push(pr);
    } else if (c.expired) {
      kids.push(el('div', { class: 'error', text: 'اعتبار این سند تمام شده است. با شرکت تماس بگیرید.' }));
    } else {
      var btn = el('button', { class: 'btn', type: 'button', text: 'دریافت کد تأیید پیامکی' });
      var readBox = el('input', { type: 'checkbox' });
      var readLbl = el('label', { class: 'row' }, [readBox, el('span', { text: ' متن کامل قرارداد و پیوست‌ها را تا انتها مطالعه کردم و می‌پذیرم.' })]);
      if (c.body) {
        readBox.disabled = true; btn.disabled = true;
        var tx = kids[2];
        var check = function () { if (tx.scrollTop + tx.clientHeight >= tx.scrollHeight - 8) { readBox.disabled = false; } };
        tx.addEventListener('scroll', check);
        setTimeout(check, 0);
        readBox.addEventListener('change', function () { btn.disabled = !readBox.checked; });
        kids.push(el('p', { class: 'muted', text: 'برای فعال‌شدن تأیید، متن را تا انتها بخوانید (پایین‌رفتن در کادر).' }), readLbl);
      }
      var form = el('form', { class: 'stack', novalidate: 'novalidate' });
      form.hidden = true;
      var input = el('input', { type: 'text', inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: '6', dir: 'ltr', required: 'required' });
      form.appendChild(el('label', { text: 'کد ۶ رقمی' }, [input]));
      form.appendChild(el('button', { class: 'btn primary', type: 'submit', text: 'تأیید با این کد' }));
      btn.addEventListener('click', function () {
        btn.disabled = true;
        api(base + '/contracts/' + c.id + '/code', { method: 'POST', body: {} })
          .then(function () { form.hidden = false; say(msg, 'ok', 'کد ارسال شد.'); })
          .catch(function (e) { say(msg, 'error', e.message); })
          .then(function () { setTimeout(function () { btn.disabled = c.body ? !readBox.checked : false; }, 30000); });
      });
      form.addEventListener('submit', function (e) {
        e.preventDefault();
        api(base + '/contracts/' + c.id + '/approve', { method: 'POST', body: { code: input.value, read: !c.body || readBox.checked } })
          .then(load).catch(function (err) { say(msg, 'error', err.message); });
      });
      kids.push(btn, form);
    }
    kids.push(msg);
    return el('section', { class: 'card stack' }, kids);
  }

  function render(d) {
    var a = d.application;
    $('car-line').textContent = a.carTitle;
    $('stepper').textContent = '';
    $('stepper').appendChild(Labels.buildStepper(a));
    $('hint').textContent = Labels.customerHint(a);
    var ap = $('appt');
    ap.textContent = '';
    ap.hidden = !a.appointmentAt;
    if (a.appointmentAt) {
      ap.appendChild(el('h2', { text: 'زمان مراجعه' }));
      ap.appendChild(el('p', { text: fmtDT(a.appointmentAt) }));
      if (a.appointmentNote) ap.appendChild(el('p', { text: a.appointmentNote }));
    }
    if (a.reservedUntil) {
      ap.hidden = false;
      ap.appendChild(el('p', { class: 'muted', text: 'خودرو تا ' + fmtDT(a.reservedUntil) + ' برای شما رزرو است؛ در صورت عدم مراجعه رزرو باطل می‌شود.' }));
    }
    var box = $('contracts');
    box.textContent = '';
    d.contracts.slice().reverse().forEach(function (c) { box.appendChild(contractCard(a.id, c)); });
    var p = $('pays');
    p.textContent = '';
    p.hidden = d.payments.length === 0;
    if (d.payments.length) {
      p.appendChild(el('h2', { text: 'پرداخت‌ها' }));
      p.appendChild(el('p', { class: 'muted', text: 'پرداخت فقط به حساب رسمی شرکت انجام می‌شود و پس از تأیید، شمارهٔ رسید ثبت می‌شود.' }));
      d.payments.forEach(function (x) {
        p.appendChild(el('p', { text: x.title + ': ' + Labels.format(x.amount) + ' تومان — ' + (x.status === 'confirmed' ? 'تأیید شد، رسید ' + x.receiptNo : 'در انتظار پرداخت/تأیید') }));
      });
    }
  }


  function fileView(f, box, b) {
    b.disabled = true; box.textContent = '';
    fetch(base + '/files/' + f.id + '/file', { credentials: 'same-origin' })
      .then(function (r) { if (!r.ok) throw new Error('سند باز نشد.'); return r.blob(); })
      .then(function (blob) {
        if (f.mime === 'application/pdf') {
          box.appendChild(el('a', { class: 'btn small primary', href: URL.createObjectURL(new Blob([blob], { type: 'application/pdf' })), download: (f.title || 'document') + '.pdf', text: 'دانلود PDF' }));
          return;
        }
        return new Promise(function (ok, bad) { var rd = new FileReader(); rd.onload = function () { ok(rd.result); }; rd.onerror = bad; rd.readAsDataURL(blob); })
          .then(function (data) { var img = el('img', { alt: f.categoryLabel, class: 'doc-img' }); img.src = data; box.appendChild(img); });
      })
      .catch(function (e) { box.appendChild(el('div', { class: 'error', text: e.message })); })
      .then(function () { b.disabled = false; });
  }

  function loadFiles() {
    var sec = $('files');
    return api(base + '/files').then(function (d) {
      sec.textContent = '';
      sec.hidden = d.files.length === 0;
      if (!d.files.length) return;
      sec.appendChild(el('h2', { text: 'اسناد پرونده' }));
      sec.appendChild(el('p', { class: 'muted', text: 'تصویر مدارک، چک‌ها، فیش‌ها، بیمه‌نامه‌ها و قراردادهای پروندهٔ شما که شرکت در اینجا قرار داده است.' }));
      Object.keys(d.categories).forEach(function (k) {
        var list = d.files.filter(function (f) { return f.category === k; });
        if (!list.length) return;
        var g = el('div', { class: 'stack' }, [el('strong', { text: d.categories[k] })]);
        list.forEach(function (f) {
          var view = el('div', { class: 'stack' });
          var b = el('button', { class: 'btn small', type: 'button', text: (f.title || f.name || 'مشاهده') + ' — ' + new Date(f.createdAt).toLocaleDateString('fa-IR') });
          b.addEventListener('click', function () { if (view.firstChild) { view.textContent = ''; return; } fileView(f, view, b); });
          g.appendChild(el('div', { class: 'stack' }, [b, view]));
        });
        sec.appendChild(g);
      });
    }).catch(function () { sec.hidden = true; });
  }

  function load() {
    loadFiles();
    return api(base + '/case').then(render).catch(function (e) {
      $('load-error').textContent = '';
      $('load-error').appendChild(el('div', { class: 'error', text: e.message }));
    }).then(function () { $('loading').hidden = true; });
  }
  load();
})();
