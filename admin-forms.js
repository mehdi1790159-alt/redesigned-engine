'use strict';
(function () {
  var $ = function (id) { return document.getElementById(id); };
  var SECTIONS = [{"title": "ثبت و تشکیل پرونده", "owner": "فروش و پرونده", "fields": [{"label": "انتخاب خودرو و شرایط پرداخت با متقاضی بررسی شد", "type": "check"}, {"label": "شرایط توافق‌شده (پیش‌پرداخت، مدت، طرح)", "type": "text"}, {"label": "خلاصهٔ تماس‌ها و تعهدات متقاضی", "type": "text"}, {"label": "کاتالوگ و فرم‌ها برای متقاضی ارسال شد", "type": "check"}, {"label": "پروندهٔ اولیهٔ کامل به مسئول اسناد تحویل شد", "type": "check"}]}, {"title": "پیگیری و هماهنگی مشتری", "owner": "پیگیری و هماهنگی مشتری", "fields": [{"label": "نواقص فرم و مدارک پیگیری شد", "type": "check"}, {"label": "حضور متقاضی و کارشناس مورد اعتمادش تأیید شد", "type": "check"}, {"label": "برنامهٔ روز معامله به متقاضی اطلاع داده شد", "type": "check"}, {"label": "پیش‌نویس قرارداد و پیش‌فاکتور از مسیر امن ارسال شد", "type": "check"}, {"label": "توضیحات", "type": "text"}]}, {"title": "کنترل مدارک و قرارداد", "owner": "اسناد و قرارداد", "fields": [{"label": "اسکن مدارک خودرو با مشخصات ثبت‌شده تطبیق داده شد", "type": "check"}, {"label": "هویت متقاضی و کامل بودن مدارک بررسی شد", "type": "check"}, {"label": "اعتبار وکالت‌نامه بررسی شد (یا خودرو مالکیت مستقیم شرکت است)", "type": "check"}, {"label": "تاریخ پایان اعتبار وکالت (در صورت وجود)", "type": "text"}, {"label": "قرارداد و پیش‌فاکتور تفکیکی آماده شد", "type": "check"}, {"label": "توضیحات", "type": "text"}]}, {"title": "گزارش کارشناسی", "owner": "عملیات و میدانی", "fields": [{"label": "ساعت شروع", "type": "text"}, {"label": "ساعت پایان", "type": "text"}, {"label": "کارشناس مورد اعتماد متقاضی حضور داشت", "type": "check"}, {"label": "گزارش و مغایرت‌ها ثبت شد", "type": "check"}, {"label": "مغایرت‌ها (اگر نیست بنویسید: ندارد)", "type": "text"}, {"label": "تصمیم متقاضی", "type": "select"}]}, {"title": "کنترل مالی و چک‌ها", "owner": "مالی و چک", "fields": [{"label": "مبلغ قرارداد و پیش‌فاکتور با پرداخت مورد انتظار مطابقت دارد", "type": "check"}, {"label": "واریزی از مسیر بانکی معتبر دیده و استعلام شد", "type": "check"}, {"label": "رسید رسمی پس از تأیید وجه صادر شد", "type": "check"}, {"label": "مشخصات چک‌ها بررسی شد (در صورت خرید اقساطی)", "type": "check"}, {"label": "وضعیت چک‌ها در سامانهٔ صیاد ثبت و تأیید شد (در صورت شمول)", "type": "check"}, {"label": "سررسیدها و تعهدات اقساطی ثبت شد", "type": "check"}, {"label": "هیچ مغایرت حل‌نشده‌ای وجود ندارد", "type": "check"}, {"label": "توضیحات", "type": "text"}]}, {"title": "آماده‌سازی دفترخانه و پلاک", "owner": "اسناد و قرارداد / عملیات", "fields": [{"label": "قرارداد نهایی امضاشده با پرونده تطبیق داده شد", "type": "check"}, {"label": "هویت‌ها بررسی شد", "type": "check"}, {"label": "اصل مدارک از گاوصندوق خارج و ثبت شد", "type": "check"}, {"label": "شمارهٔ رسید خروج اسناد", "type": "text"}, {"label": "اعتبار وکالت دوباره کنترل شد (در صورت وجود)", "type": "check"}, {"label": "اختیار نمایندهٔ شرکت مستند شد", "type": "check"}, {"label": "متن وکالت متقاضی قبل از امضا تأیید شد (در صورت وجود)", "type": "check"}]}, {"title": "چک‌لیست تحویل خودرو", "owner": "عملیات و میدانی", "fields": [{"label": "خودرو با قرارداد مطابقت دارد", "type": "check"}, {"label": "کارکرد و ظاهر بررسی شد", "type": "check"}, {"label": "کلیدها و ملحقات تحویل شد", "type": "check"}, {"label": "مدارک و اسناد پلاک و انتقال تحویل شد", "type": "check"}, {"label": "رسیدهای مالی تحویل شد", "type": "check"}, {"label": "بیمهٔ بدنه انجام و مدارکش بایگانی شد", "type": "check"}, {"label": "صورت‌جلسهٔ تحویل توسط دو طرف امضا شد", "type": "check"}, {"label": "تاریخ و ساعت تحویل", "type": "text"}]}, {"title": "تحویل چک‌ها و مدارک به مدیرعامل", "owner": "عملیات و میدانی", "fields": [{"label": "همهٔ اصل مدارک بازگردانده و تطبیق داده شد", "type": "check"}, {"label": "چک‌ها و مدارک با رسید به مدیرعامل تحویل شد", "type": "check"}, {"label": "صورت‌جلسه امضا شد", "type": "check"}]}, {"title": "کنترل کیفیت و تأیید نهایی", "owner": "مدیرعامل", "fields": [{"label": "همهٔ مراحل کامل شده است", "type": "check"}, {"label": "امور مالی کامل و بدون مغایرت است", "type": "check"}, {"label": "مدارک و اسناد کامل است", "type": "check"}, {"label": "بیمه انجام شده است", "type": "check"}, {"label": "تحویل کامل شده است", "type": "check"}, {"label": "شکایت حل‌نشده‌ای وجود ندارد", "type": "check"}, {"label": "توضیحات مدیرعامل", "type": "text"}]}];
  var fa = function (s) { return String(s === undefined || s === null ? '' : s).replace(/\d/g, function (d) { return '۰۱۲۳۴۵۶۷۸۹'[d]; }); };
  var D = { app: '', name: '', phone: '', car: '', chassis: '', engine: '', plate: '', color: '', mileage: '', visit: '', price: '', down: '', count: '', inst: '' };

  function line(label, val) { return el('div', { class: 'fm-line' }, [el('span', { class: 'fm-l', text: label }), el('span', { class: 'fm-v', text: val || '' })]); }
  function head(title, sub) {
    return el('div', { class: 'fm-head' }, [el('div', { class: 'fm-title', text: title }), el('div', { class: 'fm-sub', text: 'میعاد خودرو' + (sub ? ' — ' + sub : '') }),
      el('div', { class: 'fm-meta' }, [line('پرونده', D.app ? fa(D.app) : ''), line('متقاضی', D.name), line('خودرو', D.car), line('زمان بازدید', D.visit)])]);
  }
  function sign(items) { return el('div', { class: 'fm-sign' }, items.map(function (t) { return el('div', { class: 'fm-sbox' }, [el('div', { text: t }), el('div', { class: 'fm-sline' }), el('div', { class: 'fm-sd', text: 'تاریخ و ساعت:' })]); })); }
  function check(items) { return el('div', { class: 'fm-checks' }, items.map(function (t) { return el('div', { class: 'fm-ck' }, [el('span', { class: 'fm-box' }), el('span', { text: t })]); })); }
  function page(children, cls) { return el('section', { class: 'fm-page' + (cls ? ' ' + cls : '') }, children); }
  function text(t) { return el('p', { class: 'fm-p', text: t }); }
  function blank(n) { var a = []; for (var i = 0; i < n; i++) a.push(el('div', { class: 'fm-blank' })); return el('div', {}, a); }

  var BUILD = {
    expert: function () {
      return page([head('برگ تأیید کارشناس مورد اعتماد متقاضی'),
        text('اینجانب .......................... (کد ملی ...................... / تلفن ......................) به‌عنوان کارشناس مورد اعتماد متقاضی، خودرو را در محل شرکت میعاد خودرو بازدید و آزمایش کردم. نتیجهٔ بازدید به شرح زیر است:'),
        line('شمارهٔ شاسی', D.chassis), line('شمارهٔ موتور', D.engine), line('پلاک', D.plate), line('رنگ / کارکرد', (D.color || '') + ' / ' + (D.mileage || '')),
        check(['بدنه و رنگ بررسی شد', 'موتور و گیربکس بررسی شد', 'سیستم تعلیق و ترمز بررسی شد', 'برق و تجهیزات بررسی شد', 'تست جاده انجام شد', 'شمارهٔ شاسی و موتور با مدارک تطبیق داده شد', 'مدارک و کارت خودرو بررسی شد']),
        el('div', { class: 'fm-note', text: 'ملاحظات و عیوب مشاهده‌شده:' }), blank(4),
        check(['خودرو را تأیید می‌کنم', 'خودرو را با ملاحظات بالا تأیید می‌کنم', 'خودرو را تأیید نمی‌کنم']),
        text('متقاضی با امضای این برگ، تأیید می‌کند کارشناس او خودرو را بازدید کرده و از وضعیت آن مطلع است و ایرادی که در این برگ ثبت نشده، پس از تحویل مبنای اعتراض نیست (جز عیب پنهان طبق قرارداد).'),
        sign(['امضای کارشناس متقاضی', 'امضای متقاضی', 'امضای مسئول عملیات میعاد خودرو'])]);
    },
    delivery: function () {
      return page([head('برگ تحویل (خودرو، قرارداد، سوئیچ و مدارک)'),
        text('تحویل‌گیرنده اقرار می‌کند اقلام زیر را در تاریخ و ساعت ثبت‌شده، با بررسی کامل و در وضعیت مندرج، از شرکت میعاد خودرو تحویل گرفته است.'),
        line('شمارهٔ شاسی', D.chassis), line('شمارهٔ موتور', D.engine), line('پلاک', D.plate), line('کارکرد هنگام تحویل (کیلومتر)', D.mileage), line('میزان سوخت', ''),
        el('div', { class: 'fm-sec', text: 'اقلام تحویلی' }),
        check(['خودرو (وضعیت ظاهری و فنی مطابق برگ کارشناس)', 'سوئیچ اصلی — تعداد: ....', 'سوئیچ یدک / ریموت — تعداد: ....', 'کارت خودرو و سند', 'بیمه‌نامهٔ بدنه', 'بیمه‌نامهٔ شخص ثالث', 'دفترچهٔ ضمانت و راهنما', 'لوازم همراه (زاپاس، جک، مثلث و ...)', 'یک نسخه از قرارداد نهایی امضاشده', 'رسید پرداخت‌ها و صورت‌حساب هزینه‌ها']),
        el('div', { class: 'fm-note', text: 'وضعیت ظاهری هنگام تحویل / ملاحظات:' }), blank(3),
        text('تحویل‌گیرنده تأیید می‌کند نسخهٔ قرارداد و سوئیچ و مدارک بالا را دریافت کرده و از همین لحظه خودرو در تصرف و مسئولیت اوست.'),
        sign(['امضای تحویل‌گیرنده (متقاضی)', 'امضای تحویل‌دهنده (میعاد خودرو)', 'امضای مدیرعامل / ناظر'])]);
    },
    contract_receipt: function () {
      return page([head('رسید تحویل نسخهٔ قرارداد به متقاضی'),
        text('اینجانب ' + (D.name || '..........................') + ' یک نسخه از قرارداد نهایی شامل مواد و پیوست‌ها (مشخصات خودرو، جدول اقساط و چک‌ها، صورت‌حساب هزینه‌ها) را دریافت کردم، آن را مطالعه کرده‌ام و از مفاد آن آگاهم.'),
        line('تعداد صفحات', ''), line('نسخهٔ قرارداد', ''), line('تاریخ دریافت', ''), sign(['امضای متقاضی', 'امضای مسئول قرارداد'])], 'fm-half');
    },
    keys: function () {
      return page([head('فرم تحویل سوئیچ به متقاضی'),
        line('تعداد سوئیچ اصلی', ''), line('تعداد سوئیچ یدک / ریموت', ''), line('کارت سوخت / کارت‌های همراه', ''), line('نوع کلید (معمولی / هوشمند / ریموت)', ''),
        text('متقاضی تأیید می‌کند سوئیچ‌ها را کامل و سالم دریافت کرده و هیچ سوئیچی نزد شرکت یا اشخاص دیگر باقی نمانده است، مگر آنچه در این برگ قید شده است.'),
        el('div', { class: 'fm-note', text: 'توضیحات:' }), blank(2), sign(['امضای متقاضی', 'امضای تحویل‌دهنده'])], 'fm-half');
    },
    survey: function () {
      var q = ['برخورد و پاسخگویی کارکنان', 'شفافیت اطلاعات قیمت و شرایط', 'سرعت انجام مراحل', 'وضعیت خودرو در زمان تحویل', 'سهولت مراحل سایت و بارگذاری مدارک', 'رضایت کلی از میعاد خودرو'];
      var rows = q.map(function (t) { return el('div', { class: 'fm-q' }, [el('span', { text: t }), el('span', { class: 'fm-rate', text: '۱ ۲ ۳ ۴ ۵' })]); });
      return page([head('فرم نظرسنجی متقاضی'), text('از ۱ (ضعیف) تا ۵ (عالی) دور عدد مورد نظر را خط بکشید.'), el('div', {}, rows),
        check(['مایلم خرید بعدی را هم از میعاد خودرو انجام دهم', 'میعاد خودرو را به آشنایان توصیه می‌کنم']),
        el('div', { class: 'fm-note', text: 'پیشنهاد یا انتقاد:' }), blank(4), sign(['نام و امضای متقاضی (اختیاری)'])], 'fm-half');
    },
    gps: function () {
      return page([head('فرم داخلی نصب دو دستگاه ردیاب (GPS) — محرمانه', 'فقط برای مدیرعامل و مسئول فنی؛ در پروندهٔ متقاضی گذاشته نشود'),
        text('نصب ردیاب فقط با رضایت متقاضی انجام می‌شود: ماده «ردیابی و کنترل خودرو» در قرارداد اقساطی، امضای متقاضی را دارد. نصب بدون اطلاع و رضایت متقاضی ممکن است موجب مسئولیت کیفری و حقوقی (نقض حریم خصوصی) برای شرکت شود. این برگ فقط محل نصب و مشخصات دستگاه‌ها را ثبت می‌کند.'),
        el('div', { class: 'fm-sec', text: 'دستگاه شمارهٔ ۱' }), line('مدل / سریال', ''), line('شمارهٔ سیم‌کارت (IMEI)', ''), line('محل نصب', ''), line('تاریخ و ساعت نصب', ''),
        el('div', { class: 'fm-sec', text: 'دستگاه شمارهٔ ۲' }), line('مدل / سریال', ''), line('شمارهٔ سیم‌کارت (IMEI)', ''), line('محل نصب', ''), line('تاریخ و ساعت نصب', ''),
        check(['هر دو دستگاه فعال و آزمون ارسال موقعیت انجام شد', 'محل نصب فقط در این برگ ثبت شد', 'رضایت متقاضی در قرارداد (ماده ردیابی) تأیید شد']),
        sign(['امضای نصاب', 'امضای مسئول فنی', 'امضای مدیرعامل'])], 'fm-secret');
    }
  };

  function sectionPage(s) {
    return page([head('چک‌لیست بخش: ' + s.title, 'مسئول: ' + s.owner),
      el('div', { class: 'fm-checks' }, s.fields.map(function (f) {
        return f.type === 'check' ? el('div', { class: 'fm-ck' }, [el('span', { class: 'fm-box' }), el('span', { text: f.label })]) : el('div', { class: 'fm-line' }, [el('span', { class: 'fm-l', text: f.label }), el('span', { class: 'fm-v' })]);
      })),
      el('div', { class: 'fm-note', text: 'ملاحظات:' }), blank(3), sign(['امضای مسئول بخش: ' + s.owner, 'تأیید مدیرعامل (در صورت نیاز)'])], 'fm-half');
  }

  var CATALOG = [
    ['expert', 'برگ تأیید کارشناس متقاضی'], ['delivery', 'برگ تحویل (خودرو، قرارداد، سوئیچ، مدارک)'], ['contract_receipt', 'رسید تحویل قرارداد'], ['keys', 'تحویل سوئیچ'], ['survey', 'نظرسنجی'],
    ['sections', 'چک‌لیست همهٔ بخش‌ها (با امضای مسئول)'], ['gps', 'فرم محرمانه نصب GPS (داخلی)']
  ];

  function render(sel) {
    var st = $('sheet'); st.textContent = '';
    sel.forEach(function (k) {
      if (k === 'sections') SECTIONS.forEach(function (s) { st.appendChild(sectionPage(s)); });
      else if (BUILD[k]) st.appendChild(BUILD[k]());
    });
  }

  function ui() {
    var box = $('app'); box.textContent = '';
    var f = {};
    var card = el('div', { class: 'card stack' }, [el('strong', { text: 'مشخصات پرونده (برای پر شدن خودکار روی برگ‌ها)' })]);
    var idIn = el('input', { type: 'text', inputmode: 'numeric', dir: 'ltr', placeholder: 'شمارهٔ پرونده (اختیاری)' });
    var load = el('button', { type: 'button', class: 'btn', text: 'خواندن از قرارداد' });
    var msg = el('div', { role: 'status' });
    card.appendChild(el('div', { class: 'row' }, [idIn, load])); card.appendChild(msg);
    [['name', 'نام متقاضی'], ['car', 'خودرو'], ['chassis', 'شمارهٔ شاسی'], ['engine', 'شمارهٔ موتور'], ['plate', 'پلاک'], ['color', 'رنگ'], ['mileage', 'کارکرد'], ['visit', 'تاریخ و ساعت بازدید خودرو']].forEach(function (p) {
      var i = el('input', { type: 'text', maxlength: '120' }); f[p[0]] = i; i.addEventListener('input', function () { D[p[0]] = i.value; });
      card.appendChild(el('label', { class: 'rf-field' }, [el('span', { class: 'f-label', text: p[1] }), i]));
    });
    load.addEventListener('click', function () {
      msg.textContent = '';
      var id = String(idIn.value).replace(/[۰-۹]/g, function (d) { return '۰۱۲۳۴۵۶۷۸۹'.indexOf(d); }).trim();
      if (!/^\d+$/.test(id)) { msg.appendChild(el('div', { class: 'error', text: 'شمارهٔ پرونده را درست وارد کنید.' })); return; }
      api('/api/admin/applications/' + id + '/case').then(function (d) {
        D.app = id;
        var ap = d.application || {}; var ct = (d.contracts || []).filter(function (c) { return c.kind === 'final' && c.body; })[0];
        if (ap.carTitle) D.car = ap.carTitle;
        if (ap.appointmentAt) { var dt = new Date(ap.appointmentAt); D.visit = fa(Jalali.format(dt.toISOString().slice(0, 10))) + ' ساعت ' + fa(('0' + dt.getHours()).slice(-2) + ':' + ('0' + dt.getMinutes()).slice(-2)); }
        if (ct) {
          var b = ct.body, r = b.fieldsRaw || {};
          D.name = b.applicantName || D.name; D.chassis = r.chassis || ''; D.engine = r.engine || ''; D.plate = r.plate || ''; D.color = r.color || ''; D.mileage = r.mileage || '';
        }
        Object.keys(f).forEach(function (k) { f[k].value = D[k] || ''; });
        msg.appendChild(el('div', { class: 'ok', text: 'مشخصات خوانده شد.' }));
      }).catch(function (e) { msg.appendChild(el('div', { class: 'error', text: e.message })); });
    });
    box.appendChild(card);
    var pick = el('div', { class: 'card stack' }, [el('strong', { text: 'برگ‌هایی که چاپ شود' })]);
    var cks = {};
    CATALOG.forEach(function (c) {
      var cb = el('input', { type: 'checkbox' }); cb.checked = c[0] !== 'gps'; cks[c[0]] = cb;
      pick.appendChild(el('label', { class: 'row' }, [cb, el('span', { text: c[1] })]));
    });
    var pr = el('button', { type: 'button', class: 'btn primary', text: 'ساخت و چاپ' });
    pr.addEventListener('click', function () { render(CATALOG.map(function (c) { return c[0]; }).filter(function (k) { return cks[k].checked; })); setTimeout(function () { window.print(); }, 150); });
    pick.appendChild(pr);
    box.appendChild(pick);
  }

  function denied(text) { $('app').hidden = true; $('denied').hidden = false; $('denied-text').textContent = text; }
  $('logout').addEventListener('click', function () { api('/api/auth/logout', { method: 'POST', body: {} }).then(function () { location.href = '/login.html?portal=staff'; }); });
  api('/api/me').then(function (m) {
    var ok = m.portal === 'staff' && (m.role === 'admin' || (m.permissions || []).length > 0);
    if (!ok) { denied('برای این بخش دسترسی ندارید.'); return; }
    $('logout').hidden = false; $('app').hidden = false; ui();
  }).catch(function () { denied('برای دیدن این صفحه ابتدا وارد بخش کارکنان شوید.'); });
})();
