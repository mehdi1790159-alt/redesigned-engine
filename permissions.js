'use strict';
const express = require('express');
const db = require('./db');
const { wrap } = require('./auth');
const { normalizePhone } = require('./util');

// فهرست ثابت دسترسی‌ها؛ مدیر برای هر نقش یکی یا چند مورد را انتخاب می‌کند
const PERMISSIONS = [
  { key: 'applications_view', label: 'دیدن پرونده‌های متقاضیان' },
  { key: 'forms_review', label: 'بررسی فرم‌ها (تأیید، اصلاح، رد)' },
  { key: 'documents_review', label: 'بررسی مدارک' },
  { key: 'contracts', label: 'قرارداد و پیش‌فاکتور' },
  { key: 'payments', label: 'پرداخت‌ها' },
  { key: 'operations', label: 'زمان‌بندی مراجعه، کارشناسی، دفترخانه، تحویل و توقف پرونده' },
  { key: 'scheduling', label: 'تعیین زمان مراجعه و تمدید رزرو' },
  { key: 'cars_plans', label: 'مدیریت خودروها، طرح‌ها و فرم‌های طرح' },
  { key: 'catalog_leads', label: 'درخواست‌های کاتالوگ' },
  { key: 'followup', label: 'پیگیری متقاضی (پیامک، تماس، واتساپ، ارسال مجدد لینک)' },
  { key: 'complaints', label: 'پاسخ به شکایات' },
  { key: 'finance', label: 'امور مالی (چک‌ها، حساب‌ها، هزینه‌ها، صورت هزینهٔ متقاضی)' },
  { key: 'finance_approve', label: 'مدیریت مالی (تأیید هزینه‌ها، حساب‌ها، تنظیمات مالی، تغییر هزینهٔ اعلام‌شده)' },
  { key: 'ledger', label: 'دفتر حسابداری (دیدن حساب‌ها، ثبت پیش‌نویس سند، چت‌بات مالی)' },
  { key: 'ledger_approve', label: 'تأیید و ابطال اسناد حسابداری و ساخت حساب' },
  { key: 'receivables', label: 'مطالبات (ثبت، اقدام و وصول)' },
  { key: 'legal', label: 'واحد حقوقی (همهٔ پرونده‌های حقوقی)' },
  { key: 'legal_lawyer', label: 'وکیل (فقط پرونده‌های حقوقی که مدیر به او داده است)' },
  { key: 'applications_delete', label: 'حذف پرونده' }
];
const KEYS = PERMISSIONS.map((p) => p.key);

async function ensureSchema() {
  await db.query(`
    CREATE TABLE IF NOT EXISTS roles (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      permissions JSONB NOT NULL DEFAULT '[]'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);
  await db.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS role_id INT REFERENCES roles(id) ON DELETE SET NULL');
}

// مدیر همهٔ دسترسی‌ها را دارد؛ کارمند فقط دسترسی‌های نقش خودش را
async function loadPermissions(req, res, next) {
  try {
    if (req.user && req.user.portal === 'staff') {
      if (req.user.role === 'admin') {
        req.user.permissions = KEYS.slice();
      } else {
        const r = (await db.query(
          'SELECT r.permissions FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = $1', [req.user.id])).rows[0];
        req.user.permissions = r && Array.isArray(r.permissions) ? r.permissions.filter((k) => KEYS.includes(k)) : [];
      }
    } else if (req.user) {
      req.user.permissions = [];
    }
    next();
  } catch (err) { next(err); }
}

// فقط کارمند واردشده‌ای که حداقل یکی از دسترسی‌های داده‌شده را دارد
function requirePermission(...perms) {
  return (req, res, next) => {
    if (!req.user || req.user.portal !== 'staff') return res.status(401).json({ error: 'ابتدا وارد بخش کارکنان شوید.' });
    const have = req.user.permissions || [];
    if (!perms.some((p) => have.includes(p))) return res.status(403).json({ error: 'برای این کار دسترسی ندارید.' });
    next();
  };
}

// ---------- نقش‌ها (فقط مدیر) ----------
function cleanRole(body) {
  const b = body || {};
  const name = String(b.name || '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (name.length < 2 || name.length > 40) return { error: 'نام نقش باید بین ۲ تا ۴۰ نویسه باشد.' };
  const list = Array.isArray(b.permissions) ? b.permissions : [];
  if (!list.every((k) => typeof k === 'string' && KEYS.includes(k))) return { error: 'دسترسی نامعتبر است.' };
  return { value: { name, permissions: Array.from(new Set(list)) } };
}

const rolesRouter = express.Router();

rolesRouter.get('/', wrap(async (req, res) => {
  const r = await db.query(
    `SELECT r.id, r.name, r.permissions, (SELECT count(*) FROM users u WHERE u.role_id = r.id) AS staff_count
       FROM roles r ORDER BY r.id`);
  res.json({
    permissions: PERMISSIONS,
    roles: r.rows.map((x) => ({ id: x.id, name: x.name, permissions: x.permissions, staffCount: Number(x.staff_count) }))
  });
}));

rolesRouter.post('/', wrap(async (req, res) => {
  const v = cleanRole(req.body);
  if (v.error) return res.status(400).json({ error: v.error });
  try {
    const r = await db.query('INSERT INTO roles (name, permissions) VALUES ($1, $2::jsonb) RETURNING id', [v.value.name, JSON.stringify(v.value.permissions)]);
    res.status(201).json({ id: r.rows[0].id });
  } catch (err) {
    if (err.code === '23505') return res.status(409).json({ error: 'نقشی با این نام وجود دارد.' });
    throw err;
  }
}));

rolesRouter.put('/:id', wrap(async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'نقش نامعتبر است.' });
  const v = cleanRole(req.body);
  if (v.error) return res.status(400).json({ error: v.error });
  try {
    const r = await db.query('UPDATE roles SET name = $1, permissions = $2::jsonb WHERE id = $3 RETURNING id', [v.value.name, JSON.stringify(v.value.permissions), id]);
    if (!r.rows[0]) return res.status(404).json({ error: 'نقش پیدا نشد.' });
    res.json({ ok: true });
  } catch (err) {
    if (err.code === '23505') return res.status(409).json({ error: 'نقشی با این نام وجود دارد.' });
    throw err;
  }
}));

rolesRouter.delete('/:id', wrap(async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'نقش نامعتبر است.' });
  const n = Number((await db.query('SELECT count(*) AS n FROM users WHERE role_id = $1', [id])).rows[0].n);
  if (n > 0) return res.status(409).json({ error: 'این نقش به ' + n + ' کارمند داده شده است. اول نقش آن‌ها را عوض کنید.' });
  const r = await db.query('DELETE FROM roles WHERE id = $1 RETURNING id', [id]);
  if (!r.rows[0]) return res.status(404).json({ error: 'نقش پیدا نشد.' });
  res.json({ ok: true });
}));

// ---------- کارکنان (فقط مدیر) ----------
const staffRouter = express.Router();

function cleanName(v) {
  return String(v || '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
}

staffRouter.get('/', wrap(async (req, res) => {
  const r = await db.query(
    `SELECT u.id, u.phone, u.full_name, u.role, u.active, u.role_id, u.extension, r.name AS role_name,
            (SELECT max(s.created_at) FROM sessions s WHERE s.user_id = u.id AND s.portal = 'staff') AS last_login,
            (SELECT count(*) FROM sessions s WHERE s.user_id = u.id AND s.portal = 'staff') AS login_count
       FROM users u LEFT JOIN roles r ON r.id = u.role_id
      WHERE u.role IN ('staff', 'admin') ORDER BY u.role, u.id`);
  res.json({
    staff: r.rows.map((x) => ({
      id: x.id, phone: x.phone, fullName: x.full_name, isAdmin: x.role === 'admin',
      active: x.active, roleId: x.role_id, roleName: x.role_name || '', extension: x.extension || '',
      lastLogin: x.last_login, loginCount: Number(x.login_count)
    }))
  });
}));

staffRouter.post('/', wrap(async (req, res) => {
  const b = req.body || {};
  const phone = normalizePhone(b.phone);
  if (!phone) return res.status(400).json({ error: 'شمارهٔ موبایل معتبر نیست.' });
  const fullName = cleanName(b.fullName);
  if (fullName.length < 2) return res.status(400).json({ error: 'نام کارمند را وارد کنید.' });
  const roleId = Number(b.roleId);
  if (!Number.isInteger(roleId) || !(await db.query('SELECT 1 FROM roles WHERE id = $1', [roleId])).rows[0]) {
    return res.status(400).json({ error: 'نقش را انتخاب کنید.' });
  }
  const ex = (await db.query('SELECT id, role FROM users WHERE phone = $1', [phone])).rows[0];
  if (ex && ex.role !== 'staff') {
    return res.status(409).json({ error: 'این شماره قبلاً به‌عنوان متقاضی یا مدیر ثبت شده است. شمارهٔ دیگری استفاده کنید.' });
  }
  if (ex) {
    await db.query('UPDATE users SET full_name = $1, role_id = $2, active = TRUE WHERE id = $3', [fullName, roleId, ex.id]);
    return res.json({ id: ex.id });
  }
  const r = await db.query(
    "INSERT INTO users (phone, full_name, role, role_id) VALUES ($1, $2, 'staff', $3) RETURNING id", [phone, fullName, roleId]);
  res.status(201).json({ id: r.rows[0].id });
}));

staffRouter.put('/:id', wrap(async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'کارمند نامعتبر است.' });
  const u = (await db.query('SELECT id, role FROM users WHERE id = $1', [id])).rows[0];
  if (!u || u.role !== 'staff') return res.status(404).json({ error: 'کارمند پیدا نشد.' });
  const b = req.body || {};
  if (b.roleId !== undefined) {
    const roleId = Number(b.roleId);
    if (!Number.isInteger(roleId) || !(await db.query('SELECT 1 FROM roles WHERE id = $1', [roleId])).rows[0]) {
      return res.status(400).json({ error: 'نقش نامعتبر است.' });
    }
    await db.query('UPDATE users SET role_id = $1 WHERE id = $2', [roleId, id]);
  }
  if (b.fullName !== undefined) {
    const n = cleanName(b.fullName);
    if (n.length < 2) return res.status(400).json({ error: 'نام نامعتبر است.' });
    await db.query('UPDATE users SET full_name = $1 WHERE id = $2', [n, id]);
  }
  if (b.active !== undefined) {
    await db.query('UPDATE users SET active = $1 WHERE id = $2', [!!b.active, id]);
    if (!b.active) await db.query('DELETE FROM sessions WHERE user_id = $1', [id]);
  }
  res.json({ ok: true });
}));

// شمارهٔ داخلی تلفن کارمند یا مدیر (۲ تا ۶ رقم)؛ خالی = حذف
staffRouter.put('/:id/extension', wrap(async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'کاربر نامعتبر است.' });
  const u = (await db.query("SELECT id FROM users WHERE id = $1 AND role IN ('staff', 'admin')", [id])).rows[0];
  if (!u) return res.status(404).json({ error: 'کارمند پیدا نشد.' });
  const ext = require('./util').normalizeDigits((req.body || {}).extension || '').replace(/\s/g, '');
  if (ext !== '' && !/^\d{2,6}$/.test(ext)) return res.status(400).json({ error: 'شمارهٔ داخلی باید ۲ تا ۶ رقم باشد.' });
  try {
    await db.query('UPDATE users SET extension = $1 WHERE id = $2', [ext === '' ? null : ext, id]);
  } catch (err) {
    if (err.code === '23505') return res.status(409).json({ error: 'این شمارهٔ داخلی به کارمند دیگری داده شده است.' });
    throw err;
  }
  res.json({ ok: true });
}));

module.exports = { PERMISSIONS, KEYS, ensureSchema, loadPermissions, requirePermission, rolesRouter, staffRouter };
