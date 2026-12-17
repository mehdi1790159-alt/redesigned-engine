'use strict';
// ماشین‌حساب اقساط (سود ساده، نرخ ماهانه). هم در مرورگر و هم در Node قابل استفاده است.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Calc = factory();
})(this, function () {
  var FA = '۰۱۲۳۴۵۶۷۸۹';
  var AR = '٠١٢٣٤٥٦٧٨٩';

  function normalizeDigits(v) {
    return String(v === undefined || v === null ? '' : v)
      .replace(/[۰-۹]/g, function (d) { return String(FA.indexOf(d)); })
      .replace(/[٠-٩]/g, function (d) { return String(AR.indexOf(d)); });
  }

  // عدد صحیح؛ جداکننده هزارگان پذیرفته می‌شود. نامعتبر = NaN
  function parseInteger(v) {
    var s = normalizeDigits(v).replace(/[\s,٬،]/g, '');
    if (!/^\d{1,15}$/.test(s)) return NaN;
    return Number(s);
  }

  function format(n) {
    return Number(n).toLocaleString('fa-IR');
  }

  function minDown(price, plan) {
    return Math.ceil((price * plan.minDownPercent) / 100);
  }

  // مدت‌های مجاز: مضرب‌های فاصله اقساط تا حداکثر مدت
  function monthOptions(plan) {
    var out = [];
    for (var m = plan.intervalMonths; m <= plan.maxMonths; m += plan.intervalMonths) out.push(m);
    return out;
  }

  // ورودی: { price, down, months, plan } ؛ خروجی: { ok: true, ... } یا { ok: false, error }
  function compute(input) {
    var price = input.price;
    var down = input.down;
    var months = input.months;
    var plan = input.plan;
    if (!plan) return { ok: false, error: 'طرح اقساطی انتخاب نشده است.' };
    if (!(price > 0)) return { ok: false, error: 'قیمت خودرو نامعتبر است.' };
    if (typeof down !== 'number' || Number.isNaN(down)) {
      return { ok: false, error: 'مبلغ پیش‌پرداخت را به عدد وارد کنید.' };
    }
    var min = minDown(price, plan);
    if (down < min) {
      return { ok: false, error: 'پیش‌پرداخت نباید کمتر از ' + format(min) + ' تومان باشد.' };
    }
    if (down >= price) {
      return { ok: false, error: 'پیش‌پرداخت باید کمتر از قیمت خودرو باشد.' };
    }
    if (!Number.isInteger(months) || months < plan.intervalMonths || months > plan.maxMonths ||
        months % plan.intervalMonths !== 0) {
      return { ok: false, error: 'مدت بازپرداخت برای این طرح مجاز نیست.' };
    }
    var financed = price - down;
    var interest = Math.round((financed * plan.monthlyRate * months) / 100);
    var total = financed + interest;
    var count = months / plan.intervalMonths;
    var installment = Math.round(total / count);
    return {
      ok: true,
      minDown: min,
      financed: financed,
      interest: interest,
      total: total,
      count: count,
      installment: installment
    };
  }

  return { normalizeDigits: normalizeDigits, parseInteger: parseInteger, format: format,
           minDown: minDown, monthOptions: monthOptions, compute: compute };
});
