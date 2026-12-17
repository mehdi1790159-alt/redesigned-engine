'use strict';
// شکایات (با کد پیگیری) و درخواست خودروی ناموجود
const crypto = require('crypto');
const express = require('express');
const db = require('./db');
const events = require('./events');
const sms = require('./sms');
const { wrap } = require('./auth');
const { requirePermission } = require('./permissions');

const COMPLAINT_STATUS = ['open', 'in_review', 'resolved'];
const REQUEST_STATUS = ['new', 'contacted', 'closed'];
const MAX_OPEN = 10;

const clean = (v, max) => String(v === undefined || v === null ? '' : v)
  .replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

// ارقام فارسی و عربی را به لاتین برمی‌گرداند و جداکننده‌ها را حذف می‌کند
const toNum = (v) => String(v === undefined || v === null ? '' : v)
  .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
  .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
  .replace(/[,٬،\s]/g, '');

async function ensureSchema() {
  await db.query(`
    CREATE TABLE IF NOT EXISTS complaints (
      id SERIAL PRIMARY KEY,
      tracking TEXT NOT NULL UNIQUE,
      user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      application_id INT REFERENCES applications(id) ON DELETE SET NULL,
      subject TEXT NOT NULL,
      body TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_review', 'resolved')),
      response TEXT NOT NULL DEFAULT '',
      assigned_to INT REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      resolved_at TIMESTAMPTZ
    )`);
  await db.query('CREATE INDEX IF NOT EXISTS complaints_user_idx ON complaints (user_id, id DESC)');
  await db.query('CREATE INDEX IF NOT EXISTS complaints_app_idx ON complaints (application_id)');
  await db.query(`
    CREATE TABLE IF NOT EXISTS car_requests (
      id SERIAL PRIMARY KEY,
      user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      details TEXT NOT NULL DEFAULT '',
      budget BIGINT,
      status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'contacted', 'closed')),
      staff_note TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`);
  for (const col of ['car_name TEXT', 'trim_name TEXT', 'color TEXT', 'model_year INT', 'down_payment BIGINT', 'months INT', 'created_by INT']) {
    await db.query('ALTER TABLE car_requests ADD COLUMN IF NOT EXISTS ' + col);
  }
  await db.query('CREATE INDEX IF NOT EXISTS car_requests_user_idx ON car_requests (user_id, id DESC)');
  await db.query('CREATE TABLE IF NOT EXISTS site_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL DEFAULT \'\', updated_at TIMESTAMPTZ NOT NULL DEFAULT now())');
}

const CONTACT_KEYS = ['phone', 'whatsapp', 'address', 'hours', 'instagram', 'telegram'];
const CONTACT_DEFAULTS = { phone: '02191690904', whatsapp: '989192319325', address: 'تهران، محله صادقیه، ابتدای بزرگراه اشرفی اصفهانی، نرسیده به خروجی جلال آل‌احمد، نبش کوچه هلال، پلاک ۲۰', hours: 'همهٔ روزها به‌جز تعطیلات رسمی ۹ تا ۱۹؛ پنجشنبه‌ها ۹ تا ۱۴', instagram: 'میعاد خودرو', telegram: '' };
async function readContact() {
  const out = Object.assign({}, CONTACT_DEFAULTS);
  const rows = (await db.query("SELECT key, value FROM site_settings WHERE key LIKE 'contact_%'")).rows;
  rows.forEach((r) => { const k = r.key.slice(8); if (CONTACT_KEYS.includes(k) && r.value !== '') out[k] = r.value; });
  return out;
}

function requireCustomer(req, res, next) {
  if (!req.user || req.user.portal !== 'customer') return res.status(401).json({ error: 'ابتدا وارد حساب متقاضی شوید.' });
  next();
}

const complaintDto = (r) => ({
  id: r.id, tracking: r.tracking, subject: r.subject, body: r.body, status: r.status, response: r.response,
  applicationId: r.application_id, createdAt: r.created_at, resolvedAt: r.resolved_at,
  assignedTo: r.assigned_phone || null, phone: r.phone
});
const requestDto = (r) => ({
  id: r.id, title: r.title, details: r.details, budget: r.budget === null ? null : Number(r.budget),
  carName: r.car_name || r.title, trim: r.trim_name || '', color: r.color || '', year: r.model_year || null,
  downPayment: r.down_payment === null || r.down_payment === undefined ? null : Number(r.down_payment), months: r.months || null,
  status: r.status, staffNote: r.staff_note, createdAt: r.created_at, phone: r.phone, byOperator: !!r.created_by
});

async function newTracking() {
  for (let i = 0; i < 5; i++) {
    const t = 'C' + crypto.randomInt(100000, 1000000);
    const x = await db.query('SELECT 1 FROM complaints WHERE tracking = $1', [t]);
    if (!x.rows[0]) return t;
  }
  throw new Error('tracking');
}

async function smsTo(phone, text) {
  try {
    if (!sms.isConfigured()) return false;
    const base = events.baseUrl();
    await sms.sendSms(phone, (base ? base + '/support.html\n' : '') + 'میعاد خودرو: ' + text);
    return true;
  } catch (err) {
    console.error('خطای پیامک پشتیبانی:', err && err.code ? err.code : '');
    return false;
  }
}

// ---------- متقاضی ----------
const customerRouter = express.Router();

// اطلاعات تماس شرکت؛ عمومی و بدون ورود
customerRouter.get('/contact-info', wrap(async (req, res) => { res.json(await readContact()); }));

customerRouter.post('/my/complaints', requireCustomer, wrap(async (req, res) => {
  const b = req.body || {};
  const subject = clean(b.subject, 100);
  const body = String(b.body || '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim().slice(0, 2000);
  if (subject.length < 3) return res.status(400).json({ error: 'موضوع شکایت را بنویسید.' });
  if (body.length < 10) return res.status(400).json({ error: 'شرح شکایت را کامل‌تر بنویسید.' });
  let appId = null;
  if (b.applicationId !== undefined && b.applicationId !== null && b.applicationId !== '') {
    const id = Number(b.applicationId);
    const a = Number.isInteger(id) ? (await db.query('SELECT id FROM applications WHERE id = $1 AND user_id = $2', [id, req.user.id])).rows[0] : null;
    if (!a) return res.status(400).json({ error: 'پروندهٔ انتخاب‌شده معتبر نیست.' });
    appId = a.id;
  }
  const open = Number((await db.query("SELECT count(*) AS n FROM complaints WHERE user_id = $1 AND status <> 'resolved'", [req.user.id])).rows[0].n);
  if (open >= MAX_OPEN) return res.status(429).json({ error: 'شکایت‌های باز شما زیاد است. منتظر پاسخ بمانید.' });
  const tracking = await newTracking();
  await db.query('INSERT INTO complaints (tracking, user_id, application_id, subject, body) VALUES ($1, $2, $3, $4, $5)', [tracking, req.user.id, appId, subject, body]);
  if (appId) {
    await events.log(appId, req.user.id, 'customer', 'complaint', 'ثبت شکایت ' + tracking + ' — ' + subject);
    await events.flagAttention(appId, true);
  }
  events.notifyStaff('شکایت جدید ' + tracking + ': ' + subject, 'complaints');
  res.status(201).json({ tracking });
}));

customerRouter.get('/my/complaints', requireCustomer, wrap(async (req, res) => {
  const r = await db.query('SELECT * FROM complaints WHERE user_id = $1 ORDER BY id DESC LIMIT 50', [req.user.id]);
  res.json({ complaints: r.rows.map(complaintDto) });
}));

// اعتبارسنجی مشترک درخواست خودرو (متقاضی و اپراتور)
function parseCarRequest(b) {
  b = b || {};
  const carName = clean(b.carName || b.title, 100);
  const trim = clean(b.trim, 60);
  const color = clean(b.color, 30);
  const details = clean(b.details, 1000);
  if (carName.length < 2) return { error: 'نام خودروی مورد نظر را وارد کنید.' };
  const optInt = (v, min, max, msg) => {
    const t = toNum(v);
    if (t === '') return { value: null };
    const n = Number(t);
    if (!/^\d+$/.test(t) || !Number.isInteger(n) || n < min || n > max) return { error: msg };
    return { value: n };
  };
  const year = optInt(b.year, 1300, 1450, 'سال ساخت نامعتبر است.');
  if (year.error) return { error: year.error };
  const down = optInt(b.downPayment !== undefined ? b.downPayment : b.budget, 0, 1e12, 'پیش‌پرداخت را به‌صورت عدد صحیح تومان وارد کنید.');
  if (down.error) return { error: down.error };
  const months = optInt(b.months, 6, 36, 'مدت بازپرداخت باید بین ۶ تا ۳۶ ماه باشد.');
  if (months.error) return { error: months.error };
  const title = [carName, trim, year.value ? String(year.value) : ''].filter(Boolean).join(' ').slice(0, 160);
  return { value: { carName, trim, color, details, year: year.value, down: down.value, months: months.value, title } };
}

customerRouter.post('/my/car-requests', requireCustomer, wrap(async (req, res) => {
  const p = parseCarRequest(req.body);
  if (p.error) return res.status(400).json({ error: p.error });
  const c = p.value;
  const open = Number((await db.query("SELECT count(*) AS n FROM car_requests WHERE user_id = $1 AND status <> 'closed'", [req.user.id])).rows[0].n);
  if (open >= MAX_OPEN) return res.status(429).json({ error: 'درخواست‌های باز شما زیاد است. منتظر تماس کارشناس بمانید.' });
  await db.query(
    'INSERT INTO car_requests (user_id, title, details, budget, car_name, trim_name, color, model_year, down_payment, months) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)',
    [req.user.id, c.title, c.details, c.down, c.carName, c.trim, c.color, c.year, c.down, c.months]);
  events.notifyStaff('درخواست خودروی ناموجود: ' + c.title, 'catalog_leads');
  res.status(201).json({ ok: true });
}));

customerRouter.get('/my/car-requests', requireCustomer, wrap(async (req, res) => {
  const r = await db.query('SELECT * FROM car_requests WHERE user_id = $1 ORDER BY id DESC LIMIT 50', [req.user.id]);
  res.json({ requests: r.rows.map(requestDto) });
}));

// ---------- کارکنان ----------
const adminRouter = express.Router();

adminRouter.put('/contact', wrap(async (req, res) => {
  if (!req.user || req.user.role !== 'admin') return res.status(403).json({ error: 'فقط مدیر می‌تواند اطلاعات تماس را ویرایش کند.' });
  const b = req.body || {};
  const v = {
    phone: clean(b.phone, 30), whatsapp: clean(b.whatsapp, 20).replace(/[^\d+]/g, ''),
    address: clean(b.address, 300), hours: clean(b.hours, 100), instagram: clean(b.instagram, 60), telegram: clean(b.telegram, 40).replace(/^@/, '')
  };
  if (v.telegram && !/^[A-Za-z0-9_]{4,40}$/.test(v.telegram)) return res.status(400).json({ error: 'شناسهٔ ربات تلگرام را انگلیسی و بدون @ وارد کنید.' });
  if (v.whatsapp && !/^\+?\d{10,14}$/.test(v.whatsapp)) return res.status(400).json({ error: 'شمارهٔ واتساپ را با ارقام (مثلاً 989121234567) وارد کنید.' });
  for (const k of CONTACT_KEYS) {
    await db.query("INSERT INTO site_settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()", ['contact_' + k, v[k]]);
  }
  res.json({ ok: true });
}));

adminRouter.get('/contact', wrap(async (req, res) => { res.json(await readContact()); }));

adminRouter.get('/complaints', requirePermission('complaints'), wrap(async (req, res) => {
  const r = await db.query(
    `SELECT c.*, u.phone, s.phone AS assigned_phone FROM complaints c
       JOIN users u ON u.id = c.user_id LEFT JOIN users s ON s.id = c.assigned_to
      ORDER BY (c.status = 'resolved'), c.id DESC LIMIT 200`);
  res.json({ complaints: r.rows.map(complaintDto) });
}));

adminRouter.post('/complaints/:id', requirePermission('complaints'), wrap(async (req, res) => {
  const id = Number(req.params.id);
  const b = req.body || {};
  if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'شکایت نامعتبر است.' });
  if (!COMPLAINT_STATUS.includes(b.status)) return res.status(400).json({ error: 'وضعیت نامعتبر است.' });
  const response = String(b.response || '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim().slice(0, 2000);
  if (b.status === 'resolved' && response.length < 3) return res.status(400).json({ error: 'برای بستن شکایت پاسخ بنویسید.' });
  const r = await db.query(
    `UPDATE complaints SET status = $1, response = $2, assigned_to = COALESCE(assigned_to, $3), updated_at = now(),
            resolved_at = CASE WHEN $1 = 'resolved' THEN now() ELSE NULL END
      WHERE id = $4 RETURNING tracking, application_id, user_id, subject`,
    [b.status, response, req.user.id, id]);
  const c = r.rows[0];
  if (!c) return res.status(404).json({ error: 'شکایت پیدا نشد.' });
  if (c.application_id) await events.log(c.application_id, req.user.id, 'staff', 'complaint_update', c.tracking + ' ← ' + b.status);
  const u = (await db.query('SELECT phone FROM users WHERE id = $1', [c.user_id])).rows[0];
  let sent = null;
  if (u) sent = await smsTo(u.phone, b.status === 'resolved' ? 'شکایت ' + c.tracking + ' بررسی و پاسخ داده شد. پاسخ را در سایت ببینید.' : 'شکایت ' + c.tracking + ' در حال بررسی است.');
  res.json({ ok: true, smsSent: sent });
}));

adminRouter.get('/car-requests', requirePermission('catalog_leads'), wrap(async (req, res) => {
  const r = await db.query(
    `SELECT q.*, u.phone FROM car_requests q JOIN users u ON u.id = q.user_id ORDER BY (q.status = 'closed'), q.id DESC LIMIT 200`);
  res.json({ requests: r.rows.map(requestDto) });
}));

adminRouter.post('/car-requests/:id', requirePermission('catalog_leads'), wrap(async (req, res) => {
  const id = Number(req.params.id);
  const b = req.body || {};
  if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'درخواست نامعتبر است.' });
  if (!REQUEST_STATUS.includes(b.status)) return res.status(400).json({ error: 'وضعیت نامعتبر است.' });
  const r = await db.query('UPDATE car_requests SET status = $1, staff_note = $2, updated_at = now() WHERE id = $3 RETURNING id', [b.status, clean(b.note, 500), id]);
  if (!r.rows[0]) return res.status(404).json({ error: 'درخواست پیدا نشد.' });
  res.json({ ok: true });
}));

module.exports = { ensureSchema, customerRouter, adminRouter, clean, parseCarRequest };
