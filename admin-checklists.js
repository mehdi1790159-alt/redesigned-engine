'use strict';
// فرم‌های داخلی هر پرونده (چک‌لیست نقش‌ها) — داخل کارت پرونده در پنل کارکنان
window.Checklists = (function () {
  function badge(f) {
    var done = f.status === 'done';
    var text = done ? 'تکمیل شد' : (f.status === 'draft' ? 'پیش‌نویس' : 'تکمیل نشده');
    return el('span', { class: 'badge' + (done ? ' on' : ''), text: text });
  }

  function formCard(appId, f, reload) {
    var body = el('div', { class: 'stack', hidden: 'hidden' });
    var msg = el('div', { role: 'status' });
    var inputs = {};
    f.fields.forEach(function (fd) {
      var v = f.data && f.data[fd.key];
      var ctrl;
      if (fd.type === 'check') {
        ctrl = el('input', { type: 'checkbox' });
        ctrl.checked = v === true;
        if (!f.canEdit) ctrl.disabled = true;
        inputs[fd.key] = ctrl;
        body.appendChild(el('label', { class: 'row' }, [ctrl, el('span', { text: fd.label })]));
        return;
      }
      if (fd.type === 'select') {
        ctrl = el('select', {});
        ctrl.appendChild(el('option', { value: '', text: 'انتخاب کنید' }));
        fd.options.forEach(function (o) { ctrl.appendChild(el('option', { value: o, text: o })); });
      } else {
        ctrl = el('input', { type: 'text', maxlength: '500' });
      }
      ctrl.value = v || '';
      if (!f.canEdit) ctrl.disabled = true;
      inputs[fd.key] = ctrl;
      body.appendChild(el('label', { class: 'rf-field' }, [el('span', { class: 'f-label', text: fd.label + (fd.required ? ' *' : '') }), ctrl]));
    });
    function collect() {
      var d = {};
      f.fields.forEach(function (fd) { d[fd.key] = fd.type === 'check' ? inputs[fd.key].checked : inputs[fd.key].value; });
      return d;
    }
    function save(complete, b) {
      b.disabled = true;
      msg.textContent = '';
      api('/api/admin/applications/' + appId + '/checklists/' + f.key, { method: 'POST', body: { data: collect(), complete: complete } })
        .then(function () { reload(); })
        .catch(function (e) { msg.appendChild(el('div', { class: 'error', text: e.message })); b.disabled = false; });
    }
    if (f.canEdit) {
      var s = el('button', { class: 'btn small', type: 'button', text: 'ذخیره پیش‌نویس' });
      var c = el('button', { class: 'btn small primary', type: 'button', text: 'تکمیل فرم' });
      s.addEventListener('click', function () { save(false, s); });
      c.addEventListener('click', function () { save(true, c); });
      body.appendChild(el('div', { class: 'row' }, [s, c]));
    } else {
      body.appendChild(el('p', { class: 'muted', text: 'این فرم را فقط ' + f.owner + ' پر می‌کند.' }));
    }
    if (f.status === 'done' && f.completedAt) {
      body.appendChild(el('p', { class: 'muted', text: 'تکمیل توسط ' + (f.completedBy || '—') + ' — ' + new Date(f.completedAt).toLocaleString('fa-IR') }));
    }
    body.appendChild(msg);
    var head = el('button', { class: 'btn small', type: 'button' }, [document.createTextNode(f.title + ' — ' + f.owner + ' ')]);
    head.appendChild(badge(f));
    head.addEventListener('click', function () { body.hidden = !body.hidden; });
    return el('div', { class: 'stack' }, [head, body]);
  }

  function box(appId) {
    var root = el('div', { class: 'stack' });
    function load() {
      return api('/api/admin/applications/' + appId + '/checklists').then(function (r) {
        root.textContent = '';
        root.appendChild(el('strong', { text: 'فرم‌های داخلی پرونده' }));
        if (!r.locks) root.appendChild(el('p', { class: 'muted', text: 'قفل‌های کنترلی الان غیرفعال است.' }));
        r.forms.forEach(function (f) { root.appendChild(formCard(appId, f, load)); });
      }).catch(function (e) {
        root.textContent = '';
        root.appendChild(el('div', { class: 'error', text: e.message }));
      });
    }
    load();
    return root;
  }
  return { box: box };
})();
