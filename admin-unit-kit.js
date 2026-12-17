'use strict';
// ابزارهای مشترک صفحه‌های مالی/مطالبات/حقوقی (بدون innerHTML)
(function () {
  var Kit = {};
  Kit.$ = function (id) { return document.getElementById(id); };
  Kit.money = function (n) { return Number(n || 0).toLocaleString('fa-IR') + ' تومان'; };
  Kit.num = function (n) { return Number(n || 0).toLocaleString('fa-IR'); };
  Kit.fd = function (iso) { return iso ? Jalali.format(iso) : ''; };
  Kit.txt = function (tag, text, cls) { return el(tag, cls ? { class: cls, text: text } : { text: text }); };
  Kit.field = function (label, ctrl) { return el('label', { class: 'rf-field' }, [el('span', { class: 'f-label', text: label }), ctrl]); };
  Kit.input = function (ph, type) { return el('input', { type: type || 'text', placeholder: ph || '' }); };
  Kit.dateIn = function () { var i = Kit.input('۱۴۰۵/۰۹/۲۴'); i.setAttribute('dir', 'ltr'); i.setAttribute('inputmode', 'numeric'); return i; };
  Kit.numIn = function (ph) { var i = Kit.input(ph); i.setAttribute('dir', 'ltr'); i.setAttribute('inputmode', 'numeric'); return i; };
  Kit.area = function (ph, rows) { return el('textarea', { rows: String(rows || 3), placeholder: ph || '' }); };
  Kit.select = function (opts) {
    var s = el('select', {});
    opts.forEach(function (o) { s.appendChild(el('option', { value: o[0], text: o[1] })); });
    return s;
  };
  Kit.btn = function (text, cls, fn) {
    var b = el('button', { type: 'button', class: 'btn small' + (cls ? ' ' + cls : ''), text: text });
    b.addEventListener('click', function () { fn(b); });
    return b;
  };
  Kit.badge = function (text, on) { return el('span', { class: 'badge' + (on ? ' on' : ''), text: text }); };
  Kit.box = function () { return el('div', { role: 'status' }); };
  Kit.say = function (box, kind, text) { box.textContent = ''; box.appendChild(el('div', { class: kind, text: text })); };
  Kit.card = function (children) { return el('div', { class: 'card stack' }, children || []); };
  Kit.row = function (children) { return el('div', { class: 'row' }, children || []); };
  Kit.clear = function (n) { n.textContent = ''; return n; };
  Kit.dateParam = function (txt) { return txt ? encodeURIComponent(txt) : ''; };
  // جدول ساده: cols = [{h, f(row) -> string|Node, cls}]
  Kit.table = function (cols, rows, empty) {
    if (!rows.length) return Kit.txt('p', empty || 'موردی نیست.', 'muted');
    var t = el('table', { class: 'tbl', style: 'width:100%;border-collapse:collapse' });
    var hr = el('tr', {});
    cols.forEach(function (c) { hr.appendChild(el('th', { text: c.h, style: 'text-align:right;padding:6px;border-bottom:1px solid #ccc;white-space:nowrap' })); });
    t.appendChild(el('thead', {}, [hr]));
    var tb = el('tbody', {});
    rows.forEach(function (r) {
      var tr = el('tr', {});
      cols.forEach(function (c) {
        var v = c.f(r);
        var td = el('td', { style: 'padding:6px;border-bottom:1px solid #eee;vertical-align:top' + (c.num ? ';direction:ltr;text-align:left' : '') });
        if (v && v.nodeType) td.appendChild(v); else td.textContent = v === null || v === undefined ? '' : String(v);
        tr.appendChild(td);
      });
      tb.appendChild(tr);
    });
    t.appendChild(tb);
    return el('div', { style: 'overflow-x:auto' }, [t]);
  };
  // شروع صفحه: دسترسی را از /api/me می‌خواند
  Kit.boot = function (perms, ready) {
    var $ = Kit.$;
    function denied(text) { $('app').hidden = true; $('denied').hidden = false; $('denied-text').textContent = text; }
    $('logout').addEventListener('click', function () { api('/api/auth/logout', { method: 'POST', body: {} }).then(function () { location.href = '/login.html?portal=staff'; }); });
    api('/api/me').then(function (m) {
      var ok = m.portal === 'staff' && (m.role === 'admin' || (m.permissions || []).some(function (p) { return perms.indexOf(p) !== -1; }));
      if (!ok) { denied('برای این بخش دسترسی ندارید.'); return; }
      $('logout').hidden = false; $('app').hidden = false;
      ready(m);
    }).catch(function () { denied('برای دیدن این صفحه ابتدا وارد بخش کارکنان شوید.'); });
  };
  Kit.tabs = function (loaders) {
    var $ = Kit.$;
    function show(tab) {
      Array.prototype.forEach.call($('tabs').children, function (b) { b.className = 'btn small' + (b.getAttribute('data-tab') === tab ? ' primary' : ''); });
      Object.keys(loaders).forEach(function (k) { $('tab-' + k).hidden = k !== tab; });
      loaders[tab]();
    }
    Array.prototype.forEach.call($('tabs').children, function (b) { b.addEventListener('click', function () { show(b.getAttribute('data-tab')); }); });
    return show;
  };
  window.Kit = Kit;
})();
