'use strict';
// تنظیمات حقوقی شرکت برای متن قراردادها + پیش‌نمایش قالب‌ها برای وکیل
const express = require('express');
const db = require('./db');
const { wrap } = require('./auth');
const ct = require('./contract-text');

const router = express.Router();
const clean = (v, n) => String(v === undefined || v === null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);

async function readCompany() {
  const r = (await db.query("SELECT value FROM site_settings WHERE key = 'company_legal'")).rows[0];
  try { return r ? JSON.parse(r.value) : {}; } catch (e) { return {}; }
}

router.get('/company', wrap(async (req, res) => {
  const saved = await readCompany();
  res.json({
    values: ct.normCompany(saved),
    fields: ct.COMPANY_FIELDS.map(([key, label]) => ({ key, label })),
    numbers: ct.COMPANY_NUMBERS.map(([key, label]) => ({ key, label })),
    missing: ct.missingCompany(saved)
  });
}));

router.put('/company', wrap(async (req, res) => {
  const b = req.body || {};
  const out = {};
  ct.COMPANY_FIELDS.forEach(([k]) => { if (b[k] !== undefined) out[k] = clean(b[k], 200); });
  for (const [k, label] of ct.COMPANY_NUMBERS) {
    if (b[k] === undefined || b[k] === '') continue;
    const n = Number(String(b[k]).replace(/[٠-٩۰-۹]/g, (d) => '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹'.indexOf(d) % 10));
    if (!Number.isFinite(n) || n < 0 || n > 1000) return res.status(400).json({ error: '«' + label + '» باید عددی بین ۰ تا ۱۰۰۰ باشد.' });
    out[k] = n;
  }
  const merged = Object.assign({}, await readCompany(), out);
  await db.query("INSERT INTO site_settings (key, value) VALUES ('company_legal', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()", [JSON.stringify(merged)]);
  res.json({ ok: true, missing: ct.missingCompany(merged) });
}));

// پیش‌نمایش قالب با داده‌های نمونه (بدون ایجاد قرارداد)
router.get('/preview', wrap(async (req, res) => {
  const q = req.query || {};
  const kind = q.kind === 'preinvoice' ? 'preinvoice' : 'final';
  const model = ['sale', 'leasing', 'purchase'].includes(q.model) ? q.model : 'lease';
  const saleModel = q.saleModel === 'poa' ? 'poa' : 'direct';
  const installment = q.installment === '1' || q.installment === 'true';
  const body = ct.build({
    kind, model, installment: model === 'sale' && installment, saleModel, company: await readCompany(),
    applicant: { name: 'نام نمونهٔ متقاضی', phone: '09120000000', nationalId: '0000000000', address: 'نشانی نمونه', fatherName: 'نام پدر' },
    car: { title: 'خودروی نمونه', modelYear: 1403 }, price: 1200000000,
    terms: { down: 400000000, financed: 800000000, total: 960000000, count: 12, installment: 80000000, intervalMonths: 1 },
    fields: { leasingName: 'شرکت لیزینگ نمونه', chassis: 'نمونه', engine: 'نمونه', plate: 'نمونه', firstDue: '2026-12-22' },
    items: [{ title: 'بیمهٔ بدنه', amount: 30000000 }, { title: 'دفترخانه', amount: 10000000 }], preinvoiceVersion: 1
  });
  res.json({ body });
}));

module.exports = { router };
