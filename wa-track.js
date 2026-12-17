(function () {
  'use strict';
  // شمارش کلیک روی لینک‌های واتساپ (بدون ذخیرهٔ هیچ اطلاعات شخصی)
  function src(a) {
    var p = location.pathname;
    if (a.closest && a.closest('footer')) return 'footer';
    if (p.indexOf('/car') === 0) return 'car';
    if (p.indexOf('/contact') === 0) return 'contact';
    if (p === '/' || p === '/index.html') return 'home';
    return 'other';
  }
  document.addEventListener('click', function (e) {
    var a = e.target && e.target.closest ? e.target.closest('a[href*="wa.me/"]') : null;
    if (!a) return;
    try {
      var body = { src: src(a) };
      var id = parseInt(new URLSearchParams(location.search).get('id'), 10);
      if (body.src === 'car' && id > 0) body.carId = id;
      fetch('/api/wa-click', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), keepalive: true }).catch(function () {});
    } catch (err) {}
  }, true);
})();
