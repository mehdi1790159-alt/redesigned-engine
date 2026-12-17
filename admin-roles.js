'use strict';
(function () {
  var $ = function (id) { return document.getElementById(id); };
  var perms = [];
  var editingId = null;

  function denied(text) {
    $('app').hidden = true;
    $('denied').hidden = false;
    $('denied-text').textContent = text;
  }

  function say(box, kind, text) {
    box.textContent = '';
    if (text) box.appendChild(el('div', { class: kind, text: text }));
  }

  function buildChecks(selected) {
    var box = $('perm-list');
    box.textContent = '';
    perms.forEach(function (p) {
      var cb = el('input', { type: 'checkbox', value: p.key });
      cb.checked = selected.indexOf(p.key) !== -1;
      box.appendChild(el('label', { class: 'check' }, [cb, el('span', { text: p.label })]));
    });
  }

  function chosen() {
    var out = [];
    $('perm-list').querySelectorAll('input').forEach(function (c) { if (c.checked) out.push(c.value); });
    return out;
  }

  function resetForm() {
    editingId = null;
    $('form-title').textContent = 'ساخت نقش تازه';
    $('role-name').value = '';
    $('cancel').hidden = true;
    buildChecks([]);
  }

  function label(key) {
    for (var i = 0; i < perms.length; i++) if (perms[i].key === key) return perms[i].label;
    return key;
  }

  function render(list) {
    var box = $('roles');
    box.textContent = '';
    $('empty').hidden = list.length !== 0;
    list.forEach(function (r) {
      var msg = el('div', { role: 'status' });
      var edit = el('button', { class: 'btn small', type: 'button', text: 'ویرایش' });
      var del = el('button', { class: 'btn small', type: 'button', text: 'حذف' });
      edit.addEventListener('click', function () {
        editingId = r.id;
        $('form-title').textContent = 'ویرایش نقش';
        $('role-name').value = r.name;
        $('cancel').hidden = false;
        buildChecks(r.permissions);
        window.scrollTo(0, 0);
      });
      del.addEventListener('click', function () {
        if (!window.confirm('این نقش حذف شود؟')) return;
        del.disabled = true;
        api('/api/admin/roles/' + r.id, { method: 'DELETE', body: {} })
          .then(load)
          .catch(function (err) { del.disabled = false; say(msg, 'error', err.message); });
      });
      box.appendChild(el('article', { class: 'card stack' }, [
        el('div', { class: 'plan-head' }, [
          el('h3', { text: r.name }),
          el('span', { class: 'badge', text: r.staffCount + ' کارمند' })
        ]),
        el('p', { text: r.permissions.length ? r.permissions.map(label).join('، ') : 'بدون دسترسی' }),
        el('div', { class: 'row' }, [edit, del]),
        msg
      ]));
    });
  }

  function load() {
    return api('/api/admin/roles')
      .then(function (r) {
        perms = r.permissions;
        if (!$('perm-list').children.length) buildChecks([]);
        render(r.roles);
      })
      .catch(function (err) { say($('list-error'), 'error', err.message); })
      .then(function () { $('loading').hidden = true; });
  }

  $('role-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var btn = $('save');
    btn.disabled = true;
    say($('form-msg'), '', '');
    var body = { name: $('role-name').value, permissions: chosen() };
    var req = editingId
      ? api('/api/admin/roles/' + editingId, { method: 'PUT', body: body })
      : api('/api/admin/roles', { method: 'POST', body: body });
    req.then(function () { resetForm(); say($('form-msg'), 'ok', 'نقش ذخیره شد.'); return load(); })
      .catch(function (err) { say($('form-msg'), 'error', err.message); })
      .then(function () { btn.disabled = false; });
  });

  $('cancel').addEventListener('click', resetForm);

  $('logout').addEventListener('click', function () {
    api('/api/auth/logout', { method: 'POST', body: {} }).then(function () { location.href = '/login.html?portal=staff'; });
  });

  api('/api/me')
    .then(function (me) {
      if (me.portal !== 'staff' || me.role !== 'admin') { denied('این بخش فقط برای مدیر است.'); return; }
      $('logout').hidden = false;
      $('app').hidden = false;
      return load();
    })
    .catch(function () { denied('برای دیدن این صفحه ابتدا وارد بخش کارکنان شوید.'); });
})();
