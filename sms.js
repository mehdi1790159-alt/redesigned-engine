'use strict';
const config = require('./config');

class SmsError extends Error {
  constructor(code, detail) {
    super(code);
    this.code = code;
    this.detail = detail || '';
  }
}

function isConfigured() {
  const c = config.sms;
  return Boolean(c.baseUrl && c.from && c.signature);
}

function formatNumber(phone) {
  // ورودی همیشه 09xxxxxxxxx است
  return config.sms.stripZero ? phone.replace(/^0/, '') : phone;
}

// ارسال بدون بررسی موفقیت؛ پاسخ خام سرویس‌دهنده را برمی‌گرداند (برای آزمایش اولیه)
async function sendRaw(phone, text) {
  if (!isConfigured()) throw new SmsError('NOT_CONFIGURED');
  const c = config.sms;

  const url = new URL(c.baseUrl);
  url.searchParams.set('from', c.from);
  url.searchParams.set('to', formatNumber(phone));
  url.searchParams.set('text', text);
  url.searchParams.set('signature', c.signature);

  let res;
  try {
    // آدرس (شامل کلید) هرگز در لاگ چاپ نمی‌شود
    res = await fetch(url, { signal: AbortSignal.timeout(c.timeoutMs) });
  } catch (err) {
    const reason = (err && err.cause && err.cause.code) || (err && err.name) || 'UNKNOWN';
    console.error('پیامک: خطای شبکه —', reason);
    throw new SmsError('NETWORK', reason);
  }
  const body = (await res.text()).slice(0, 500);
  return { status: res.status, body };
}

// ارسال با بررسی موفقیت. تا زمانی که SMS_SUCCESS_PATTERN تنظیم نشده، هیچ ارسالی «موفق» اعلام نمی‌شود.
async function logSms(phone, kind, ok) {
  try {
    const db = require('./db');
    await db.query('CREATE TABLE IF NOT EXISTS sms_log (id SERIAL PRIMARY KEY, phone TEXT NOT NULL DEFAULT \'\', kind TEXT NOT NULL DEFAULT \'service\', ok BOOLEAN NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now())');
    await db.query('INSERT INTO sms_log (phone, kind, ok) VALUES ($1, $2, $3)', [String(phone || '').slice(0, 20), kind, ok]);
  } catch (e) { /* ثبت آمار نباید ارسال را خراب کند */ }
}

// kind: 'otp' برای کد تأیید، 'service' برای بقیه
async function sendSms(phone, text, kind) {
  try {
    const r = await sendSmsInner(phone, text);
    await logSms(phone, kind || 'service', true);
    return r;
  } catch (e) {
    await logSms(phone, kind || 'service', false);
    throw e;
  }
}

async function sendSmsInner(phone, text) {
  const { status, body } = await sendRaw(phone, text);
  if (status < 200 || status >= 300) {
    console.error('پیامک: پاسخ HTTP', status, '—', body.slice(0, 160));
    throw new SmsError('HTTP_' + status, body);
  }
  const pattern = config.sms.successPattern;
  if (!pattern) throw new SmsError('UNCONFIRMED', body);
  let re;
  try {
    re = new RegExp(pattern);
  } catch (e) {
    throw new SmsError('BAD_PATTERN');
  }
  if (!re.test(body)) {
    // پاسخ سرویس‌دهنده کلید ندارد؛ فقط برای پیدا کردن علت رد شدن در لاگ می‌آید
    console.error('پیامک: رد شد — پاسخ سرویس‌دهنده:', body.slice(0, 160));
    throw new SmsError('REJECTED', body);
  }
  return { ok: true };
}

module.exports = { SmsError, isConfigured, sendRaw, sendSms };
