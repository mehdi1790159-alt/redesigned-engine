'use strict';
const express = require('express');
const db = require('./db');
const sms = require('./sms');
const { encodeId } = require('./cars');
const { normalizePhone } = require('./util');
const appForms = require('./application-forms');

const PER_IP_PER_HOUR = 60;

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

async function ensureSchema() {
  await db.query(`
    CREATE TABLE IF NOT EXISTS catalog_requests (
      id SERIAL PRIMARY KEY,
      car_id INT NOT NULL,
      car_title TEXT NOT NULL,
      name TEXT NOT NULL,
      phone TEXT NOT NULL,
      sms_status TEXT NOT NULL DEFAULT 'pending' CHECK (sms_status IN ('pending', 'sent', 'failed')),
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);
  await db.query('CREATE INDEX IF NOT EXISTS catalog_requests_phone_idx ON catalog_requests (phone, created_at DESC)');
  await db.query("ALTER TABLE catalog_requests ALTER COLUMN name SET DEFAULT ''");
  await db.query('ALTER TABLE catalog_requests ADD COLUMN IF NOT EXISTS access_token TEXT');
  await db.query('ALTER TABLE catalog_requests ADD COLUMN IF NOT EXISTS created_by INT');
  await db.query('CREATE UNIQUE INDEX IF NOT EXISTS catalog_requests_token_idx ON catalog_requests (access_token) WHERE access_token IS NOT NULL');
}

// آدرس سایت فقط از تنظیمات خوانده می‌شود، نه از هدر Host درخواست (جلوگیری از جعل لینک در پیامک)
function baseUrl() {
  const raw = (process.env.PUBLIC_BASE_URL || '').trim();
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' ? u.origin : '';
  } catch (e) {
    return '';
  }
}

function buildSmsText(title, base, carId, token) {
  const t = String(title).replace(/[\r\n]+/g, ' ').slice(0, 60);
  // لینک در ابتدای پیام می‌آید تا خط با حروف لاتین شروع شود و جهت نمایش پیامک به‌هم نریزد
  // شناسه و کد دسترسی با حرف نوشته می‌شوند تا لینک رقم نداشته باشد (ارقام ممکن است در مسیر پیامک فارسی شوند)
  return base + '/car.html?id=' + encodeId(carId) + '&t=' + token +
    '\nمیعاد خودرو: کاتالوگ و ماشین‌حساب اقساط ' + t +
    '. ثبت درخواست از همین لینک یا از بخش «پرونده‌های من» در سایت.';
}

function validateRequest(body) {
  const b = body || {};
  const idStr = String(b.carId === undefined || b.carId === null ? '' : b.carId);
  const carId = /^\d{1,9}$/.test(idStr) ? Number(idStr) : NaN;
  if (Number.isNaN(carId) || carId < 1) return { error: ['خودرو نامعتبر است.'] };
  return { value: { carId } };
}

// پیدا کردن شمارهٔ تأییدشده با کد دسترسی لینک کاتالوگ
async function leadByToken(token) {
  if (!appForms.TOKEN_RE.test(String(token || ''))) return null;
  const r = (await db.query('SELECT phone, name FROM catalog_requests WHERE access_token = $1', [token])).rows[0];
  return r ? { phone: r.phone, name: r.name } : null;
}

// ---------- محدودیت تعداد درخواست بر اساس IP (در حافظه) ----------
const ipHits = new Map();
function ipLimiter(req, res, next) {
  const now = Date.now();
  const key = req.ip || 'unknown';
  let rec = ipHits.get(key);
  if (!rec || rec.resetAt < now) {
    rec = { count: 0, resetAt: now + 60 * 60 * 1000 };
    ipHits.set(key, rec);
  }
  rec.count += 1;
  if (rec.count > PER_IP_PER_HOUR) {
    return res.status(429).json({ error: 'تعداد درخواست‌ها زیاد است. بعداً دوباره تلاش کنید.' });
  }
  next();
}
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of ipHits) if (v.resetAt < now) ipHits.delete(k);
}, 10 * 60 * 1000).unref();

// ---------- مسیر عمومی ----------
const publicRouter = express.Router();

publicRouter.post('/catalog-request', ipLimiter, wrap(async (req, res) => {
  // شماره قبلاً با کد پیامکی تأیید شده و در نشست ورود است
  if (!req.user || req.user.portal !== 'customer') {
    return res.status(401).json({ error: 'ابتدا شماره موبایل خود را با کد تأیید کنید.' });
  }
  const v = validateRequest(req.body);
  if (v.error) return res.status(400).json({ error: v.error.join(' ') });
  const { carId } = v.value;
  const phone = req.user.phone;

  const base = baseUrl();
  if (!base || !sms.isConfigured()) {
    return res.status(503).json({ error: 'ارسال کاتالوگ هنوز راه‌اندازی نشده است. با ما تماس بگیرید.' });
  }

  const car = (await db.query('SELECT id, title FROM cars WHERE id = $1 AND active = TRUE AND (poa_expires_at IS NULL OR poa_expires_at >= current_date) AND (offer_valid_until IS NULL OR offer_valid_until >= current_date)', [carId])).rows[0];
  if (!car) return res.status(404).json({ error: 'خودرو پیدا نشد.' });

  const u = (await db.query('SELECT full_name FROM users WHERE id = $1', [req.user.id])).rows[0];
  // برای هر شماره و خودرو یک پرونده/سرنخ؛ درخواست مجدد همان را دوباره پیامک می‌کند
  let lead = (await db.query(
    'SELECT id, access_token FROM catalog_requests WHERE phone = $1 AND car_id = $2 AND access_token IS NOT NULL ORDER BY id DESC LIMIT 1',
    [phone, car.id])).rows[0];
  if (!lead) {
    lead = (await db.query(
      `INSERT INTO catalog_requests (car_id, car_title, name, phone, sms_status, access_token)
       VALUES ($1, $2, $3, $4, 'pending', $5) RETURNING id, access_token`,
      [car.id, car.title, (u && u.full_name) || '', phone, appForms.newToken()])).rows[0];
  }

  try {
    await sms.sendSms(phone, buildSmsText(car.title, base, car.id, lead.access_token));
  } catch (err) {
    await db.query("UPDATE catalog_requests SET sms_status = 'failed' WHERE id = $1", [lead.id]);
    console.error('خطای ارسال کاتالوگ:', err.code, err.detail ? String(err.detail).slice(0, 200) : '');
    return res.status(502).json({ error: 'ارسال پیامک انجام نشد. بعداً دوباره تلاش کنید یا تماس بگیرید.' });
  }
  await db.query("UPDATE catalog_requests SET sms_status = 'sent' WHERE id = $1", [lead.id]);
  res.json({ ok: true });
}));

// اطلاعات صاحب لینک کاتالوگ (برای اینکه شماره دوباره پرسیده نشود)
publicRouter.get('/lead/:token', wrap(async (req, res) => {
  const lead = await leadByToken(req.params.token);
  if (!lead) return res.status(404).json({ error: 'لینک معتبر نیست.' });
  const p = String(lead.phone);
  const u = (await db.query('SELECT full_name FROM users WHERE phone = $1', [lead.phone])).rows[0];
  res.json({ phoneMasked: p.slice(0, 4) + '***' + p.slice(-3), name: (u && u.full_name) || lead.name || '' });
}));

// ---------- مسیر مدیر ----------
const adminRouter = express.Router();

adminRouter.get('/', wrap(async (req, res) => {
  const r = await db.query(
    `SELECT id, car_id, car_title, name, phone, sms_status, created_at
       FROM catalog_requests ORDER BY id DESC LIMIT 200`
  );
  res.json({
    requests: r.rows.map((x) => ({
      id: x.id,
      carId: x.car_id,
      carTitle: x.car_title,
      name: x.name,
      phone: x.phone,
      status: x.sms_status,
      createdAt: x.created_at
    }))
  });
}));

// ارسال مجدد کاتالوگ توسط مدیر (برای درخواست‌های قدیمی بدون کد هم کد ساخته می‌شود)
adminRouter.post('/:id/resend', wrap(async (req, res) => {
  const id = /^\d{1,9}$/.test(String(req.params.id)) ? Number(req.params.id) : 0;
  if (!id) return res.status(400).json({ error: 'درخواست نامعتبر است.' });
  const r = (await db.query('SELECT id, car_id, car_title, phone, access_token FROM catalog_requests WHERE id = $1', [id])).rows[0];
  if (!r) return res.status(404).json({ error: 'درخواست پیدا نشد.' });
  const base = baseUrl();
  if (!base || !sms.isConfigured()) return res.status(503).json({ error: 'سرویس پیامک راه‌اندازی نشده است.' });
  let token = r.access_token;
  if (!token) {
    token = appForms.newToken();
    await db.query('UPDATE catalog_requests SET access_token = $1 WHERE id = $2 AND access_token IS NULL', [token, id]);
  }
  try {
    await sms.sendSms(r.phone, buildSmsText(r.car_title, base, r.car_id, token));
  } catch (err) {
    await db.query("UPDATE catalog_requests SET sms_status = 'failed' WHERE id = $1", [id]);
    return res.status(502).json({ error: 'ارسال پیامک انجام نشد.' });
  }
  await db.query("UPDATE catalog_requests SET sms_status = 'sent' WHERE id = $1", [id]);
  res.json({ ok: true });
}));

module.exports = { ensureSchema, publicRouter, adminRouter, validateRequest, buildSmsText, baseUrl, leadByToken };
