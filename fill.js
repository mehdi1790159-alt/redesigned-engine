'use strict';
(function () {
  var $ = function (id) { return document.getElementById(id); };
  var code = new URLSearchParams(location.search).get('a') || '';
  var data = null;
  var timers = {};
  var pending = 0;
  var drawers = {};

  function say(box, kind, text) {
    box.textContent = '';
    if (text) box.appendChild(el('div', { class: kind, text: text }));
  }
  var base = function () { return '/api/my/applications/' + encodeURIComponent(code); };

  // ---------- ذخیره پیش‌نویس ----------
  function save(form, withSignature) {
    var body = { answers: form.answers };
    if (withSignature) body.signature = form.signature || null;
    pending += 1;
    return api(base() + '/forms/' + form.id, { method: 'PUT', body: body })
      .then(function () { say(form.statusBox, 'ok', 'ذخیره شد.'); })
      .catch(function (err) { say(form.statusBox, 'error', err.message); throw err; })
      .then(function (v) { pending -= 1; return v; }, function (e) { pending -= 1; throw e; });
  }
  function schedule(form) {
    clearTimeout(timers[form.id]);
    timers[form.id] = setTimeout(function () { save(form, false).catch(function () {}); }, 800);
  }
  function flush() {
    var jobs = [];
    data.forms.forEach(function (f) {
      if (timers[f.id]) { clearTimeout(timers[f.id]); timers[f.id] = null; jobs.push(save(f, false)); }
    });
    return Promise.all(jobs);
  }

  function redraw(form) {
    if (!form.canvas) return;
    FormCanvas.render(form.canvas, form, data.prefill, base() + '/forms/' + form.id + '/template')
      .catch(function (err) { say(form.statusBox, 'error', err.message); });
  }

  // ---------- فیلدها ----------
  function inputFor(form, f) {
    var node;
    if (f.type === 'textarea') {
      node = el('textarea', { rows: '3', maxlength: '1000' });
    } else if (f.type === 'select') {
      node = el('select', {}, [el('option', { value: '', text: 'انتخاب کنید' })].concat(
        (f.options || []).map(function (o) { return el('option', { value: o, text: o }); })));
    } else {
      node = el('input', { type: 'text', maxlength: '200' });
      if (f.type === 'number' || f.type === 'national_id' || f.type === 'phone') {
        node.setAttribute('inputmode', 'numeric');
        node.setAttribute('dir', 'ltr');
      }
      if (f.type === 'date') node.setAttribute('placeholder', 'مثلاً ۱۴۰۵/۰۸/۱۶');
    }
    var cur = form.answers[f.key];
    node.value = cur === undefined || cur === null ? '' : String(cur);
    node.disabled = !data.editable;
    var evt = f.type === 'select' ? 'change' : 'input';
    node.addEventListener(evt, function () {
      form.answers[f.key] = node.value;
      redraw(form);
      schedule(form);
    });
    return el('label', {}, [document.createTextNode(f.label + (f.required ? ' *' : '')), node]);
  }

  // ---------- امضا ----------
  function buildPad(form) {
    var wrap = el('div', { class: 'stack' });
    wrap.hidden = true;
    var pad = el('canvas', { class: 'sig-pad', width: '900', height: '540' });
    pad.setAttribute('aria-label', 'کادر امضا؛ با انگشت امضا کنید');
    var ctx = pad.getContext('2d');
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#111';
    var drawing = false;
    var dirty = false;
    function pos(e) {
      var r = pad.getBoundingClientRect();
      return { x: (e.clientX - r.left) * pad.width / r.width, y: (e.clientY - r.top) * pad.height / r.height };
    }
    pad.addEventListener('pointerdown', function (e) {
      drawing = true;
      dirty = true;
      pad.setPointerCapture(e.pointerId);
      var p = pos(e);
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(p.x + 0.1, p.y + 0.1);
      ctx.stroke();
      e.preventDefault();
    });
    pad.addEventListener('pointermove', function (e) {
      if (!drawing) return;
      var p = pos(e);
      ctx.lineTo(p.x, p.y);
      ctx.stroke();
      e.preventDefault();
    });
    function stop() { drawing = false; }
    pad.addEventListener('pointerup', stop);
    pad.addEventListener('pointercancel', stop);
    var clear = el('button', { class: 'btn small', type: 'button', text: 'پاک کردن' });
    clear.addEventListener('click', function () { ctx.clearRect(0, 0, pad.width, pad.height); dirty = false; });
    var ok = el('button', { class: 'btn small primary', type: 'button', text: 'ثبت امضا' });
    ok.addEventListener('click', function () {
      if (!dirty) { say(form.statusBox, 'error', 'ابتدا امضا کنید.'); return; }
      form.signature = pad.toDataURL('image/png');
      wrap.hidden = true;
      form.sigState.textContent = 'امضا ثبت شد ✓';
      save(form, true).catch(function () {});
      redraw(form);
    });
    wrap.appendChild(pad);
    wrap.appendChild(el('div', { class: 'row' }, [clear, ok]));
    return wrap;
  }

  function buildForm(form) {
    var kids = [el('h2', { text: form.title })];
    var anyInput = false;
    form.fields.forEach(function (f) {
      if (f.prefill && data.prefill[f.prefill]) return;
      anyInput = true;
      kids.push(inputFor(form, f));
    });
    if (!anyInput) kids.push(el('p', { class: 'muted', text: 'اطلاعات این فرم از پرونده شما پر شده است.' }));
    if (form.hasTemplate) {
      form.canvas = el('canvas', { class: 'form-canvas' });
      form.canvas.setAttribute('role', 'img');
      form.canvas.setAttribute('aria-label', 'پیش‌نمایش فرم');
      kids.push(form.canvas);
    }
    form.statusBox = el('div', { role: 'status' });
    form.sigState = el('span', { class: 'muted', text: form.signature ? 'امضا ثبت شده است ✓' : (form.requiresSignature ? 'هنوز امضا نکرده‌اید.' : '') });
    if (form.requiresSignature && data.editable) {
      var pad = buildPad(form);
      var open = el('button', { class: 'btn', type: 'button', text: 'امضا با انگشت' });
      open.addEventListener('click', function () { pad.hidden = !pad.hidden; });
      kids.push(el('div', { class: 'row' }, [open, form.sigState]));
      kids.push(pad);
    } else if (form.requiresSignature) {
      kids.push(form.sigState);
    }
    kids.push(form.statusBox);
    return el('section', { class: 'card stack' }, kids);
  }

  // ---------- ارسال نهایی ----------
  function bindSend() {
    $('send-box').hidden = !data.editable;
    $('code-btn').addEventListener('click', function () {
      var btn = $('code-btn');
      btn.disabled = true;
      say($('send-msg'), '', '');
      flush()
        .then(function () { return api(base() + '/sign-code', { method: 'POST', body: {} }); })
        .then(function () {
          $('submit-form').hidden = false;
          $('code').focus();
          say($('send-msg'), 'ok', 'کد تأیید پیامک شد.');
        })
        .catch(function (err) { say($('send-msg'), 'error', err.message); })
        .then(function () { btn.disabled = false; });
    });
    $('submit-form').addEventListener('submit', function (e) {
      e.preventDefault();
      var btn = $('submit-btn');
      btn.disabled = true;
      say($('send-msg'), '', '');
      flush()
        .then(function () { return api(base() + '/submit', { method: 'POST', body: { code: $('code').value } }); })
        .then(function () {
          $('send-box').hidden = true;
          say($('notice'), 'ok', 'فرم‌های شما ارسال شد و در انتظار بررسی است. وضعیت را در «پرونده‌های من» ببینید.');
          data.editable = false;
          window.scrollTo(0, 0);
        })
        .catch(function (err) { say($('send-msg'), 'error', err.message); })
        .then(function () { btn.disabled = false; });
    });
  }

  // چند حالت پرداخت برای یک خودرو: انتخاب بین آن‌ها
  function showVariants(list) {
    if (list.length < 2) return;
    var box = $('variants-list');
    box.textContent = '';
    list.forEach(function (v, i) {
      var label = 'حالت ' + toFa(i + 1) + ': ' + Labels.paymentSummary(v);
      if (v.current) {
        box.appendChild(el('p', { class: 'badge on', text: label + ' (در حال تکمیل)' }));
      } else {
        box.appendChild(el('a', { class: 'btn', href: '/fill.html?a=' + v.token, text: label }));
      }
    });
    $('variants').hidden = false;
  }

  function start() {
    if (!/^[0-9a-jA-J۰-۹٠-٩]{1,12}$/.test(code) && !/^[a-p]{32}$/.test(code)) {
      $('loading').hidden = true;
      say($('load-error'), 'error', 'پرونده پیدا نشد.');
      return;
    }
    api(base() + '/forms')
      .then(function (r) {
        data = r;
        $('car-line').textContent = 'پرونده خرید ' + r.application.carTitle;
        if (!r.forms.length) say($('notice'), 'error', 'برای این پرونده فرمی تعریف نشده است. با ما تماس بگیرید.');
        else if (!r.editable) say($('notice'), 'ok', 'فرم‌های این پرونده ارسال شده است (وضعیت: ' + Labels.statusLabel(r.application.status) + ').');
        else if (r.application.status === 'needs_fix' && r.application.staffNote) say($('notice'), 'error', 'نیاز به اصلاح: ' + r.application.staffNote);
        showVariants(r.variants || []);
        r.forms.forEach(function (f) { $('forms').appendChild(buildForm(f)); });
        r.forms.forEach(redraw);
        if (r.forms.length) bindSend();
      })
      .catch(function (err) { say($('load-error'), 'error', err.message); })
      .then(function () { $('loading').hidden = true; });
  }

  // لینک پیامک (کد ۳۲ حرفی) بدون ورود باز می‌شود؛ بدون آن ورود لازم است
  if (/^[a-p]{32}$/.test(code)) {
    start();
  } else {
    api('/api/me')
      .then(function (me) {
        if (me.portal !== 'customer') throw new Error('login');
        start();
      })
      .catch(function () {
        location.href = '/login.html?next=' + encodeURIComponent(location.pathname + location.search);
      });
  }
})();
