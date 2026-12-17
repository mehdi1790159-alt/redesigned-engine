'use strict';
const crypto = require('node:crypto');

const env = process.env;

function bool(v, fallback = false) {
  if (v === undefined || v === '') return fallback;
  return ['1', 'true', 'yes'].includes(String(v).toLowerCase());
}

const isProd = env.NODE_ENV === 'production';

let sessionSecret = env.SESSION_SECRET || '';
if (!sessionSecret) {
  if (isProd) {
    throw new Error('SESSION_SECRET تنظیم نشده است.');
  }
  // در توسعه: کلید موقت (با هر بار اجرا عوض می‌شود)
  sessionSecret = crypto.randomBytes(32).toString('hex');
}
if (isProd && sessionSecret.length < 32) {
  throw new Error('SESSION_SECRET باید حداقل ۳۲ نویسه باشد.');
}
if (isProd && !env.DATABASE_URL) {
  throw new Error('DATABASE_URL تنظیم نشده است.');
}

module.exports = {
  port: Number(env.PORT) || 3000,
  isProd,
  trustProxy: env.TRUST_PROXY ? Number(env.TRUST_PROXY) || env.TRUST_PROXY : (isProd ? 1 : false),
  databaseUrl: env.DATABASE_URL || '',
  dbPoolMax: Number(env.DB_POOL_MAX) || 5,
  dbSsl: bool(env.DB_SSL),
  dbSslCa: (env.DB_SSL_CA || '').replace(/\\n/g, '\n'),
  sessionSecret,
  adminPhone: env.ADMIN_PHONE || '',
  devLogOtp: bool(env.DEV_LOG_OTP),
  ai: {
    baseUrl: (env.AI_BASE_URL || 'https://api.avalai.ir/v1').replace(/\/+$/, ''),
    key: env.AI_API_KEY || '',
    model: env.AI_MODEL || 'gpt-4o-mini',
    timeoutMs: 45000
  },
  sms: {
    baseUrl: env.SMS_BASE_URL || '',
    from: env.SMS_FROM || '',
    signature: env.SMS_SIGNATURE || '',
    stripZero: bool(env.SMS_STRIP_ZERO),
    successPattern: env.SMS_SUCCESS_PATTERN || '',
    timeoutMs: 25000
  }
};
