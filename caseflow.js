'use strict';
// مراحل بعد از فرم‌ها: مدارک ← پیش‌فاکتور/قرارداد ← زمان مراجعه ← کارشناسی ← پرداخت‌ها ← دفترخانه و پلاک ← تحویل ← بسته شد
const crypto = require('crypto');
const express = require('express');
const db = require('./db');
const sms = require('./sms');
const events = require('./events');
const appForms = require('./application-forms');
const { wrap } = require('./auth');
const { requirePermission } = require('./permissions');
const checklists = require('./checklists');
const contractText = require('./contract-text');
const Jalali = require('./jalali');

const STAGES = ['forms', 'documents', 'contract', 'appointment', 'inspection', 'payment', 'notary', 'delivery', 'closed'];
const STATUSES = ['awaiting_customer', 'pending_review', 'needs_fix', 'resubmitted', 'approved', 'rejected', 'in_progress', 'halted', 'completed'];
const MAX_FILE_BYTES = 1500 * 1024;
const RESERVE_HOURS = 48;

// مدارک خرید نقدی (فقط شناسایی)
const CASH_SLOTS = [
  { key: 'c1', title: 'تصویر کارت ملی (روی کارت)', description: '', required: true, maxFiles: 1, accept: 'image' },
  { key: 'c2', title: 'تصویر کارت ملی (پشت کارت)', description: '', required: true, maxFiles: 1, accept: 'image' }
];

async function ensureSchema() {
  await db.query('ALTER TABLE applications DROP CONSTRAINT IF EXISTS applications_stage_check');
  await db.query(`ALTER TABLE applications ADD CONSTRAINT applications_stage_check CHECK (stage IN (${STAGES.map((x) => `'${x}'`).join(', ')}))`);
  await db.query('ALTER TABLE applications DROP CONSTRAINT IF EXISTS applications_status_check');
  await db.query(`ALTER TABLE applications ADD CONSTRAINT applications_status_check CHECK (status IN (${STATUSES.map((x) => `'${x}'`).join(', ')}))`);
  for (const c of [
    'appointment_at TIMESTAMPTZ', "appointment_note TEXT NOT NULL DEFAULT ''", 'inspection_result TEXT',
    "inspection_note TEXT NOT NULL DEFAULT ''", 'reserved_until TIMESTAMPTZ', 'closed_at TIMESTAMPTZ'
  ]) await db.query('ALTER TABLE applications ADD COLUMN IF NOT EXISTS ' + c);

  await db.query(`
    CREATE TABLE IF NOT EXISTS application_documents (
      id SERIAL PRIMARY KEY,
      application_id INT NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
      slot_key TEXT NOT NULL,
      slot_title TEXT NOT NULL,
      file_name TEXT NOT NULL DEFAULT '',
      mime TEXT NOT NULL,
      size INT NOT NULL,
      data BYTEA NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`);
  await db.query('CREATE INDEX IF NOT EXISTS application_documents_app_idx ON application_documents (application_id, id)');
  await db.query(`
    CREATE TABLE IF NOT EXISTS application_contracts (
      id SERIAL PRIMARY KEY,
      application_id INT NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
      kind TEXT NOT NULL CHECK (kind IN ('preinvoice', 'final')),
      version INT NOT NULL,
      items JSONB NOT NULL,
      valid_until TIMESTAMPTZ NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      content_hash TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'sent' CHECK (status IN ('sent', 'approved', 'superseded')),
      created_by INT REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      approved_at TIMESTAMPTZ,
      approved_phone TEXT
    )`);
  await db.query('ALTER TABLE application_contracts ADD COLUMN IF NOT EXISTS body JSONB');
  await db.query('ALTER TABLE application_contracts ADD COLUMN IF NOT EXISTS fields JSONB');
  await db.query("ALTER TABLE application_contracts ADD COLUMN IF NOT EXISTS model TEXT NOT NULL DEFAULT ''");
  await db.query('ALTER TABLE application_contracts ADD COLUMN IF NOT EXISTS read_confirmed_at TIMESTAMPTZ');
  await db.query('CREATE INDEX IF NOT EXISTS application_contracts_app_idx ON application_contracts (application_id, id)');
  await db.query(`
    CREATE TABLE IF NOT EXISTS application_payments (
      id SERIAL PRIMARY KEY,
      application_id INT NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      amount BIGINT NOT NULL CHECK (amount >= 0),
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed')),
      receipt_no TEXT NOT NULL DEFAULT '',
      created_by INT REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      confirmed_by INT REFERENCES users(id) ON DELETE SET NULL,
      confirmed_at TIMESTAMPTZ
    )`);
  await db.query('CREATE INDEX IF NOT EXISTS application_payments_app_idx ON application_payments (application_id, id)');
}

// ---------- ابزارها ----------
const cleanText = (v, max) => String(v === undefined || v === null ? '' : v)
  .replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

function faDateTime(d) {
  try {
    return new Intl.DateTimeFormat('fa-IR', { dateStyle: 'full', timeStyle: 'short', timeZone: 'Asia/Tehran' }).format(d);
  } catch (e) {
    return d.toISOString();
  }
}

async function smsCustomer(phone, path, text) {
  try {
    const base = events.baseUrl();
    if (!base || !sms.isConfigured()) return false;
    await sms.sendSms(phone, base + path + '\nمیعاد خودرو: ' + text);
    return true;
  } catch (err) {
    console.error('خطای پیامک متقاضی:', err && err.code ? err.code : '');
    return false;
  }
}

const APP_ROW = `SELECT a.id, a.user_id, a.car_id, a.car_title, a.payment_type, a.terms, a.stage, a.status, a.staff_note,
                        a.access_token, a.appointment_at, a.appointment_note, a.inspection_result, a.reserved_until, u.phone
                   FROM applications a JOIN users u ON u.id = a.user_id`;

async function staffApp(req, res) {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1 || id > 2147483646) { res.status(400).json({ error: 'پرونده نامعتبر است.' }); return null; }
  const a = (await db.query(`${APP_ROW} WHERE a.id = $1`, [id])).rows[0];
  if (!a) { res.status(404).json({ error: 'پرونده پیدا نشد.' }); return null; }
  return a;
}

// تغییر مرحله/وضعیت با شرط روی مقدار فعلی (از اقدام هم‌زمان جلوگیری می‌کند)
async function move(a, stage, status, extra) {
  const sets = ['stage = $1', 'status = $2', 'updated_at = now()'];
  const vals = [stage, status];
  Object.keys(extra || {}).forEach((k) => { vals.push(extra[k]); sets.push(k + ' = $' + vals.length); });
  vals.push(a.id, a.stage, a.status);
  const r = await db.query(
    `UPDATE applications SET ${sets.join(', ')} WHERE id = $${vals.length - 2} AND stage = $${vals.length - 1} AND status = $${vals.length} RETURNING id`, vals);
  return !!r.rows[0];
}

const conflict = (res) => res.status(409).json({ error: 'وضعیت پرونده همین الان تغییر کرد. صفحه را تازه کنید.' });

function contractDto(c) {
  return {
    id: c.id, kind: c.kind, version: c.version, items: c.items, note: c.note,
    validUntil: c.valid_until, hash: c.content_hash, status: c.status,
    approvedAt: c.approved_at, createdAt: c.created_at, body: c.body || null, model: c.model || '',
    expired: c.status === 'sent' && new Date(c.valid_until) < new Date()
  };
}
const paymentDto = (p) => ({ id: p.id, title: p.title, amount: Number(p.amount), status: p.status, receiptNo: p.receipt_no, confirmedAt: p.confirmed_at });

// ---------- مدارک ----------
async function slotsFor(a) {
  const planId = a.terms && a.terms.planId;
  if (a.payment_type === 'cash' || !planId) return CASH_SLOTS;
  const rows = (await db.query(
    'SELECT id, title, description, required, max_files, accept FROM plan_doc_slots WHERE plan_id = $1 ORDER BY sort_order, id', [planId])).rows;
  return rows.map((r) => ({ key: 's' + r.id, title: r.title, description: r.description, required: r.required, maxFiles: r.max_files, accept: r.accept }));
}

const DATA_URL = /^data:(image\/jpeg|image\/png|image\/webp|application\/pdf);base64,([A-Za-z0-9+/=]+)$/;
function acceptOk(accept, mime) {
  if (accept === 'both') return true;
  return accept === 'pdf' ? mime === 'application/pdf' : mime.startsWith('image/');
}
const DOCS_EDITABLE = (a) => a.stage === 'documents' && ['awaiting_customer', 'needs_fix'].includes(a.status);

// ---------- مسیر متقاضی ----------
const customerRouter = express.Router();
const own = appForms.requireCustomer;

customerRouter.get('/my/applications/:id/case', own, wrap(async (req, res) => {
  const a0 = await appForms.ownApp(req, res);
  if (!a0) return;
  const a = (await db.query(`${APP_ROW} WHERE a.id = $1`, [a0.id])).rows[0];
  const slots = await slotsFor(a);
  const files = (await db.query('SELECT id, slot_key, file_name, mime, size FROM application_documents WHERE application_id = $1 ORDER BY id', [a.id])).rows;
  const contracts = (await db.query("SELECT * FROM application_contracts WHERE application_id = $1 AND status <> 'superseded' ORDER BY id", [a.id])).rows;
  const payments = (await db.query('SELECT * FROM application_payments WHERE application_id = $1 ORDER BY id', [a.id])).rows;
  res.json({
    application: {
      id: a.id, carTitle: a.car_title, paymentType: a.payment_type, terms: a.terms || null, stage: a.stage, status: a.status,
      staffNote: a.staff_note, appointmentAt: a.appointment_at, appointmentNote: a.appointment_note, reservedUntil: a.reserved_until
    },
    documents: {
      editable: DOCS_EDITABLE(a),
      slots: slots.map((s) => Object.assign({}, s, {
        files: files.filter((f) => f.slot_key === s.key).map((f) => ({ id: f.id, name: f.file_name, mime: f.mime, size: f.size }))
      }))
    },
    contracts: contracts.map(contractDto),
    payments: payments.map(paymentDto)
  });
}));

customerRouter.post('/my/applications/:id/documents', own, wrap(async (req, res) => {
  const a0 = await appForms.ownApp(req, res);
  if (!a0) return;
  const a = (await db.query(`${APP_ROW} WHERE a.id = $1`, [a0.id])).rows[0];
  if (!DOCS_EDITABLE(a)) return res.status(409).json({ error: 'در این مرحله بارگذاری مدرک لازم نیست.' });
  const b = req.body || {};
  const slot = (await slotsFor(a)).find((s) => s.key === b.slotKey);
  if (!slot) return res.status(400).json({ error: 'محل بارگذاری نامعتبر است.' });
  const m = DATA_URL.exec(String(b.dataUrl || ''));
  if (!m) return res.status(400).json({ error: 'فقط تصویر (JPEG، PNG، WebP) یا PDF پذیرفته می‌شود.' });
  if (!acceptOk(slot.accept, m[1])) return res.status(400).json({ error: slot.accept === 'pdf' ? 'برای این مدرک فقط PDF پذیرفته می‌شود.' : 'برای این مدرک فقط تصویر پذیرفته می‌شود.' });
  const buf = Buffer.from(m[2], 'base64');
  if (!buf.length || buf.length > MAX_FILE_BYTES) return res.status(400).json({ error: 'حجم فایل باید کمتر از ۱٫۵ مگابایت باشد.' });
  const n = Number((await db.query('SELECT count(*) AS n FROM application_documents WHERE application_id = $1 AND slot_key = $2', [a.id, slot.key])).rows[0].n);
  if (n >= slot.maxFiles) return res.status(409).json({ error: 'برای این مدرک حداکثر ' + slot.maxFiles + ' فایل مجاز است. اول یکی را حذف کنید.' });
  await db.query(
    'INSERT INTO application_documents (application_id, slot_key, slot_title, file_name, mime, size, data) VALUES ($1, $2, $3, $4, $5, $6, $7)',
    [a.id, slot.key, slot.title, cleanText(b.name, 80), m[1], buf.length, buf]);
  res.status(201).json({ ok: true });
}));

customerRouter.delete('/my/applications/:id/documents/:docId', own, wrap(async (req, res) => {
  const a0 = await appForms.ownApp(req, res);
  if (!a0) return;
  const a = (await db.query(`${APP_ROW} WHERE a.id = $1`, [a0.id])).rows[0];
  if (!DOCS_EDITABLE(a)) return res.status(409).json({ error: 'در این مرحله حذف مدرک ممکن نیست.' });
  const docId = Number(req.params.docId);
  if (!Number.isInteger(docId) || docId < 1) return res.status(400).json({ error: 'مدرک نامعتبر است.' });
  await db.query('DELETE FROM application_documents WHERE id = $1 AND application_id = $2', [docId, a.id]);
  res.json({ ok: true });
}));

customerRouter.post('/my/applications/:id/documents-submit', own, wrap(async (req, res) => {
  const a0 = await appForms.ownApp(req, res);
  if (!a0) return;
  const a = (await db.query(`${APP_ROW} WHERE a.id = $1`, [a0.id])).rows[0];
  if (!DOCS_EDITABLE(a)) return res.status(409).json({ error: 'این پرونده الان قابل ارسال نیست.' });
  const slots = await slotsFor(a);
  const have = (await db.query('SELECT DISTINCT slot_key FROM application_documents WHERE application_id = $1', [a.id])).rows.map((r) => r.slot_key);
  const miss = slots.filter((s) => s.required && !have.includes(s.key)).map((s) => s.title);
  if (miss.length) return res.status(400).json({ error: 'مدارک ناقص: ' + miss.join('، ') });
  const next = a.status === 'needs_fix' ? 'resubmitted' : 'pending_review';
  if (!(await move(a, 'documents', next))) return conflict(res);
  await events.log(a.id, a.user_id, 'customer', 'documents_submitted', 'مدارک ارسال شد');
  await events.flagAttention(a.id, true);
  events.notifyStaff('مدارک یک پروندهٔ ' + a.car_title + ' ارسال شد و منتظر بررسی است.', 'documents_review');
  res.json({ ok: true, status: next });
}));

// ---------- تأیید پیش‌فاکتور و قرارداد با کد پیامکی ----------
const contractKey = (id, phone) => 'contract:' + id + ':' + phone;

async function ownContract(req, res) {
  const a0 = await appForms.ownApp(req, res);
  if (!a0) return null;
  const cid = Number(req.params.cid);
  if (!Number.isInteger(cid) || cid < 1) { res.status(400).json({ error: 'سند نامعتبر است.' }); return null; }
  const c = (await db.query('SELECT * FROM application_contracts WHERE id = $1 AND application_id = $2', [cid, a0.id])).rows[0];
  if (!c) { res.status(404).json({ error: 'سند پیدا نشد.' }); return null; }
  return { a: (await db.query(`${APP_ROW} WHERE a.id = $1`, [a0.id])).rows[0], c };
}

const KIND_LABEL = { preinvoice: 'پیش‌فاکتور', final: 'قرارداد نهایی' };

customerRouter.post('/my/applications/:id/contracts/:cid/code', own, wrap(async (req, res) => {
  const o = await ownContract(req, res);
  if (!o) return;
  if (o.c.status !== 'sent') return res.status(409).json({ error: 'این سند دیگر قابل تأیید نیست.' });
  if (new Date(o.c.valid_until) < new Date()) return res.status(409).json({ error: 'اعتبار این سند تمام شده است. با شرکت تماس بگیرید.' });
  const r = await appForms.issueCode(contractKey(o.c.id, o.a.phone), o.a.phone, 'کد تأیید ' + KIND_LABEL[o.c.kind] + ' {code} است.');
  if (r.error) return res.status(r.code).json({ error: r.error });
  res.json({ ok: true });
}));

customerRouter.post('/my/applications/:id/contracts/:cid/approve', own, wrap(async (req, res) => {
  const o = await ownContract(req, res);
  if (!o) return;
  const { a, c } = o;
  if (c.status !== 'sent') return res.status(409).json({ error: 'این سند دیگر قابل تأیید نیست.' });
  if (new Date(c.valid_until) < new Date()) return res.status(409).json({ error: 'اعتبار این سند تمام شده است. با شرکت تماس بگیرید.' });
  if (c.body && (req.body || {}).read !== true) return res.status(400).json({ error: 'ابتدا متن کامل را مطالعه و گزینهٔ «مطالعه کردم» را تأیید کنید.' });
  if (!(await appForms.consumeCode(contractKey(c.id, a.phone), (req.body || {}).code))) {
    return res.status(400).json({ error: 'کد نادرست یا منقضی شده است.' });
  }
  const upd = await db.query(
    "UPDATE application_contracts SET status = 'approved', approved_at = now(), approved_phone = $1, read_confirmed_at = now() WHERE id = $2 AND status = 'sent' RETURNING id",
    [a.phone, c.id]);
  if (!upd.rows[0]) return conflict(res);
  await events.log(a.id, a.user_id, 'customer', 'contract_approved',
    KIND_LABEL[c.kind] + ' نسخهٔ ' + c.version + ' با کد پیامکی تأیید شد — اثر انگشت ' + c.content_hash.slice(0, 12));
  if (c.kind === 'preinvoice' && a.stage === 'contract') {
    // رزرو ۴۸ ساعته از لحظهٔ تأیید پیش‌فاکتور؛ در صورت عدم مراجعه خودکار باطل می‌شود
    await move(a, 'appointment', 'in_progress', { reserved_until: new Date(Date.now() + RESERVE_HOURS * 3600 * 1000) });
    await events.log(a.id, null, 'system', 'reserved', 'رزرو خودرو تا ' + RESERVE_HOURS + ' ساعت');
  }
  await events.flagAttention(a.id, true);
  events.notifyStaff(KIND_LABEL[c.kind] + ' یک پروندهٔ ' + a.car_title + ' توسط متقاضی تأیید شد.', 'operations');
  res.json({ ok: true });
}));

// ---------- مسیر کارکنان ----------
const adminRouter = express.Router();
const viewP = requirePermission('applications_view');

adminRouter.get('/:id/case', viewP, wrap(async (req, res) => {
  const a = await staffApp(req, res);
  if (!a) return;
  const docs = (await db.query('SELECT id, slot_key, slot_title, file_name, mime, size, created_at FROM application_documents WHERE application_id = $1 ORDER BY id', [a.id])).rows;
  const contracts = (await db.query('SELECT * FROM application_contracts WHERE application_id = $1 ORDER BY id DESC', [a.id])).rows;
  const payments = (await db.query('SELECT * FROM application_payments WHERE application_id = $1 ORDER BY id', [a.id])).rows;
  res.json({
    application: {
      id: a.id, stage: a.stage, status: a.status, paymentType: a.payment_type, terms: a.terms || null, carTitle: a.car_title,
      appointmentAt: a.appointment_at, appointmentNote: a.appointment_note, inspectionResult: a.inspection_result, reservedUntil: a.reserved_until
    },
    documents: docs.map((d) => ({ id: d.id, slotTitle: d.slot_title, name: d.file_name, mime: d.mime, size: d.size, createdAt: d.created_at })),
    contracts: contracts.map(contractDto),
    payments: payments.map(paymentDto)
  });
}));

adminRouter.get('/:id/documents/:docId/file', viewP, wrap(async (req, res) => {
  const a = await staffApp(req, res);
  if (!a) return;
  const docId = Number(req.params.docId);
  if (!Number.isInteger(docId) || docId < 1) return res.status(400).json({ error: 'مدرک نامعتبر است.' });
  const d = (await db.query('SELECT mime, data FROM application_documents WHERE id = $1 AND application_id = $2', [docId, a.id])).rows[0];
  if (!d) return res.status(404).json({ error: 'مدرک پیدا نشد.' });
  res.set({
    'Content-Type': d.mime, 'Content-Disposition': 'inline', 'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; img-src 'self' data:; sandbox"
  });
  res.send(d.data);
}));

function cleanItems(v) {
  if (!Array.isArray(v) || v.length < 1 || v.length > 12) return { error: 'بین ۱ تا ۱۲ ردیف مبلغ وارد کنید.' };
  const items = [];
  for (const it of v) {
    const title = cleanText(it && it.title, 80);
    const amount = Number(it && it.amount);
    if (title.length < 2) return { error: 'عنوان هر ردیف را بنویسید.' };
    if (!Number.isInteger(amount) || amount < 0 || amount > 1e12) return { error: 'مبلغ هر ردیف باید عدد صحیح تومان باشد.' };
    items.push({ title, amount });
  }
  return { value: items };
}


const FIELD_KEYS = ['leasingName', 'leasingRegNo', 'leasingPayDays', 'leasingDocDays', 'chassis', 'engine', 'color', 'plate', 'mileage', 'deliveredItems', 'ownerName', 'ownerNationalId', 'poaNo', 'poaDate', 'poaOffice'];
function cleanContractFields(v) {
  const o = {};
  const src = v && typeof v === 'object' ? v : {};
  FIELD_KEYS.forEach((k) => { const x = cleanText(src[k], 120); if (x) o[k] = x; });
  if (src.ownershipMode === 'lessee_lien') o.ownershipMode = 'lessee_lien';
  if (src.firstDue) {
    const iso = Jalali.parseToIso ? Jalali.parseToIso(String(src.firstDue)) : null;
    if (iso) o.firstDue = iso;
  }
  if (Array.isArray(src.cheques)) o.cheques = src.cheques.slice(0, 120).map((x) => cleanText(x, 30));
  return o;
}
async function readCompany() {
  const r = (await db.query("SELECT value FROM site_settings WHERE key = 'company_legal'")).rows[0];
  try { return r ? JSON.parse(r.value) : {}; } catch (e) { return {}; }
}
async function applicantProfile(a) {
  const forms = (await db.query('SELECT fields, answers FROM application_forms WHERE application_id = $1 ORDER BY sort_order, id', [a.id])).rows;
  const p = { name: a.customer_name || '', phone: a.phone, nationalId: '', address: '', fatherName: '' };
  forms.forEach((f) => (f.fields || []).forEach((fl) => {
    const v = (f.answers || {})[fl.key];
    if (v === undefined || v === '') return;
    const label = String(fl.label || '');
    if (!p.nationalId && fl.type === 'national_id') p.nationalId = String(v);
    else if (!p.address && /نشانی|آدرس|محل سکونت/.test(label)) p.address = String(v);
    else if (!p.fatherName && /نام پدر/.test(label)) p.fatherName = String(v);
  }));
  return p;
}
async function contractContext(a, kind, b) {
  const row = (await db.query('SELECT a.customer_name, a.car_price, c.title, c.model_year, c.mileage_km, c.sale_model FROM applications a LEFT JOIN cars c ON c.id = a.car_id WHERE a.id = $1', [a.id])).rows[0] || {};
  const pre = (await db.query("SELECT version FROM application_contracts WHERE application_id = $1 AND kind = 'preinvoice' AND status = 'approved' ORDER BY id DESC LIMIT 1", [a.id])).rows[0];
  const fields = cleanContractFields(b.fields);
  if (!fields.mileage && row.mileage_km) fields.mileage = String(row.mileage_km);
  const installment = a.payment_type === 'installment';
  const model = kind === 'preinvoice' ? '' : (b.model === 'sale' ? 'sale' : (b.model === 'leasing' ? 'leasing' : b.model === 'lease' ? 'lease' : (installment ? 'lease' : 'sale')));
  return {
    fields, model,
    ctx: {
      kind, model, installment: installment && model === 'sale', saleModel: row.sale_model === 'poa' ? 'poa' : 'direct',
      company: await readCompany(), applicant: await applicantProfile(Object.assign({ customer_name: row.customer_name }, a)),
      car: { title: row.title || a.car_title, modelYear: row.model_year }, price: Number(row.car_price) || 0, terms: a.terms || null,
      fields, preinvoiceVersion: pre ? pre.version : null
    }
  };
}

adminRouter.post('/:id/contracts', requirePermission('contracts'), wrap(async (req, res) => {
  const a = await staffApp(req, res);
  if (!a) return;
  const b = req.body || {};
  const kind = b.kind;
  if (kind !== 'preinvoice' && kind !== 'final') return res.status(400).json({ error: 'نوع سند نامعتبر است.' });
  if (kind === 'preinvoice' && !(a.stage === 'contract' && ['in_progress', 'awaiting_customer'].includes(a.status))) {
    return res.status(409).json({ error: 'پیش‌فاکتور فقط در مرحلهٔ «پیش‌فاکتور و قرارداد» صادر می‌شود.' });
  }
  if (kind === 'final' && !(a.stage === 'payment' && a.status === 'in_progress')) {
    return res.status(409).json({ error: 'قرارداد نهایی فقط در مرحلهٔ «پرداخت‌ها» و بعد از تأیید خودرو صادر می‌شود.' });
  }
  if (kind === 'preinvoice') {
    const le = await checklists.lockError(a.id, 'preinvoice');
    if (le) return res.status(409).json({ error: le });
  }
  const it = cleanItems(b.items);
  if (it.error) return res.status(400).json({ error: it.error });
  const days = Number(b.validDays);
  if (!Number.isInteger(days) || days < 1 || days > 30) return res.status(400).json({ error: 'اعتبار باید بین ۱ تا ۳۰ روز باشد.' });
  const note = cleanText(b.note, 500);
  const validUntil = new Date(Date.now() + days * 86400000);
  const version = Number((await db.query('SELECT COALESCE(max(version), 0) + 1 AS v FROM application_contracts WHERE application_id = $1 AND kind = $2', [a.id, kind])).rows[0].v);
  const cc = await contractContext(a, kind, b);
  cc.ctx.items = it.value;
  const body = contractText.build(cc.ctx);
  const hash = crypto.createHash('sha256').update(JSON.stringify({ kind, version, items: it.value, validUntil: validUntil.toISOString(), note, model: cc.model, fields: cc.fields, body })).digest('hex');
  await db.query("UPDATE application_contracts SET status = 'superseded' WHERE application_id = $1 AND kind = $2 AND status IN ('sent', 'approved')", [a.id, kind]);
  const ins = await db.query(
    `INSERT INTO application_contracts (application_id, kind, version, items, valid_until, note, content_hash, created_by, body, fields, model)
     VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7, $8, $9::jsonb, $10::jsonb, $11) RETURNING id`,
    [a.id, kind, version, JSON.stringify(it.value), validUntil, note, hash, req.user.id, JSON.stringify(body), JSON.stringify(cc.fields), cc.model]);
  if (kind === 'preinvoice' && a.status !== 'awaiting_customer') await move(a, 'contract', 'awaiting_customer');
  await events.log(a.id, req.user.id, 'staff', 'contract_sent', KIND_LABEL[kind] + ' نسخهٔ ' + version + ' — اعتبار ' + days + ' روز — اثر انگشت ' + hash.slice(0, 12));
  const sent = await smsCustomer(a.phone, '/contract.html?a=' + a.access_token, KIND_LABEL[kind] + ' شما آماده است. لطفاً آن را بررسی و تأیید کنید. یا از «پرونده‌های من» در سایت.');
  res.status(201).json({ id: ins.rows[0].id, smsSent: sent, missing: body.missing });
}));

adminRouter.post('/:id/appointment', requirePermission('operations', 'scheduling'), wrap(async (req, res) => {
  const a = await staffApp(req, res);
  if (!a) return;
  if (a.stage !== 'appointment') return res.status(409).json({ error: 'زمان مراجعه فقط در مرحلهٔ «زمان مراجعه» ثبت می‌شود.' });
  const b = req.body || {};
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(String(b.at || ''))) return res.status(400).json({ error: 'تاریخ و ساعت را درست وارد کنید.' });
  const at = new Date(b.at + ':00+03:30');
  if (Number.isNaN(at.getTime()) || at.getTime() < Date.now() - 3600000) return res.status(400).json({ error: 'زمان مراجعه باید در آینده باشد.' });
  const note = cleanText(b.note, 300);
  await db.query('UPDATE applications SET appointment_at = $1, appointment_note = $2, updated_at = now() WHERE id = $3', [at, note, a.id]);
  await events.log(a.id, req.user.id, 'staff', 'appointment', faDateTime(at) + (note ? ' | ' + note : ''));
  const sent = await smsCustomer(a.phone, '/contract.html?a=' + a.access_token,
    'زمان مراجعه شما: ' + faDateTime(at) + '. لطفاً با مدارک لازم و کارشناس مورد اعتماد خود بیایید.' + (note ? ' ' + note : ''));
  res.json({ ok: true, smsSent: sent });
}));

adminRouter.post('/:id/start-inspection', requirePermission('operations'), wrap(async (req, res) => {
  const a = await staffApp(req, res);
  if (!a) return;
  if (a.stage !== 'appointment' || !a.appointment_at) return res.status(409).json({ error: 'اول زمان مراجعه را ثبت کنید.' });
  if (!(await move(a, 'inspection', 'in_progress', { reserved_until: null }))) return conflict(res);
  await events.log(a.id, req.user.id, 'staff', 'inspection_started', 'متقاضی مراجعه کرد؛ کارشناسی شروع شد');
  res.json({ ok: true });
}));

adminRouter.post('/:id/inspection', requirePermission('operations'), wrap(async (req, res) => {
  const a = await staffApp(req, res);
  if (!a) return;
  if (a.stage !== 'inspection') return res.status(409).json({ error: 'پرونده در مرحلهٔ کارشناسی نیست.' });
  const b = req.body || {};
  const note = cleanText(b.note, 500);
  if (b.result === 'approved') {
    const le = await checklists.lockError(a.id, 'inspection_approve');
    if (le) return res.status(409).json({ error: le });
    if (!(await move(a, 'payment', 'in_progress', { inspection_result: 'approved', inspection_note: note }))) return conflict(res);
    await events.log(a.id, req.user.id, 'staff', 'inspection_approved', 'خودرو توسط متقاضی تأیید شد' + (note ? ' | ' + note : ''));
    await smsCustomer(a.phone, '/panel.html', 'خودرو را تأیید کردید. مرحلهٔ بعد: قرارداد نهایی و پرداخت‌ها.');
  } else if (b.result === 'declined') {
    if (!note) return res.status(400).json({ error: 'دلیل انصراف را بنویسید.' });
    if (!(await move(a, 'inspection', 'halted', { inspection_result: 'declined', inspection_note: note, staff_note: note }))) return conflict(res);
    await events.log(a.id, req.user.id, 'staff', 'inspection_declined', 'متقاضی بعد از کارشناسی انصراف داد | ' + note);
  } else {
    return res.status(400).json({ error: 'نتیجهٔ کارشناسی نامعتبر است.' });
  }
  res.json({ ok: true });
}));

// ---------- پرداخت‌ها ----------
adminRouter.post('/:id/payments', requirePermission('payments'), wrap(async (req, res) => {
  const a = await staffApp(req, res);
  if (!a) return;
  if (a.stage !== 'payment') return res.status(409).json({ error: 'پرداخت‌ها فقط در مرحلهٔ «پرداخت‌ها» ثبت می‌شوند.' });
  const title = cleanText((req.body || {}).title, 80);
  const amount = Number((req.body || {}).amount);
  if (title.length < 2) return res.status(400).json({ error: 'عنوان پرداخت را بنویسید.' });
  if (!Number.isInteger(amount) || amount < 1 || amount > 1e12) return res.status(400).json({ error: 'مبلغ باید عدد صحیح تومان باشد.' });
  const n = Number((await db.query('SELECT count(*) AS n FROM application_payments WHERE application_id = $1', [a.id])).rows[0].n);
  if (n >= 20) return res.status(409).json({ error: 'حداکثر ۲۰ پرداخت برای هر پرونده.' });
  await db.query('INSERT INTO application_payments (application_id, title, amount, created_by) VALUES ($1, $2, $3, $4)', [a.id, title, amount, req.user.id]);
  await events.log(a.id, req.user.id, 'staff', 'payment_added', title + ' — ' + amount);
  res.status(201).json({ ok: true });
}));

adminRouter.post('/:id/payments/:pid/confirm', requirePermission('payments'), wrap(async (req, res) => {
  const a = await staffApp(req, res);
  if (!a) return;
  const pid = Number(req.params.pid);
  const receipt = cleanText((req.body || {}).receiptNo, 40);
  if (!Number.isInteger(pid) || pid < 1) return res.status(400).json({ error: 'پرداخت نامعتبر است.' });
  if (receipt.length < 2) return res.status(400).json({ error: 'شمارهٔ رسید رسمی را وارد کنید.' });
  const r = await db.query(
    `UPDATE application_payments SET status = 'confirmed', receipt_no = $1, confirmed_by = $2, confirmed_at = now()
      WHERE id = $3 AND application_id = $4 AND status = 'pending' RETURNING title`, [receipt, req.user.id, pid, a.id]);
  if (!r.rows[0]) return res.status(404).json({ error: 'پرداخت پیدا نشد یا قبلاً تأیید شده است.' });
  await events.log(a.id, req.user.id, 'staff', 'payment_confirmed', r.rows[0].title + ' — رسید ' + receipt);
  await smsCustomer(a.phone, '/contract.html?a=' + a.access_token, 'پرداخت «' + r.rows[0].title + '» ثبت شد. شمارهٔ رسید: ' + receipt);
  res.json({ ok: true });
}));

adminRouter.delete('/:id/payments/:pid', requirePermission('payments'), wrap(async (req, res) => {
  const a = await staffApp(req, res);
  if (!a) return;
  const pid = Number(req.params.pid);
  const r = await db.query("DELETE FROM application_payments WHERE id = $1 AND application_id = $2 AND status = 'pending' RETURNING title", [pid, a.id]);
  if (!r.rows[0]) return res.status(404).json({ error: 'فقط پرداخت تأییدنشده حذف می‌شود.' });
  await events.log(a.id, req.user.id, 'staff', 'payment_removed', r.rows[0].title);
  res.json({ ok: true });
}));

// ---------- پیشروی و توقف ----------
adminRouter.post('/:id/advance', requirePermission('payments', 'operations'), wrap(async (req, res) => {
  const a = await staffApp(req, res);
  if (!a) return;
  const have = req.user.permissions || [];
  const note = cleanText((req.body || {}).note, 300);
  if (a.status !== 'in_progress') return res.status(409).json({ error: 'پرونده الان در حال انجام نیست.' });
  if (a.stage === 'payment') {
    if (!have.includes('payments')) return res.status(403).json({ error: 'برای این کار دسترسی ندارید.' });
    const pays = (await db.query('SELECT status FROM application_payments WHERE application_id = $1', [a.id])).rows;
    if (!pays.length || pays.some((p) => p.status !== 'confirmed')) return res.status(409).json({ error: 'همهٔ پرداخت‌ها باید ثبت و تأیید شده باشند.' });
    const fin = (await db.query("SELECT 1 FROM application_contracts WHERE application_id = $1 AND kind = 'final' AND status = 'approved'", [a.id])).rows[0];
    if (!fin) return res.status(409).json({ error: 'قرارداد نهایی باید صادر و توسط متقاضی تأیید شده باشد.' });
    const le = await checklists.lockError(a.id, 'payment_to_notary');
    if (le) return res.status(409).json({ error: le });
    if (!(await move(a, 'notary', 'in_progress'))) return conflict(res);
    await events.log(a.id, req.user.id, 'staff', 'advance', 'پرداخت‌ها کامل شد؛ مرحلهٔ دفترخانه و پلاک' + (note ? ' | ' + note : ''));
    await smsCustomer(a.phone, '/panel.html', 'پرداخت‌ها کامل شد. مرحلهٔ بعد: دفترخانه و تعویض پلاک.');
  } else if (a.stage === 'notary' || a.stage === 'delivery') {
    if (!have.includes('operations')) return res.status(403).json({ error: 'برای این کار دسترسی ندارید.' });
    if (a.stage === 'notary') {
      const le = await checklists.lockError(a.id, 'notary_to_delivery');
      if (le) return res.status(409).json({ error: le });
      if (!(await move(a, 'delivery', 'in_progress'))) return conflict(res);
      await events.log(a.id, req.user.id, 'staff', 'advance', 'دفترخانه و پلاک انجام شد؛ مرحلهٔ تحویل' + (note ? ' | ' + note : ''));
      await smsCustomer(a.phone, '/panel.html', 'مراحل دفترخانه و پلاک انجام شد. مرحلهٔ بعد: تحویل خودرو.');
    } else {
      const oc = Number((await db.query("SELECT count(*) AS n FROM complaints WHERE application_id = $1 AND status <> 'resolved'", [a.id])).rows[0].n);
      if (oc > 0) return res.status(409).json({ error: 'این پرونده شکایت باز دارد. اول شکایت را پاسخ دهید و ببندید.' });
      const le = await checklists.lockError(a.id, 'close');
      if (le) return res.status(409).json({ error: le });
      if (!(await move(a, 'closed', 'completed', { closed_at: new Date() }))) return conflict(res);
      await events.log(a.id, req.user.id, 'staff', 'closed', 'خودرو تحویل شد و پرونده بسته شد' + (note ? ' | ' + note : ''));
      await smsCustomer(a.phone, '/panel.html', 'خودروی جدیدتان مبارک! پروندهٔ شما با موفقیت بسته شد.');
    }
  } else {
    return res.status(409).json({ error: 'در این مرحله از این دکمه استفاده نمی‌شود.' });
  }
  res.json({ ok: true });
}));

adminRouter.post('/:id/halt', requirePermission('operations'), wrap(async (req, res) => {
  const a = await staffApp(req, res);
  if (!a) return;
  const note = cleanText((req.body || {}).note, 500);
  if (!note) return res.status(400).json({ error: 'دلیل توقف را بنویسید.' });
  if (a.status === 'halted' || a.status === 'completed') return res.status(409).json({ error: 'پرونده الان متوقف یا بسته است.' });
  if (!(await move(a, a.stage, 'halted', { staff_note: note, reserved_until: null }))) return conflict(res);
  await events.log(a.id, req.user.id, 'staff', 'halt', note);
  await events.flagAttention(a.id, false);
  res.json({ ok: true });
}));

const STAGE_DEFAULT = { forms: 'awaiting_customer', documents: 'awaiting_customer', contract: 'in_progress', appointment: 'in_progress', inspection: 'in_progress', payment: 'in_progress', notary: 'in_progress', delivery: 'in_progress' };

// برگرداندن یا ادامهٔ پرونده در هر مرحله (فقط توسط دارندهٔ دسترسی)
adminRouter.post('/:id/set-stage', requirePermission('operations'), wrap(async (req, res) => {
  const a = await staffApp(req, res);
  if (!a) return;
  const b = req.body || {};
  if (!Object.prototype.hasOwnProperty.call(STAGE_DEFAULT, b.stage)) return res.status(400).json({ error: 'مرحله نامعتبر است.' });
  const note = cleanText(b.note, 300);
  if (!note) return res.status(400).json({ error: 'دلیل را بنویسید.' });
  if (STAGES.indexOf(b.stage) > STAGES.indexOf(a.stage) && req.user.role !== 'admin') {
    return res.status(403).json({ error: 'انتقال رو‌به‌جلو بدون طی مراحل فقط توسط مدیر مجاز است. برای ادامه از دکمه‌های مرحله استفاده کنید.' });
  }
  if (!(await move(a, b.stage, STAGE_DEFAULT[b.stage], { staff_note: '', reserved_until: null, closed_at: null }))) return conflict(res);
  await events.log(a.id, req.user.id, 'staff', 'set_stage', a.stage + ' ← ' + b.stage + ' | ' + note);
  res.json({ ok: true });
}));

adminRouter.post('/:id/extend-reservation', requirePermission('operations', 'scheduling'), wrap(async (req, res) => {
  const a = await staffApp(req, res);
  if (!a) return;
  const hours = Number((req.body || {}).hours);
  if (!Number.isInteger(hours) || hours < 1 || hours > 168) return res.status(400).json({ error: 'مدت باید بین ۱ تا ۱۶۸ ساعت باشد.' });
  if (!['contract', 'appointment'].includes(a.stage) || a.status === 'halted') return res.status(409).json({ error: 'در این مرحله رزرو معنا ندارد.' });
  const until = new Date(Date.now() + hours * 3600 * 1000);
  await db.query('UPDATE applications SET reserved_until = $1 WHERE id = $2', [until, a.id]);
  await events.log(a.id, req.user.id, 'staff', 'reservation_extended', hours + ' ساعت از حالا');
  res.json({ ok: true });
}));

// رزرو ۴۸ ساعته: اگر متقاضی تا پایان مهلت مراجعه نکرده باشد، پرونده متوقف و رزرو باطل می‌شود
async function expireReservations() {
  try {
    const r = await db.query(
      `UPDATE applications SET status = 'halted', reserved_until = NULL, updated_at = now(),
              staff_note = 'رزرو ۴۸ ساعتهٔ خودرو به پایان رسید و مراجعه‌ای انجام نشد.'
        WHERE reserved_until IS NOT NULL AND reserved_until < now() AND stage = 'appointment' AND status = 'in_progress'
        RETURNING id`);
    for (const row of r.rows) {
      await events.log(row.id, null, 'system', 'reservation_expired', 'رزرو باطل شد چون مراجعه انجام نشد');
      await events.flagAttention(row.id, true);
    }
  } catch (err) {
    console.error('خطای پایان رزرو:', err && err.code ? err.code : '');
  }
}

module.exports = { STAGES, STATUSES, ensureSchema, customerRouter, adminRouter, expireReservations, cleanItems, acceptOk, DATA_URL };
