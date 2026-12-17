'use strict';
(function () {
  var $ = function (id) { return document.getElementById(id); };
  function say(box, kind, text) { box.textContent = ''; if (text) box.appendChild(el('div', { class: kind, text: text })); }

  function entryCard(e) {
    var msg = el('div', { role: 'status' });
    var q = el('input', { type: 'text', maxlength: '200' }); q.value = e.question;
    var k = el('input', { type: 'text', maxlength: '400' }); k.value = e.keywords;
    var a = el('textarea', { rows: '4', maxlength: '1500' }); a.value = e.answer;
    var on = el('input', { type: 'checkbox' }); on.checked = e.active;
    var save = el('button', { class: 'btn small primary', type: 'button', text: 'ذخیره' });
    var del = el('button', { class: 'btn small', type: 'button', text: 'حذف' });
    save.addEventListener('click', function () {
      save.disabled = true;
      api('/api/admin/chat/kb/' + e.id, { method: 'PUT', body: { question: q.value, keywords: k.value, answer: a.value, active: on.checked } })
        .then(function () { say(msg, 'ok', 'ذخیره شد.'); })
        .catch(function (err) { say(msg, 'error', err.message); })
        .then(function () { save.disabled = false; });
    });
    del.addEventListener('click', function () {
      if (!window.confirm('این پرسش حذف شود؟')) return;
      api('/api/admin/chat/kb/' + e.id, { method: 'DELETE', body: {} }).then(load).catch(function (err) { say(msg, 'error', err.message); });
    });
    return el('article', { class: 'card stack' }, [
      el('label', { text: 'پرسش' }, [q]), el('label', { text: 'کلیدواژه‌ها' }, [k]), el('label', { text: 'پاسخ' }, [a]),
      el('label', { class: 'check' }, [on, el('span', { text: ' فعال' })]),
      el('div', { class: 'row' }, [save, del]), msg
    ]);
  }

  function load() {
    api('/api/admin/chat/kb').then(function (r) {
      $('kb').textContent = '';
      r.entries.forEach(function (e) { $('kb').appendChild(entryCard(e)); });
    }).catch(function (e) { $('kb').appendChild(el('div', { class: 'error', text: e.message })); });
    api('/api/admin/chat/unanswered').then(function (r) {
      $('un').textContent = '';
      if (!r.items.length) $('un').appendChild(el('p', { class: 'muted', text: 'سؤال بی‌پاسخی نیست.' }));
      r.items.forEach(function (x) {
        var use = el('button', { class: 'btn small', type: 'button', text: 'ساخت پاسخ' });
        use.addEventListener('click', function () { $('n-q').value = x.text; $('n-q').focus(); window.scrollTo(0, 0); });
        var rm = el('button', { class: 'btn small', type: 'button', text: 'حذف' });
        rm.addEventListener('click', function () { api('/api/admin/chat/unanswered/' + x.id, { method: 'DELETE', body: {} }).then(load); });
        $('un').appendChild(el('div', { class: 'row' }, [el('span', { text: x.text }), use, rm]));
      });
    });
  }

  $('n-add').addEventListener('click', function () {
    api('/api/admin/chat/kb', { method: 'POST', body: { question: $('n-q').value, keywords: $('n-k').value, answer: $('n-a').value } })
      .then(function () { $('n-q').value = ''; $('n-k').value = ''; $('n-a').value = ''; say($('n-msg'), 'ok', 'افزوده شد.'); load(); })
      .catch(function (e) { say($('n-msg'), 'error', e.message); });
  });

  api('/api/me').then(function (me) {
    if (me.portal !== 'staff' || me.role !== 'admin') throw new Error('x');
    $('app').hidden = false;
    load();
  }).catch(function () { $('denied').hidden = false; });
})();
