'use strict';
(function () {
  var $ = function (id) { return document.getElementById(id); };
  var cars = [];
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

  function summary(c) {
    var parts = [c.condition === 'new' ? 'صفر' : 'کارکرده', Calc.format(c.price) + ' تومان'];
    if (c.modelYear) parts.push('سال ' + toFa(c.modelYear));
    if (c.condition === 'used' && c.mileageKm !== null && c.mileageKm !== undefined) {
      parts.push('کارکرد ' + Calc.format(c.mileageKm) + ' کیلومتر');
    }
    return parts.join(' · ');
  }

  function syncSale() {
    $('poa-wrap').hidden = $('f-sale').value !== 'poa';
  }

  function syncMileage() {
    $('mileage-wrap').hidden = $('f-condition').value !== 'used';
  }

  function carDetail(c) {
    var head = el('div', { class: 'plan-head' }, [
      el('h3', { text: c.title }),
      el('span', { class: 'badge' + (c.active && !c.hidden ? ' on' : ''), text: !c.active ? 'غیرفعال' : (c.hidden ? 'مخفی (اعتبار تمام شده)' : 'فعال') })
    ]);
    var editBtn = el('button', { class: 'btn small', type: 'button', text: 'ویرایش' });
    editBtn.addEventListener('click', function () { Compact.close(); startEdit(c); });
    var toggleBtn = el('button', { class: 'btn small', type: 'button', text: c.active ? 'غیرفعال‌کردن' : 'فعال‌کردن' });
    toggleBtn.addEventListener('click', function () { toggle(c, toggleBtn); });
    return el('article', { class: 'card' }, [
      head,
      el('p', { text: summary(c) + (c.stockCode ? ' · کد ' + c.stockCode : '') + (c.ivrCode ? ' · کد تلفنی ' + c.ivrCode : '') + (c.saleModel === 'poa' ? ' · وکالتی' : '') }),
      el('div', { class: 'row' }, [editBtn, toggleBtn, histBtn(c)]),
      Gallery.build(c)
    ]);
  }

  function render() {
    $('empty').hidden = cars.length !== 0;
    Compact.list($('cars'), cars, {
      key: function (c) { return c.id; },
      row: function (c) {
        return { title: c.title, sub: summary(c) + (c.ivrCode ? ' · کد ' + c.ivrCode : ''), badge: !c.active ? 'غیرفعال' : (c.hidden ? 'مخفی' : 'فعال'), on: c.active && !c.hidden };
      },
      detail: carDetail
    });
  }

  function histBtn(c) {
    var b = el('button', { class: 'btn small', type: 'button', text: 'تاریخچهٔ قیمت' });
    b.addEventListener('click', function () {
      b.disabled = true;
      api('/api/admin/cars/' + c.id + '/history').then(function (r) {
        window.alert(r.history.length ? r.history.map(function (h) {
          return new Date(h.changedAt).toLocaleString('fa-IR') + ': ' + (h.oldPrice === null ? 'ثبت اولیه ' : Calc.format(h.oldPrice) + ' ← ') + Calc.format(h.newPrice);
        }).join('\n') : 'تاریخچه‌ای نیست.');
      }).catch(function (e) { window.alert(e.message); }).then(function () { b.disabled = false; });
    });
    return b;
  }

  function load() {
    $('loading').hidden = false;
    showError($('list-error'), '');
    return api('/api/admin/cars')
      .then(function (r) { cars = r.cars; render(); })
      .catch(function (err) { showError($('list-error'), err.message); })
      .then(function () { $('loading').hidden = true; });
  }

  function resetForm() {
    editingId = null;
    $('car-form').reset();
    $('f-active').checked = true;
    $('form-title').textContent = 'خودروی جدید';
    $('save').textContent = 'ثبت خودرو';
    $('cancel').hidden = true;
    showError($('form-error'), '');
    syncMileage();
    syncSale();
  }

  function startEdit(c) {
    editingId = c.id;
    $('f-title').value = c.title;
    $('f-condition').value = c.condition;
    $('f-price').value = toFa(c.price);
    $('f-year').value = c.modelYear ? toFa(c.modelYear) : '';
    $('f-mileage').value = c.mileageKm !== null && c.mileageKm !== undefined ? toFa(c.mileageKm) : '';
    $('f-desc').value = c.description;
    $('f-image').value = c.imageUrl;
    $('f-order').value = toFa(c.displayOrder);
    $('f-trim').value = c.trim || '';
    $('f-stock').value = c.stockCode || '';
    $('f-sale').value = c.saleModel || 'direct';
    $('f-poa').value = c.poaExpiresAt || '';
    $('f-offer').value = c.offerValidUntil || '';
    $('f-active').checked = c.active;
    $('form-title').textContent = 'ویرایش خودرو';
    $('save').textContent = 'ذخیره تغییرات';
    $('cancel').hidden = false;
    showError($('form-error'), '');
    syncMileage();
    syncSale();
    $('f-title').focus();
  }

  function toggle(c, btn) {
    btn.disabled = true;
    api('/api/admin/cars/' + c.id + '/active', { method: 'PATCH', body: { active: !c.active } })
      .then(function () { return load(); })
      .catch(function (err) { showError($('list-error'), err.message); btn.disabled = false; });
  }

  $('f-condition').addEventListener('change', syncMileage);

  $('f-sale').addEventListener('change', syncSale);
  $('car-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var saveBtn = $('save');
    saveBtn.disabled = true;
    showError($('form-error'), '');
    var body = {
      title: $('f-title').value,
      condition: $('f-condition').value,
      price: $('f-price').value,
      modelYear: $('f-year').value,
      mileageKm: $('f-mileage').value,
      description: $('f-desc').value,
      imageUrl: $('f-image').value,
      displayOrder: $('f-order').value,
      trim: $('f-trim').value,
      stockCode: $('f-stock').value,
      saleModel: $('f-sale').value,
      poaExpiresAt: $('f-poa').value,
      offerValidUntil: $('f-offer').value,
      active: $('f-active').checked
    };
    var req = editingId
      ? api('/api/admin/cars/' + editingId, { method: 'PUT', body: body })
      : api('/api/admin/cars', { method: 'POST', body: body });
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
      syncMileage();
      syncSale();
      return load();
    })
    .catch(function () {
      denied('برای دیدن این صفحه ابتدا وارد بخش کارکنان شوید.');
    });
})();
