'use strict';
// برچسب‌ها و خط پیشرفت پرونده (نیازمند api.js برای el و toFa)
window.Labels = (function () {
  var STAGES = [
    { key: 'request', label: 'درخواست' },
    { key: 'forms', label: 'فرم‌ها' },
    { key: 'documents', label: 'مدارک' },
    { key: 'contract', label: 'پیش‌فاکتور و قرارداد' },
    { key: 'appointment', label: 'زمان مراجعه' },
    { key: 'inspection', label: 'کارشناسی' },
    { key: 'payment', label: 'پرداخت‌ها' },
    { key: 'notary', label: 'دفترخانه و پلاک' },
    { key: 'delivery', label: 'تحویل' },
    { key: 'closed', label: 'بسته شد' }
  ];
  var STATUS = {
    awaiting_customer: 'در انتظار متقاضی',
    pending_review: 'در انتظار بررسی',
    needs_fix: 'نیازمند اصلاح',
    resubmitted: 'ارسال مجدد',
    approved: 'تأیید',
    rejected: 'رد',
    in_progress: 'در حال انجام',
    halted: 'متوقف',
    completed: 'تکمیل شد'
  };

  function fmt(n) {
    return Number(n).toLocaleString('fa-IR');
  }

  function statusLabel(s) {
    return STATUS[s] || s;
  }

  function stageLabel(stage) {
    for (var i = 0; i < STAGES.length; i++) if (STAGES[i].key === stage) return STAGES[i].label;
    return stage;
  }

  // مرحله «درخواست» با ثبت پرونده انجام شده است؛ مرحله جاری یکی از فرم‌ها، مدارک یا قرارداد است
  function currentIndex(app) {
    for (var i = 1; i < STAGES.length; i++) if (STAGES[i].key === app.stage) return i;
    return 1;
  }

  function buildStepper(app) {
    var cur = currentIndex(app);
    var items = STAGES.map(function (s, i) {
      var cls = i < cur ? 'done' : (i === cur ? 'current' : '');
      var state = '';
      if (i === 0) {
        state = 'ثبت شد';
      } else if (i === cur) {
        state = statusLabel(app.status);
        if (app.status === 'rejected') cls = 'rejected';
      }
      var kids = [el('span', { text: s.label })];
      if (state) kids.push(el('span', { class: 'state', text: state }));
      var li = el('li', { class: cls }, kids);
      if (i === cur) li.setAttribute('aria-current', 'step');
      return li;
    });
    var ol = el('ol', { class: 'stepper' }, items);
    ol.setAttribute('aria-label', 'مراحل پرونده');
    return ol;
  }

  function paymentSummary(app) {
    if (app.paymentType === 'cash') return 'نقدی';
    var t = app.terms || {};
    return 'اقساطی: ' + toFa(t.count) + ' قسط ' + fmt(t.installment) + ' تومانی، پیش‌پرداخت ' + fmt(t.down) + ' تومان';
  }

  // متن راهنما برای متقاضی، فقط درباره آنچه واقعاً فعال است
  function customerHint(app) {
    if (app.stage === 'forms' && app.status === 'awaiting_customer') {
      return 'درخواست شما ثبت شد. لطفاً فرم‌ها را تکمیل و امضا کنید و در پایان ارسال نمایید.';
    }
    if (app.stage === 'forms' && app.status === 'pending_review') return 'فرم‌های شما ارسال شد و در انتظار بررسی کارشناس است.';
    if (app.stage === 'forms' && app.status === 'resubmitted') return 'اصلاحات شما ارسال شد و در انتظار بررسی مجدد است.';
    if (app.status === 'halted') return 'پرونده متوقف شده است' + (app.staffNote ? ': ' + app.staffNote : '.') + ' برای ادامه با شرکت تماس بگیرید.';
    if (app.status === 'completed') return 'خودرو تحویل شد و پرونده بسته شد. خودروی جدیدتان مبارک!';
    if (app.stage === 'documents' && app.status === 'awaiting_customer') return 'فرم‌ها تأیید شد. لطفاً مدارک را بارگذاری و ارسال کنید.';
    if (app.stage === 'documents' && app.status === 'pending_review') return 'مدارک شما ارسال شد و در انتظار بررسی است.';
    if (app.stage === 'documents' && app.status === 'resubmitted') return 'مدارک اصلاح‌شده در انتظار بررسی مجدد است.';
    if (app.stage === 'contract') return app.status === 'awaiting_customer' ? 'پیش‌فاکتور شما آماده است. لطفاً بررسی و تأیید کنید.' : 'مدارک تأیید شد. شرکت در حال آماده‌سازی پیش‌فاکتور است.';
    if (app.stage === 'appointment') return 'پیش‌فاکتور تأیید شد. خودرو تا ۴۸ ساعت برای شما رزرو است؛ زمان مراجعه برای کارشناسی را در جزئیات ببینید.';
    if (app.stage === 'inspection') return 'کارشناسی و بازدید خودرو در حال انجام است.';
    if (app.stage === 'payment') return 'خودرو را تأیید کرده‌اید. قرارداد نهایی و پرداخت‌ها را در جزئیات ببینید.';
    if (app.stage === 'notary') return 'پرداخت‌ها کامل شد. مرحلهٔ دفترخانه و تعویض پلاک در حال انجام است.';
    if (app.stage === 'delivery') return 'در حال آماده‌سازی تحویل خودروی شما هستیم.';
    if (app.status === 'needs_fix') return 'نیاز به اصلاح' + (app.staffNote ? ': ' + app.staffNote : '. لطفاً ' + (app.stage === 'documents' ? 'مدارک' : 'فرم‌ها') + ' را اصلاح و دوباره ارسال کنید.');
    return 'مرحله ' + stageLabel(app.stage) + ': ' + statusLabel(app.status);
  }

  return {
    buildStepper: buildStepper,
    statusLabel: statusLabel,
    stageLabel: stageLabel,
    paymentSummary: paymentSummary,
    customerHint: customerHint,
    format: fmt
  };
})();
