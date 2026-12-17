'use strict';
(function () {
  var params = new URLSearchParams(location.search);
  var nextParam = params.get('next') || '';
  var nextUrl = /^\/[^\/\\]/.test(nextParam) ? nextParam : '/panel.html';
  var portal = params.get('portal') === 'staff' ? 'staff' : 'customer';

  var phoneForm = document.getElementById('phone-form');
  var codeForm = document.getElementById('code-form');
  var phoneInput = document.getElementById('phone');
  var codeInput = document.getElementById('code');
  var msg = document.getElementById('msg');

  document.getElementById('title').textContent = portal === 'staff' ? 'ورود کارکنان' : 'ورود متقاضی';
  document.getElementById('sub').textContent =
    portal === 'staff'
      ? 'فقط برای کارکنانی که مدیر برایشان حساب ساخته است.'
      : 'با شماره موبایل و کد پیامکی وارد شوید.';

  function show(kind, text) {
    msg.textContent = '';
    if (!text) return;
    var box = document.createElement('div');
    box.className = kind;
    box.textContent = text;
    msg.appendChild(box);
  }

  if (portal === 'staff') document.getElementById('terms-row').hidden = true;
  phoneForm.addEventListener('submit', function (e) {
    e.preventDefault();
    if (portal !== 'staff' && !document.getElementById('terms').checked) { show('error', 'برای ادامه باید قوانین و حریم خصوصی را بپذیرید.'); return; }
    var btn = document.getElementById('phone-btn');
    btn.disabled = true;
    show('', '');
    api('/api/auth/request-code', { method: 'POST', body: { phone: phoneInput.value, portal: portal } })
      .then(function (r) {
        phoneForm.hidden = true;
        codeForm.hidden = false;
        codeInput.focus();
        show(r.dev ? 'notice' : 'ok', r.dev ? r.message : 'اگر شماره مجاز باشد، کد تأیید پیامک می‌شود.');
      })
      .catch(function (err) { show('error', err.message); })
      .then(function () { btn.disabled = false; });
  });

  codeForm.addEventListener('submit', function (e) {
    e.preventDefault();
    var btn = document.getElementById('code-btn');
    btn.disabled = true;
    show('', '');
    api('/api/auth/verify', { method: 'POST', body: { phone: phoneInput.value, code: codeInput.value, portal: portal } })
      .then(function (r) {
        if (r.portal === 'staff') {
          location.href = '/admin/plans.html';
        } else {
          location.href = nextUrl;
        }
      })
      .catch(function (err) { show('error', err.message); })
      .then(function () { btn.disabled = false; });
  });

  var pwForm = document.getElementById('pw-form');
  var toPw = document.getElementById('to-pw');
  var toCode = document.getElementById('to-code');

  function showMode(mode) {
    var pw = mode === 'pw';
    pwForm.hidden = !pw;
    phoneForm.hidden = pw;
    codeForm.hidden = true;
    toPw.hidden = pw;
    toCode.hidden = !pw;
    show('', '');
  }
  toPw.addEventListener('click', function () {
    document.getElementById('pw-phone').value = phoneInput.value;
    showMode('pw');
  });
  toCode.addEventListener('click', function () {
    phoneInput.value = document.getElementById('pw-phone').value;
    showMode('code');
  });

  pwForm.addEventListener('submit', function (e) {
    e.preventDefault();
    var btn = document.getElementById('pw-btn');
    btn.disabled = true;
    show('', '');
    api('/api/auth/login-password', {
      method: 'POST',
      body: { phone: document.getElementById('pw-phone').value, password: document.getElementById('pw').value, portal: portal }
    })
      .then(function (r) {
        location.href = r.portal === 'staff' ? '/admin/plans.html' : nextUrl;
      })
      .catch(function (err) { show('error', err.message); })
      .then(function () { btn.disabled = false; });
  });

  document.getElementById('back').addEventListener('click', function () {
    codeForm.hidden = true;
    phoneForm.hidden = false;
    codeInput.value = '';
    show('', '');
  });
})();
