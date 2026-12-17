'use strict';
(function () {
  var $ = function (id) { return document.getElementById(id); };
  var CS = { open: 'ثبت شد', in_review: 'در حال بررسی', resolved: 'پاسخ داده شد' };
  var RS = { new: 'ثبت شد', contacted: 'تماس گرفته شد', closed: 'بسته شد' };
  function say(box, kind, text) { box.textContent = ''; if (text) box.appendChild(el('div', { class: kind, text: text })); }

  function loadLists() {
    api('/api/my/car-requests').then(function (r) {
      var box = $('r-list'); box.textContent = '';
      r.requests.forEach(function (x) {
        box.appendChild(el('p', { text: x.title + (x.color ? ' — ' + x.color : '') + ' — ' + RS[x.status] + (x.staffNote ? ' — ' + x.staffNote : '') }));
      });
    });
    api('/api/my/complaints').then(function (r) {
      var box = $('c-list'); box.textContent = '';
      r.complaints.forEach(function (x) {
        box.appendChild(el('article', { class: 'card stack' }, [
          el('strong', { text: 'کد پیگیری ' + toFa(x.tracking) + ' — ' + CS[x.status] }),
          el('p', { text: x.subject }),
          x.response ? el('p', { class: 'ok', text: 'پاسخ: ' + x.response }) : el('span')
        ]));
      });
    });
  }

  $('c-form').addEventListener('submit', function (e) {
    e.preventDefault();
    api('/api/my/complaints', { method: 'POST', body: { subject: $('c-subject').value, body: $('c-body').value, applicationId: $('c-app').value } })
      .then(function (r) { say($('c-msg'), 'ok', 'شکایت ثبت شد. کد پیگیری: ' + toFa(r.tracking)); $('c-form').reset(); loadLists(); })
      .catch(function (err) { say($('c-msg'), 'error', err.message); });
  });

  var qt = new URLSearchParams(location.search).get('title');
  window.RequestForm.mount($('req-mount'), { prefillName: qt ? qt.slice(0, 100) : '', nextUrl: '/support.html', onDone: loadLists });
  var lg = document.querySelector('#denied a');
  if (lg) lg.href = '/login.html?next=' + encodeURIComponent('/support.html' + location.search);

  api('/api/me').then(function (me) {
    if (me.portal !== 'customer') throw new Error('x');
    $('app').hidden = false;
    return api('/api/my/applications').then(function (r) {
      r.applications.forEach(function (a) { $('c-app').appendChild(el('option', { value: String(a.id), text: a.carTitle + ' (' + Labels.stageLabel(a.stage) + ')' })); });
      loadLists();
    });
  }).catch(function () { $('app').hidden = true; $('denied').hidden = false; });
})();
