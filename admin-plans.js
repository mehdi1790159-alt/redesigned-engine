'use strict';
(function () {
  var $ = function (id) { return document.getElementById(id); };
  var plans = [];
  var editingId = null;

  function showError(container, text) {
    container.textContent = '';
    if (!text) return;
    container.appendChild(el('div', { class: 'error', text: text }));
  }

  function denied(text) {
    $('app').hidden = true;
    $('denied').hidden = false;
    $('denied-text').textContent = text;
  }

  function summary(p) {
    return 'حداقل پیش‌پرداخت ' + toFa(p.minDownPercent) + '٪ · حداکثر ' + toFa(p.maxMonths) +
      ' ماه · هر ' + toFa(p.intervalMonths) + ' ماه یک قسط · سود ماهانه ' + toFa(p.monthlyRate) + '٪';
  }

  function planDetail(p) {
    var head = el('div', { class: 'plan-head' }, [
      el('h3', { text: p.name }),
      el('span', { class: 'badge' + (p.active ? ' on' : ''), text: p.active ? 'فعال' : 'غیرفعال' })
    ]);
    var editBtn = el('button', { class: 'btn small', type: 'button', text: 'ویرایش' });
    editBtn.addEventListener('click', function () { Compact.close(); startEdit(p); });
    var toggleBtn = el('button', { class: 'btn small', type: 'button', text: p.active ? 'غیرفعال‌کردن' : 'فعال‌کردن' });
    toggleBtn.addEventListener('click', function () { toggle(p, toggleBtn); });
    return el('article', { class: 'card' }, [
      head,
      el('p', { class: 'muted', text: p.description }),
      el('p', { text: summary(p) }),
      el('div', { class: 'row' }, [editBtn, toggleBtn, el('a', { class: 'btn small', href: '/admin/requirements.html?plan=' + p.id, text: 'فرم‌ها و مدارک' })])
    ]);
  }

  function render() {
    $('empty').hidden = plans.length !== 0;
    Compact.list($('plans'), plans, {
      key: function (p) { return p.id; },
      row: function (p) {
        return { title: p.name, sub: 'پیش‌پرداخت ' + toFa(p.minDownPercent) + '٪ · تا ' + toFa(p.maxMonths) + ' ماه · سود ' + toFa(p.monthlyRate) + '٪', badge: p.active ? 'فعال' : 'غیرفعال', on: p.active };
      },
      detail: planDetail
    });
  }

  function load() {
    $('loading').hidden = false;
    showError($('list-error'), '');
    return api('/api/admin/plans')
      .then(function (r) { plans = r.plans; render(); })
      .catch(function (err) { showError($('list-error'), err.message); })
      .then(function () { $('loading').hidden = true; });
  }

  function resetForm() {
    editingId = null;
    $('plan-form').reset();
    $('f-active').checked = true;
    $('form-title').textContent = 'طرح جدید';
    $('save').textContent = 'ساخت طرح';
    $('cancel').hidden = true;
    showError($('form-error'), '');
  }

  function startEdit(p) {
    editingId = p.id;
    $('f-name').value = p.name;
    $('f-desc').value = p.description;
    $('f-down').value = toFa(p.minDownPercent);
    $('f-months').value = toFa(p.maxMonths);
    $('f-interval').value = toFa(p.intervalMonths);
    $('f-rate').value = toFa(p.monthlyRate);
    $('f-order').value = toFa(p.displayOrder);
    $('f-active').checked = p.active;
    $('form-title').textContent = 'ویرایش طرح';
    $('save').textContent = 'ذخیره تغییرات';
    $('cancel').hidden = false;
    showError($('form-error'), '');
    $('f-name').focus();
  }

  function toggle(p, btn) {
    btn.disabled = true;
    api('/api/admin/plans/' + p.id + '/active', { method: 'PATCH', body: { active: !p.active } })
      .then(function () { return load(); })
      .catch(function (err) { showError($('list-error'), err.message); btn.disabled = false; });
  }

  $('plan-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var saveBtn = $('save');
    saveBtn.disabled = true;
    showError($('form-error'), '');
    var body = {
      name: $('f-name').value,
      description: $('f-desc').value,
      minDownPercent: $('f-down').value,
      maxMonths: $('f-months').value,
      intervalMonths: $('f-interval').value,
      monthlyRate: $('f-rate').value,
      displayOrder: $('f-order').value,
      active: $('f-active').checked
    };
    var req = editingId
      ? api('/api/admin/plans/' + editingId, { method: 'PUT', body: body })
      : api('/api/admin/plans', { method: 'POST', body: body });
    req
      .then(function () { resetForm(); return load(); })
      .catch(function (err) { showError($('form-error'), err.message); })
      .then(function () { saveBtn.disabled = false; });
  });

  $('cancel').addEventListener('click', resetForm);

  $('logout').addEventListener('click', function () {
    api('/api/auth/logout', { method: 'POST', body: {} }).then(function () {
      location.href = '/login.html?portal=staff';
    });
  });

  api('/api/me')
    .then(function (me) {
      if (me.portal !== 'staff' || (me.permissions || []).indexOf('cars_plans') === -1) {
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
