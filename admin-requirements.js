'use strict';
(function () {
  var $ = function (id) { return document.getElementById(id); };
  var TYPES = [
    ['text', 'متن کوتاه'], ['textarea', 'متن بلند'], ['number', 'عدد'], ['date', 'تاریخ'],
    ['national_id', 'کد ملی'], ['phone', 'شماره موبایل'], ['select', 'انتخابی (چند گزینه)']
  ];
  var ACCEPT = { both: 'عکس یا PDF', image: 'فقط عکس', pdf: 'فقط PDF' };
  var planId = null;
  var forms = [];
  var slots = [];
  var rows = []; // ردیف‌های فیلد در ویرایشگر فرم
  var sigBox = null;
  var curForm = null;
  var PREFILL = [
    ['', 'متقاضی خودش می‌نویسد'], ['customer_name', 'نام متقاضی'], ['phone', 'موبایل متقاضی'],
    ['car_title', 'نام خودرو'], ['car_price', 'قیمت خودرو'], ['down', 'مبلغ پیش‌پرداخت'],
    ['amount_financed', 'مبلغ تسهیلات'], ['months', 'تعداد ماه بازپرداخت'],
    ['interval_months', 'فاصله اقساط (ماه)'], ['installment', 'مبلغ هر قسط']
  ];
  var editingForm = null;
  var editingSlot = null;

  var m = /^[0-9]{1,9}$/.exec(new URLSearchParams(location.search).get('plan') || '');
  planId = m ? Number(m[0]) : null;

  function say(box, kind, text) {
    box.textContent = '';
    if (text) box.appendChild(el('div', { class: kind, text: text }));
  }
  function denied(text) {
    $('app').hidden = true;
    $('denied').hidden = false;
    $('denied-text').textContent = text;
  }
  function num(v) {
    var s = String(v).replace(/[۰-۹]/g, function (d) { return '۰۱۲۳۴۵۶۷۸۹'.indexOf(d); })
      .replace(/[٠-٩]/g, function (d) { return '٠١٢٣٤٥٦٧٨٩'.indexOf(d); }).trim();
    return s === '' ? 0 : Number(s);
  }
  function typeLabel(t) {
    for (var i = 0; i < TYPES.length; i++) if (TYPES[i][0] === t) return TYPES[i][1];
    return t;
  }

  // ---------- فهرست‌ها ----------
  function renderForms() {
    var box = $('forms');
    box.textContent = '';
    $('forms-empty').hidden = forms.length !== 0;
    forms.forEach(function (f) {
      var edit = el('button', { class: 'btn small', type: 'button', text: 'ویرایش' });
      edit.addEventListener('click', function () { startForm(f); });
      var del = el('button', { class: 'btn small', type: 'button', text: 'حذف' });
      del.addEventListener('click', function () { removeItem('/forms/' + f.id, 'این فرم حذف شود؟'); });
      var list = el('ul', { class: 'plain' }, f.fields.map(function (x) {
        return el('li', { text: x.label + ' (' + typeLabel(x.type) + (x.required ? '، الزامی' : '') + ')' });
      }));
      box.appendChild(el('article', { class: 'card stack' }, [
        el('div', { class: 'plan-head' }, [
          el('h3', { text: f.title }),
          el('span', { class: 'badge', text: f.requiresSignature ? 'با امضا' : 'بدون امضا' })
        ]),
        f.description ? el('p', { class: 'muted', text: f.description }) : el('span'),
        list,
        el('div', { class: 'row' }, [edit, del])
      ]));
    });
  }
  function renderSlots() {
    var box = $('slots');
    box.textContent = '';
    $('slots-empty').hidden = slots.length !== 0;
    slots.forEach(function (s) {
      var edit = el('button', { class: 'btn small', type: 'button', text: 'ویرایش' });
      edit.addEventListener('click', function () { startSlot(s); });
      var del = el('button', { class: 'btn small', type: 'button', text: 'حذف' });
      del.addEventListener('click', function () { removeItem('/slots/' + s.id, 'این جایگاه مدرک حذف شود؟'); });
      box.appendChild(el('article', { class: 'card stack' }, [
        el('div', { class: 'plan-head' }, [
          el('h3', { text: s.title }),
          el('span', { class: 'badge', text: s.required ? 'الزامی' : 'اختیاری' })
        ]),
        s.description ? el('p', { class: 'muted', text: s.description }) : el('span'),
        el('p', { text: ACCEPT[s.accept] + ' · حداکثر ' + toFa(s.maxFiles) + ' فایل' }),
        el('div', { class: 'row' }, [edit, del])
      ]));
    });
  }

  function load() {
    return api('/api/admin/plan-requirements/plan/' + planId)
      .then(function (r) {
        $('page-title').textContent = 'فرم‌ها و مدارک طرح «' + r.plan.name + '»';
        forms = r.forms;
        slots = r.slots;
        renderForms();
        renderSlots();
      })
      .catch(function (err) { say($('load-error'), 'error', err.message); })
      .then(function () { $('loading').hidden = true; });
  }

  function removeItem(path, question) {
    if (!window.confirm(question)) return;
    api('/api/admin/plan-requirements' + path, { method: 'DELETE', body: {} })
      .then(load)
      .catch(function (err) { say($('load-error'), 'error', err.message); });
  }

  // ---------- ویرایشگر فرم ----------
  function addRow(data) {
    rows.push({
      key: data.key || '', label: data.label || '', type: data.type || 'text',
      required: data.required === true, options: (data.options || []).join('، '),
      prefill: data.prefill || '', place: data.place || null
    });
    renderRows();
  }

  function renderRows() {
    var box = $('fields');
    box.textContent = '';
    refreshTargets();
    rows.forEach(function (r, i) {
      var label = el('input', { type: 'text', maxlength: '100', placeholder: 'عنوان فیلد (مثلاً نام پدر)' });
      label.value = r.label;
      label.addEventListener('input', function () { r.label = label.value; });
      var type = el('select', {}, TYPES.map(function (t) { return el('option', { value: t[0], text: t[1] }); }));
      type.value = r.type;
      var opts = el('input', { type: 'text', placeholder: 'گزینه‌ها را با «،» جدا کنید' });
      opts.value = r.options;
      opts.hidden = r.type !== 'select';
      opts.addEventListener('input', function () { r.options = opts.value; });
      type.addEventListener('change', function () { r.type = type.value; opts.hidden = r.type !== 'select'; });
      var pre = el('select', {}, PREFILL.map(function (t) { return el('option', { value: t[0], text: t[1] }); }));
      pre.value = r.prefill;
      pre.addEventListener('change', function () { r.prefill = pre.value; });
      var req = el('input', { type: 'checkbox' });
      req.checked = r.required;
      req.addEventListener('change', function () { r.required = req.checked; });
      var up = el('button', { class: 'btn small', type: 'button', text: 'بالا' });
      up.addEventListener('click', function () { move(i, -1); });
      var down = el('button', { class: 'btn small', type: 'button', text: 'پایین' });
      down.addEventListener('click', function () { move(i, 1); });
      var del = el('button', { class: 'btn small', type: 'button', text: 'حذف فیلد' });
      del.addEventListener('click', function () { rows.splice(i, 1); renderRows(); });
      box.appendChild(el('div', { class: 'card stack' }, [
        label, type, opts,
        el('label', {}, [document.createTextNode('مقدار این فیلد از کجا بیاید؟'), pre]),
        el('label', { class: 'check' }, [req, document.createTextNode(' الزامی است')]),
        el('div', { class: 'row' }, [up, down, del])
      ]));
    });
  }
  function move(i, d) {
    var j = i + d;
    if (j < 0 || j >= rows.length) return;
    var t = rows[i]; rows[i] = rows[j]; rows[j] = t;
    renderRows();
  }

  function resetForm() {
    editingForm = null;
    $('form-editor').reset();
    $('f-sig').checked = true;
    $('f-order').value = '0';
    rows = [];
    sigBox = null;
    curForm = null;
    renderRows();
    showTemplate();
    $('form-editor-title').textContent = 'فرم جدید';
    $('form-cancel').hidden = true;
    say($('form-msg'), '', '');
  }
  function startForm(f) {
    editingForm = f.id;
    $('f-title').value = f.title;
    $('f-desc').value = f.description;
    $('f-sig').checked = f.requiresSignature;
    $('f-order').value = String(f.sortOrder);
    rows = [];
    sigBox = f.signatureBox || null;
    curForm = f;
    f.fields.forEach(addRow);
    renderRows();
    showTemplate();
    $('form-editor-title').textContent = 'ویرایش فرم';
    $('form-cancel').hidden = false;
    $('form-editor').scrollIntoView();
  }

  $('add-field').addEventListener('click', function () { addRow({}); });
  $('form-cancel').addEventListener('click', resetForm);
  $('form-editor').addEventListener('submit', function (e) {
    e.preventDefault();
    var fields = rows.map(function (r) {
      var f = { label: r.label, type: r.type, required: r.required };
      if (r.key) f.key = r.key;
      if (r.prefill) f.prefill = r.prefill;
      if (r.place) f.place = r.place;
      if (r.type === 'select') {
        f.options = r.options.split(/[،,]/).map(function (x) { return x.trim(); }).filter(Boolean);
      }
      return f;
    });
    var body = {
      title: $('f-title').value, description: $('f-desc').value,
      requiresSignature: $('f-sig').checked, sortOrder: num($('f-order').value), fields: fields, signatureBox: $('f-sig').checked ? sigBox : null
    };
    var btn = $('form-save');
    btn.disabled = true;
    var path = editingForm ? '/forms/' + editingForm : '/plan/' + planId + '/forms';
    api('/api/admin/plan-requirements' + path, { method: editingForm ? 'PUT' : 'POST', body: body })
      .then(function () { resetForm(); say($('form-msg'), 'ok', 'فرم ذخیره شد.'); return load(); })
      .catch(function (err) { say($('form-msg'), 'error', err.message); })
      .then(function () { btn.disabled = false; });
  });

  // ---------- برگهٔ فرم و جایابی فیلدها ----------
  function target() {
    var v = $('place-target').value;
    return v === 'sig' ? { sig: true } : { row: rows[Number(v)] };
  }
  function refreshTargets() {
    var sel = $('place-target');
    var keep = sel.value;
    sel.textContent = '';
    rows.forEach(function (r, i) {
      sel.appendChild(el('option', { value: String(i), text: (r.label || 'فیلد ' + (i + 1)) + (r.place ? ' ✓' : '') }));
    });
    if ($('f-sig').checked) sel.appendChild(el('option', { value: 'sig', text: 'کادر امضا' + (sigBox ? ' ✓' : '') }));
    if (keep && sel.querySelector('option[value="' + keep + '"]')) sel.value = keep;
    syncInputs();
    drawMarkers();
  }
  function syncInputs() {
    var t = $('place-target').value ? target() : null;
    if (!t) return;
    if (t.sig) {
      $('pa-label').textContent = 'عرض کادر امضا (درصد برگه)';
      $('pb-label').textContent = 'ارتفاع کادر امضا (درصد برگه)';
      $('place-a').value = sigBox ? String(sigBox.w) : '30';
      $('place-b').value = sigBox ? String(sigBox.h) : '8';
    } else if (t.row) {
      $('pa-label').textContent = 'عرض جای خالی (درصد برگه)';
      $('pb-label').textContent = 'اندازهٔ قلم (درصد عرض برگه، مثلاً ۱٫۸)';
      $('place-a').value = t.row.place ? String(t.row.place.w) : '25';
      $('place-b').value = t.row.place ? String(t.row.place.size) : '1.8';
    }
  }
  function dec(v) {
    var s = String(v).replace(/[۰-۹]/g, function (d) { return '۰۱۲۳۴۵۶۷۸۹'.indexOf(d); }).replace('٫', '.').trim();
    var n = Number(s);
    return s === '' || Number.isNaN(n) ? NaN : n;
  }
  function marker(cx, cy, w, h, text, on) {
    var d = el('div', { class: 'marker' + (on ? ' on' : ''), text: text });
    d.style.left = (cx - w / 2) + '%';
    d.style.top = (cy - h / 2) + '%';
    d.style.width = w + '%';
    d.style.height = h + '%';
    return d;
  }
  function drawMarkers() {
    var box = $('placer');
    Array.prototype.slice.call(box.querySelectorAll('.marker')).forEach(function (m) { box.removeChild(m); });
    if (!curForm || !curForm.hasTemplate) return;
    var aspect = curForm.templateW / curForm.templateH;
    var sel = $('place-target').value;
    rows.forEach(function (r, i) {
      if (!r.place) return;
      box.appendChild(marker(r.place.x, r.place.y, r.place.w, r.place.size * 1.7 * aspect, r.label, sel === String(i)));
    });
    if (sigBox) box.appendChild(marker(sigBox.x + sigBox.w / 2, sigBox.y + sigBox.h / 2, sigBox.w, sigBox.h, 'امضا', sel === 'sig'));
  }
  function showTemplate() {
    var saved = !!curForm;
    $('template-box').hidden = !saved;
    $('tpl-hint').hidden = saved;
    var has = saved && curForm.hasTemplate;
    $('placer-wrap').hidden = !has;
    if (has) {
      $('placer-img').src = '/api/admin/plan-requirements/forms/' + curForm.id + '/template?v=' + Date.now();
      refreshTargets();
    }
  }
  $('place-target').addEventListener('change', function () { syncInputs(); drawMarkers(); });
  $('f-sig').addEventListener('change', refreshTargets);
  $('placer').addEventListener('click', function (e) {
    if (!curForm || !curForm.hasTemplate || !$('place-target').value) return;
    var rect = $('placer').getBoundingClientRect();
    var x = Math.round((e.clientX - rect.left) / rect.width * 1000) / 10;
    var y = Math.round((e.clientY - rect.top) / rect.height * 1000) / 10;
    var a = dec($('place-a').value);
    var b = dec($('place-b').value);
    var t = target();
    if (t.sig) {
      if (!(a >= 2 && a <= 100 && b >= 2 && b <= 100)) { say($('tpl-msg'), 'error', 'عرض و ارتفاع کادر امضا را درست وارد کنید.'); return; }
      sigBox = { x: Math.max(0, Math.round((x - a / 2) * 10) / 10), y: Math.max(0, Math.round((y - b / 2) * 10) / 10), w: a, h: b };
    } else {
      if (!(a >= 1 && a <= 100 && b >= 0.5 && b <= 6)) { say($('tpl-msg'), 'error', 'عرض (۱ تا ۱۰۰) و اندازهٔ قلم (۰٫۵ تا ۶) را درست وارد کنید.'); return; }
      t.row.place = { x: x, y: y, w: a, size: b };
    }
    say($('tpl-msg'), 'ok', 'جا ثبت شد. برای نهایی‌شدن، «ذخیره فرم» را بزنید.');
    refreshTargets();
  });

  // تصویر را در مرورگر به JPEG با عرض ۱۲۴۰ کوچک می‌کنیم تا حجمش کم و قالبش یکسان شود
  $('tpl-file').addEventListener('change', function () {
    var file = $('tpl-file').files[0];
    if (!file || !curForm) return;
    say($('tpl-msg'), '', '');
    var reader = new FileReader();
    var img = new Image();
    img.onload = function () {
      var w = Math.min(1240, img.naturalWidth);
      var h = Math.round(img.naturalHeight * w / img.naturalWidth);
      var c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      var ctx = c.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      var data = c.toDataURL('image/jpeg', 0.85);
      api('/api/admin/plan-requirements/forms/' + curForm.id + '/template', {
        method: 'PUT', body: { image: data.split(',')[1], width: w, height: h }
      })
        .then(function (r) {
          curForm = r.form;
          say($('tpl-msg'), 'ok', 'تصویر برگه بارگذاری شد.');
          showTemplate();
        })
        .catch(function (err) { say($('tpl-msg'), 'error', err.message); });
    };
    img.onerror = function () { say($('tpl-msg'), 'error', 'این فایل تصویر نیست.'); };
    reader.onload = function () { img.src = reader.result; };
    reader.onerror = function () { say($('tpl-msg'), 'error', 'خواندن فایل ممکن نشد.'); };
    reader.readAsDataURL(file);
  });

  // ---------- ویرایشگر مدرک ----------
  function resetSlot() {
    editingSlot = null;
    $('slot-editor').reset();
    $('s-required').checked = true;
    $('s-order').value = '0';
    $('slot-editor-title').textContent = 'جایگاه مدرک جدید';
    $('slot-cancel').hidden = true;
    say($('slot-msg'), '', '');
  }
  function startSlot(s) {
    editingSlot = s.id;
    $('s-title').value = s.title;
    $('s-desc').value = s.description;
    $('s-required').checked = s.required;
    $('s-max').value = String(s.maxFiles);
    $('s-accept').value = s.accept;
    $('s-order').value = String(s.sortOrder);
    $('slot-editor-title').textContent = 'ویرایش مدرک';
    $('slot-cancel').hidden = false;
    $('slot-editor').scrollIntoView();
  }
  $('slot-cancel').addEventListener('click', resetSlot);
  $('slot-editor').addEventListener('submit', function (e) {
    e.preventDefault();
    var body = {
      title: $('s-title').value, description: $('s-desc').value, required: $('s-required').checked,
      maxFiles: Number($('s-max').value), accept: $('s-accept').value, sortOrder: num($('s-order').value)
    };
    var btn = $('slot-save');
    btn.disabled = true;
    var path = editingSlot ? '/slots/' + editingSlot : '/plan/' + planId + '/slots';
    api('/api/admin/plan-requirements' + path, { method: editingSlot ? 'PUT' : 'POST', body: body })
      .then(function () { resetSlot(); say($('slot-msg'), 'ok', 'مدرک ذخیره شد.'); return load(); })
      .catch(function (err) { say($('slot-msg'), 'error', err.message); })
      .then(function () { btn.disabled = false; });
  });

  $('logout').addEventListener('click', function () {
    api('/api/auth/logout', { method: 'POST', body: {} }).then(function () { location.href = '/login.html?portal=staff'; });
  });

  if (!planId) {
    denied('طرح مشخص نیست. از صفحهٔ طرح‌های اقساطی وارد شوید.');
    return;
  }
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
    .catch(function () { denied('برای دیدن این صفحه ابتدا وارد بخش کارکنان شوید.'); });
})();
