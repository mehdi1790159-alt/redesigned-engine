'use strict';
(function () {
  var $ = function (id) { return document.getElementById(id); };
  var code = new URLSearchParams(location.search).get('a') || '';
  var base = '/api/my/applications/' + encodeURIComponent(code);
  var MAX = 1500 * 1024;

  function say(box, kind, text) {
    box.textContent = '';
    if (text) box.appendChild(el('div', { class: kind, text: text }));
  }

  function readFile(file) {
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onload = function () { resolve(r.result); };
      r.onerror = function () { reject(new Error('خواندن فایل انجام نشد.')); };
      r.readAsDataURL(file);
    });
  }

  // عکس‌های گوشی بزرگ‌اند؛ قبل از ارسال کوچک و فشرده می‌شوند
  function toJpeg(drawable, w, h) {
    var k = Math.min(1, 1800 / Math.max(w, h));
    var c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w * k));
    c.height = Math.max(1, Math.round(h * k));
    c.getContext('2d').drawImage(drawable, 0, 0, c.width, c.height);
    var q = 0.85;
    var out = c.toDataURL('image/jpeg', q);
    while (out.length * 0.75 > MAX && q > 0.4) { q -= 0.15; out = c.toDataURL('image/jpeg', q); }
    return out;
  }

  // اگر عکس کوچک است همان‌طور فرستاده می‌شود؛ وگرنه کوچک و فشرده می‌شود
  function shrink(file) {
    var fail = new Error('این تصویر خوانده نشد. عکس را با فرمت JPG یا PNG بفرستید یا از عکس صفحهٔ گوشی (اسکرین‌شات) استفاده کنید.');
    if (file.size <= MAX * 0.7) return readFile(file);
    function viaImage() {
      return readFile(file).then(function (src) {
        return new Promise(function (resolve, reject) {
          var img = new Image();
          img.onload = function () {
            try { resolve(toJpeg(img, img.width, img.height)); } catch (e) { reject(fail); }
          };
          img.onerror = function () { reject(fail); };
          img.src = src;
        });
      });
    }
    if (window.createImageBitmap) {
      return createImageBitmap(file).then(function (bmp) {
        try { return toJpeg(bmp, bmp.width, bmp.height); } catch (e) { return viaImage(); }
      }, function () { return viaImage(); });
    }
    return viaImage();
  }

  function upload(slot, file, msg, btnBox) {
    msg.textContent = '';
    var p;
    if (file.type === 'application/pdf') {
      if (file.size > MAX) return Promise.reject(new Error('حجم PDF باید کمتر از ۱٫۵ مگابایت باشد.'));
      p = readFile(file);
    } else if (/^image\/(jpeg|png|webp)$/.test(file.type)) {
      p = shrink(file);
    } else {
      return Promise.reject(new Error('فقط تصویر یا PDF پذیرفته می‌شود.'));
    }
    return p.then(function (dataUrl) {
      return api(base + '/documents', { method: 'POST', body: { slotKey: slot.key, name: file.name, dataUrl: dataUrl } });
    });
  }

  function render(d) {
    var a = d.application;
    $('car-line').textContent = a.carTitle;
    var box = $('slots');
    box.textContent = '';
    $('notice').textContent = '';
    if (a.status === 'needs_fix' && a.staffNote) $('notice').appendChild(el('div', { class: 'error', text: 'نیاز به اصلاح: ' + a.staffNote }));
    var editable = d.documents.editable;
    if (!editable) $('notice').appendChild(el('div', { class: 'ok', text: a.stage === 'documents' ? 'مدارک ارسال شده و در انتظار بررسی است.' : 'مرحلهٔ مدارک تمام شده است.' }));
    var ready = true;
    d.documents.slots.forEach(function (s) {
      if (s.required && s.files.length === 0) ready = false;
      var msg = el('div', { role: 'status' });
      var list = el('ul', { class: 'stack' });
      s.files.forEach(function (f) {
        var li = el('li', { class: 'row' }, [el('span', { text: f.name || 'فایل' })]);
        if (editable) {
          var del = el('button', { class: 'btn small', type: 'button', text: 'حذف' });
          del.addEventListener('click', function () {
            del.disabled = true;
            api(base + '/documents/' + f.id, { method: 'DELETE', body: {} }).then(load).catch(function (e) { del.disabled = false; say(msg, 'error', e.message); });
          });
          li.appendChild(del);
        }
        list.appendChild(li);
      });
      var card = el('section', { class: 'card stack' }, [
        el('h2', { text: s.title + (s.required ? ' *' : '') }),
        s.description ? el('p', { class: 'muted', text: s.description }) : el('span'),
        list
      ]);
      if (editable && s.files.length < s.maxFiles) {
        var input = el('input', { type: 'file', accept: s.accept === 'pdf' ? 'application/pdf' : (s.accept === 'image' ? 'image/*' : 'image/*,application/pdf') });
        input.addEventListener('change', function () {
          var file = input.files && input.files[0];
          if (!file) return;
          input.disabled = true;
          say(msg, 'ok', 'در حال بارگذاری...');
          upload(s, file, msg).then(load).catch(function (e) { input.disabled = false; input.value = ''; say(msg, 'error', e.message); });
        });
        card.appendChild(input);
      }
      card.appendChild(msg);
      box.appendChild(card);
    });
    $('send-box').hidden = !editable;
    $('send-btn').disabled = !ready;
    if (editable && !ready) say($('send-msg'), 'muted', 'ابتدا همهٔ مدارک ستاره‌دار را بارگذاری کنید.');
    else say($('send-msg'), '', '');
  }

  function load() {
    return api(base + '/case').then(function (d) { render(d); }).catch(function (e) {
      $('load-error').textContent = '';
      $('load-error').appendChild(el('div', { class: 'error', text: e.message }));
    }).then(function () { $('loading').hidden = true; });
  }

  $('send-btn').addEventListener('click', function () {
    var b = $('send-btn');
    b.disabled = true;
    api(base + '/documents-submit', { method: 'POST', body: {} })
      .then(load)
      .catch(function (e) { b.disabled = false; say($('send-msg'), 'error', e.message); });
  });

  load();
})();
