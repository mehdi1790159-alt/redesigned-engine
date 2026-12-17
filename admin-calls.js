'use strict';
// ابزار تماس برای پنل کارکنان: نوار تماس ورودی، دکمهٔ تماس با یک کلیک و تاریخچهٔ تماس‌ها (نیازمند api.js)
window.Calls = (function () {
  var STATUS = { ringing: 'در حال زنگ خوردن', answered: 'در حال مکالمه', ended: 'پاسخ داده شد', missed: 'از دست رفته', unanswered: 'بی‌پاسخ ماند' };
  var fa = function (n) { return String(n).replace(/[0-9]/g, function (d) { return '۰۱۲۳۴۵۶۷۸۹'[d]; }); };
  var dur = function (s) { s = Number(s) || 0; return fa(Math.floor(s / 60)) + ':' + fa(('0' + (s % 60)).slice(-2)); };

  function dialButton(phone, label) {
    var msg = el('span', { class: 'muted', role: 'status' });
    var b = el('button', { type: 'button', class: 'btn small primary', text: label || 'تماس از طریق مرکز تلفن' });
    b.addEventListener('click', function () {
      b.disabled = true; msg.textContent = '';
      api('/api/admin/calls/dial', { method: 'POST', body: { phone: phone } })
        .then(function () { msg.textContent = 'تلفن شما زنگ می‌خورد؛ گوشی را بردارید تا به متقاضی وصل شوید.'; })
        .catch(function (e) { msg.textContent = e.message; })
        .then(function () { setTimeout(function () { b.disabled = false; }, 4000); });
    });
    return el('span', { class: 'dial' }, [b, el('span', { text: ' ' }), msg]);
  }

  function callLine(c) {
    var who = c.customerName ? c.customerName + ' ' : '';
    var ph = el('span', { text: c.phone || 'ناشناس' }); ph.setAttribute('dir', 'ltr');
    var kids = [
      el('strong', { text: (c.direction === 'inbound' ? 'ورودی' : 'خروجی') + ' · ' + STATUS[c.status] }),
      document.createTextNode(' — ' + who), ph,
      el('span', { class: 'muted', text: ' — ' + new Date(c.startedAt).toLocaleString('fa-IR') + (c.duration ? ' — مدت ' + dur(c.duration) : '') + (c.ext ? ' — داخلی ' + fa(c.ext) : '') })
    ];
    var box = el('div', { class: 'call-line' }, kids);
    if (c.hasRecording) {
      var play = el('button', { type: 'button', class: 'btn small', text: 'شنیدن مکالمه' });
      play.addEventListener('click', function () {
        var a = el('audio', { controls: 'controls', preload: 'auto', src: '/api/admin/calls/' + c.id + '/recording' });
        play.replaceWith(a);
        a.play().catch(function () {});
      });
      box.appendChild(play);
    }
    return box;
  }

  // آخرین تماس‌های یک متقاضی داخل کادر
  function customerCalls(phone, box) {
    api('/api/admin/calls?phone=' + encodeURIComponent(phone)).then(function (r) {
      box.textContent = '';
      if (!r.calls.length) { box.appendChild(el('p', { class: 'muted', text: 'تماسی از این شماره ثبت نشده است.' })); return; }
      r.calls.slice(0, 5).forEach(function (c) { box.appendChild(callLine(c)); });
    }).catch(function () {});
  }

  // نوار تماس ورودی: هر ۵ ثانیه بررسی می‌شود
  var banner = null, timer = null;
  function paint(calls) {
    if (!calls.length) { if (banner) banner.hidden = true; return; }
    if (!banner) { banner = el('div', { class: 'call-banner', role: 'alert' }); document.body.appendChild(banner); }
    banner.hidden = false; banner.textContent = '';
    calls.forEach(function (c) {
      var ph = el('span', { text: c.phone || 'شمارهٔ ناشناس' }); ph.setAttribute('dir', 'ltr');
      var row = el('div', { class: 'call-row' }, [
        el('strong', { text: (c.status === 'answered' ? 'در حال مکالمه: ' : 'تماس ورودی: ') + (c.customerName ? c.customerName + ' ' : '') }), ph
      ]);
      if (c.applicationId) row.appendChild(el('a', { class: 'btn small primary', href: '/admin/applications.html?open=' + c.applicationId, text: 'باز کردن پرونده' }));
      banner.appendChild(row);
    });
  }
  function poll() {
    if (document.hidden) return;
    api('/api/admin/calls/live').then(function (r) { paint(r.calls || []); }).catch(function (e) {
      if (e.status === 401 || e.status === 403) { clearInterval(timer); timer = null; }
    });
  }
  function start() { poll(); timer = setInterval(poll, 5000); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();

  return { dialButton: dialButton, callLine: callLine, customerCalls: customerCalls, STATUS: STATUS };
})();
