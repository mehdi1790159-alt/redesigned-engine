'use strict';
// مدیریت تصاویر هر خودرو: افزودن (فشرده‌سازی خودکار)، حذف، عکس اصلی
window.Gallery = (function () {
  var MAX = 480 * 1024;

  function readFile(file) {
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onload = function () { resolve(r.result); };
      r.onerror = function () { reject(new Error('خواندن فایل انجام نشد.')); };
      r.readAsDataURL(file);
    });
  }

  function toJpeg(drawable, w, h) {
    var k = Math.min(1, 1400 / Math.max(w, h));
    var c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w * k));
    c.height = Math.max(1, Math.round(h * k));
    c.getContext('2d').drawImage(drawable, 0, 0, c.width, c.height);
    var q = 0.85;
    var out = c.toDataURL('image/jpeg', q);
    while (out.length * 0.75 > MAX && q > 0.35) { q -= 0.1; out = c.toDataURL('image/jpeg', q); }
    return out;
  }

  function prepare(file) {
    var fail = new Error('این تصویر خوانده نشد. تصویر JPG یا PNG بدهید.');
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) return Promise.reject(fail);
    function viaImage() {
      return readFile(file).then(function (src) {
        return new Promise(function (resolve, reject) {
          var img = new Image();
          img.onload = function () { try { resolve(toJpeg(img, img.width, img.height)); } catch (e) { reject(fail); } };
          img.onerror = function () { reject(fail); };
          img.src = src;
        });
      });
    }
    if (window.createImageBitmap) {
      return createImageBitmap(file).then(function (b) { try { return toJpeg(b, b.width, b.height); } catch (e) { return viaImage(); } }, viaImage);
    }
    return viaImage();
  }

  function build(car) {
    var base = '/api/admin/cars/' + car.id + '/images';
    var box = el('div', { class: 'stack' });
    var msg = el('div', { role: 'status' });
    var open = el('button', { class: 'btn small', type: 'button', text: 'تصاویر (' + toFa((car.images || []).length) + ')' });
    var area = el('div', { class: 'stack' });
    area.hidden = true;
    open.addEventListener('click', function () { area.hidden = !area.hidden; });

    function reloadList() {
      api('/api/admin/cars').then(function (r) {
        var c = r.cars.filter(function (x) { return x.id === car.id; })[0];
        car.images = c ? (c.images || []) : [];
        draw();
        open.textContent = 'تصاویر (' + toFa(car.images.length) + ')';
      }).catch(function (e) { say('error', e.message); });
    }
    function say(kind, text) { msg.textContent = ''; if (text) msg.appendChild(el('div', { class: kind, text: text })); }

    function draw() {
      area.textContent = '';
      var row = el('div', { class: 'row thumbs-admin' });
      (car.images || []).forEach(function (u, i) {
        var id = u.split('/').pop();
        var del = el('button', { class: 'btn small', type: 'button', text: 'حذف' });
        del.addEventListener('click', function () {
          del.disabled = true;
          api(base + '/' + id, { method: 'DELETE', body: {} }).then(reloadList).catch(function (e) { del.disabled = false; say('error', e.message); });
        });
        var parts = [el('img', { class: 'thumb', src: u, alt: '' }), del];
        if (i > 0) {
          var cov = el('button', { class: 'btn small', type: 'button', text: 'عکس اصلی' });
          cov.addEventListener('click', function () {
            cov.disabled = true;
            api(base + '/' + id + '/cover', { method: 'POST', body: {} }).then(reloadList).catch(function (e) { cov.disabled = false; say('error', e.message); });
          });
          parts.push(cov);
        } else {
          parts.push(el('span', { class: 'badge on', text: 'عکس اصلی' }));
        }
        row.appendChild(el('div', { class: 'stack thumb-box' }, parts));
      });
      area.appendChild(row);
      if ((car.images || []).length < 8) {
        var input = el('input', { type: 'file', accept: 'image/*', multiple: 'multiple' });
        input.addEventListener('change', function () {
          var files = Array.prototype.slice.call(input.files || []);
          if (!files.length) return;
          input.disabled = true;
          say('ok', 'در حال بارگذاری...');
          files.reduce(function (p, f) {
            return p.then(function () {
              return prepare(f).then(function (d) { return api(base, { method: 'POST', body: { dataUrl: d } }); });
            });
          }, Promise.resolve()).then(function () { say('', ''); reloadList(); })
            .catch(function (e) { input.disabled = false; say('error', e.message); reloadList(); });
        });
        area.appendChild(el('label', { text: 'افزودن تصویر (تا ۸ تصویر؛ افقی و بدون پلاک بهتر است)' }, [input]));
      }
    }
    draw();
    box.appendChild(open);
    box.appendChild(area);
    box.appendChild(msg);
    return box;
  }
  return { build: build };
})();
