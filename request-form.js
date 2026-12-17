'use strict';
// فرم درخواست خودرو با ۷ فیلد؛ هم در صفحهٔ اول و هم در صفحهٔ پشتیبانی استفاده می‌شود (نیازمند api.js و car-options.js)
window.RequestForm = (function () {
  var DRAFT = 'miaadReqDraft';

  function toLatin(v) {
    return String(v || '')
      .replace(/[۰-۹]/g, function (d) { return '۰۱۲۳۴۵۶۷۸۹'.indexOf(d); })
      .replace(/[٠-٩]/g, function (d) { return '٠١٢٣٤٥٦٧٨٩'.indexOf(d); });
  }
  function field(label, control, hint) {
    var kids = [el('span', { class: 'f-label', text: label }), control];
    if (hint) kids.push(el('small', { class: 'muted', text: hint }));
    return el('label', { class: 'rf-field' }, kids);
  }
  function select(id, placeholder, items) {
    var s = el('select', { id: id });
    s.appendChild(el('option', { value: '', text: placeholder }));
    items.forEach(function (it) { s.appendChild(el('option', { value: String(it), text: /^\d+$/.test(String(it)) ? toFa(it) : String(it) })); });
    return s;
  }
  function saveDraft(d) { try { sessionStorage.setItem(DRAFT, JSON.stringify(d)); } catch (e) {} }
  function loadDraft() { try { var v = sessionStorage.getItem(DRAFT); return v ? JSON.parse(v) : null; } catch (e) { return null; } }
  function clearDraft() { try { sessionStorage.removeItem(DRAFT); } catch (e) {} }

  function mount(box, opts) {
    opts = opts || {};
    var O = window.CarOptions;
    var dl = el('datalist', { id: 'rf-names-list' });
    O.names.forEach(function (n) { dl.appendChild(el('option', { value: n })); });
    var name = el('input', { id: 'rf-name', type: 'text', maxlength: '100', list: 'rf-names-list', autocomplete: 'off', placeholder: 'تایپ کنید یا از فهرست انتخاب کنید' });
    var trim = select('rf-trim', 'تیپ را انتخاب کنید', O.trimsFor(''));
    var color = select('rf-color', 'رنگ را انتخاب کنید', O.colors);
    var year = select('rf-year', 'سال ساخت را انتخاب کنید', O.years);
    var down = el('input', { id: 'rf-down', type: 'text', inputmode: 'numeric', dir: 'ltr', maxlength: '16', placeholder: 'مثلاً ۲۰۰٬۰۰۰٬۰۰۰' });
    var months = el('input', { id: 'rf-months', type: 'text', inputmode: 'numeric', dir: 'ltr', maxlength: '2', placeholder: 'بین ۶ تا ۳۶' });
    var notes = el('textarea', { id: 'rf-notes', rows: '3', maxlength: '1000', placeholder: 'هر توضیحی که فکر می‌کنید لازم است بنویسید' });
    var msg = el('div', { role: 'status', class: 'rf-msg' });
    var btn = el('button', { class: 'btn primary rf-submit', type: 'submit', text: 'ثبت درخواست' });
    var form = el('form', { class: 'rf-form', novalidate: 'novalidate' }, [
      dl,
      field('۱. نام خودرو', name),
      field('۲. تیپ', trim),
      field('۳. رنگ', color),
      field('۴. سال ساخت', year),
      field('۵. پیش‌پرداخت پیشنهادی (تومان)', down),
      field('۶. مدت بازپرداخت (تعداد ماه)', months, 'برای خرید نقدی خالی بگذارید.'),
      field('۷. توضیحات', notes),
      btn, msg
    ]);
    box.textContent = '';
    box.appendChild(form);

    function refreshTrims() {
      var keep = trim.value;
      trim.textContent = '';
      trim.appendChild(el('option', { value: '', text: 'تیپ را انتخاب کنید' }));
      O.trimsFor(name.value.trim()).forEach(function (t) { trim.appendChild(el('option', { value: t, text: t })); });
      if (keep) trim.value = keep;
    }
    name.addEventListener('input', refreshTrims);
    name.addEventListener('change', refreshTrims);
    // جداکنندهٔ هزارگان هنگام تایپ
    down.addEventListener('input', function () {
      var d = toLatin(down.value).replace(/\D/g, '');
      down.value = d ? toFa(Number(d).toLocaleString('en-US').replace(/,/g, '٬')) : '';
    });
    months.addEventListener('input', function () { months.value = toLatin(months.value).replace(/\D/g, '').slice(0, 2); });

    function collect() {
      return {
        carName: name.value.replace(/\s+/g, ' ').trim(),
        trim: trim.value, color: color.value, year: year.value,
        downPayment: toLatin(down.value).replace(/\D/g, ''),
        months: toLatin(months.value).replace(/\D/g, ''),
        details: notes.value.trim()
      };
    }
    function fill(d) {
      name.value = d.carName || ''; refreshTrims();
      trim.value = d.trim || ''; color.value = d.color || ''; year.value = d.year || '';
      down.value = d.downPayment ? toFa(Number(d.downPayment).toLocaleString('en-US').replace(/,/g, '٬')) : '';
      months.value = d.months || ''; notes.value = d.details || '';
    }
    function say(kind, text) { msg.textContent = ''; if (text) msg.appendChild(el('div', { class: kind, text: text })); }

    var draft = loadDraft();
    if (opts.prefillName && !draft) { name.value = opts.prefillName; refreshTrims(); }
    if (draft) {
      fill(draft);
      api('/api/me').then(function (me) {
        if (me.portal === 'customer') say('ok', 'وارد شدید. اطلاعات شما حفظ شده است؛ دکمهٔ «ثبت درخواست» را بزنید.');
      }).catch(function () {});
    }

    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var d = collect();
      if (d.carName.length < 2) { say('error', 'نام خودرو را وارد کنید.'); name.focus(); return; }
      if (d.months && (Number(d.months) < 6 || Number(d.months) > 36)) { say('error', 'مدت بازپرداخت باید بین ۶ تا ۳۶ ماه باشد.'); months.focus(); return; }
      if (opts.extra) {
        var x = opts.extra();
        if (x.error) { say('error', x.error); return; }
        for (var k in x.body) d[k] = x.body[k];
      }
      btn.disabled = true; say('', '');
      api(opts.endpoint || '/api/my/car-requests', { method: 'POST', body: d }).then(function () {
        if (!opts.endpoint) clearDraft();
        form.reset(); refreshTrims();
        say('ok', opts.doneText || 'درخواست شما ثبت شد. همکاران ما در کمتر از ۲۴ ساعت با شما تماس می‌گیرند.');
        if (opts.onDone) opts.onDone();
      }).catch(function (err) {
        if (err.status === 401 && !opts.endpoint) {
          saveDraft(d);
          say('error', 'برای ثبت درخواست ابتدا وارد شوید. در حال انتقال به صفحهٔ ورود...');
          setTimeout(function () { location.href = '/login.html?next=' + encodeURIComponent(opts.nextUrl || '/'); }, 900);
          return;
        }
        say('error', err.message);
      }).then(function () { btn.disabled = false; });
    });
    return { fill: fill };
  }
  return { mount: mount };
})();
