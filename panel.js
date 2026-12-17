'use strict';
(function () {
  var $ = function (id) { return document.getElementById(id); };

  function denied() {
    $('app').hidden = true;
    $('denied').hidden = false;
  }

  // پیوند تکمیل یا اصلاح فرم‌ها، فقط وقتی نوبت متقاضی است
  function resubmitBox(a) {
    var box = el('div', { class: 'row' });
    if (a.stage === 'forms' && (a.status === 'awaiting_customer' || a.status === 'needs_fix')) {
      box.appendChild(el('a', {
        class: 'btn primary', href: '/fill.html?a=' + a.id,
        text: a.status === 'needs_fix' ? 'اصلاح فرم‌ها و ارسال مجدد' : 'تکمیل و امضای فرم‌ها'
      }));
    }
    if (a.stage === 'documents' && (a.status === 'awaiting_customer' || a.status === 'needs_fix')) {
      box.appendChild(el('a', { class: 'btn primary', href: '/docs.html?a=' + a.id, text: a.status === 'needs_fix' ? 'اصلاح مدارک' : 'بارگذاری مدارک' }));
    }
    if (a.stage !== 'forms' && a.stage !== 'documents') {
      box.appendChild(el('a', { class: 'btn' + (a.stage === 'contract' && a.status === 'awaiting_customer' ? ' primary' : ''), href: '/contract.html?a=' + a.id, text: 'جزئیات، قرارداد و پرداخت‌ها' }));
    }
    return box;
  }

  // هزینه‌های اعلام‌شده برای متقاضی (فقط وقتی کارمند اعلام کرده باشد)
  function costsBox(a) {
    var box = el('div', { class: 'stack' });
    api('/api/my/applications/' + a.id + '/costs').then(function (r) {
      if (!r.visible) return;
      box.appendChild(el('strong', { text: r.announced ? 'هزینه‌های اعلام‌شده' : 'هزینه‌های پیش‌بینی‌شده' }));
      r.items.forEach(function (i) {
        box.appendChild(el('p', { text: i.title + ': ' + Labels.format(i.amount) + ' تومان' + (i.paid ? ' — پرداخت شد' + (i.receiptNo ? ' (رسید ' + toFa(i.receiptNo) + ')' : '') : '') }));
      });
      box.appendChild(el('strong', { text: 'جمع: ' + Labels.format(r.total) + ' تومان' }));
    }).catch(function () { /* بدون نمایش */ });
    return box;
  }

  function render(list) {
    var box = $('applications');
    box.textContent = '';
    $('empty').hidden = list.length !== 0;
    // شمارهٔ حالت برای هر خودرو (قدیمی‌ترین = حالت ۱)
    var per = {};
    list.slice().reverse().forEach(function (a) { per[a.carId] = (per[a.carId] || 0) + 1; a.variantNo = per[a.carId]; });
    list.forEach(function (a) {
      var when = new Date(a.createdAt).toLocaleDateString('fa-IR');
      var title = el('a', { href: '/car.html?id=' + a.carId, text: a.carTitle });
      box.appendChild(el('article', { class: 'card' }, [
        el('div', { class: 'plan-head' }, [
          el('h3', {}, [title]),
          el('span', { class: 'badge', text: (per[a.carId] > 1 ? 'حالت ' + toFa(a.variantNo) + ' · ' : '') + Labels.statusLabel(a.status) })
        ]),
        el('p', { class: 'price', text: Labels.format(a.carPrice) + ' تومان' }),
        el('p', { text: Labels.paymentSummary(a) }),
        el('p', { class: 'muted', text: 'ثبت‌شده در ' + when }),
        Labels.buildStepper(a),
        el('p', { text: Labels.customerHint(a) }),
        costsBox(a),
        resubmitBox(a)
      ]));
    });
  }

  function load() {
    return api('/api/my/applications')
      .then(function (r) { render(r.applications); })
      .catch(function (err) {
        $('list-error').textContent = '';
        $('list-error').appendChild(el('div', { class: 'error', text: err.message }));
      })
      .then(function () { $('loading').hidden = true; });
  }

  $('logout').addEventListener('click', function () {
    api('/api/auth/logout', { method: 'POST', body: {} }).then(function () {
      location.href = '/';
    });
  });

  $('pw-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var btn = $('pw-save');
    var box = $('pw-msg');
    btn.disabled = true;
    box.textContent = '';
    api('/api/auth/set-password', { method: 'POST', body: { password: $('new-pw').value } })
      .then(function () {
        $('new-pw').value = '';
        box.appendChild(el('div', { class: 'ok', text: 'رمز عبور ذخیره شد.' }));
      })
      .catch(function (err) { box.appendChild(el('div', { class: 'error', text: err.message })); })
      .then(function () { btn.disabled = false; });
  });

  api('/api/me')
    .then(function (me) {
      if (me.portal !== 'customer') {
        denied();
        return;
      }
      $('logout').hidden = false;
      $('app').hidden = false;
      $('pw-box').hidden = false;
      if (me.hasPassword) {
        $('pw-title').textContent = 'تغییر رمز عبور';
        $('pw-hint').textContent = 'رمز عبور شما تعیین شده است. در صورت نیاز آن را تغییر دهید.';
      }
      return load();
    })
    .catch(denied);
})();
