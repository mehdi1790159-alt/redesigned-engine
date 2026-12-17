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

  function contractCard(id, c) {
    var total = c.items.reduce(function (s, i) { return s + i.amount; }, 0);
    var rows = c.items.map(function (i) {
      return el('li', { class: 'row' }, [el('span', { text: i.title + ': ' }), el('strong', { text: Labels.format(i.amount) + ' تومان' })]);
    });
    var msg = el('div', { role: 'status' });
    var kids = [
      el('h2', { text: KIND[c.kind] + ' — نسخهٔ ' + toFa(c.version) }),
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
          .then(function () { setTimeout(function () { btn.disabled = false; }, 30000); });
      });
      form.addEventListener('submit', function (e) {
        e.preventDefault();
        api(base + '/contracts/' + c.id + '/approve', { method: 'POST', body: { code: input.value } })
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

  function load() {
    return api(base + '/case').then(render).catch(function (e) {
      $('load-error').textContent = '';
      $('load-error').appendChild(el('div', { class: 'error', text: e.message }));
    }).then(function () { $('loading').hidden = true; });
  }
  load();
})();
