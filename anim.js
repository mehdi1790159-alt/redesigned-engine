'use strict';
// انیمیشن ظاهر شدن هنگام اسکرول و شمارنده‌های متحرک (بدون کتابخانه؛ با احترام به تنظیم «کاهش حرکت»)
(function () {
  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var SELECTORS = ['.hx-copy > *', '.stats .stat', '.section > *', '.hsec-head', '.step-card', '.why-list li', '.why-panel', '.faq details', '.gift-band', '.cta-band', '.req-side > *', '.request-box', '.timeline li', '.day-steps li', '.sc-slide', '.detail-wrap > *', '.login-grid .card', '.page > .card'];
  var seen = typeof WeakSet === 'function' ? new WeakSet() : null;
  var io = null;

  function toFa(n) { return Number(n).toLocaleString('fa-IR', { maximumFractionDigits: 0, useGrouping: false }); }

  function count(node) {
    var target = Number(node.getAttribute('data-count'));
    if (!isFinite(target)) return;
    if (reduce) { node.textContent = toFa(target); return; }
    var t0 = null, dur = 1400;
    function tick(t) {
      if (t0 === null) t0 = t;
      var p = Math.min(1, (t - t0) / dur);
      var e = 1 - Math.pow(1 - p, 3);
      node.textContent = toFa(Math.round(target * e));
      if (p < 1) requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  }

  function show(el) {
    el.classList.add('in');
    var c = el.querySelectorAll ? el.querySelectorAll('[data-count]') : [];
    Array.prototype.forEach.call(c, count);
    if (el.hasAttribute && el.hasAttribute('data-count')) count(el);
    if (io) io.unobserve(el);
  }

  function refresh() {
    if (!('IntersectionObserver' in window)) return;
    if (!io) {
      io = new IntersectionObserver(function (entries) {
        entries.forEach(function (e) { if (e.isIntersecting) show(e.target); });
      }, { threshold: 0.12, rootMargin: '0px 0px -6% 0px' });
    }
    SELECTORS.forEach(function (sel) {
      var list = document.querySelectorAll(sel);
      Array.prototype.forEach.call(list, function (el, i) {
        if (seen && seen.has(el)) return;
        if (seen) seen.add(el);
        el.classList.add('reveal');
        el.style.transitionDelay = Math.min(i % 6, 5) * 70 + 'ms';
        io.observe(el);
      });
    });
  }

  // تیره‌تر شدن تدریجی پس‌زمینه هنگام اسکرول تا نوشته‌ها خوانا بمانند
  if (document.body && document.body.classList.contains('home')) {
    var ticking = false;
    var setDim = function () {
      ticking = false;
      var y = window.pageYOffset || 0;
      var d = Math.min(0.86, 0.12 + (y / 650) * 0.74);
      document.documentElement.style.setProperty('--dim', d.toFixed(3));
    };
    window.addEventListener('scroll', function () {
      if (!ticking) { ticking = true; window.requestAnimationFrame(setDim); }
    }, { passive: true });
    setDim();
  }

  if (!('IntersectionObserver' in window)) {
    // مرورگر قدیمی: همه‌چیز بدون انیمیشن نمایش داده می‌شود
    Array.prototype.forEach.call(document.querySelectorAll('[data-count]'), function (n) { n.textContent = toFa(n.getAttribute('data-count')); });
    return;
  }
  document.documentElement.classList.add('anim');
  refresh();
  window.addEventListener('load', function () { setTimeout(refresh, 400); });
  window.Anim = { refresh: refresh };
})();
