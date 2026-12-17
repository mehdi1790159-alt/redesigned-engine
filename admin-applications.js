'use strict';
(function () {
  var $ = function (id) { return document.getElementById(id); };

  function denied(text) {
    $('app').hidden = true;
    $('denied').hidden = false;
    $('denied-text').textContent = text;
  }

  // نمایش فرم‌های پرشده و امضاشده روی برگهٔ A4 (فقط خواندنی)
  function formsViewer(a) {
    var area = el('div', { class: 'stack' });
    var btn = el('button', { class: 'btn small', type: 'button', text: 'مشاهده فرم‌ها' });
    var loaded = false;
    btn.addEventListener('click', function () {
      area.hidden = !area.hidden;
      if (loaded || area.hidden) return;
      loaded = true;
      area.textContent = '';
      var base = '/api/admin/applications/' + a.id + '/forms';
      api(base)
        .then(function (r) {
          if (!r.forms.length) { area.appendChild(el('p', { class: 'muted', text: 'فرمی برای این پرونده ثبت نشده است.' })); return; }
          r.forms.forEach(function (f) {
            area.appendChild(el('h4', { text: f.title }));
            if (f.hasTemplate) {
              var c = el('canvas', { class: 'form-canvas' });
              area.appendChild(c);
              FormCanvas.render(c, f, r.prefill, base + '/' + f.id + '/template').catch(function (err) {
                area.appendChild(el('div', { class: 'error', text: err.message }));
              });
            } else {
              (f.fields || []).forEach(function (fl) {
                area.appendChild(el('p', { text: fl.label + ': ' + (FormCanvas.valueOf(f, fl, r.prefill) || '—') }));
              });
            }
            if (f.requiresSignature && !f.signature) area.appendChild(el('p', { class: 'muted', text: 'امضا ندارد.' }));
          });
        })
        .catch(function (err) { loaded = false; area.appendChild(el('div', { class: 'error', text: err.message })); });
    });
    area.hidden = true;
    return { button: btn, area: area };
  }

  var EVENT_LABELS = {
    created: 'ثبت درخواست', repeat_request: 'ثبت مجدد شرایط', forms_submitted: 'ارسال فرم‌ها',
    forms_resubmitted: 'ارسال مجدد فرم‌ها', approve: 'تأیید', needs_fix: 'نیازمند اصلاح', reject: 'رد',
    link_resent: 'ارسال مجدد لینک فرم‌ها', followup_sms: 'پیامک پیگیری', call: 'تماس', whatsapp: 'پیام واتساپ', seen: 'دیده شد'
  };
  var TIME_OPTS = { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: 'Asia/Tehran' };
  var templates = [];
  var perms = [];
  function can(k) { return perms.indexOf(k) !== -1; }

  // تاریخچهٔ پرونده با زمان دقیق هر اقدام
  function historyViewer(a) {
    var btn = el('button', { class: 'btn small', type: 'button', text: 'تاریخچه' });
    var area = el('div', { class: 'stack' });
    area.hidden = true;
    btn.addEventListener('click', function () {
      area.hidden = !area.hidden;
      if (area.hidden) return;
      area.textContent = '';
      api('/api/admin/applications/' + a.id + '/events')
        .then(function (r) {
          if (!r.events.length) { area.appendChild(el('p', { class: 'muted', text: 'رویدادی ثبت نشده است.' })); return; }
          r.events.forEach(function (x) {
            var when = new Date(x.createdAt).toLocaleString('fa-IR', TIME_OPTS);
            area.appendChild(el('p', {}, [
              el('strong', { text: (EVENT_LABELS[x.kind] || x.kind) + ' — ' + x.actor }),
              document.createElement('br'),
              el('span', { class: 'muted', text: when + (x.detail ? ' · ' + x.detail : '') })
            ]));
          });
        })
        .catch(function (err) { area.appendChild(el('div', { class: 'error', text: err.message })); });
    });
    return { button: btn, area: area };
  }

  function waNumber(phone) {
    var p = String(phone || '').replace(/\D/g, '');
    return p.charAt(0) === '0' ? '98' + p.slice(1) : p;
  }

  // پیگیری: پیامک آماده، تماس، واتساپ
  function followup(a) {
    var box = el('div', { class: 'stack' });
    var msg = el('div', { role: 'status' });
    var sel = el('select', {}, [el('option', { value: '', text: 'پیامک آماده را انتخاب کنید' })].concat(
      templates.map(function (t) { return el('option', { value: t.key, text: t.text }); })));
    var send = el('button', { class: 'btn small', type: 'button', text: 'ارسال پیامک' });
    send.addEventListener('click', function () {
      if (!sel.value) { msg.textContent = ''; msg.appendChild(el('div', { class: 'error', text: 'یکی از پیامک‌ها را انتخاب کنید.' })); return; }
      send.disabled = true;
      msg.textContent = '';
      api('/api/admin/applications/' + a.id + '/followup-sms', { method: 'POST', body: { template: sel.value } })
        .then(function () { msg.appendChild(el('div', { class: 'ok', text: 'پیامک ارسال شد.' })); })
        .catch(function (err) { msg.appendChild(el('div', { class: 'error', text: err.message })); })
        .then(function () { send.disabled = false; });
    });
    var call = el('a', { class: 'btn small', href: 'tel:' + a.phone, text: 'تماس با گوشی خودم' });
    call.addEventListener('click', function () {
      api('/api/admin/applications/' + a.id + '/followup-log', { method: 'POST', body: { kind: 'call' } }).catch(function () {});
    });
    var wa = el('textarea', { rows: '2', maxlength: '500', placeholder: 'متن پیام واتساپ' });
    var waBtn = el('button', { class: 'btn small', type: 'button', text: 'باز کردن واتساپ' });
    waBtn.addEventListener('click', function () {
      var text = wa.value.trim();
      api('/api/admin/applications/' + a.id + '/followup-log', { method: 'POST', body: { kind: 'whatsapp', text: text } }).catch(function () {});
      window.open('https://wa.me/' + waNumber(a.phone) + (text ? '?text=' + encodeURIComponent(text) : ''), '_blank', 'noopener');
    });
    box.appendChild(el('h4', { text: 'پیگیری' }));
    box.appendChild(el('div', { class: 'row' }, [sel, send]));
    box.appendChild(el('div', { class: 'row' }, [call]));
    if (window.Calls && a.phone) {
      box.appendChild(el('div', { class: 'row' }, [window.Calls.dialButton(a.phone)]));
      var hist = el('div', { class: 'stack' });
      box.appendChild(el('h4', { text: 'تماس‌های این متقاضی' }));
      box.appendChild(hist);
      window.Calls.customerCalls(a.phone, hist);
    }
    box.appendChild(wa);
    box.appendChild(waBtn);
    box.appendChild(msg);
    return box;
  }

  function actions(a) {
    var box = el('div', { class: 'stack' });
    if (a.staffNote) box.appendChild(el('p', { text: 'یادداشت: ' + a.staffNote }));
    var forms = formsViewer(a);
    var hist = historyViewer(a);
    box.appendChild(el('div', { class: 'row' }, [forms.button, hist.button]));
    box.appendChild(forms.area);
    box.appendChild(hist.area);
    if (a.needsAttention) {
      var seen = el('button', { class: 'btn small', type: 'button', text: 'دیدم' });
      seen.addEventListener('click', function () {
        seen.disabled = true;
        api('/api/admin/applications/' + a.id + '/seen', { method: 'POST', body: {} }).then(load).catch(function () { seen.disabled = false; });
      });
      box.appendChild(seen);
    }
    if (can('followup') && a.stage === 'forms' && (a.status === 'awaiting_customer' || a.status === 'needs_fix')) {
      var rs = el('button', { class: 'btn small', type: 'button', text: 'ارسال مجدد لینک فرم‌ها' });
      var rsMsg = el('div', { role: 'status' });
      rs.addEventListener('click', function () {
        rs.disabled = true;
        rsMsg.textContent = '';
        api('/api/admin/applications/' + a.id + '/resend-link', { method: 'POST', body: {} })
          .then(function () { rsMsg.appendChild(el('div', { class: 'ok', text: 'پیامک لینک فرم‌ها ارسال شد.' })); })
          .catch(function (err) { rsMsg.appendChild(el('div', { class: 'error', text: err.message })); })
          .then(function () { rs.disabled = false; });
      });
      box.appendChild(rs);
      box.appendChild(rsMsg);
    }
    // تأیید، اصلاح و رد در هر زمان ممکن است؛ هر اقدام با نام کارمند و زمان دقیق ثبت می‌شود
    var note = el('input', { type: 'text', maxlength: '500', placeholder: 'توضیح برای متقاضی (برای «نیازمند اصلاح» لازم است)' });
    var msg = el('div', { role: 'status' });
    var row = el('div', { class: 'row' });
    [['approve', 'تأیید', 'btn small primary'], ['needs_fix', 'نیازمند اصلاح', 'btn small'], ['reject', 'رد', 'btn small']].forEach(function (x) {
      var b = el('button', { type: 'button', class: x[2], text: x[1] });
      if ((x[0] === 'approve' && (a.status === 'approved' || a.status === 'awaiting_customer' || a.status === 'halted')) ||
          (x[0] === 'reject' && a.status === 'rejected') ||
          (x[0] === 'needs_fix' && a.status === 'needs_fix')) b.disabled = true;
      b.addEventListener('click', function () {
        if (x[0] === 'reject' && !window.confirm('این پرونده رد شود؟')) return;
        row.querySelectorAll('button').forEach(function (k) { k.disabled = true; });
        msg.textContent = '';
        api('/api/admin/applications/' + a.id + '/action', { method: 'POST', body: { action: x[0], note: note.value } })
          .then(function (r) {
            if (r && r.smsSent === false) window.alert('اقدام ثبت شد ولی پیامک به متقاضی ارسال نشد.');
            return load();
          })
          .catch(function (err) {
            msg.appendChild(el('div', { class: 'error', text: err.message }));
            row.querySelectorAll('button').forEach(function (k) { k.disabled = false; });
          });
      });
      row.appendChild(b);
    });
    var reviewPerm = a.stage === 'documents' ? 'documents_review' : 'forms_review';
    if ((a.stage === 'forms' || a.stage === 'documents') && can(reviewPerm)) {
      box.appendChild(note);
      box.appendChild(row);
      box.appendChild(msg);
    }
    box.appendChild(CaseTools.build(a, can, load));
    if (can('followup')) box.appendChild(followup(a));
    if (can('applications_delete')) {
      var del = el('button', { class: 'btn small', type: 'button', text: 'حذف پرونده' });
      del.addEventListener('click', function () {
        if (!window.confirm('این پرونده با همهٔ فرم‌ها و تاریخچه‌اش برای همیشه حذف شود؟ این کار برگشت‌پذیر نیست.')) return;
        del.disabled = true;
        api('/api/admin/applications/' + a.id, { method: 'DELETE', body: {} })
          .then(load)
          .catch(function (err) {
            del.disabled = false;
            msg.appendChild(el('div', { class: 'error', text: err.message }));
          });
      });
      box.appendChild(del);
    }
    return box;
  }

  function fullCard(a) {
    var when = new Date(a.createdAt).toLocaleString('fa-IR');
    var phone = el('span', { text: a.phone });
    phone.setAttribute('dir', 'ltr');
    return el('article', { class: 'card', id: 'app-' + a.id }, [
      el('div', { class: 'plan-head' }, [
        el('h3', { text: a.customerName }),
        el('span', { class: 'badge' + (a.needsAttention ? ' on' : ''), text: (a.needsAttention ? 'جدید · ' : '') + Labels.stageLabel(a.stage) + ': ' + Labels.statusLabel(a.status) })
      ]),
      el('p', {}, [document.createTextNode('شماره: '), phone]),
      el('p', { text: 'خودرو: ' + a.carTitle + ' (' + Labels.format(a.carPrice) + ' تومان)' }),
      el('p', { text: Labels.paymentSummary(a) }),
      Labels.buildStepper(a),
      el('p', { class: 'muted', text: when }),
      actions(a)
    ]);
  }

  var firstOpen = new URLSearchParams(location.search).get('open');
  function render(list) {
    var box = $('applications');
    $('empty').hidden = list.length !== 0;
    Compact.list(box, list, {
      key: function (a) { return a.id; },
      openKey: firstOpen,
      row: function (a) {
        return { title: a.customerName || a.phone, sub: Labels.stageLabel(a.stage) + ' · ' + a.phone + ' · ' + a.carTitle, badge: Labels.statusLabel(a.status), on: a.needsAttention, flag: a.needsAttention };
      },
      detail: fullCard
    });
    firstOpen = null;
  }

  function load() {
    return api('/api/admin/applications')
      .then(function (r) {
        var n = r.applications.filter(function (x) { return x.needsAttention; }).length;
        $('attention').textContent = n ? n + ' پرونده منتظر بررسی یا پیگیری شماست.' : '';
        render(r.applications);
      })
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
      perms = me.permissions || [];
      if (me.portal !== 'staff' || !can('applications_view')) {
        denied('برای دیدن پرونده‌ها دسترسی ندارید.');
        return;
      }
      $('logout').hidden = false;
      $('app').hidden = false;
      return (can('followup') ? api('/api/admin/applications/followup/templates') : Promise.resolve({ templates: [] }))
        .then(function (r) { templates = r.templates; })
        .catch(function () { templates = []; })
        .then(load);
    })
    .catch(function () {
      denied('برای دیدن این صفحه ابتدا وارد بخش کارکنان شوید.');
    });
})();
