'use strict';
(function () {
  var box = document.getElementById('info');
  fetch('/api/contact-info', { credentials: 'same-origin' }).then(function (r) { return r.json(); }).then(function (c) {
    box.textContent = '';
    function line(label, node) { var p = document.createElement('p'); p.appendChild(document.createTextNode(label + ': ')); p.appendChild(node); box.appendChild(p); }
    function t(x, ltr) { var s = document.createElement('span'); s.textContent = x; if (ltr) s.setAttribute('dir', 'ltr'); return s; }
    var any = false;
    if (c.phone) { any = true; var a = document.createElement('a'); a.href = 'tel:' + c.phone.replace(/[^\d+]/g, ''); a.textContent = c.phone.replace(/\D/g, '').replace(/^(0\d{2})(\d+)$/, '$1-$2') || c.phone; a.setAttribute('dir', 'ltr'); line('تلفن', a); }
    if (c.whatsapp) { any = true; var w = document.createElement('a'); w.href = 'https://wa.me/' + c.whatsapp.replace(/^\+/, ''); w.target = '_blank'; w.rel = 'noopener'; w.textContent = 'ارسال پیام در واتساپ'; line('واتساپ', w); }
    if (c.instagram) { any = true; if (/^[A-Za-z0-9._]+$/.test(c.instagram)) { var ig = document.createElement('a'); ig.href = 'https://instagram.com/' + c.instagram; ig.target = '_blank'; ig.rel = 'noopener'; ig.textContent = '@' + c.instagram; ig.setAttribute('dir', 'ltr'); line('اینستاگرام', ig); } else { line('اینستاگرام', t(c.instagram)); } }
    if (c.address) { any = true; line('نشانی', t(c.address)); }
    if (c.hours) { any = true; line('ساعت کاری', t(c.hours)); }
    if (!any) box.textContent = 'اطلاعات تماس به‌زودی در این بخش درج می‌شود.';
  }).catch(function () { box.textContent = 'اطلاعات تماس در دسترس نیست.'; });
})();
