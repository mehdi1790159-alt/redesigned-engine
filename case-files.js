'use strict';
// اسناد پرونده: مدارک جدید خودرو، چک‌ها، فیش‌ها، بیمه‌نامه‌ها و قراردادها که کارکنان بارگذاری می‌کنند و متقاضی در «پرونده‌های من» می‌بیند
const express = require('express');
const db = require('./db');
const events = require('./events');
const appForms = require('./application-forms');
const { wrap } = require('./auth');
const { requirePermission } = require('./permissions');

const CATEGORIES = {
  car_docs: 'مدارک جدید خودرو (تحویل‌شده به مدیرعامل)',
  cheques: 'تصویر چک‌های پرداختی',
  receipts: 'فیش‌های پرداختی',
  insurance_body: 'بیمه‌نامهٔ بدنه',
  insurance_third: 'بیمه‌نامهٔ شخص ثالث',
  purchase_contract: 'قرارداد خرید',
  lease_contract: 'قرارداد اجاره به شرط تملیک'
};
const DATA_URL = /^data:(image\/jpeg|image\/png|image\/webp|application\/pdf);base64,([A-Za-z0-9+/=]+)$/;
const MAX_BYTES = 1900000;
const MAX_PER_APP = 60;
const clean = (v, n) => String(v === undefined || v === null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);

async function ensureSchema() {
  await db.query(`
    CREATE TABLE IF NOT EXISTS application_files (
      id SERIAL PRIMARY KEY, application_id INT NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
      category TEXT NOT NULL, title TEXT NOT NULL DEFAULT '', file_name TEXT NOT NULL DEFAULT '', mime TEXT NOT NULL, size INT NOT NULL,
      data BYTEA NOT NULL, uploaded_by INT REFERENCES users(id) ON DELETE SET NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`);
  await db.query('CREATE INDEX IF NOT EXISTS application_files_app_idx ON application_files (application_id, id)');
}

const dto = (r) => ({ id: r.id, category: r.category, categoryLabel: CATEGORIES[r.category] || r.category, title: r.title, name: r.file_name, mime: r.mime, size: r.size, createdAt: r.created_at });
const LIST_SQL = 'SELECT id, category, title, file_name, mime, size, created_at FROM application_files WHERE application_id = $1 ORDER BY id';
const sendFile = (res, d) => {
  res.set({
    'Content-Type': d.mime, 'Content-Disposition': 'inline', 'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; img-src 'self' data:; sandbox"
  });
  res.send(d.data);
};

// ---------- متقاضی ----------
const customerRouter = express.Router();
const own = appForms.requireCustomer;
customerRouter.get('/my/applications/:id/files', own, wrap(async (req, res) => {
  const a = await appForms.ownApp(req, res);
  if (!a) return;
  res.json({ categories: CATEGORIES, files: (await db.query(LIST_SQL, [a.id])).rows.map(dto) });
}));
customerRouter.get('/my/applications/:id/files/:fid/file', own, wrap(async (req, res) => {
  const a = await appForms.ownApp(req, res);
  if (!a) return;
  const fid = Number(req.params.fid);
  if (!Number.isInteger(fid) || fid < 1) return res.status(400).json({ error: 'فایل نامعتبر است.' });
  const d = (await db.query('SELECT mime, data FROM application_files WHERE id = $1 AND application_id = $2', [fid, a.id])).rows[0];
  if (!d) return res.status(404).json({ error: 'فایل پیدا نشد.' });
  sendFile(res, d);
}));

// ---------- کارکنان ----------
const adminRouter = express.Router();
const viewP = requirePermission('applications_view');
const editP = requirePermission('documents_review', 'contracts', 'payments', 'operations');
async function appOf(req, res) {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1 || id > 2147483646) { res.status(400).json({ error: 'پرونده نامعتبر است.' }); return null; }
  const a = (await db.query('SELECT id, user_id, car_title FROM applications WHERE id = $1', [id])).rows[0];
  if (!a) { res.status(404).json({ error: 'پرونده پیدا نشد.' }); return null; }
  return a;
}
adminRouter.get('/:id/files', viewP, wrap(async (req, res) => {
  const a = await appOf(req, res);
  if (!a) return;
  res.json({ categories: CATEGORIES, files: (await db.query(LIST_SQL, [a.id])).rows.map(dto) });
}));
adminRouter.get('/:id/files/:fid/file', viewP, wrap(async (req, res) => {
  const a = await appOf(req, res);
  if (!a) return;
  const fid = Number(req.params.fid);
  if (!Number.isInteger(fid) || fid < 1) return res.status(400).json({ error: 'فایل نامعتبر است.' });
  const d = (await db.query('SELECT mime, data FROM application_files WHERE id = $1 AND application_id = $2', [fid, a.id])).rows[0];
  if (!d) return res.status(404).json({ error: 'فایل پیدا نشد.' });
  sendFile(res, d);
}));
adminRouter.post('/:id/files', editP, wrap(async (req, res) => {
  const a = await appOf(req, res);
  if (!a) return;
  const b = req.body || {};
  if (!CATEGORIES[b.category]) return res.status(400).json({ error: 'نوع سند را انتخاب کنید.' });
  const m = DATA_URL.exec(String(b.dataUrl || ''));
  if (!m) return res.status(400).json({ error: 'فقط تصویر (JPEG، PNG، WebP) یا PDF پذیرفته می‌شود.' });
  const buf = Buffer.from(m[2], 'base64');
  if (!buf.length || buf.length > MAX_BYTES) return res.status(400).json({ error: 'حجم فایل باید کمتر از ۱٫۹ مگابایت باشد.' });
  const n = Number((await db.query('SELECT count(*) AS n FROM application_files WHERE application_id = $1', [a.id])).rows[0].n);
  if (n >= MAX_PER_APP) return res.status(409).json({ error: 'سقف تعداد اسناد این پرونده پر شده است.' });
  const title = clean(b.title, 80);
  await db.query('INSERT INTO application_files (application_id, category, title, file_name, mime, size, data, uploaded_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)',
    [a.id, b.category, title, clean(b.name, 80), m[1], buf.length, buf, req.user.id]);
  await events.log(a.id, req.user.id, 'staff', 'file_added', 'سند «' + CATEGORIES[b.category] + '» به پرونده افزوده شد' + (title ? ': ' + title : ''));
  res.status(201).json({ ok: true });
}));
adminRouter.delete('/:id/files/:fid', editP, wrap(async (req, res) => {
  const a = await appOf(req, res);
  if (!a) return;
  const fid = Number(req.params.fid);
  if (!Number.isInteger(fid) || fid < 1) return res.status(400).json({ error: 'فایل نامعتبر است.' });
  const r = await db.query('DELETE FROM application_files WHERE id = $1 AND application_id = $2 RETURNING category', [fid, a.id]);
  if (!r.rows[0]) return res.status(404).json({ error: 'فایل پیدا نشد.' });
  await events.log(a.id, req.user.id, 'staff', 'file_removed', 'سند «' + CATEGORIES[r.rows[0].category] + '» از پرونده حذف شد');
  res.json({ ok: true });
}));

module.exports = { CATEGORIES, ensureSchema, customerRouter, adminRouter };
