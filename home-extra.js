'use strict';
(function () {
  var $ = function (id) { return document.getElementById(id); };

  // فرم درخواست خودرو (۷ کشو)
  if ($('req-mount') && window.RequestForm) window.RequestForm.mount($('req-mount'), { nextUrl: '/#request' });

  // اینستاگرام و ربات تلگرام از تنظیمات مدیر
  fetch('/api/contact-info', { credentials: 'same-origin' }).then(function (r) { return r.json(); }).then(function (c) {
    function link(box, label, href, text) {
      box.textContent = '';
      var s = document.createElement('span'); s.textContent = label; box.appendChild(s);
      var a = document.createElement('a'); a.href = href; a.target = '_blank'; a.rel = 'noopener'; a.textContent = text; a.setAttribute('dir', 'ltr');
      box.appendChild(document.createTextNode(' ')); box.appendChild(a);
    }
    if (c.instagram && /^[A-Za-z0-9._]+$/.test(c.instagram)) link($('cb-ig'), 'اینستاگرام', 'https://instagram.com/' + c.instagram, '@' + c.instagram);
    if (c.telegram && /^[A-Za-z0-9_]{4,40}$/.test(c.telegram)) { $('cb-tg').hidden = false; link($('cb-tg'), 'ربات تلگرام', 'https://t.me/' + c.telegram, '@' + c.telegram); }
  }).catch(function () {});
})();
