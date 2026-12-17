'use strict';
(function () {
  var $ = function (id) { return document.getElementById(id); };
  var LABEL = { contact: 'تماس کارشناس', forms: 'تکمیل فرم‌ها', fix: 'نیاز به اصلاح', docs: 'بارگذاری مدارک', review: 'در حال بررسی', call: 'تماس با شرکت' };

  function card(t) {
    var msg = el('div', { role: 'status' });
    var ta = el('textarea', { rows: '3', maxlength: '200' });
    ta.value = t.text;
    var save = el('button', { class: 'btn small primary', type: 'button', text: 'ذخیره' });
    var reset = el('button', { class: 'btn small', type: 'button', text: 'بازگشت به متن اصلی' });
    function done(kind, text) { msg.textContent = ''; msg.appendChild(el('div', { class: kind, text: text })); }
    save.addEventListener('click', function () {
      save.disabled = true;
      api('/api/admin/applications/followup/templates/' + t.key, { method: 'PUT', body: { text: ta.value } })
        .then(function () { done('ok', 'ذخیره شد.'); })
        .catch(function (e) { done('error', e.message); })
        .then(function () { save.disabled = false; });
    });
    reset.addEventListener('click', function () { ta.value = t.defaultText; });
    return el('article', { class: 'card stack' }, [el('strong', { text: LABEL[t.key] || t.key }), ta, el('div', { class: 'row' }, [save, reset]), msg]);
  }

  api('/api/me').then(function (me) {
    if (me.portal !== 'staff' || me.role !== 'admin') throw new Error('x');
    $('app').hidden = false;
    api('/api/admin/support/contact').then(function (c) {
      $('c-phone').value = c.phone; $('c-wa').value = c.whatsapp; $('c-address').value = c.address; $('c-ig').value = c.instagram || ''; $('c-tg').value = c.telegram || ''; $('c-hours').value = c.hours;
    });
    $('c-save').addEventListener('click', function () {
      var m = $('c-msg'); m.textContent = '';
      api('/api/admin/support/contact', { method: 'PUT', body: { phone: $('c-phone').value, whatsapp: $('c-wa').value, address: $('c-address').value, hours: $('c-hours').value, instagram: $('c-ig').value, telegram: $('c-tg').value } })
        .then(function () { m.appendChild(el('div', { class: 'ok', text: 'ذخیره شد.' })); })
        .catch(function (e) { m.appendChild(el('div', { class: 'error', text: e.message })); });
    });
    return api('/api/admin/applications/followup/templates').then(function (r) {
      r.templates.forEach(function (t) { $('list').appendChild(card(t)); });
    });
  }).catch(function () { $('app').hidden = true; $('denied').hidden = false; });
})();
