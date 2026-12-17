'use strict';
(function () {
  var $ = function (id) { return document.getElementById(id); };
  var filter = 'all';

  function load() {
    $('loading').hidden = false; $('list-error').textContent = '';
    api('/api/admin/calls?filter=' + filter).then(function (r) {
      var box = $('calls'); box.textContent = '';
      $('empty').hidden = r.calls.length !== 0;
      r.calls.forEach(function (c) {
        var card = el('article', { class: 'card stack' }, [window.Calls.callLine(c)]);
        var row = el('div', { class: 'row' });
        if (c.phone && /^09\d{9}$/.test(c.phone)) row.appendChild(window.Calls.dialButton(c.phone, 'تماس مجدد'));
        if (c.applicationId) row.appendChild(el('a', { class: 'btn small', href: '/admin/applications.html?open=' + c.applicationId, text: 'پروندهٔ متقاضی' }));
        if (c.direction === 'inbound' && c.status === 'missed' && !c.handled) {
          var done = el('button', { type: 'button', class: 'btn small', text: 'پیگیری شد' });
          done.addEventListener('click', function () {
            done.disabled = true;
            api('/api/admin/calls/' + c.id + '/handled', { method: 'POST', body: {} }).then(load).catch(function () { done.disabled = false; });
          });
          row.appendChild(done);
        } else if (c.handled) row.appendChild(el('span', { class: 'badge on', text: 'پیگیری شد' }));
        card.appendChild(row);
        box.appendChild(card);
      });
    }).catch(function (e) { $('list-error').appendChild(el('div', { class: 'error', text: e.message })); })
      .then(function () { $('loading').hidden = true; });
  }

  Array.prototype.forEach.call(document.querySelectorAll('.tab'), function (t) {
    t.addEventListener('click', function () {
      filter = t.getAttribute('data-f');
      Array.prototype.forEach.call(document.querySelectorAll('.tab'), function (x) { x.classList.toggle('on', x === t); });
      load();
    });
  });

  api('/api/admin/calls/config').then(function (c) {
    $('app').hidden = false;
    $('cfg').textContent = (c.configured ? 'اتصال به مرکز تلفن تنظیم شده است.' : 'اتصال به مرکز تلفن هنوز کامل تنظیم نشده است (توکن).') +
      (c.extension ? ' شمارهٔ داخلی شما: ' + String(c.extension).replace(/[0-9]/g, function (d) { return '۰۱۲۳۴۵۶۷۸۹'[d]; }) : ' برای شما شمارهٔ داخلی ثبت نشده است.');
    load();
  }).catch(function () { $('denied').hidden = false; });
})();
