'use strict';
(function () {
  var $ = function (id) { return document.getElementById(id); };
  var perms = [];
  function can(k) { return perms.indexOf(k) !== -1; }
  var CS = { open: 'جدید', in_review: 'در حال بررسی', resolved: 'پاسخ داده شد' };
  var RS = { new: 'جدید', contacted: 'تماس گرفته شد', closed: 'بسته' };

  function opts(map, cur) {
    var s = el('select', {}, Object.keys(map).map(function (k) { return el('option', { value: k, text: map[k] }); }));
    s.value = cur;
    return s;
  }

  function complaintCard(c) {
    var msg = el('div', { role: 'status' });
    var st = opts({ open: 'جدید', in_review: 'در حال بررسی', resolved: 'پاسخ داده شد' }, c.status);
    var resp = el('textarea', { rows: '3', maxlength: '2000', placeholder: 'پاسخ به متقاضی' });
    resp.value = c.response;
    var save = el('button', { class: 'btn small primary', type: 'button', text: 'ذخیره' });
    save.addEventListener('click', function () {
      save.disabled = true;
      api('/api/admin/support/complaints/' + c.id, { method: 'POST', body: { status: st.value, response: resp.value } })
        .then(load).catch(function (e) { save.disabled = false; msg.textContent = ''; msg.appendChild(el('div', { class: 'error', text: e.message })); });
    });
    var phone = el('span', { text: c.phone }); phone.setAttribute('dir', 'ltr');
    return el('article', { class: 'card stack' }, [
      el('strong', { text: c.tracking + ' — ' + CS[c.status] + (c.applicationId ? ' — پرونده ' + c.applicationId : '') }),
      el('p', {}, [document.createTextNode('متقاضی: '), phone]),
      el('p', { text: c.subject }), el('p', { class: 'muted', text: c.body }),
      new Date(c.createdAt).toLocaleString('fa-IR') ? el('p', { class: 'muted', text: new Date(c.createdAt).toLocaleString('fa-IR') + (c.assignedTo ? ' — مسئول: ' + c.assignedTo : '') }) : el('span'),
      st, resp, save, msg
    ]);
  }

  function requestCard(r) {
    var msg = el('div', { role: 'status' });
    var st = opts(RS, r.status);
    var note = el('input', { type: 'text', maxlength: '500', placeholder: 'یادداشت' });
    note.value = r.staffNote;
    var save = el('button', { class: 'btn small primary', type: 'button', text: 'ذخیره' });
    save.addEventListener('click', function () {
      save.disabled = true;
      api('/api/admin/support/car-requests/' + r.id, { method: 'POST', body: { status: st.value, note: note.value } })
        .then(load).catch(function (e) { save.disabled = false; msg.textContent = ''; msg.appendChild(el('div', { class: 'error', text: e.message })); });
    });
    var phone = el('span', { text: r.phone }); phone.setAttribute('dir', 'ltr');
    return el('article', { class: 'card stack' }, [
      el('strong', { text: r.title + (r.byOperator ? ' (ثبت توسط اپراتور)' : '') }),
      el('p', {}, [document.createTextNode('متقاضی: '), phone]),
      window.Calls && r.phone ? window.Calls.dialButton(r.phone) : el('span'),
      r.details ? el('p', { class: 'muted', text: r.details }) : el('span'),
      el('p', { text: [r.trim ? 'تیپ: ' + r.trim : '', r.color ? 'رنگ: ' + r.color : '', r.year ? 'سال: ' + String(r.year).replace(/[0-9]/g, function (d) { return '۰۱۲۳۴۵۶۷۸۹'[d]; }) : ''].filter(Boolean).join(' — ') || '—' }),
      r.downPayment ? el('p', { text: 'پیش‌پرداخت پیشنهادی: ' + Number(r.downPayment).toLocaleString('fa-IR') + ' تومان' }) : el('span'),
      r.months ? el('p', { text: 'مدت بازپرداخت: ' + String(r.months).replace(/[0-9]/g, function (d) { return '۰۱۲۳۴۵۶۷۸۹'[d]; }) + ' ماه' }) : el('span'),
      st, note, save, msg
    ]);
  }

  function load() {
    var jobs = [];
    var cBox = $('complaints'), rBox = $('requests');
    cBox.textContent = ''; rBox.textContent = '';
    if (can('complaints')) jobs.push(api('/api/admin/support/complaints').then(function (r) {
      Compact.list(cBox, r.complaints, {
        key: function (c) { return 'c' + c.id; },
        row: function (c) { return { title: c.subject || c.tracking, sub: c.tracking + ' · ' + c.phone, badge: CS[c.status], on: c.status === 'open', flag: c.status === 'open' }; },
        detail: complaintCard
      });
    }));
    if (can('catalog_leads')) jobs.push(api('/api/admin/support/car-requests').then(function (r) {
      Compact.list(rBox, r.requests, {
        key: function (x) { return 'r' + x.id; },
        row: function (x) { return { title: x.title, sub: x.phone + (x.byOperator ? ' · اپراتور' : ''), badge: RS[x.status], on: x.status === 'new', flag: x.status === 'new' }; },
        detail: requestCard
      });
    }));
    return Promise.all(jobs).catch(function (e) { cBox.appendChild(el('div', { class: 'error', text: e.message })); });
  }

  api('/api/me').then(function (me) {
    if (me.portal !== 'staff') throw new Error('x');
    perms = me.permissions || [];
    $('app').hidden = false;
    return load();
  }).catch(function () { $('denied').hidden = false; });
})();
