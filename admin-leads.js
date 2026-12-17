'use strict';
(function () {
  var $ = function (id) { return document.getElementById(id); };

  function denied(text) {
    $('app').hidden = true;
    $('denied').hidden = false;
    $('denied-text').textContent = text;
  }

  function statusLabel(s) {
    if (s === 'sent') return 'پیامک ارسال شد';
    if (s === 'failed') return 'ارسال ناموفق';
    return 'در حال ارسال';
  }

  function resendBox(x) {
    var box = el('div', { class: 'stack' });
    var msg = el('div', { role: 'status' });
    var b = el('button', { class: 'btn small', type: 'button', text: 'ارسال مجدد کاتالوگ' });
    b.addEventListener('click', function () {
      b.disabled = true;
      msg.textContent = '';
      api('/api/admin/catalog-requests/' + x.id + '/resend', { method: 'POST', body: {} })
        .then(function () { msg.appendChild(el('div', { class: 'ok', text: 'پیامک کاتالوگ دوباره ارسال شد.' })); })
        .catch(function (err) { msg.appendChild(el('div', { class: 'error', text: err.message })); })
        .then(function () { b.disabled = false; });
    });
    box.appendChild(b);
    box.appendChild(msg);
    return box;
  }

  function render(list) {
    $('empty').hidden = list.length !== 0;
    Compact.list($('requests'), list, {
      key: function (x) { return x.id; },
      row: function (x) { return { title: x.name || x.phone, sub: x.carTitle + ' · ' + x.phone, badge: statusLabel(x.status), on: x.status === 'sent' }; },
      detail: function (x) {
        var when = new Date(x.createdAt).toLocaleString('fa-IR');
        var phone = el('span', { text: x.phone });
        phone.setAttribute('dir', 'ltr');
        return el('article', { class: 'card stack' }, [
          el('div', { class: 'plan-head' }, [
            el('h3', { text: x.name || 'بدون نام (فقط شماره)' }),
            el('span', { class: 'badge' + (x.status === 'sent' ? ' on' : ''), text: statusLabel(x.status) })
          ]),
          el('p', { text: 'خودرو: ' + x.carTitle }),
          el('p', {}, [document.createTextNode('شماره: '), phone]),
          el('p', { class: 'muted', text: when }),
          window.Calls && x.phone ? window.Calls.dialButton(x.phone) : el('span'),
          resendBox(x)
        ]);
      }
    });
  }

  function load() {
    return api('/api/admin/catalog-requests')
      .then(function (r) { render(r.requests); })
      .catch(function (err) {
        $('list-error').textContent = '';
        $('list-error').appendChild(el('div', { class: 'error', text: err.message }));
      })
      .then(function () { $('loading').hidden = true; });
  }

  $('logout').addEventListener('click', function () {
    api('/api/auth/logout', { method: 'POST', body: {} }).then(function () {
      location.href = '/login.html?portal=staff';
    });
  });

  api('/api/me')
    .then(function (me) {
      if (me.portal !== 'staff' || (me.permissions || []).indexOf('catalog_leads') === -1) {
        denied('برای این بخش دسترسی ندارید.');
        return;
      }
      $('logout').hidden = false;
      $('app').hidden = false;
      return load();
    })
    .catch(function () {
      denied('برای دیدن این صفحه ابتدا وارد بخش کارکنان شوید.');
    });
})();
