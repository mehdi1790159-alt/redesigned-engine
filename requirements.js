'use strict';
const crypto = require('crypto');
const express = require('express');
const db = require('./db');
const { toNumber } = require('./util');
const { wrap } = require('./auth');

// هر طرح اقساطی متعلق به یک شرکت لیزینگ است؛ فرم‌ها و مدارک خواسته‌شده هم مخصوص همان طرح تعریف می‌شوند.
const FIELD_TYPES = ['text', 'textarea', 'number', 'date', 'national_id', 'phone', 'select'];
const MAX_FORMS_PER_PLAN = 20;
const MAX_SLOTS_PER_PLAN = 30;
const MAX_FIELDS = 40;
const MAX_TEMPLATE_BYTES = 1500000;
// مقدارهایی که از خود پرونده خودکار پر می‌شوند و متقاضی لازم نیست دوباره بنویسد
const PREFILLS = ['', 'customer_name', 'phone', 'car_title', 'car_price', 'down', 'amount_financed', 'months', 'interval_months', 'installment'];
const FORM_COLS = `id, plan_id, title, description, fields, requires_signature, sort_order,
                   template_w, template_h, signature_box, (template IS NOT NULL) AS has_template`;

const inRange = (v, lo, hi) => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
// جای فیلد روی برگه (درصد از عرض و ارتفاع): x و y مرکز جای خالی، w عرض آن، size اندازه قلم (درصد عرض برگه)
function cleanPlace(p) {
  if (p === undefined || p === null) return { ok: true, value: null };
  if (typeof p !== 'object' || !inRange(p.x, 0, 100) || !inRange(p.y, 0, 100) || !inRange(p.w, 1, 100) || !inRange(p.size, 0.5, 6)) {
    return { ok: false };
  }
  return { ok: true, value: { x: round2(p.x), y: round2(p.y), w: round2(p.w), size: round2(p.size) } };
}
function cleanBox(p) {
  if (p === undefined || p === null) return { ok: true, value: null };
  if (typeof p !== 'object' || !inRange(p.x, 0, 100) || !inRange(p.y, 0, 100) || !inRange(p.w, 2, 100) || !inRange(p.h, 2, 100)) {
    return { ok: false };
  }
  return { ok: true, value: { x: round2(p.x), y: round2(p.y), w: round2(p.w), h: round2(p.h) } };
}
function round2(n) { return Math.round(n * 100) / 100; }

async function ensureSchema() {
  await db.query(`
    CREATE TABLE IF NOT EXISTS plan_forms (
      id SERIAL PRIMARY KEY,
      plan_id INT NOT NULL REFERENCES installment_plans(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      fields JSONB NOT NULL DEFAULT '[]'::jsonb,
      requires_signature BOOLEAN NOT NULL DEFAULT TRUE,
      sort_order INT NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);
  await db.query(`
    CREATE TABLE IF NOT EXISTS plan_doc_slots (
      id SERIAL PRIMARY KEY,
      plan_id INT NOT NULL REFERENCES installment_plans(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      required BOOLEAN NOT NULL DEFAULT TRUE,
      max_files INT NOT NULL DEFAULT 1 CHECK (max_files BETWEEN 1 AND 5),
      accept TEXT NOT NULL DEFAULT 'both' CHECK (accept IN ('image', 'pdf', 'both')),
      sort_order INT NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);
  // تصویر برگه A4 فرم شرکت لیزینگ و جای هر فیلد روی آن
  await db.query('ALTER TABLE plan_forms ADD COLUMN IF NOT EXISTS template BYTEA');
  await db.query('ALTER TABLE plan_forms ADD COLUMN IF NOT EXISTS template_w INT');
  await db.query('ALTER TABLE plan_forms ADD COLUMN IF NOT EXISTS template_h INT');
  await db.query('ALTER TABLE plan_forms ADD COLUMN IF NOT EXISTS signature_box JSONB');
  await db.query('CREATE INDEX IF NOT EXISTS plan_forms_plan_idx ON plan_forms (plan_id, sort_order, id)');
  await db.query('CREATE INDEX IF NOT EXISTS plan_doc_slots_plan_idx ON plan_doc_slots (plan_id, sort_order, id)');
}

function cleanText(v, max, multiline) {
  let s = String(v === undefined || v === null ? '' : v).replace(/\r/g, '');
  s = multiline ? s.replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ') : s.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ');
  s = s.trim();
  return s.length > max ? null : s;
}

function intOr(v, def, min, max) {
  if (v === undefined || v === null || String(v).trim() === '') return def;
  const n = toNumber(v);
  return Number.isInteger(n) && n >= min && n <= max ? n : NaN;
}

function validateForm(body) {
  const b = body || {};
  const errors = [];
  const title = cleanText(b.title, 100, false);
  if (!title) errors.push('عنوان فرم را وارد کنید (حداکثر ۱۰۰ نویسه).');
  const description = cleanText(b.description, 500, true);
  if (description === null) errors.push('توضیح فرم حداکثر ۵۰۰ نویسه باشد.');
  const requiresSignature = b.requiresSignature === undefined ? true : b.requiresSignature === true;
  if (b.requiresSignature !== undefined && typeof b.requiresSignature !== 'boolean') errors.push('مقدار امضا نامعتبر است.');
  const sortOrder = intOr(b.sortOrder, 0, -1000000, 1000000);
  if (Number.isNaN(sortOrder)) errors.push('ترتیب نمایش باید عدد صحیح باشد.');

  const rawFields = b.fields === undefined ? [] : b.fields;
  const fields = [];
  if (!Array.isArray(rawFields) || rawFields.length > MAX_FIELDS) {
    errors.push('تعداد فیلدها حداکثر ' + MAX_FIELDS + ' باشد.');
  } else {
    const keys = new Set();
    rawFields.forEach((f, i) => {
      const n = i + 1;
      if (!f || typeof f !== 'object') { errors.push('فیلد ' + n + ' نامعتبر است.'); return; }
      const label = cleanText(f.label, 100, false);
      if (!label) { errors.push('عنوان فیلد ' + n + ' را وارد کنید.'); return; }
      if (!FIELD_TYPES.includes(f.type)) { errors.push('نوع فیلد ' + n + ' نامعتبر است.'); return; }
      let key = f.key === undefined || f.key === null || f.key === '' ? '' : String(f.key);
      if (key && !/^[a-z0-9]{2,16}$/.test(key)) { errors.push('شناسه فیلد ' + n + ' نامعتبر است.'); return; }
      if (!key) {
        do { key = 'f' + crypto.randomBytes(4).toString('hex'); } while (keys.has(key));
      }
      if (keys.has(key)) { errors.push('شناسه فیلد ' + n + ' تکراری است.'); return; }
      keys.add(key);
      const field = { key, label, type: f.type, required: f.required === true };
      const pre = f.prefill === undefined || f.prefill === null ? '' : f.prefill;
      if (!PREFILLS.includes(pre)) { errors.push('نوع پر شدن خودکار فیلد ' + n + ' نامعتبر است.'); return; }
      if (pre) field.prefill = pre;
      const pl = cleanPlace(f.place);
      if (!pl.ok) { errors.push('جای فیلد ' + n + ' روی برگه نامعتبر است.'); return; }
      if (pl.value) field.place = pl.value;
      if (f.type === 'select') {
        const opts = Array.isArray(f.options) ? f.options.map((o) => cleanText(o, 50, false)) : [];
        const uniq = Array.from(new Set(opts.filter((o) => o)));
        if (uniq.length < 2 || uniq.length > 20 || opts.some((o) => o === null)) {
          errors.push('فیلد «' + label + '» باید بین ۲ تا ۲۰ گزینه (هرکدام حداکثر ۵۰ نویسه) داشته باشد.');
          return;
        }
        field.options = uniq;
      }
      fields.push(field);
    });
  }
  const box = cleanBox(b.signatureBox);
  if (!box.ok) errors.push('جای امضا روی برگه نامعتبر است.');
  if (!errors.length && fields.length === 0 && !requiresSignature) {
    errors.push('فرم باید حداقل یک فیلد یا امضا داشته باشد.');
  }
  if (errors.length) return { error: errors };
  return { value: { title, description, requiresSignature, sortOrder, fields, signatureBox: box.value } };
}

function validateSlot(body) {
  const b = body || {};
  const errors = [];
  const title = cleanText(b.title, 100, false);
  if (!title) errors.push('عنوان مدرک را وارد کنید (حداکثر ۱۰۰ نویسه).');
  const description = cleanText(b.description, 500, true);
  if (description === null) errors.push('توضیح مدرک حداکثر ۵۰۰ نویسه باشد.');
  if (b.required !== undefined && typeof b.required !== 'boolean') errors.push('مقدار الزامی بودن نامعتبر است.');
  const required = b.required === undefined ? true : b.required;
  const maxFiles = intOr(b.maxFiles, 1, 1, 5);
  if (Number.isNaN(maxFiles)) errors.push('تعداد فایل باید بین ۱ تا ۵ باشد.');
  const accept = b.accept === undefined ? 'both' : b.accept;
  if (!['image', 'pdf', 'both'].includes(accept)) errors.push('نوع فایل مجاز نامعتبر است.');
  const sortOrder = intOr(b.sortOrder, 0, -1000000, 1000000);
  if (Number.isNaN(sortOrder)) errors.push('ترتیب نمایش باید عدد صحیح باشد.');
  if (errors.length) return { error: errors };
  return { value: { title, description, required, maxFiles, accept, sortOrder } };
}

const formDto = (r) => ({
  id: r.id, planId: r.plan_id, title: r.title, description: r.description, fields: r.fields,
  requiresSignature: r.requires_signature, sortOrder: r.sort_order,
  hasTemplate: !!r.has_template, templateW: r.template_w, templateH: r.template_h, signatureBox: r.signature_box || null
});
const slotDto = (r) => ({
  id: r.id, planId: r.plan_id, title: r.title, description: r.description, required: r.required,
  maxFiles: r.max_files, accept: r.accept, sortOrder: r.sort_order
});

function parseId(v) {
  return /^\d+$/.test(String(v)) && Number(v) < 2147483647 && Number(v) > 0 ? Number(v) : null;
}

// ---------- مسیر مدیر ----------
const adminRouter = express.Router();

adminRouter.get('/plan/:planId', wrap(async (req, res) => {
  const planId = parseId(req.params.planId);
  if (!planId) return res.status(400).json({ error: 'شناسه نامعتبر است.' });
  const plan = (await db.query('SELECT id, name FROM installment_plans WHERE id = $1', [planId])).rows[0];
  if (!plan) return res.status(404).json({ error: 'طرح پیدا نشد.' });
  const forms = (await db.query(`SELECT ${FORM_COLS} FROM plan_forms WHERE plan_id = $1 ORDER BY sort_order, id`, [planId])).rows;
  const slots = (await db.query('SELECT * FROM plan_doc_slots WHERE plan_id = $1 ORDER BY sort_order, id', [planId])).rows;
  res.json({ plan: { id: plan.id, name: plan.name }, forms: forms.map(formDto), slots: slots.map(slotDto) });
}));

adminRouter.post('/plan/:planId/forms', wrap(async (req, res) => {
  const planId = parseId(req.params.planId);
  if (!planId) return res.status(400).json({ error: 'شناسه نامعتبر است.' });
  const v = validateForm(req.body);
  if (v.error) return res.status(400).json({ error: v.error.join(' ') });
  const plan = (await db.query('SELECT id FROM installment_plans WHERE id = $1', [planId])).rows[0];
  if (!plan) return res.status(404).json({ error: 'طرح پیدا نشد.' });
  const n = (await db.query('SELECT count(*) AS n FROM plan_forms WHERE plan_id = $1', [planId])).rows[0];
  if (Number(n.n) >= MAX_FORMS_PER_PLAN) return res.status(400).json({ error: 'حداکثر ' + MAX_FORMS_PER_PLAN + ' فرم برای هر طرح مجاز است.' });
  const f = v.value;
  const r = await db.query(
    `INSERT INTO plan_forms (plan_id, title, description, fields, requires_signature, sort_order, signature_box)
     VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7::jsonb) RETURNING ${FORM_COLS}`,
    [planId, f.title, f.description, JSON.stringify(f.fields), f.requiresSignature, f.sortOrder,
      f.signatureBox ? JSON.stringify(f.signatureBox) : null]
  );
  res.status(201).json({ form: formDto(r.rows[0]) });
}));

adminRouter.put('/forms/:id', wrap(async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(400).json({ error: 'شناسه نامعتبر است.' });
  const v = validateForm(req.body);
  if (v.error) return res.status(400).json({ error: v.error.join(' ') });
  const f = v.value;
  const r = await db.query(
    `UPDATE plan_forms SET title = $1, description = $2, fields = $3::jsonb, requires_signature = $4,
            sort_order = $5, signature_box = $6::jsonb, updated_at = now() WHERE id = $7 RETURNING ${FORM_COLS}`,
    [f.title, f.description, JSON.stringify(f.fields), f.requiresSignature, f.sortOrder,
      f.signatureBox ? JSON.stringify(f.signatureBox) : null, id]
  );
  if (!r.rows[0]) return res.status(404).json({ error: 'فرم پیدا نشد.' });
  res.json({ form: formDto(r.rows[0]) });
}));

adminRouter.delete('/forms/:id', wrap(async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(400).json({ error: 'شناسه نامعتبر است.' });
  const r = await db.query('DELETE FROM plan_forms WHERE id = $1 RETURNING id', [id]);
  if (!r.rows[0]) return res.status(404).json({ error: 'فرم پیدا نشد.' });
  res.json({ ok: true });
}));

adminRouter.post('/plan/:planId/slots', wrap(async (req, res) => {
  const planId = parseId(req.params.planId);
  if (!planId) return res.status(400).json({ error: 'شناسه نامعتبر است.' });
  const v = validateSlot(req.body);
  if (v.error) return res.status(400).json({ error: v.error.join(' ') });
  const plan = (await db.query('SELECT id FROM installment_plans WHERE id = $1', [planId])).rows[0];
  if (!plan) return res.status(404).json({ error: 'طرح پیدا نشد.' });
  const n = (await db.query('SELECT count(*) AS n FROM plan_doc_slots WHERE plan_id = $1', [planId])).rows[0];
  if (Number(n.n) >= MAX_SLOTS_PER_PLAN) return res.status(400).json({ error: 'حداکثر ' + MAX_SLOTS_PER_PLAN + ' جایگاه مدرک برای هر طرح مجاز است.' });
  const s = v.value;
  const r = await db.query(
    `INSERT INTO plan_doc_slots (plan_id, title, description, required, max_files, accept, sort_order)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
    [planId, s.title, s.description, s.required, s.maxFiles, s.accept, s.sortOrder]
  );
  res.status(201).json({ slot: slotDto(r.rows[0]) });
}));

adminRouter.put('/slots/:id', wrap(async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(400).json({ error: 'شناسه نامعتبر است.' });
  const v = validateSlot(req.body);
  if (v.error) return res.status(400).json({ error: v.error.join(' ') });
  const s = v.value;
  const r = await db.query(
    `UPDATE plan_doc_slots SET title = $1, description = $2, required = $3, max_files = $4, accept = $5,
            sort_order = $6, updated_at = now() WHERE id = $7 RETURNING *`,
    [s.title, s.description, s.required, s.maxFiles, s.accept, s.sortOrder, id]
  );
  if (!r.rows[0]) return res.status(404).json({ error: 'جایگاه مدرک پیدا نشد.' });
  res.json({ slot: slotDto(r.rows[0]) });
}));

adminRouter.delete('/slots/:id', wrap(async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(400).json({ error: 'شناسه نامعتبر است.' });
  const r = await db.query('DELETE FROM plan_doc_slots WHERE id = $1 RETURNING id', [id]);
  if (!r.rows[0]) return res.status(404).json({ error: 'جایگاه مدرک پیدا نشد.' });
  res.json({ ok: true });
}));

// تصویر برگه فرم: فقط JPEG (مرورگر مدیر قبل از ارسال، تصویر را کوچک و به JPEG تبدیل می‌کند)
function parseTemplate(body) {
  const b = body || {};
  const w = Number(b.width);
  const h = Number(b.height);
  if (!Number.isInteger(w) || !Number.isInteger(h) || w < 300 || h < 300 || w > 4000 || h > 6000) {
    return { error: 'ابعاد تصویر نامعتبر است.' };
  }
  if (typeof b.image !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(b.image) || b.image.length > MAX_TEMPLATE_BYTES * 1.4) {
    return { error: 'تصویر نامعتبر یا بیش از حد بزرگ است.' };
  }
  const buf = Buffer.from(b.image, 'base64');
  if (buf.length < 1000 || buf.length > MAX_TEMPLATE_BYTES) return { error: 'حجم تصویر باید کمتر از ۱٫۵ مگابایت باشد.' };
  if (!(buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff)) return { error: 'فقط تصویر JPEG پذیرفته می‌شود.' };
  return { value: { buf, w, h } };
}

adminRouter.put('/forms/:id/template', wrap(async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(400).json({ error: 'شناسه نامعتبر است.' });
  const t = parseTemplate(req.body);
  if (t.error) return res.status(400).json({ error: t.error });
  const r = await db.query(
    `UPDATE plan_forms SET template = $1, template_w = $2, template_h = $3, updated_at = now()
      WHERE id = $4 RETURNING ${FORM_COLS}`,
    [t.value.buf, t.value.w, t.value.h, id]
  );
  if (!r.rows[0]) return res.status(404).json({ error: 'فرم پیدا نشد.' });
  res.json({ form: formDto(r.rows[0]) });
}));

adminRouter.get('/forms/:id/template', wrap(async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(400).json({ error: 'شناسه نامعتبر است.' });
  const r = await db.query('SELECT template FROM plan_forms WHERE id = $1', [id]);
  if (!r.rows[0] || !r.rows[0].template) return res.status(404).json({ error: 'تصویری ثبت نشده است.' });
  res.set({ 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, no-store' });
  res.send(r.rows[0].template);
}));

module.exports = { parseTemplate, ensureSchema, adminRouter, validateForm, validateSlot, FIELD_TYPES };
