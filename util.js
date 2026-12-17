'use strict';

const FA = '۰۱۲۳۴۵۶۷۸۹';
const AR = '٠١٢٣٤٥٦٧٨٩';

// تبدیل ارقام فارسی و عربی به لاتین
function normalizeDigits(input) {
  return String(input === undefined || input === null ? '' : input)
    .replace(/[۰-۹]/g, (d) => String(FA.indexOf(d)))
    .replace(/[٠-٩]/g, (d) => String(AR.indexOf(d)));
}

// خروجی: شماره به شکل 09xxxxxxxxx یا null اگر نامعتبر باشد
function normalizePhone(input) {
  let s = normalizeDigits(input).replace(/[\s\-()+]/g, '');
  if (s.startsWith('0098')) s = '0' + s.slice(4);
  else if (s.startsWith('98') && s.length === 12) s = '0' + s.slice(2);
  else if (/^9\d{9}$/.test(s)) s = '0' + s;
  return /^09\d{9}$/.test(s) ? s : null;
}

// تبدیل متن عددی (با ارقام فارسی و جداکننده اعشار فارسی) به عدد؛ نامعتبر = NaN
function toNumber(value) {
  const s = normalizeDigits(value).trim().replace(/[٫,]/g, '.');
  if (s === '') return NaN;
  return Number(s);
}

module.exports = { normalizeDigits, normalizePhone, toNumber };
