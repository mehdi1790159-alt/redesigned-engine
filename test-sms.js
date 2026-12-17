'use strict';
// استفاده:  node test-sms.js 09121234567
// یک پیامک آزمایشی می‌فرستد و پاسخ خام پارس‌گرین را چاپ می‌کند.
// با دیدن این پاسخ، مقدار SMS_SUCCESS_PATTERN را تنظیم کنید.
const { normalizePhone } = require('./util');
const sms = require('./sms');

async function main() {
  const phone = normalizePhone(process.argv[2]);
  if (!phone) {
    console.error('شماره موبایل نامعتبر است. نمونه: node test-sms.js 09121234567');
    process.exit(1);
  }
  if (!sms.isConfigured()) {
    console.error('SMS_BASE_URL و SMS_FROM و SMS_SIGNATURE باید تنظیم شده باشند.');
    process.exit(1);
  }
  try {
    const r = await sms.sendRaw(phone, 'میعاد خودرو: پیامک آزمایشی');
    console.log('وضعیت HTTP:', r.status);
    console.log('پاسخ خام سرویس‌دهنده:');
    console.log(r.body);
    console.log('\nاین پاسخ را برای تنظیم SMS_SUCCESS_PATTERN بررسی کنید و بررسی کنید پیامک رسیده باشد.');
  } catch (err) {
    console.error('ارسال ناموفق:', err.code, err.detail || '');
    process.exit(1);
  }
}

main();
