'use strict';
const crypto = require('crypto');
const express = require('express');
const db = require('./db');
const config = require('./config');
const sms = require('./sms');
const { normalizeDigits, normalizePhone } = require('./util');
const { wrap } = require('./auth');
const { decodeId } = require('./cars');
const events = require('./events');
const { requirePermission } = require('./permissions');

// فرم‌های هر پرونده: رونوشت فرم‌های طرح در لحظه ثبت درخواست، پاسخ‌های متقاضی و امضا
const EDITABLE = ['awaiting_customer', 'needs_fix'];
// کد دسترسی لینک فرم‌ها: ۳۲ حرف از a تا p (بدون رقم تا در پیامک فارسی نشود)
const TOKEN_RE = /^[a-p]{32}$/;
function newToken() {
  let s = '';
  for (const x of crypto.randomBytes(16)) s += String.fromCharCode(97 + (x >> 4)) + String.fromCharCode(97 + (x & 15));
  return s;
}
const OTP_TTL_MS = 5 * 60 * 1000;
const OTP_MAX_ATTEMPTS = 5;
const MAX_SIGNATURE_CHARS = 120000;

async function ensureSchema() {
  await db.query(`
    CREATE TABLE IF NOT EXISTS application_forms (
      id SERIAL PRIMARY KEY,
      application_id INT NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
      form_id INT REFERENCES plan_forms(id) ON DELETE SET NULL,
      title TEXT NOT NULL,
      fields JSONB NOT NULL DEFAULT '[]'::jsonb,
      signature_box JSONB,
      requires_signature BOOLEAN NOT NULL DEFAULT TRUE,
      sort_order INT NOT NULL DEFAULT 0,
      answers JSONB NOT NULL DEFAULT '{}'::jsonb,
      signature TEXT,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      UNIQUE (application_id, form_id)
    )
  `);
  // کلید کد امضا بلندتر از شمارهٔ موبایل است
  await db.query('ALTER TABLE otp_codes ALTER COLUMN phone TYPE TEXT');
  await db.query('CREATE INDEX IF NOT EXISTS application_forms_app_idx ON application_forms (application_id, sort_order, id)');
}

// فرم‌های طرح را برای پرونده تازه کپی می‌کند؛ تعداد فرم‌ها را برمی‌گرداند
async function copyForms(applicationId, planId, userId) {
  const r = await db.query(
    `INSERT INTO application_forms (application_id, form_id, title, fields, signature_box, requires_signature, sort_order)
     SELECT $1, id, title, fields, signature_box, requires_signature, sort_order FROM plan_forms WHERE plan_id = $2
     RETURNING id`,
    [applicationId, planId]
  );
  // فرم‌های همان طرح که متقاضی قبلاً برای خودروی دیگر یا حالت دیگر پر و امضا کرده، دوباره پر نمی‌شود
  if (userId) {
    await db.query(
      `UPDATE application_forms n
          SET answers = o.answers, signature = o.signature
         FROM (SELECT DISTINCT ON (af.form_id) af.form_id, af.answers, af.signature
                 FROM application_forms af JOIN applications a ON a.id = af.application_id
                WHERE a.user_id = $2 AND a.id <> $1 AND a.status <> 'rejected'
                  AND (af.signature IS NOT NULL OR af.answers <> '{}'::jsonb)
                ORDER BY af.form_id, af.updated_at DESC) o
        WHERE n.application_id = $1 AND n.form_id = o.form_id`,
      [applicationId, userId]
    );
  }
  return r.rowCount;
}

// تا وقتی متقاضی چیزی پر نکرده، فرم‌های پرونده را با آخرین تغییرات مدیر هماهنگ می‌کند
async function syncUntouched(applicationId) {
  await db.query(
    `UPDATE application_forms af
        SET title = pf.title, fields = pf.fields, signature_box = pf.signature_box,
            requires_signature = pf.requires_signature, sort_order = pf.sort_order
       FROM plan_forms pf
      WHERE af.application_id = $1 AND af.form_id = pf.id
        AND af.answers = '{}'::jsonb AND af.signature IS NULL`,
    [applicationId]
  );
  await db.query(
    `INSERT INTO application_forms (application_id, form_id, title, fields, signature_box, requires_signature, sort_order)
     SELECT $1, pf.id, pf.title, pf.fields, pf.signature_box, pf.requires_signature, pf.sort_order
       FROM plan_forms pf
      WHERE pf.plan_id IN (SELECT p2.plan_id FROM application_forms af2 JOIN plan_forms p2 ON p2.id = af2.form_id WHERE af2.application_id = $1)
        AND NOT EXISTS (SELECT 1 FROM application_forms x WHERE x.application_id = $1 AND x.form_id = pf.id)
     ON CONFLICT DO NOTHING`,
    [applicationId]
  );
}

// ---------- مقدارهای خودکار از پرونده ----------
function prefillValues(app, phone) {
  const t = app.terms || {};
  const out = {
    customer_name: { kind: 'text', v: app.customer_name },
    phone: { kind: 'text', v: phone },
    car_title: { kind: 'text', v: app.car_title },
    car_price: { kind: 'num', v: Number(app.car_price) }
  };
  if (app.payment_type === 'installment' && t.count) {
    out.down = { kind: 'num', v: t.down };
    out.amount_financed = { kind: 'num', v: t.financed };
    out.months = { kind: 'num', v: t.months };
    out.interval_months = { kind: 'num', v: t.intervalMonths };
    out.installment = { kind: 'num', v: t.installment };
  }
  return out;
}

// ---------- اعتبارسنجی پاسخ‌ها (خالص) ----------
function validNationalId(s) {
  if (!/^\d{10}$/.test(s) || /^(\d)\1{9}$/.test(s)) return false;
  let sum = 0;
  for (let i = 0; i < 9; i++) sum += Number(s[i]) * (10 - i);
  const r = sum % 11;
  const c = Number(s[9]);
  return r < 2 ? c === r : c === 11 - r;
}

function cleanLine(v, max) {
  return String(v).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

// answers: شیء کلید ← مقدار. فیلدهایی که مقدار خودکار دارند نادیده گرفته می‌شوند.
function validateAnswers(fields, answers, prefill) {
  const given = answers && typeof answers === 'object' && !Array.isArray(answers) ? answers : {};
  const clean = {};
  const errors = [];
  fields.forEach((f) => {
    if (f.prefill && prefill[f.prefill]) return;
    const raw = given[f.key];
    if (raw === undefined || raw === null || String(raw).trim() === '') return;
    if (typeof raw !== 'string' && typeof raw !== 'number') { errors.push('مقدار «' + f.label + '» نامعتبر است.'); return; }
    let v;
    switch (f.type) {
      case 'text': v = cleanLine(raw, 200); break;
      case 'textarea': v = String(raw).replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ').trim().slice(0, 1000); break;
      case 'number':
        v = normalizeDigits(String(raw)).replace(/[,٬\s]/g, '');
        if (!/^\d{1,15}$/.test(v)) { errors.push('«' + f.label + '» باید عدد باشد.'); return; }
        break;
      case 'date':
        v = normalizeDigits(String(raw)).trim();
        if (!/^\d{4}[/-]\d{1,2}[/-]\d{1,2}$/.test(v)) { errors.push('«' + f.label + '» را مثل ۱۴۰۵/۰۸/۱۶ بنویسید.'); return; }
        break;
      case 'national_id':
        v = normalizeDigits(String(raw)).replace(/\s/g, '');
        if (!validNationalId(v)) { errors.push('کد ملی در «' + f.label + '» درست نیست.'); return; }
        break;
      case 'phone':
        v = normalizePhone(String(raw));
        if (!v) { errors.push('شماره موبایل در «' + f.label + '» درست نیست.'); return; }
        break;
      case 'select':
        v = String(raw);
        if (!(f.options || []).includes(v)) { errors.push('گزینهٔ «' + f.label + '» نامعتبر است.'); return; }
        break;
      default:
        return;
    }
    if (v !== '') clean[f.key] = v;
  });
  if (errors.length) return { error: errors };
  return { value: clean };
}

function validateSignature(sig) {
  if (sig === null) return { value: null };
  if (typeof sig !== 'string' || sig.length > MAX_SIGNATURE_CHARS || !/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(sig)) {
    return { error: 'امضا نامعتبر است.' };
  }
  const buf = Buffer.from(sig.split(',')[1], 'base64');
  if (buf.length < 60 || buf[0] !== 0x89 || buf[1] !== 0x50 || buf[2] !== 0x4e || buf[3] !== 0x47) return { error: 'امضا نامعتبر است.' };
  return { value: sig };
}

// فرم‌ها کامل‌اند؟ فهرست کمبودها را برمی‌گرداند
function missingItems(forms, prefill) {
  const missing = [];
  forms.forEach((f) => {
    const answers = f.answers || {};
    (f.fields || []).forEach((fl) => {
      if (!fl.required) return;
      if (fl.prefill && prefill[fl.prefill]) return;
      if (answers[fl.key] === undefined || answers[fl.key] === '') missing.push(f.title + ': ' + fl.label);
    });
    if (f.requires_signature && !f.signature) missing.push(f.title + ': امضا');
  });
  return missing;
}

// ---------- کد تأیید امضا ----------
const hmac = (s) => crypto.createHmac('sha256', config.sessionSecret).update(String(s)).digest('hex');
const otpKey = (appId, phone) => 'sign:' + appId + ':' + phone;

// ---------- ساخت خروجی ----------
function formDto(r) {
  return {
    id: r.id, title: r.title, fields: r.fields, requiresSignature: r.requires_signature,
    signatureBox: r.signature_box || null, hasTemplate: !!r.has_template,
    templateW: r.template_w || null, templateH: r.template_h || null,
    answers: r.answers || {}, signature: r.signature || null
  };
}
const FORM_SELECT = `SELECT af.*, (pf.template IS NOT NULL) AS has_template, pf.template_w, pf.template_h
                       FROM application_forms af LEFT JOIN plan_forms pf ON pf.id = af.form_id`;

async function loadPayload(appRow, phone) {
  const forms = (await db.query(`${FORM_SELECT} WHERE af.application_id = $1 ORDER BY af.sort_order, af.id`, [appRow.id])).rows;
  return {
    application: { id: appRow.id, status: appRow.status, stage: appRow.stage, staffNote: appRow.staff_note, carTitle: appRow.car_title },
    prefill: prefillValues(appRow, phone),
    forms: forms.map(formDto),
    rawForms: forms
  };
}

const APP_SELECT = `SELECT a.id, a.user_id, a.car_id, a.car_title, a.car_price, a.customer_name, a.payment_type, a.terms,
                           a.stage, a.status, a.staff_note, u.phone
                      FROM applications a JOIN users u ON u.id = a.user_id`;

// با کد دسترسی لینک نیازی به ورود نیست؛ بدون آن ورود متقاضی لازم است
function requireCustomer(req, res, next) {
  if (TOKEN_RE.test(String(req.params.id || ''))) return next();
  if (!req.user || req.user.portal !== 'customer') return res.status(401).json({ error: 'ابتدا وارد حساب متقاضی شوید.' });
  next();
}

async function ownApp(req, res) {
  const idp = String(req.params.id || '');
  let a;
  if (TOKEN_RE.test(idp)) {
    a = (await db.query(`${APP_SELECT} WHERE a.access_token = $1`, [idp])).rows[0];
  } else {
    if (!req.user || req.user.portal !== 'customer') { res.status(401).json({ error: 'ابتدا وارد حساب متقاضی شوید.' }); return null; }
    const id = decodeId(idp);
    if (!id) { res.status(400).json({ error: 'پرونده نامعتبر است.' }); return null; }
    a = (await db.query(`${APP_SELECT} WHERE a.id = $1 AND a.user_id = $2`, [id, req.user.id])).rows[0];
  }
  if (!a) { res.status(404).json({ error: 'پرونده پیدا نشد.' }); return null; }
  return a;
}

function sendTemplate(res, buf) {
  res.set({ 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, no-store' });
  res.send(buf);
}

// ---------- مسیر متقاضی ----------
const customerRouter = express.Router();

customerRouter.get('/my/applications/:id/forms', requireCustomer, wrap(async (req, res) => {
  const a = await ownApp(req, res);
  if (!a) return;
  if (a.stage === 'forms' && a.status === 'awaiting_customer') await syncUntouched(a.id).catch(() => {});
  const p = await loadPayload(a, a.phone);
  const vr = (await db.query(
    `SELECT id, access_token, payment_type, terms, stage, status FROM applications
      WHERE user_id = $1 AND car_id = $2 AND status <> 'rejected' ORDER BY id`, [a.user_id, a.car_id])).rows;
  const variants = vr.map((x) => ({ token: x.access_token, paymentType: x.payment_type, terms: x.terms || null, stage: x.stage, status: x.status, current: x.id === a.id }));
  res.json({ variants, application: p.application, prefill: p.prefill, forms: p.forms, editable: a.stage === 'forms' && EDITABLE.includes(a.status) });
}));

customerRouter.get('/my/applications/:id/forms/:fid/template', requireCustomer, wrap(async (req, res) => {
  const a = await ownApp(req, res);
  if (!a) return;
  const fid = /^\d{1,9}$/.test(req.params.fid) ? Number(req.params.fid) : null;
  const r = fid && (await db.query(
    `SELECT pf.template FROM application_forms af JOIN plan_forms pf ON pf.id = af.form_id
      WHERE af.id = $1 AND af.application_id = $2`, [fid, a.id])).rows[0];
  if (!r || !r.template) return res.status(404).json({ error: 'تصویر پیدا نشد.' });
  sendTemplate(res, r.template);
}));

customerRouter.put('/my/applications/:id/forms/:fid', requireCustomer, wrap(async (req, res) => {
  const a = await ownApp(req, res);
  if (!a) return;
  if (!(a.stage === 'forms' && EDITABLE.includes(a.status))) return res.status(409).json({ error: 'در این مرحله امکان ویرایش فرم نیست.' });
  const fid = /^\d{1,9}$/.test(req.params.fid) ? Number(req.params.fid) : null;
  const form = fid && (await db.query('SELECT * FROM application_forms WHERE id = $1 AND application_id = $2', [fid, a.id])).rows[0];
  if (!form) return res.status(404).json({ error: 'فرم پیدا نشد.' });
  const body = req.body || {};
  const v = validateAnswers(form.fields, body.answers, prefillValues(a, a.phone));
  if (v.error) return res.status(400).json({ error: v.error.join(' ') });
  let sig = form.signature;
  if (body.signature !== undefined) {
    const s = validateSignature(body.signature);
    if (s.error) return res.status(400).json({ error: s.error });
    sig = s.value;
  }
  await db.query('UPDATE application_forms SET answers = $1::jsonb, signature = $2, updated_at = now() WHERE id = $3',
    [JSON.stringify(v.value), sig, form.id]);
  res.json({ ok: true });
}));

customerRouter.post('/my/applications/:id/sign-code', requireCustomer, wrap(async (req, res) => {
  const a = await ownApp(req, res);
  if (!a) return;
  if (!(a.stage === 'forms' && EDITABLE.includes(a.status))) return res.status(409).json({ error: 'در این مرحله نیازی به کد نیست.' });
  if (!sms.isConfigured()) return res.status(503).json({ error: 'سرویس پیامک هنوز راه‌اندازی نشده است.' });
  const key = otpKey(a.id, a.phone);
  const recent = (await db.query(
    `SELECT count(*) FILTER (WHERE created_at > now() - interval '30 seconds') AS m,
            count(*) AS d FROM otp_codes WHERE phone = $1 AND created_at > now() - interval '1 day'`, [key])).rows[0];
  if (Number(recent.m) > 0) return res.status(429).json({ error: 'کمی صبر کنید و بعد از ۳۰ ثانیه دوباره کد بخواهید.' });
  if (Number(recent.d) >= 30) return res.status(429).json({ error: 'سقف درخواست کد برای امروز پر شده است.' });
  const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  const ins = await db.query(
    `INSERT INTO otp_codes (phone, code_hash, expires_at) VALUES ($1, $2, now() + ($3 || ' milliseconds')::interval) RETURNING id`,
    [key, hmac(key + ':' + code), String(OTP_TTL_MS)]);
  try {
    await sms.sendSms(a.phone, 'میعاد خودرو: کد تأیید امضای فرم‌ها ' + code + ' است. این کد را به کسی ندهید.', 'otp');
  } catch (err) {
    await db.query('UPDATE otp_codes SET used = TRUE WHERE id = $1', [ins.rows[0].id]);
    console.error('خطای ارسال کد امضا:', err && err.code ? err.code : '');
    return res.status(502).json({ error: 'ارسال پیامک انجام نشد. بعداً دوباره تلاش کنید.' });
  }
  res.json({ ok: true });
}));

customerRouter.post('/my/applications/:id/submit', requireCustomer, wrap(async (req, res) => {
  const a = await ownApp(req, res);
  if (!a) return;
  if (!(a.stage === 'forms' && EDITABLE.includes(a.status))) return res.status(409).json({ error: 'این پرونده الان قابل ارسال نیست.' });
  const p = await loadPayload(a, a.phone);
  if (!p.rawForms.length) return res.status(409).json({ error: 'برای این پرونده فرمی تعریف نشده است. با ما تماس بگیرید.' });
  const missing = missingItems(p.rawForms, p.prefill);
  if (missing.length) return res.status(400).json({ error: 'موارد ناقص: ' + missing.slice(0, 6).join('، ') + (missing.length > 6 ? ' و ...' : '') });

  const code = normalizeDigits((req.body || {}).code).trim();
  const bad = () => res.status(400).json({ error: 'کد نادرست یا منقضی شده است.' });
  if (!/^\d{6}$/.test(code)) return bad();
  const key = otpKey(a.id, a.phone);
  const row = (await db.query(
    `SELECT id, code_hash, attempts FROM otp_codes WHERE phone = $1 AND used = FALSE AND expires_at > now() ORDER BY id DESC LIMIT 1`, [key])).rows[0];
  if (!row || row.attempts >= OTP_MAX_ATTEMPTS) return bad();
  const given = Buffer.from(hmac(key + ':' + code));
  const stored = Buffer.from(row.code_hash);
  if (given.length !== stored.length || !crypto.timingSafeEqual(given, stored)) {
    await db.query('UPDATE otp_codes SET attempts = attempts + 1 WHERE id = $1', [row.id]);
    return bad();
  }
  const used = await db.query('UPDATE otp_codes SET used = TRUE WHERE id = $1 AND used = FALSE RETURNING id', [row.id]);
  if (!used.rows[0]) return bad();

  const next = a.status === 'needs_fix' ? 'resubmitted' : 'pending_review';
  const upd = await db.query(
    'UPDATE applications SET status = $1, updated_at = now() WHERE id = $2 AND status = $3 AND stage = $4 RETURNING id',
    [next, a.id, a.status, a.stage]);
  if (!upd.rows[0]) return res.status(409).json({ error: 'وضعیت پرونده همین الان تغییر کرد. صفحه را تازه کنید.' });
  await events.log(a.id, a.user_id, 'customer', next === 'resubmitted' ? 'forms_resubmitted' : 'forms_submitted', 'فرم‌ها با کد تأیید امضا و ارسال شد');
  await events.flagAttention(a.id, true);
  events.notifyStaff('فرم‌های یک پروندهٔ ' + a.car_title + ' ارسال شد و منتظر بررسی است.', 'forms_review');
  res.json({ ok: true, status: next });
}));

// ---------- مسیر کارکنان ----------
const adminRouter = express.Router();

async function anyApp(req, res) {
  const id = decodeId(req.params.id);
  if (!id) { res.status(400).json({ error: 'پرونده نامعتبر است.' }); return null; }
  const a = (await db.query(`${APP_SELECT} WHERE a.id = $1`, [id])).rows[0];
  if (!a) { res.status(404).json({ error: 'پرونده پیدا نشد.' }); return null; }
  return a;
}

adminRouter.get('/:id/forms', requirePermission('applications_view'), wrap(async (req, res) => {
  const a = await anyApp(req, res);
  if (!a) return;
  const p = await loadPayload(a, a.phone);
  res.json({ application: p.application, prefill: p.prefill, forms: p.forms });
}));

adminRouter.get('/:id/forms/:fid/template', requirePermission('applications_view'), wrap(async (req, res) => {
  const a = await anyApp(req, res);
  if (!a) return;
  const fid = /^\d{1,9}$/.test(req.params.fid) ? Number(req.params.fid) : null;
  const r = fid && (await db.query(
    `SELECT pf.template FROM application_forms af JOIN plan_forms pf ON pf.id = af.form_id
      WHERE af.id = $1 AND af.application_id = $2`, [fid, a.id])).rows[0];
  if (!r || !r.template) return res.status(404).json({ error: 'تصویر پیدا نشد.' });
  sendTemplate(res, r.template);
}));

// کد پیامکی عمومی (برای تأیید قرارداد): ارسال و بررسی با کلید دلخواه
async function issueCode(key, phone, text) {
  if (!sms.isConfigured()) return { code: 503, error: 'سرویس پیامک هنوز راه‌اندازی نشده است.' };
  const recent = (await db.query(
    `SELECT count(*) FILTER (WHERE created_at > now() - interval '30 seconds') AS m,
            count(*) AS d FROM otp_codes WHERE phone = $1 AND created_at > now() - interval '1 day'`, [key])).rows[0];
  if (Number(recent.m) > 0) return { code: 429, error: 'کمی صبر کنید و بعد از ۳۰ ثانیه دوباره کد بخواهید.' };
  if (Number(recent.d) >= 30) return { code: 429, error: 'سقف درخواست کد برای امروز پر شده است.' };
  const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  const ins = await db.query(
    `INSERT INTO otp_codes (phone, code_hash, expires_at) VALUES ($1, $2, now() + ($3 || ' milliseconds')::interval) RETURNING id`,
    [key, hmac(key + ':' + code), String(OTP_TTL_MS)]);
  try {
    await sms.sendSms(phone, 'میعاد خودرو: ' + text.replace('{code}', code) + ' این کد را به کسی ندهید.', 'otp');
  } catch (err) {
    await db.query('UPDATE otp_codes SET used = TRUE WHERE id = $1', [ins.rows[0].id]);
    console.error('خطای ارسال کد:', err && err.code ? err.code : '');
    return { code: 502, error: 'ارسال پیامک انجام نشد. بعداً دوباره تلاش کنید.' };
  }
  return { ok: true };
}

async function consumeCode(key, rawCode) {
  const code = normalizeDigits(rawCode).trim();
  if (!/^\d{6}$/.test(code)) return false;
  const row = (await db.query(
    `SELECT id, code_hash, attempts FROM otp_codes WHERE phone = $1 AND used = FALSE AND expires_at > now() ORDER BY id DESC LIMIT 1`, [key])).rows[0];
  if (!row || row.attempts >= OTP_MAX_ATTEMPTS) return false;
  const given = Buffer.from(hmac(key + ':' + code));
  const stored = Buffer.from(row.code_hash);
  if (given.length !== stored.length || !crypto.timingSafeEqual(given, stored)) {
    await db.query('UPDATE otp_codes SET attempts = attempts + 1 WHERE id = $1', [row.id]);
    return false;
  }
  const used = await db.query('UPDATE otp_codes SET used = TRUE WHERE id = $1 AND used = FALSE RETURNING id', [row.id]);
  return !!used.rows[0];
}

module.exports = {
  ownApp, requireCustomer, issueCode, consumeCode,
  TOKEN_RE, newToken,
  ensureSchema, copyForms, prefillValues, validateAnswers, validateSignature, validateNationalId: validNationalId,
  missingItems, customerRouter, adminRouter
};
