'use strict';
(function () {
  var $ = function (id) { return document.getElementById(id); };
  var car = null;
  var plans = [];
  var lastCalc = null;

  function currentPlan() {
    var id = Number($('plan').value);
    for (var i = 0; i < plans.length; i++) if (plans[i].id === id) return plans[i];
    return null;
  }

  function fillMonths(plan) {
    var sel = $('months');
    sel.textContent = '';
    Calc.monthOptions(plan).forEach(function (m) {
      sel.appendChild(el('option', { value: String(m), text: toFa(m) + ' ماه' }));
    });
    sel.selectedIndex = sel.options.length - 1;
  }

  function onPlanChange() {
    var plan = currentPlan();
    if (!plan) return;
    $('plan-desc').textContent = plan.description;
    var min = Calc.minDown(car.price, plan);
    $('down').value = toFa(min);
    $('down-hint').textContent = 'حداقل پیش‌پرداخت این طرح: ' + Calc.format(min) + ' تومان (' +
      toFa(plan.minDownPercent) + '٪ قیمت) · سود ماهانه ' + toFa(plan.monthlyRate) + '٪ · هر ' +
      toFa(plan.intervalMonths) + ' ماه یک قسط';
    fillMonths(plan);
    recalc();
  }

  function recalc() {
    var plan = currentPlan();
    var out = Calc.compute({
      price: car.price,
      down: Calc.parseInteger($('down').value),
      months: Number($('months').value),
      plan: plan
    });
    var errBox = $('calc-error');
    errBox.textContent = '';
    lastCalc = out.ok ? out : null;
    updateTerms();
    if (!out.ok) {
      $('results').hidden = true;
      errBox.appendChild(el('div', { class: 'error', text: out.error }));
      return;
    }
    $('results').hidden = false;
    $('r-financed').textContent = Calc.format(out.financed) + ' تومان';
    $('r-interest').textContent = Calc.format(out.interest) + ' تومان';
    $('r-total').textContent = Calc.format(out.total) + ' تومان';
    $('r-count').textContent = toFa(out.count) + ' قسط';
    $('r-installment').textContent = Calc.format(out.installment) + ' تومان';
  }

  function showCar() {
    document.title = car.title + ' | میعاد خودرو';
    $('car-title').textContent = car.title;
    $('car-badge').textContent = car.condition === 'new' ? 'صفر' : 'کارکرده';
    var specs = [];
    if (car.trim) specs.push(car.trim);
    if (car.modelYear) specs.push('سال ' + toFa(car.modelYear));
    if (car.condition === 'used' && car.mileageKm !== null && car.mileageKm !== undefined) {
      specs.push('کارکرد ' + Calc.format(car.mileageKm) + ' کیلومتر');
    }
    $('car-specs').textContent = specs.join(' · ');
    $('car-price').textContent = Calc.format(car.price) + ' تومان';
    $('car-desc').textContent = car.description;
    fetch('/api/contact-info', { credentials: 'same-origin' }).then(function (r) { return r.json(); }).then(function (c) {
      if (c.phone) $('ct-call').href = 'tel:' + c.phone.replace(/[^\d+]/g, '').replace(/^0/, '+98');
      var wa = String(c.whatsapp || '').replace(/\D/g, '').replace(/^0/, '98');
      if (wa) $('ct-wa').href = 'https://wa.me/' + wa + '?text=' + encodeURIComponent('سلام، درباره ' + car.title + ' اطلاعات بیشتری می‌خواهم.');
    }).catch(function () {});
    if (car.images && car.images.length > 1) {
      var tb = $('car-thumbs');
      tb.hidden = false;
      car.images.forEach(function (u, i) {
        var b = el('button', { type: 'button', class: i === 0 ? 'on' : '', 'aria-label': 'تصویر ' + toFa(i + 1) }, [el('img', { src: u, alt: '' })]);
        b.addEventListener('click', function () {
          $('car-img').src = u;
          Array.prototype.forEach.call(tb.children, function (x) { x.className = ''; });
          b.className = 'on';
        });
        tb.appendChild(b);
      });
    }
    if (car.imageUrl) {
      $('car-img').src = car.imageUrl;
      $('car-img').alt = car.title;
      $('car-img').hidden = false;
      $('car-img-ph').hidden = true;
    }
  }

  function showPlans() {
    if (!plans.length) {
      $('no-plans').hidden = false;
      return;
    }
    var sel = $('plan');
    plans.forEach(function (p) {
      sel.appendChild(el('option', { value: String(p.id), text: p.name }));
    });
    $('calc').hidden = false;
    $('plan-hint').hidden = plans.length < 2;
    sel.addEventListener('change', onPlanChange);
    $('down').addEventListener('input', recalc);
    $('months').addEventListener('change', recalc);
    onPlanChange();
  }

  // ---------- هویت بازدیدکننده: واردشده، آمده از لینک کاتالوگ، یا ناشناس ----------
  var identity = { kind: 'anon', name: '', phoneMasked: '' };

  function detectIdentity() {
    var t = new URLSearchParams(location.search).get('t') || '';
    return api('/api/me')
      .then(function (me) {
        if (me.portal !== 'customer') throw new Error('no');
        identity = { kind: 'session', name: '', phoneMasked: '' };
      })
      .catch(function () {
        if (!/^[a-p]{32}$/.test(t)) return null;
        return api('/api/lead/' + t)
          .then(function (l) { identity = { kind: 'lead', token: t, name: l.name || '', phoneMasked: l.phoneMasked }; })
          .catch(function () { return null; });
      });
  }

  function say(box, kind, text) {
    box.textContent = '';
    if (text) box.appendChild(el('div', { class: kind, text: text }));
  }

  // مرحلهٔ کد تأیید: پس از موفقیت، نشست ورود ساخته می‌شود
  function codeStep(ui, getPhone, onVerified) {
    ui.back.addEventListener('click', function () {
      ui.codeForm.hidden = true;
      ui.form.hidden = false;
      say(ui.codeMsg, '', '');
    });
    ui.codeForm.addEventListener('submit', function (e) {
      e.preventDefault();
      ui.verify.disabled = true;
      say(ui.codeMsg, '', '');
      api('/api/auth/verify', { method: 'POST', body: { phone: getPhone(), portal: 'customer', code: ui.code.value } })
        .then(function () {
          identity = { kind: 'session', name: '', phoneMasked: '' };
          applyIdentity();
          return onVerified();
        })
        .catch(function (err) { say(ui.codeMsg, 'error', err.message); })
        .then(function () { ui.verify.disabled = false; });
    });
  }

  function requestCode(ui, phone, sendBtn) {
    sendBtn.disabled = true;
    return api('/api/auth/request-code', { method: 'POST', body: { phone: phone, portal: 'customer' } })
      .then(function () {
        ui.form.hidden = true;
        ui.codeForm.hidden = false;
        ui.code.value = '';
        ui.code.focus();
        say(ui.codeMsg, 'ok', 'کد تأیید به شمارهٔ شما پیامک شد.');
      })
      .catch(function (err) { say(ui.msg, 'error', err.message); })
      .then(function () { sendBtn.disabled = false; });
  }

  function applyIdentity() {
    var known = identity.kind !== 'anon';
    $('c-phone-label').hidden = known;
    $('a-phone-label').hidden = known;
    if (identity.kind === 'lead') {
      $('catalog-box').hidden = true;
      $('apply-hint').textContent = 'شمارهٔ شما (' + identity.phoneMasked + ') قبلاً تأیید شده است. فقط نام را وارد کنید و خرید را ثبت کنید.';
      if (identity.name && !$('a-name').value) $('a-name').value = identity.name;
    } else if (identity.kind === 'session') {
      $('catalog-hint').textContent = 'کاتالوگ برای شمارهٔ شما پیامک می‌شود.';
      $('apply-hint').textContent = 'نام خود را وارد کنید تا درخواست ثبت و لینک فرم‌ها پیامک شود.';
    }
  }

  function sendCatalog(box) {
    return api('/api/catalog-request', { method: 'POST', body: { carId: car.id } })
      .then(function () {
        $('c-code-form').hidden = true;
        $('catalog-form').hidden = false;
        say(box, 'ok', 'پیامک کاتالوگ برای شما ارسال شد. لینک را در پیامک‌های خود ببینید.');
      });
  }

  function bindCatalog() {
    var ui = {
      form: $('catalog-form'), codeForm: $('c-code-form'), code: $('c-code'), verify: $('c-verify'),
      back: $('c-back'), msg: $('c-msg'), codeMsg: $('c-code-msg')
    };
    codeStep(ui, function () { return $('c-phone').value; }, function () {
      return sendCatalog(ui.msg).catch(function (err) { say(ui.codeMsg, 'error', err.message); });
    });
    ui.form.addEventListener('submit', function (e) {
      e.preventDefault();
      say(ui.msg, '', '');
      if (!$('c-terms').checked) { say(ui.msg, 'error', 'برای ادامه باید قوانین و حریم خصوصی را بپذیرید.'); return; }
      var btn = $('c-send');
      if (identity.kind === 'session') {
        btn.disabled = true;
        sendCatalog(ui.msg)
          .catch(function (err) { say(ui.msg, 'error', err.message); })
          .then(function () { btn.disabled = false; });
        return;
      }
      requestCode(ui, $('c-phone').value, btn);
    });
  }

  function updateTerms() {
    var box = $('a-terms');
    if (!box) return;
    if ($('a-type').value === 'cash') {
      box.textContent = 'خرید نقدی؛ شرایط پرداخت با کارشناس هماهنگ می‌شود.';
    } else if (lastCalc) {
      box.textContent = 'شرایط ثبت‌شده: ' + toFa(lastCalc.count) + ' قسط ' + Calc.format(lastCalc.installment) + ' تومانی';
    } else {
      box.textContent = 'ابتدا پیش‌پرداخت و مدت را در ماشین‌حساب بالا درست وارد کنید.';
    }
  }

  function submitApplication(box) {
    var type = $('a-type').value;
    var body = { carId: car.id, name: $('a-name').value, paymentType: type };
    if (identity.kind === 'lead') body.leadToken = identity.token;
    if (type === 'installment') {
      body.planId = Number($('plan').value);
      body.downPayment = Calc.parseInteger($('down').value);
      body.months = Number($('months').value);
    }
    return api('/api/applications', { method: 'POST', body: body })
      .then(function () {
        $('a-code-form').hidden = true;
        $('apply-form').hidden = false;
        box.textContent = '';
        box.appendChild(el('div', { class: 'ok' }, [
          document.createTextNode('درخواست شما ثبت شد و لینک فرم‌ها پیامک شد. می‌توانید از «پرونده‌های من» هم ادامه دهید. '),
          el('a', { href: '/panel.html', text: 'پرونده‌های من' })
        ]));
      });
  }

  function bindApply() {
    if (!plans.length) {
      $('a-type').value = 'cash';
      $('a-type').options[0].disabled = true;
    }
    $('a-type').addEventListener('change', updateTerms);
    updateTerms();
    var ui = {
      form: $('apply-form'), codeForm: $('a-code-form'), code: $('a-code'), verify: $('a-verify'),
      back: $('a-back'), msg: $('a-msg'), codeMsg: $('a-code-msg')
    };
    codeStep(ui, function () { return $('a-phone').value; }, function () {
      return submitApplication(ui.msg).catch(function (err) {
        ui.codeForm.hidden = true;
        ui.form.hidden = false;
        say(ui.msg, 'error', err.message);
      });
    });
    ui.form.addEventListener('submit', function (e) {
      e.preventDefault();
      say(ui.msg, '', '');
      if (!$('a-agree').checked) { say(ui.msg, 'error', 'برای ادامه باید قوانین و حریم خصوصی را بپذیرید.'); return; }
      var btn = $('a-send');
      if ($('a-type').value === 'installment' && !lastCalc) {
        say(ui.msg, 'error', 'ابتدا ماشین‌حساب را درست تکمیل کنید.');
        return;
      }
      if ($('a-name').value.replace(/\s+/g, ' ').trim().length < 2) {
        say(ui.msg, 'error', 'نام را وارد کنید.');
        return;
      }
      if (identity.kind === 'anon') {
        requestCode(ui, $('a-phone').value, btn);
        return;
      }
      btn.disabled = true;
      submitApplication(ui.msg)
        .catch(function (err) { say(ui.msg, 'error', err.message); })
        .then(function () { btn.disabled = false; });
    });
  }

  var id = new URLSearchParams(location.search).get('id');
  if (!id || !/^[0-9a-jA-J۰-۹٠-٩]{1,12}$/.test(id)) {
    $('loading').hidden = true;
    $('load-error').appendChild(el('div', { class: 'error', text: 'خودرو پیدا نشد.' }));
    return;
  }

  Promise.all([api('/api/cars/' + encodeURIComponent(id)), api('/api/plans'), detectIdentity()])
    .then(function (r) {
      car = r[0].car;
      plans = r[1].plans;
      showCar();
      showPlans();
      bindCatalog();
      bindApply();
      applyIdentity();
      $('content').hidden = false;
    })
    .catch(function (err) {
      $('load-error').appendChild(el('div', { class: 'error', text: err.message }));
    })
    .then(function () { $('loading').hidden = true; });
})();
