'use strict';
(function () {
  var $ = function (id) { return document.getElementById(id); };
  var API = '/api/admin/contract-template';
  function txt(tag, text, cls) { return el(tag, cls ? { class: cls, text: text } : { text: text }); }
  function say(box, kind, text) { box.textContent = ''; box.appendChild(el('div', { class: kind, text: text })); }
  function btn(text, cls, fn) {
    var b = el('button', { type: 'button', class: 'btn small' + (cls ? ' ' + cls : ''), text: text });
    b.addEventListener('click', function () { fn(b); });
    return b;
  }
  function field(label, ctrl) { return el('label', { class: 'rf-field' }, [el('span', { class: 'f-label', text: label }), ctrl]); }
  function select(opts) {
    var s = el('select');
    opts.forEach(function (o) { s.appendChild(el('option', { value: o[0], text: o[1] })); });
    return s;
  }

  function loadCompany() {
    var box = $('tab-company'); box.textContent = '';
    return api(API + '/company').then(function (d) {
      var inputs = {}, m = el('div', { role: 'status' });
      var card = el('div', { class: 'card stack' }, [txt('strong', 'اطلاعات رسمی شرکت'), txt('p', 'این اطلاعات در بخش «طرف اول» و حساب پرداخت همهٔ قراردادها درج می‌شود. تا خالی باشد، جای آن در قرارداد نقطه‌چین می‌ماند و هنگام صدور قرارداد به کارمند هشدار داده می‌شود.', 'muted')]);
      d.fields.forEach(function (f) {
        var i = el('input', { type: 'text', maxlength: '200' });
        i.value = d.values[f.key] || '';
        if (f.key === 'account') i.setAttribute('dir', 'ltr');
        inputs[f.key] = i;
        card.appendChild(field(f.label, i));
      });
      card.appendChild(txt('strong', 'شرایط عددی (با نظر وکیل تنظیم شود)'));
      d.numbers.forEach(function (f) {
        var i = el('input', { type: 'text', inputmode: 'numeric', dir: 'ltr' });
        i.value = String(d.values[f.key]);
        inputs[f.key] = i;
        card.appendChild(field(f.label, i));
      });
      card.appendChild(btn('ذخیره', 'primary', function (b) {
        var body = {};
        Object.keys(inputs).forEach(function (k) { body[k] = inputs[k].value; });
        b.disabled = true;
        api(API + '/company', { method: 'PUT', body: body })
          .then(function (r) { say(m, 'ok', r.missing.length ? 'ذخیره شد. هنوز خالی است: ' + r.missing.join('، ') : 'ذخیره شد.'); })
          .catch(function (e) { say(m, 'error', e.message); })
          .then(function () { b.disabled = false; });
      }));
      card.appendChild(m);
      if (d.missing.length) box.appendChild(el('div', { class: 'error', text: 'اطلاعات ناقص: ' + d.missing.join('، ') }));
      box.appendChild(card);
    }).catch(function (e) { box.appendChild(txt('div', e.message, 'error')); });
  }

  function bodyView(body) {
    var box = el('div', { class: 'contract-text full' });
    box.appendChild(el('h3', { text: body.title }));
    if (body.preamble) box.appendChild(el('p', { text: body.preamble }));
    (body.parties || []).forEach(function (p) { box.appendChild(el('p', {}, [el('strong', { text: p.title + ': ' }), document.createTextNode(p.text)])); });
    (body.articles || []).forEach(function (a) {
      box.appendChild(el('h4', { text: 'ماده ' + toFa(a.no) + ' — ' + a.title }));
      a.clauses.forEach(function (t, i) { box.appendChild(el('p', { text: toFa(a.no) + '-' + toFa(i + 1) + ' ' + t })); });
    });
    (body.annexes || []).forEach(function (x) {
      box.appendChild(el('h4', { text: x.title }));
      var tb = el('table', { class: 'annex' });
      if (x.header) tb.appendChild(el('tr', {}, x.header.map(function (h) { return el('th', { text: h }); })));
      x.rows.forEach(function (r) { tb.appendChild(el('tr', {}, r.map(function (c) { return el('td', { text: c }); }))); });
      box.appendChild(tb);
    });
    if (body.closing) box.appendChild(el('p', { text: body.closing }));
    return box;
  }

  function loadPreview() {
    var box = $('tab-preview'); box.textContent = '';
    var kind = select([['final', 'قرارداد نهایی'], ['preinvoice', 'شرایط پیش‌فاکتور']]);
    var model = select([['lease', 'اجاره به شرط تملیک'], ['sale', 'خرید و فروش'], ['leasing', 'فروش با تأمین مالی لیزینگ'], ['purchase', 'خرید خودرو توسط میعاد']]);
    var inst = select([['0', 'نقدی'], ['1', 'اقساطی']]);
    var sm = select([['direct', 'خودروی شرکت'], ['poa', 'فروش با وکالت از مالک']]);
    var out = el('div', { class: 'stack' });
    function draw() {
      out.textContent = '';
      var q = '?kind=' + kind.value + '&model=' + model.value + '&installment=' + inst.value + '&saleModel=' + sm.value;
      api(API + '/preview' + q).then(function (r) { out.appendChild(bodyView(r.body)); }).catch(function (e) { out.appendChild(txt('div', e.message, 'error')); });
    }
    [kind, model, inst, sm].forEach(function (x) { x.addEventListener('change', draw); });
    var pr = btn('چاپ یا PDF برای وکیل', '', function () { window.print(); });
    box.appendChild(el('div', { class: 'card stack noprint' }, [field('سند', kind), field('نوع قرارداد', model), field('نحوهٔ پرداخت (فقط خرید و فروش)', inst), field('مدل فروش', sm), pr,
      txt('p', 'مقادیر نمونه (مبلغ‌ها، نام متقاضی و مشخصات خودرو) فقط برای دیدن شکل متن است.', 'muted')]));
    box.appendChild(out);
    draw();
  }

  var loaders = { company: loadCompany, preview: loadPreview };
  function show(tab) {
    Array.prototype.forEach.call($('tabs').children, function (b) { b.className = 'btn small' + (b.getAttribute('data-tab') === tab ? ' primary' : ''); });
    Object.keys(loaders).forEach(function (k) { $('tab-' + k).hidden = k !== tab; });
    return loaders[tab]();
  }
  Array.prototype.forEach.call($('tabs').children, function (b) { b.addEventListener('click', function () { show(b.getAttribute('data-tab')); }); });
  function denied(text) { $('app').hidden = true; $('denied').hidden = false; $('denied-text').textContent = text; }
  $('logout').addEventListener('click', function () { api('/api/auth/logout', { method: 'POST', body: {} }).then(function () { location.href = '/login.html?portal=staff'; }); });
  api('/api/me').then(function (m) {
    var ok = m.portal === 'staff' && (m.role === 'admin' || (m.permissions || []).indexOf('contracts') !== -1);
    if (!ok) { denied('برای این بخش دسترسی ندارید.'); return; }
    $('logout').hidden = false; $('app').hidden = false;
    return show('company');
  }).catch(function () { denied('برای دیدن این صفحه ابتدا وارد بخش کارکنان شوید.'); });
})();
