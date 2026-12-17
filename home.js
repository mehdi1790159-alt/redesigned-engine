'use strict';
(function () {
  var $ = function (id) { return document.getElementById(id); };

  // کمترین قسط: با حداقل پیش‌پرداخت و بلندترین مدت هر طرح؛ ارزان‌ترین نتیجه بین طرح‌ها
  function cheapest(car, plans) {
    var best = null;
    plans.forEach(function (p) {
      var out = Calc.compute({ price: car.price, down: Calc.minDown(car.price, p), months: p.maxMonths, plan: p });
      if (out.ok && (!best || out.installment < best.installment)) {
        best = { installment: out.installment, months: p.maxMonths, interval: p.intervalMonths, down: out.minDown };
      }
    });
    return best;
  }

  function row(label, value) {
    return el('div', { class: 'sc-row' }, [el('span', { class: 'muted', text: label }), el('strong', { text: value })]);
  }

  function slide(c, plans) {
    var ghost = (c.title.split(/\s+/)[0] || '').slice(0, 10);
    var media = el('a', { class: 'sc-stage', href: '/car.html?id=' + c.id, 'aria-label': 'صفحهٔ ' + c.title }, [el('span', { class: 'sc-ghost', 'aria-hidden': 'true', text: ghost })]);
    if (c.imageUrl) media.appendChild(el('img', { class: 'sc-img', src: c.imageUrl, alt: c.title, loading: 'lazy', draggable: 'false' }));
    else media.appendChild(el('img', { class: 'sc-img sc-noimg', src: '/logo.jpg', alt: '', draggable: 'false' }));
    var best = cheapest(c, plans);
    var info = [el('h4', { text: c.title })];
    if (c.trim) info.push(row('تیپ', c.trim));
    if (c.modelYear) info.push(row('سال ساخت', toFa(c.modelYear)));
    if (c.condition === 'used' && c.mileageKm !== null && c.mileageKm !== undefined) info.push(row('کارکرد', Calc.format(c.mileageKm) + ' کیلومتر'));
    info.push(row('قیمت', Calc.format(c.price) + ' تومان'));
    if (best) {
      info.push(row('پیش‌پرداخت از', Calc.format(best.down) + ' تومان'));
      info.push(row('کمترین قسط', Calc.format(best.installment) + ' تومان ' + (best.interval === 1 ? 'در ماه' : 'هر ' + toFa(best.interval) + ' ماه') + ' (' + toFa(best.months) + ' ماهه)'));
    } else {
      info.push(row('اقساط', 'برای اطلاع تماس بگیرید'));
    }
    info.push(el('a', { class: 'btn primary', href: '/car.html?id=' + c.id, text: 'مشخصات و ماشین‌حساب' }));
    return el('article', { class: 'sc-slide' }, [media, el('div', { class: 'sc-info' }, info)]);
  }

  function setup(box, list, plans) {
    if (!list.length) return false;
    box.hidden = false;
    var track = box.querySelector('.sc-track');
    list.forEach(function (c) { track.appendChild(slide(c, plans)); });
    var step = function (dir) {
      // در صفحهٔ راست‌به‌چپ، حرکت به «بعدی» یعنی اسکرول به سمت چپ (مقدار منفی)
      track.scrollBy({ left: -dir * Math.max(240, track.clientWidth * 0.8), behavior: 'smooth' });
    };
    box.querySelector('.sc-next').addEventListener('click', function () { step(1); });
    box.querySelector('.sc-prev').addEventListener('click', function () { step(-1); });
    track.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowLeft') { step(1); e.preventDefault(); }
      if (e.key === 'ArrowRight') { step(-1); e.preventDefault(); }
    });
    // کشیدن با ماوس
    var down = false, sx = 0, sl = 0, moved = false;
    track.addEventListener('pointerdown', function (e) {
      if (e.pointerType !== 'mouse') return;
      down = true; moved = false; sx = e.clientX; sl = track.scrollLeft;
    });
    window.addEventListener('pointermove', function (e) {
      if (!down) return;
      var dx = e.clientX - sx;
      if (Math.abs(dx) > 4) { moved = true; track.classList.add('drag'); }
      track.scrollLeft = sl - dx;
    });
    window.addEventListener('pointerup', function () { down = false; track.classList.remove('drag'); });
    track.addEventListener('click', function (e) { if (moved) { e.preventDefault(); moved = false; } }, true);
    return true;
  }

  Promise.all([api('/api/cars'), api('/api/plans').catch(function () { return { plans: [] }; })])
    .then(function (r) {
      var cars = r[0].cars, plans = r[1].plans || [];
      var a = setup($('sc-new'), cars.filter(function (c) { return c.condition === 'new'; }), plans);
      var b = setup($('sc-used'), cars.filter(function (c) { return c.condition === 'used'; }), plans);
      $('cars-empty').hidden = a || b;
      var boxes = { new: a ? $('sc-new') : null, used: b ? $('sc-used') : null };
      var tabs = document.querySelectorAll('.tabs .tab');
      Array.prototype.forEach.call(tabs, function (t) {
        t.addEventListener('click', function () {
          var f = t.getAttribute('data-f');
          Array.prototype.forEach.call(tabs, function (x) { x.classList.toggle('on', x === t); });
          Object.keys(boxes).forEach(function (k) { if (boxes[k]) boxes[k].hidden = !(f === 'all' || f === k); });
        });
      });
      if (window.Anim) window.Anim.refresh();
    })
    .catch(function (err) { $('cars-error').appendChild(el('div', { class: 'error', text: err.message })); })
    .then(function () { $('cars-loading').hidden = true; });
})();
