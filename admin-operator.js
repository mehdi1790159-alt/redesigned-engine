'use strict';
(function () {
  var $ = function (id) { return document.getElementById(id); };
  function latin(v) {
    return String(v || '').replace(/[۰-۹]/g, function (d) { return '۰۱۲۳۴۵۶۷۸۹'.indexOf(d); })
      .replace(/[٠-٩]/g, function (d) { return '٠١٢٣٤٥٦٧٨٩'.indexOf(d); }).replace(/[\s\-]/g, '');
  }
  function validPhone(v) { return /^09\d{9}$/.test(latin(v)); }
  function denied(text) { $('app').hidden = true; $('denied').hidden = false; $('denied-text').textContent = text; }
  function say(box, kind, text) { box.textContent = ''; box.appendChild(el('div', { class: kind, text: text })); }

  function loadCars() {
    return api('/api/admin/operator/cars').then(function (r) {
      var s = $('c-car');
      s.textContent = '';
      s.appendChild(el('option', { value: '', text: 'یک خودرو را انتخاب کنید' }));
      r.cars.forEach(function (c) {
        var label = (c.code ? 'کد ' + c.code + ' — ' : '') + c.title;
        s.appendChild(el('option', { value: String(c.id), text: label }));
      });
    });
  }

  function setup() {
    $('c-send').addEventListener('click', function () {
      var msg = $('c-msg');
      if (!validPhone($('c-phone').value)) { say(msg, 'error', 'شمارهٔ موبایل را درست وارد کنید (مثلاً ۰۹۱۲۱۲۳۴۵۶۷).'); return; }
      if (!$('c-car').value) { say(msg, 'error', 'خودرو را انتخاب کنید.'); return; }
      var btn = $('c-send');
      btn.disabled = true; msg.textContent = '';
      api('/api/admin/operator/catalog', { method: 'POST', body: { phone: latin($('c-phone').value), name: $('c-name').value, carId: $('c-car').value } })
        .then(function (r) { say(msg, 'ok', 'کاتالوگ «' + r.carTitle + '» برای متقاضی پیامک شد.'); })
        .catch(function (e) { say(msg, 'error', e.message); })
        .then(function () { btn.disabled = false; });
    });

    window.RequestForm.mount($('req-mount'), {
      endpoint: '/api/admin/operator/car-request',
      doneText: 'درخواست به نام متقاضی ثبت شد و در فهرست «شکایات و درخواست‌ها» دیده می‌شود.',
      extra: function () {
        if (!validPhone($('r-phone').value)) return { error: 'شمارهٔ موبایل متقاضی را درست وارد کنید (مثلاً ۰۹۱۲۱۲۳۴۵۶۷).' };
        return { body: { phone: latin($('r-phone').value), name: $('r-name').value } };
      }
    });
  }

  $('logout').addEventListener('click', function () {
    api('/api/auth/logout', { method: 'POST', body: {} }).then(function () { location.href = '/login.html?portal=staff'; });
  });

  api('/api/me').then(function (me) {
    if (me.portal !== 'staff' || (me.permissions || []).indexOf('catalog_leads') === -1) { denied('برای این بخش دسترسی ندارید.'); return; }
    $('logout').hidden = false;
    $('app').hidden = false;
    setup();
    return loadCars().catch(function (e) { say($('c-msg'), 'error', e.message); });
  }).catch(function () { denied('برای دیدن این صفحه ابتدا وارد بخش کارکنان شوید.'); });
})();
