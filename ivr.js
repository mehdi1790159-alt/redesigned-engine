'use strict';
// منوی تلفنی (IVR): متقاضی کد دو رقمی خودرو را وارد می‌کند؛ نواتل کد و شماره را به این آدرس می‌فرستد
// و سایت پیامک خوش‌آمد + لینک لیست نمایشگاه + لینک خودروی درخواستی را می‌فرستد.
const express = require('express');
const db = require('./db');
const sms = require('./sms');
const { wrap } = require('./auth');
const { normalizeDigits } = require('./util');
const novatel = require('./novatel');

const MAX_PER_DAY = 5; // حداکثر پیامک به یک شماره در ۲۴ ساعت (جلوگیری از سوءاستفاده)

async function ensureSchema() {
  await db.query(`
    CREATE TABLE IF NOT EXISTS ivr_requests (
      id SERIAL PRIMARY KEY,
      phone TEXT NOT NULL DEFAULT '',
      code TEXT NOT NULL DEFAULT '',
      car_id INT REFERENCES cars(id) ON DELETE SET NULL,
      car_title TEXT NOT NULL DEFAULT '',
      sms_sent BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`);
  await db.query('CREATE INDEX IF NOT EXISTS ivr_requests_phone_idx ON ivr_requests (phone, created_at DESC)');
}

function base() {
  const raw = (process.env.PUBLIC_BASE_URL || '').trim();
  try {
    const u = new URL(raw);
    if (u.protocol === 'https:' || u.protocol === 'http:') return u.origin;
  } catch (e) { /* پیش‌فرض */ }
  return 'https://www.miaadkhodro.com';
}

function buildText(car) {
  const b = base();
  const ext = (process.env.IVR_SALES_EXT || '200').replace(/\D/g, '') || '200';
  const phone = process.env.COMPANY_PHONE || '02191690904';
  const lines = [
    'میعاد خودرو',
    'سلام و خوش آمدید. امروز برانید و فردا بپردازید.',
    'تلفن: ' + phone + ' داخلی ' + ext + ' (کارشناس فروش)',
    '',
    'خودروهای موجود در نمایشگاه: ' + b + '/#cars'
  ];
  if (car) lines.push('خودروی درخواستی شما (' + car.title + '): ' + b + '/car.html?id=' + car.id);
  const wa = (process.env.WHATSAPP_NUMBER || '09192319325').replace(/\D/g, '').replace(/^0/, '98');
  const waUser = (process.env.WHATSAPP_USERNAME || 'miaadkhodro').trim();
  lines.push('', 'واتساپ: ' + waUser, 'https://wa.me/' + wa);
  lines.push('', 'پس از بررسی سایت، اگر سؤال یا موردی نامشخص بود با ' + phone + ' داخلی ' + ext + ' تماس بگیرید.');
  return lines.join('\n');
}

const router = express.Router();

router.post('/', wrap(async (req, res) => {
  const { hookKey } = novatel.cfg();
  if (!hookKey) return res.status(503).json({ error: 'کلید نواتل تنظیم نشده است.' });
  const sent = req.get('ApiKey') || '';
  if (!sent || !novatel.hashEq(sent, hookKey)) return res.status(401).json({ error: 'کلید نامعتبر است.' });

  const b = req.body && typeof req.body === 'object' ? req.body : {};
  const phone = novatel.localNumber(b.phone || b.callerId || b.PhoneNumber || b.caller || '');
  if (!/^09\d{9}$/.test(phone)) return res.json({ ok: false, reason: 'not_mobile', smsSent: false });
  const code = normalizeDigits(String(b.code == null ? '' : b.code)).replace(/\D/g, '').slice(0, 4);

  let car = null;
  if (/^\d{2}$/.test(code)) {
    const r = await db.query(
      `SELECT id, title FROM cars WHERE ivr_code = $1 AND active = TRUE
         AND (poa_expires_at IS NULL OR poa_expires_at >= current_date)
         AND (offer_valid_until IS NULL OR offer_valid_until >= current_date)`, [code]);
    car = r.rows[0] || null;
  }

  const n = Number((await db.query(
    "SELECT COUNT(*) AS n FROM ivr_requests WHERE phone = $1 AND sms_sent AND created_at > now() - interval '24 hours'", [phone])).rows[0].n);
  if (n >= MAX_PER_DAY) return res.json({ ok: true, found: !!car, smsSent: false, limited: true });

  let smsSent = false;
  try {
    await sms.sendSms(phone, buildText(car));
    smsSent = true;
  } catch (e) {
    console.error('IVR: ارسال پیامک ناموفق —', e && e.code ? e.code : e);
  }
  await db.query('INSERT INTO ivr_requests (phone, code, car_id, car_title, sms_sent) VALUES ($1, $2, $3, $4, $5)',
    [phone, code, car ? car.id : null, car ? car.title : '', smsSent]);
  res.json({ ok: true, found: !!car, carTitle: car ? car.title : '', smsSent });
}));

module.exports = { ensureSchema, router, buildText };
