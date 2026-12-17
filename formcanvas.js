'use strict';
// نمایش برگهٔ فرم با مقدارها و امضا روی تصویر A4 (متقاضی و کارکنان از همین استفاده می‌کنند)
window.FormCanvas = (function () {
  var FONT = 'Tahoma, "Segoe UI", Arial, sans-serif';
  var cache = {};

  function loadImage(src) {
    if (cache[src]) return cache[src];
    cache[src] = new Promise(function (resolve, reject) {
      var img = new Image();
      img.onload = function () { resolve(img); };
      img.onerror = function () { delete cache[src]; reject(new Error('تصویر فرم بارگذاری نشد.')); };
      img.src = src;
    });
    return cache[src];
  }

  // مقدار نمایشی یک فیلد: خودکار از پرونده یا پاسخ متقاضی
  function valueOf(form, field, prefill) {
    if (field.prefill && prefill && prefill[field.prefill]) {
      var p = prefill[field.prefill];
      return p.kind === 'num' ? Labels.format(p.v) : toFa(String(p.v));
    }
    var a = form.answers ? form.answers[field.key] : '';
    if (a === undefined || a === null) return '';
    var s = String(a).split('\n')[0];
    return field.type === 'select' ? s : toFa(s);
  }

  function drawText(ctx, text, cx, cy, maxW, px) {
    var size = px;
    ctx.font = size + 'px ' + FONT;
    var w = ctx.measureText(text).width;
    if (w > maxW && w > 0) {
      size = Math.max(px * 0.55, px * maxW / w);
      ctx.font = size + 'px ' + FONT;
    }
    ctx.fillText(text, cx, cy, maxW);
  }

  // canvas را با تصویر برگه، متن‌ها و امضا می‌کشد
  function render(canvas, form, prefill, templateUrl) {
    if (!form.hasTemplate || !form.templateW || !form.templateH) return Promise.resolve(false);
    return loadImage(templateUrl).then(function (img) {
      var W = form.templateW;
      var H = form.templateH;
      canvas.width = W;
      canvas.height = H;
      var ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, W, H);
      ctx.fillStyle = '#111';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      try { ctx.direction = 'rtl'; } catch (e) { /* مرورگر قدیمی */ }
      (form.fields || []).forEach(function (f) {
        if (!f.place) return;
        var v = valueOf(form, f, prefill);
        if (!v) return;
        drawText(ctx, v, f.place.x / 100 * W, f.place.y / 100 * H, f.place.w / 100 * W, f.place.size / 100 * W);
      });
      if (form.signature && form.signatureBox) {
        return loadImage(form.signature).then(function (sig) {
          var b = form.signatureBox;
          var bx = b.x / 100 * W;
          var by = b.y / 100 * H;
          var bw = b.w / 100 * W;
          var bh = b.h / 100 * H;
          var k = Math.min(bw / sig.naturalWidth, bh / sig.naturalHeight);
          var dw = sig.naturalWidth * k;
          var dh = sig.naturalHeight * k;
          ctx.drawImage(sig, bx + (bw - dw) / 2, by + (bh - dh) / 2, dw, dh);
          return true;
        });
      }
      return true;
    });
  }

  return { render: render, valueOf: valueOf };
})();
