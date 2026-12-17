'use strict';
(function () {
  var $ = function (id) { return document.getElementById(id); };
  var roles = [];

  function denied(text) {
    $('app').hidden = true;
    $('denied').hidden = false;
    $('denied-text').textContent = text;
  }

  function say(box, kind, text) {
    box.textContent = '';
    if (text) box.appendChild(el('div', { class: kind, text: text }));
  }

  function roleSelect(current) {
    var sel = el('select', {}, roles.map(function (r) { return el('option', { value: String(r.id), text: r.name }); }));
    if (current) sel.value = String(current);
    return sel;
  }

  function render(list) {
    var box = $('staff');
    box.textContent = '';
    $('empty').hidden = list.length !== 0;
    list.forEach(function (u) {
      var phone = el('span', { text: u.phone });
      phone.setAttribute('dir', 'ltr');
      var kids = [
        el('div', { class: 'plan-head' }, [
          el('h3', { text: u.fullName || '(بدون نام)' }),
          el('span', { class: 'badge' + (u.active ? ' on' : ''), text: u.isAdmin ? 'مدیر' : (u.active ? 'فعال' : 'غیرفعال') })
        ]),
        el('p', {}, [document.createTextNode('شماره: '), phone]),
        el('p', { class: 'muted', text: u.lastLogin ? 'آخرین ورود: ' + new Date(u.lastLogin).toLocaleString('fa-IR') + ' (ورودهای ثبت‌شده: ' + toFa(u.loginCount) + ')' : 'هنوز وارد نشده است.' })
      ];
      var extMsg = el('div', { role: 'status' });
      var extIn = el('input', { type: 'text', inputmode: 'numeric', dir: 'ltr', maxlength: '6', placeholder: 'مثلاً ۲۰۱', value: u.extension || '', 'aria-label': 'شمارهٔ داخلی' });
      var extSave = el('button', { class: 'btn small', type: 'button', text: 'ذخیرهٔ شمارهٔ داخلی' });
      extSave.addEventListener('click', function () {
        extSave.disabled = true;
        api('/api/admin/staff/' + u.id + '/extension', { method: 'PUT', body: { extension: extIn.value } })
          .then(function () { say(extMsg, 'ok', 'شمارهٔ داخلی ذخیره شد.'); })
          .catch(function (err) { say(extMsg, 'error', err.message); })
          .then(function () { extSave.disabled = false; });
      });
      kids.push(el('div', { class: 'row' }, [el('span', { class: 'muted', text: 'شمارهٔ داخلی تلفن:' }), extIn, extSave]));
      kids.push(extMsg);
      if (!u.isAdmin) {
        var msg = el('div', { role: 'status' });
        var sel = roleSelect(u.roleId);
        if (!u.roleId) sel.insertBefore(el('option', { value: '', text: 'بدون نقش' }), sel.firstChild), sel.value = '';
        var saveRole = el('button', { class: 'btn small', type: 'button', text: 'ذخیرهٔ نقش' });
        saveRole.addEventListener('click', function () {
          if (!sel.value) { say(msg, 'error', 'نقش را انتخاب کنید.'); return; }
          saveRole.disabled = true;
          api('/api/admin/staff/' + u.id, { method: 'PUT', body: { roleId: Number(sel.value) } })
            .then(function () { say(msg, 'ok', 'نقش ذخیره شد.'); })
            .catch(function (err) { say(msg, 'error', err.message); })
            .then(function () { saveRole.disabled = false; });
        });
        var toggle = el('button', { class: 'btn small', type: 'button', text: u.active ? 'غیرفعال کردن' : 'فعال کردن' });
        toggle.addEventListener('click', function () {
          toggle.disabled = true;
          api('/api/admin/staff/' + u.id, { method: 'PUT', body: { active: !u.active } })
            .then(load)
            .catch(function (err) { toggle.disabled = false; say(msg, 'error', err.message); });
        });
        kids.push(el('div', { class: 'row' }, [sel, saveRole, toggle]));
        kids.push(msg);
      }
      box.appendChild(el('article', { class: 'card stack' }, kids));
    });
  }

  function load() {
    return Promise.all([api('/api/admin/roles'), api('/api/admin/staff')])
      .then(function (r) {
        roles = r[0].roles;
        var sel = $('s-role');
        sel.textContent = '';
        roles.forEach(function (x) { sel.appendChild(el('option', { value: String(x.id), text: x.name })); });
        if (!roles.length) say($('form-msg'), 'error', 'اول از صفحهٔ «نقش‌ها» یک نقش بسازید.');
        render(r[1].staff);
      })
      .catch(function (err) { say($('list-error'), 'error', err.message); })
      .then(function () { $('loading').hidden = true; });
  }

  $('staff-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var btn = $('save');
    btn.disabled = true;
    say($('form-msg'), '', '');
    api('/api/admin/staff', { method: 'POST', body: { fullName: $('s-name').value, phone: $('s-phone').value, roleId: Number($('s-role').value) } })
      .then(function () { $('s-name').value = ''; $('s-phone').value = ''; say($('form-msg'), 'ok', 'کارمند اضافه شد.'); return load(); })
      .catch(function (err) { say($('form-msg'), 'error', err.message); })
      .then(function () { btn.disabled = false; });
  });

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
