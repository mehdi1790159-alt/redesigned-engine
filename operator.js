'use strict';
// ابزار اپراتور: ارسال کاتالوگ خودرو به متقاضی و ثبت درخواست خودروی ناموجود از طرف متقاضی (با شمارهٔ او)
const express = require('express');
const db = require('./db');
const sms = require('./sms');
const events = require('./events');
const catalog = require('./catalog');
const support = require('./support');
const appForms = require('./application-forms');
const { wrap } = require('./auth');
const { normalizePhone } = require('./util');

const router = express.Router();

const VISIBLE = `active = TRUE AND (poa_expires_at IS NULL OR poa_expires_at >= current_date)
                 AND (offer_valid_until IS NULL OR offer_valid_until >= current_date)`;

router.get('/cars', wrap(async (req, res) => {
  const r = await db.query(`SELECT id, title, trim_name, model_year, price, ivr_code FROM cars WHERE ${VISIBLE} ORDER BY display_order, id`);
  res.json({ cars: r.rows.map((x) => ({
    id: x.id, title: [x.title, x.trim_name, x.model_year].filter(Boolean).join(' '), price: Number(x.price), code: x.ivr_code
  })) });
}));

// ارسال کاتالوگ (لینک صفحهٔ خودرو با ماشین‌حساب) به شمارهٔ متقاضی
router.post('/catalog', wrap(async (req, res) => {
  const b = req.body || {};
  const phone = normalizePhone(b.phone);
  if (!phone) return res.status(400).json({ error: 'شمارهٔ موبایل نامعتبر است (مثلاً ۰۹۱۲۱۲۳۴۵۶۷).' });
  const idStr = String(b.carId === undefined || b.carId === null ? '' : b.carId);
  if (!/^\d{1,9}$/.test(idStr)) return res.status(400).json({ error: 'خودرو را انتخاب کنید.' });
  const base = catalog.baseUrl();
  if (!base || !sms.isConfigured()) return res.status(503).json({ error: 'ارسال پیامک هنوز راه‌اندازی نشده است.' });
  const car = (await db.query(`SELECT id, title FROM cars WHERE id = $1 AND ${VISIBLE}`, [Number(idStr)])).rows[0];
  if (!car) return res.status(404).json({ error: 'خودرو پیدا نشد یا دیگر نمایش داده نمی‌شود.' });
  const name = support.clean(b.name, 80);
  let lead = (await db.query(
    'SELECT id, access_token FROM catalog_requests WHERE phone = $1 AND car_id = $2 AND access_token IS NOT NULL ORDER BY id DESC LIMIT 1',
    [phone, car.id])).rows[0];
  if (!lead) {
    lead = (await db.query(
      `INSERT INTO catalog_requests (car_id, car_title, name, phone, sms_status, access_token, created_by)
       VALUES ($1, $2, $3, $4, 'pending', $5, $6) RETURNING id, access_token`,
      [car.id, car.title, name, phone, appForms.newToken(), req.user.id])).rows[0];
  }
  try {
    await sms.sendSms(phone, catalog.buildSmsText(car.title, base, car.id, lead.access_token));
  } catch (err) {
    await db.query("UPDATE catalog_requests SET sms_status = 'failed' WHERE id = $1", [lead.id]);
    return res.status(502).json({ error: 'ارسال پیامک انجام نشد. بعداً دوباره تلاش کنید.' });
  }
  await db.query("UPDATE catalog_requests SET sms_status = 'sent' WHERE id = $1", [lead.id]);
  res.json({ ok: true, carTitle: car.title });
}));

// ثبت درخواست خودروی ناموجود از طرف متقاضی
router.post('/car-request', wrap(async (req, res) => {
  const b = req.body || {};
  const phone = normalizePhone(b.phone);
  if (!phone) return res.status(400).json({ error: 'شمارهٔ موبایل متقاضی نامعتبر است (مثلاً ۰۹۱۲۱۲۳۴۵۶۷).' });
  const p = support.parseCarRequest(b);
  if (p.error) return res.status(400).json({ error: p.error });
  const c = p.value;
  const user = (await db.query(
    `INSERT INTO users (phone, role) VALUES ($1, 'customer')
     ON CONFLICT (phone) DO UPDATE SET phone = EXCLUDED.phone
     RETURNING id, role`, [phone])).rows[0];
  if (user.role !== 'customer') return res.status(400).json({ error: 'این شماره متعلق به یکی از کارکنان است و متقاضی نیست.' });
  const name = support.clean(b.name, 80);
  if (name) await db.query("UPDATE users SET full_name = $1 WHERE id = $2 AND (full_name IS NULL OR full_name = '')", [name, user.id]);
  const open = Number((await db.query("SELECT count(*) AS n FROM car_requests WHERE user_id = $1 AND status <> 'closed'", [user.id])).rows[0].n);
  if (open >= 10) return res.status(429).json({ error: 'این متقاضی درخواست باز زیادی دارد.' });
  await db.query(
    'INSERT INTO car_requests (user_id, title, details, budget, car_name, trim_name, color, model_year, down_payment, months, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)',
    [user.id, c.title, c.details, c.down, c.carName, c.trim, c.color, c.year, c.down, c.months, req.user.id]);
  events.notifyStaff('درخواست خودروی ناموجود (ثبت اپراتور): ' + c.title, 'catalog_leads');
  res.status(201).json({ ok: true });
}));

module.exports = { router };
