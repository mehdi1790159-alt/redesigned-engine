'use strict';
const express = require('express');
const db = require('./db');
const Calc = require('./calc');
const { decodeId, encodeId } = require('./cars');
const appForms = require('./application-forms');
const sms = require('./sms');
const catalog = require('./catalog');
const events = require('./events');
const { requirePermission } = require('./permissions');

const MAX_OPEN_PER_USER = 30;
const MAX_VARIANTS_PER_CAR = 5;

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// مرحله‌ها: درخواست (با ثبت انجام می‌شود) ← فرم‌ها ← مدارک ← قرارداد
// وضعیت‌ها: در انتظار متقاضی، در انتظار بررسی، نیازمند اصلاح، ارسال مجدد، تأیید، رد
async function ensureSchema() {
  await db.query(`
    CREATE TABLE IF NOT EXISTS applications (
      id SERIAL PRIMARY KEY,
      user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      car_id INT NOT NULL,
      car_title TEXT NOT NULL,
      car_price BIGINT NOT NULL,
      customer_name TEXT NOT NULL,
      payment_type TEXT NOT NULL CHECK (payment_type IN ('cash', 'installment')),
      terms JSONB,
      stage TEXT NOT NULL DEFAULT 'forms' CHECK (stage IN ('forms', 'documents', 'contract')),
      status TEXT NOT NULL DEFAULT 'awaiting_customer' CHECK (status IN
        ('awaiting_customer', 'pending_review', 'needs_fix', 'resubmitted', 'approved', 'rejected')),
      staff_note TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);
  // تا ۵ حالت پرداخت برای هر متقاضی و خودرو مجاز است؛ سقف در کد کنترل می‌شود
  await db.query('DROP INDEX IF EXISTS applications_user_car_open');
  await db.query('CREATE INDEX IF NOT EXISTS applications_user_idx ON applications (user_id, created_at DESC)');
  await db.query('ALTER TABLE applications ADD COLUMN IF NOT EXISTS access_token TEXT');
  const missing = (await db.query('SELECT id FROM applications WHERE access_token IS NULL')).rows;
  for (const m of missing) await db.query('UPDATE applications SET access_token = $1 WHERE id = $2', [appForms.newToken(), m.id]);
  await db.query('CREATE UNIQUE INDEX IF NOT EXISTS applications_token_idx ON applications (access_token)');
  await db.query(`CREATE TABLE IF NOT EXISTS sms_templates (
    key TEXT PRIMARY KEY, text TEXT NOT NULL, updated_by INT REFERENCES users(id) ON DELETE SET NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
}

function toDto(r) {
  const dto = {
    id: r.id,
    carId: r.car_id,
    carTitle: r.car_title,
    carPrice: Number(r.car_price),
    customerName: r.customer_name,
    paymentType: r.payment_type,
    terms: r.terms || null,
    stage: r.stage,
    status: r.status,
    staffNote: r.staff_note,
    createdAt: r.created_at
  };
  if (r.appointment_at !== undefined) { dto.appointmentAt = r.appointment_at; dto.appointmentNote = r.appointment_note; dto.reservedUntil = r.reserved_until; }
  if (r.phone !== undefined) dto.phone = r.phone;
  if (r.needs_attention !== undefined) dto.needsAttention = r.needs_attention;
  return dto;
}

const COLUMNS = `id, car_id, car_title, car_price, customer_name, payment_type, terms,
                 stage, status, staff_note, created_at,
                 appointment_at, appointment_note, reserved_until`;

// اعتبارسنجی و محاسبه شرایط اقساط سمت سرور (به مقدارهای ارسالی از مرورگر اعتماد نمی‌شود)
// car: { id, title, price } ؛ plan: طرح فعال از دیتابیس یا null
function validateApplication(body, car, plan) {
  const b = body || {};
  const errors = [];

  const name = String(b.name === undefined || b.name === null ? '' : b.name)
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (name.length < 2 || name.length > 60) errors.push('نام را بین ۲ تا ۶۰ نویسه وارد کنید.');

  const paymentType = b.paymentType;
  if (paymentType !== 'cash' && paymentType !== 'installment') errors.push('نوع خرید را انتخاب کنید.');

  let terms = null;
  if (paymentType === 'installment') {
    if (!plan) {
      errors.push('طرح اقساطی انتخاب‌شده فعال نیست.');
    } else {
      const down = Calc.parseInteger(b.downPayment);
      const months = Calc.parseInteger(b.months);
      const out = Calc.compute({ price: car.price, down, months, plan });
      if (!out.ok) {
        errors.push(out.error);
      } else {
        terms = {
          planId: plan.id,
          planName: plan.name,
          minDownPercent: plan.minDownPercent,
          maxMonths: plan.maxMonths,
          intervalMonths: plan.intervalMonths,
          monthlyRate: plan.monthlyRate,
          down,
          months,
          financed: out.financed,
          interest: out.interest,
          total: out.total,
          count: out.count,
          installment: out.installment
        };
      }
    }
  }

  if (errors.length) return { error: errors };
  return { value: { name, paymentType, terms } };
}

function requireCustomer(req, res, next) {
  if (!req.user || req.user.portal !== 'customer') {
    return res.status(401).json({ error: 'ابتدا وارد حساب متقاضی شوید.' });
  }
  next();
}

// انتقال وضعیت پرونده. action: approve | needs_fix | reject
// تأیید در مرحله فرم‌ها یا مدارک، پرونده را به مرحله بعد می‌برد و منتظر متقاضی می‌ماند.
const NEXT_STAGE = { forms: 'documents', documents: 'contract' };

function nextState(app, action, note) {
  const cleanNote = String(note === undefined || note === null ? '' : note)
    .replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (cleanNote.length > 500) return { error: 'یادداشت حداکثر ۵۰۰ نویسه است.' };
  // کارکنان در هر زمان می‌توانند وضعیت را عوض یا برگردانند (تأیید ↔ اصلاح ↔ رد)
  if (action === 'reject') {
    if (app.status === 'rejected') return { error: 'این پرونده قبلاً رد شده است.' };
    return { value: { stage: app.stage, status: 'rejected', note: cleanNote } };
  }
  if (action === 'needs_fix') {
    if (!cleanNote) return { error: 'برای «نیازمند اصلاح» توضیح بنویسید تا متقاضی بداند چه چیزی را اصلاح کند.' };
    if (app.status === 'needs_fix') return { error: 'این پرونده الان نیازمند اصلاح است.' };
    // اصلاح فقط در مرحلهٔ فرم‌ها یا مدارک ممکن است؛ در مراحل بعدی پرونده به فرم‌ها برمی‌گردد
    return { value: { stage: app.stage === 'documents' ? 'documents' : 'forms', status: 'needs_fix', note: cleanNote } };
  }
  if (action === 'approve') {
    if (app.status === 'approved') return { error: 'این پرونده قبلاً تأیید شده است.' };
    if (app.status === 'halted' || app.status === 'completed') return { error: 'پرونده متوقف یا بسته است؛ از «انتقال به مرحله» استفاده کنید.' };
    if (app.status === 'awaiting_customer') return { error: 'پرونده منتظر متقاضی است. تأیید بعد از ارسال فرم‌ها ممکن است.' };
    if (app.stage === 'forms') return { value: { stage: 'documents', status: 'awaiting_customer', note: '' } };
    if (app.stage === 'documents') return { value: { stage: 'contract', status: 'in_progress', note: '' } };
    return { error: 'در این مرحله تأیید از دکمه‌های مرحلهٔ پرونده انجام می‌شود.' };
  }
  return { error: 'اقدام نامعتبر است.' };
}

async function transition(id, userId, action, note) {
  const cur = (await db.query(
    userId ? 'SELECT id, stage, status, staff_note FROM applications WHERE id = $1 AND user_id = $2'
           : 'SELECT id, stage, status, staff_note FROM applications WHERE id = $1',
    userId ? [id, userId] : [id]
  )).rows[0];
  if (!cur) return { code: 404, error: 'پرونده پیدا نشد.' };
  const t = nextState(cur, action, note);
  if (t.error) return { code: 400, error: t.error };
  // شرط روی وضعیت فعلی، از اجرای هم‌زمان دو اقدام جلوگیری می‌کند
  const r = await db.query(
    `UPDATE applications SET stage = $1, status = $2, staff_note = $3, updated_at = now()
      WHERE id = $4 AND status = $5 AND stage = $6 RETURNING ${COLUMNS}`,
    [t.value.stage, t.value.status, t.value.note, id, cur.status, cur.stage]
  );
  if (!r.rows[0]) return { code: 409, error: 'وضعیت پرونده همین الان تغییر کرد. صفحه را تازه کنید.' };
  return { row: r.rows[0] };
}

// متن ثابت پیامک به متقاضی؛ یادداشت کارکنان در پیامک نمی‌آید، متقاضی آن را داخل سایت می‌بیند
function smsText(action, status, base) {
  let msg;
  if (action === 'needs_fix') {
    msg = 'پرونده شما نیاز به اصلاح دارد. لطفاً وارد سایت شوید و توضیحات را در بخش پرونده‌های من ببینید.';
  } else if (action === 'reject') {
    msg = 'پرونده شما رد شد. برای اطلاعات بیشتر وارد سایت شوید یا با ما تماس بگیرید.';
  } else if (status === 'approved') {
    msg = 'پرونده شما تأیید شد. وضعیت را در سایت ببینید.';
  } else {
    msg = 'مرحله‌ای از پرونده شما تأیید شد. لطفاً وارد سایت شوید و مرحله بعد را ببینید.';
  }
  return base + '/panel.html\nمیعاد خودرو: ' + msg;
}

function baseUrl() {
  try {
    const u = new URL((process.env.PUBLIC_BASE_URL || '').trim());
    return u.protocol === 'https:' ? u.origin : '';
  } catch (e) {
    return '';
  }
}

// خطای پیامک نباید اقدام کارکنان را خراب کند؛ فقط نتیجه برگردانده می‌شود
async function notifyCustomer(appId, action, status) {
  try {
    const base = baseUrl();
    if (!base) return false;
    const u = (await db.query(
      'SELECT u.phone FROM applications a JOIN users u ON u.id = a.user_id WHERE a.id = $1', [appId]
    )).rows[0];
    if (!u) return false;
    await sms.sendSms(u.phone, smsText(action, status, base));
    return true;
  } catch (err) {
    console.error('خطای پیامک پرونده:', err && err.code ? err.code : '');
    return false;
  }
}

async function notifyCreated(phone, token, formCount, variantNo) {
  try {
    const base = baseUrl();
    if (!base) return;
    const extra = variantNo > 1 ? ' این شرایط به پروندهٔ همین خودرو اضافه شد (حالت ' + variantNo + ').' : '';
    const text = formCount > 0
      ? base + '/fill.html?a=' + token + '\nمیعاد خودرو: درخواست شما ثبت شد.' + extra + ' لطفاً فرم‌ها را تکمیل و امضا کنید و در پایان ارسال نمایید. می‌توانید از بخش «پرونده‌های من» در سایت هم ادامه دهید.'
      : base + '/panel.html\nمیعاد خودرو: درخواست شما ثبت شد. کارشناس پیش‌فاکتور را برای شما آماده می‌کند. پیگیری از بخش «پرونده‌های من» در سایت.';
    await sms.sendSms(phone, text);
  } catch (err) {
    console.error('خطای پیامک ثبت درخواست:', err && err.code ? err.code : '');
  }
}

function parseId(v) {
  const n = Number(v);
  return Number.isInteger(n) && n >= 1 && n < 2147483647 ? n : null;
}

// ---------- مسیر متقاضی ----------
const customerRouter = express.Router();

// متقاضی واردشده، یا کسی که شمارهٔ او با کد تأیید شده و از لینک کاتالوگ آمده است
async function customerOrLead(req, res, next) {
  try {
    if (req.user && req.user.portal === 'customer') return next();
    const t = req.body && req.body.leadToken;
    if (typeof t === 'string' && appForms.TOKEN_RE.test(t)) {
      const lead = await catalog.leadByToken(t);
      if (lead) {
        const u = (await db.query(
          `INSERT INTO users (phone, role) VALUES ($1, 'customer')
           ON CONFLICT (phone) DO UPDATE SET phone = EXCLUDED.phone
           RETURNING id, phone, role, active`, [lead.phone])).rows[0];
        if (!u.active || u.role !== 'customer') return res.status(403).json({ error: 'دسترسی مجاز نیست.' });
        req.user = { id: u.id, phone: u.phone, role: u.role, portal: 'customer' };
        return next();
      }
    }
    return res.status(401).json({ error: 'ابتدا شماره موبایل خود را با کد تأیید کنید.' });
  } catch (err) { next(err); }
}

customerRouter.post('/applications', customerOrLead, wrap(async (req, res) => {
  const body = req.body || {};
  const carId = decodeId(body.carId);
  if (!carId) return res.status(400).json({ error: 'خودرو نامعتبر است.' });

  const carRow = (await db.query('SELECT id, title, price FROM cars WHERE id = $1 AND active = TRUE AND (poa_expires_at IS NULL OR poa_expires_at >= current_date) AND (offer_valid_until IS NULL OR offer_valid_until >= current_date)', [carId])).rows[0];
  if (!carRow) return res.status(404).json({ error: 'خودرو پیدا نشد.' });
  const car = { id: carRow.id, title: carRow.title, price: Number(carRow.price) };

  let plan = null;
  if (body.paymentType === 'installment') {
    const planId = Calc.parseInteger(body.planId);
    if (!Number.isNaN(planId) && planId >= 1 && planId < 2147483647) {
      const p = (await db.query(
        `SELECT id, name, min_down_percent, max_months, interval_months, monthly_rate
           FROM installment_plans WHERE id = $1 AND active = TRUE`,
        [planId]
      )).rows[0];
      if (p) {
        plan = {
          id: p.id,
          name: p.name,
          minDownPercent: Number(p.min_down_percent),
          maxMonths: p.max_months,
          intervalMonths: p.interval_months,
          monthlyRate: Number(p.monthly_rate)
        };
      }
    }
  }

  const v = validateApplication(body, car, plan);
  if (v.error) return res.status(400).json({ error: v.error.join(' ') });

  const open = (await db.query(
    "SELECT count(*) AS n FROM applications WHERE user_id = $1 AND status <> 'rejected'",
    [req.user.id]
  )).rows[0];
  if (Number(open.n) >= MAX_OPEN_PER_USER) {
    return res.status(429).json({ error: 'تعداد پرونده‌های باز شما به سقف مجاز رسیده است. با ما تماس بگیرید.' });
  }

  // حالت‌های قبلی همین متقاضی برای همین خودرو
  const sibs = (await db.query(
    "SELECT id, access_token, payment_type, terms FROM applications WHERE user_id = $1 AND car_id = $2 AND status <> 'rejected' ORDER BY id",
    [req.user.id, car.id])).rows;
  const sameTerms = (x) => {
    if (x.payment_type !== v.value.paymentType) return false;
    if (v.value.paymentType === 'cash') return true;
    const t = x.terms || {};
    return t.planId === v.value.terms.planId && t.down === v.value.terms.down && t.months === v.value.terms.months;
  };
  const same = sibs.find(sameTerms);
  if (same) {
    // همین شرایط قبلاً ثبت شده؛ فقط لینک دوباره پیامک می‌شود
    const fc = Number((await db.query('SELECT count(*) AS n FROM application_forms WHERE application_id = $1', [same.id])).rows[0].n);
    notifyCreated(req.user.phone, same.access_token, fc, sibs.length);
    events.log(same.id, req.user.id, 'customer', 'repeat_request', 'ثبت مجدد همان شرایط');
    const row0 = (await db.query(`SELECT ${COLUMNS} FROM applications WHERE id = $1`, [same.id])).rows[0];
    return res.status(200).json({ application: toDto(row0), formCount: fc, duplicate: true });
  }
  if (sibs.length >= MAX_VARIANTS_PER_CAR) {
    return res.status(409).json({ error: 'برای این خودرو تا ۵ حالت پرداخت ثبت شده است. یکی را از «پرونده‌های من» ادامه دهید.' });
  }

  const token = appForms.newToken();
  let row;
  try {
    row = (await db.query(
      `INSERT INTO applications (user_id, car_id, car_title, car_price, customer_name, payment_type, terms, access_token)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8)
       RETURNING ${COLUMNS}`,
      [req.user.id, car.id, car.title, car.price, v.value.name, v.value.paymentType,
        v.value.terms ? JSON.stringify(v.value.terms) : null, token]
    )).rows[0];
  } catch (err) {
    if (err && err.code === '23505') {
      return res.status(409).json({ error: 'برای این خودرو قبلاً درخواست ثبت کرده‌اید. وضعیت را در «پرونده‌های من» ببینید.' });
    }
    throw err;
  }
  await db.query("UPDATE users SET full_name = $1 WHERE id = $2 AND full_name = ''", [v.value.name, req.user.id]);
  let formCount = 0;
  if (v.value.paymentType === 'cash') {
    // خرید نقدی فرم و مدرک ندارد؛ مستقیم به مرحلهٔ پیش‌فاکتور می‌رود
    const cr = await db.query(`UPDATE applications SET stage = 'contract', status = 'in_progress' WHERE id = $1 RETURNING ${COLUMNS}`, [row.id]);
    row = cr.rows[0];
  }
  if (plan) formCount = await appForms.copyForms(row.id, plan.id, req.user.id);
  notifyCreated(req.user.phone, token, formCount, sibs.length + 1);
  await events.log(row.id, req.user.id, 'customer', 'created', 'ثبت درخواست — حالت ' + (sibs.length + 1));
  await events.flagAttention(row.id, true);
  events.notifyStaff((v.value.paymentType === 'cash' ? 'درخواست خرید نقدی برای ' : 'پروندهٔ جدید برای ') + car.title, v.value.paymentType === 'cash' ? 'contracts' : 'forms_review'); // پیامک بهترین‌تلاش؛ خطایش درخواست را خراب نمی‌کند
  res.status(201).json({ application: toDto(row), formCount });
}));

customerRouter.get('/my/applications', requireCustomer, wrap(async (req, res) => {
  const r = await db.query(
    `SELECT ${COLUMNS} FROM applications WHERE user_id = $1 ORDER BY id DESC`,
    [req.user.id]
  );
  res.json({ applications: r.rows.map(toDto) });
}));

// ---------- مسیر کارکنان ----------
const adminRouter = express.Router();

adminRouter.get('/', requirePermission('applications_view'), wrap(async (req, res) => {
  const r = await db.query(
    `SELECT a.id, a.car_id, a.car_title, a.car_price, a.customer_name, a.payment_type, a.terms,
            a.stage, a.status, a.staff_note, a.created_at, a.needs_attention, u.phone
       FROM applications a JOIN users u ON u.id = a.user_id
      ORDER BY a.needs_attention DESC, a.id DESC LIMIT 200`
  );
  res.json({ applications: r.rows.map(toDto) });
}));

adminRouter.post('/:id/action', requirePermission('forms_review', 'documents_review'), wrap(async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(400).json({ error: 'پرونده نامعتبر است.' });
  const action = (req.body || {}).action;
  if (!['approve', 'needs_fix', 'reject'].includes(action)) {
    return res.status(400).json({ error: 'اقدام نامعتبر است.' });
  }
  const before = (await db.query('SELECT stage, status FROM applications WHERE id = $1', [id])).rows[0];
  if (!before) return res.status(404).json({ error: 'پرونده پیدا نشد.' });
  const needPerm = before.stage === 'documents' ? 'documents_review' : 'forms_review';
  if (!(req.user.permissions || []).includes(needPerm)) return res.status(403).json({ error: 'برای این مرحله دسترسی ندارید.' });
  const r = await transition(id, null, action, (req.body || {}).note);
  if (r.error) return res.status(r.code).json({ error: r.error });
  await events.log(id, req.user.id, 'staff', action,
    (before ? before.stage + '/' + before.status : '') + ' ← ' + r.row.stage + '/' + r.row.status + (r.row.staff_note ? ' | ' + r.row.staff_note : ''));
  await events.flagAttention(id, false);
  const smsSent = await notifyCustomer(id, action, r.row.status);
  res.json({ application: toDto(r.row), smsSent });
}));

adminRouter.post('/:id/resend-link', requirePermission('followup'), wrap(async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(400).json({ error: 'پرونده نامعتبر است.' });
  const a = (await db.query(
    `SELECT a.id, a.stage, a.status, a.access_token, u.phone FROM applications a JOIN users u ON u.id = a.user_id WHERE a.id = $1`, [id])).rows[0];
  if (!a) return res.status(404).json({ error: 'پرونده پیدا نشد.' });
  if (!(a.stage === 'forms' && ['awaiting_customer', 'needs_fix'].includes(a.status))) {
    return res.status(409).json({ error: 'در این مرحله لینک فرم‌ها لازم نیست.' });
  }
  const base = baseUrl();
  if (!base || !sms.isConfigured()) return res.status(503).json({ error: 'سرویس پیامک راه‌اندازی نشده است.' });
  const fix = a.status === 'needs_fix' ? 'لطفاً فرم‌ها را اصلاح و دوباره ارسال کنید.' : 'لطفاً فرم‌ها را تکمیل و امضا کنید و در پایان ارسال نمایید.';
  try {
    await sms.sendSms(a.phone, base + '/fill.html?a=' + a.access_token + '\nمیعاد خودرو: لینک فرم‌های پروندهٔ شما. ' + fix + ' یا از بخش «پرونده‌های من» در سایت.');
  } catch (err) {
    console.error('خطای ارسال مجدد لینک:', err && err.code ? err.code : '');
    return res.status(502).json({ error: 'ارسال پیامک انجام نشد.' });
  }
  await events.log(id, req.user.id, 'staff', 'link_resent', 'ارسال مجدد لینک فرم‌ها');
  res.json({ ok: true });
}));

// ---------- پیگیری: پیامک آماده، تماس، واتساپ ----------
const FOLLOWUP_TEMPLATES = {
  contact: 'کارشناس ما به‌زودی با شما تماس می‌گیرد.',
  forms: 'لطفاً فرم‌های پرونده را تکمیل و ارسال کنید.',
  fix: 'پروندهٔ شما نیاز به اصلاح دارد. لطفاً توضیحات را در سایت ببینید.',
  docs: 'لطفاً مدارک پرونده را بارگذاری کنید.',
  review: 'پروندهٔ شما در حال بررسی است. نتیجه را پیامک می‌کنیم.',
  call: 'لطفاً برای هماهنگی با شرکت تماس بگیرید.'
};

// متن پیش‌فرض در کد است؛ ویرایش مدیر در جدول sms_templates ذخیره می‌شود و بر پیش‌فرض می‌نشیند
async function currentTemplates() {
  const out = Object.assign({}, FOLLOWUP_TEMPLATES);
  const rows = (await db.query('SELECT key, text FROM sms_templates')).rows;
  rows.forEach((r) => { if (Object.prototype.hasOwnProperty.call(out, r.key)) out[r.key] = r.text; });
  return out;
}

adminRouter.get('/followup/templates', requirePermission('followup'), wrap(async (req, res) => {
  const t = await currentTemplates();
  res.json({ templates: Object.keys(t).map((k) => ({ key: k, text: t[k], defaultText: FOLLOWUP_TEMPLATES[k] })) });
}));

adminRouter.put('/followup/templates/:key', wrap(async (req, res) => {
  if (!req.user || req.user.role !== 'admin') return res.status(403).json({ error: 'فقط مدیر می‌تواند متن پیامک‌ها را ویرایش کند.' });
  const key = req.params.key;
  if (!Object.prototype.hasOwnProperty.call(FOLLOWUP_TEMPLATES, key)) return res.status(404).json({ error: 'قالب پیدا نشد.' });
  const text = String((req.body || {}).text || '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (text.length < 5 || text.length > 200) return res.status(400).json({ error: 'متن پیامک باید بین ۵ تا ۲۰۰ نویسه باشد.' });
  if (/https?:\/\//i.test(text)) return res.status(400).json({ error: 'در متن پیامک لینک نگذارید؛ لینک سایت خودکار اضافه می‌شود.' });
  await db.query('INSERT INTO sms_templates (key, text, updated_by) VALUES ($1, $2, $3) ON CONFLICT (key) DO UPDATE SET text = EXCLUDED.text, updated_by = EXCLUDED.updated_by, updated_at = now()', [key, text, req.user.id]);
  res.json({ ok: true });
}));

adminRouter.post('/:id/followup-sms', requirePermission('followup'), wrap(async (req, res) => {
  const id = parseId(req.params.id);
  const key = (req.body || {}).template;
  if (!id || !Object.prototype.hasOwnProperty.call(FOLLOWUP_TEMPLATES, key)) return res.status(400).json({ error: 'پیام انتخاب‌شده نامعتبر است.' });
  const TEXT = (await currentTemplates())[key];
  const a = (await db.query('SELECT u.phone FROM applications a JOIN users u ON u.id = a.user_id WHERE a.id = $1', [id])).rows[0];
  if (!a) return res.status(404).json({ error: 'پرونده پیدا نشد.' });
  const base = baseUrl();
  if (!base || !sms.isConfigured()) return res.status(503).json({ error: 'سرویس پیامک راه‌اندازی نشده است.' });
  try {
    await sms.sendSms(a.phone, base + '/panel.html\nمیعاد خودرو: ' + TEXT);
  } catch (err) {
    console.error('خطای پیامک پیگیری:', err && err.code ? err.code : '');
    return res.status(502).json({ error: 'ارسال پیامک انجام نشد.' });
  }
  await events.log(id, req.user.id, 'staff', 'followup_sms', TEXT);
  res.json({ ok: true });
}));

// ثبت تماس یا پیام واتساپ (باز کردن خود برنامه سمت مرورگر کارمند انجام می‌شود)
adminRouter.post('/:id/followup-log', requirePermission('followup'), wrap(async (req, res) => {
  const id = parseId(req.params.id);
  const b = req.body || {};
  if (!id || !['call', 'whatsapp'].includes(b.kind)) return res.status(400).json({ error: 'درخواست نامعتبر است.' });
  const text = String(b.text || '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 500);
  await events.log(id, req.user.id, 'staff', b.kind, text);
  res.json({ ok: true });
}));

// حذف پرونده فقط برای مدیر؛ فرم‌ها و تاریخچهٔ پرونده هم پاک می‌شود و فقط یک ردّ کوتاه می‌ماند
adminRouter.delete('/:id', requirePermission('applications_delete'), wrap(async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(400).json({ error: 'پرونده نامعتبر است.' });
  const r = await db.query(
    `WITH d AS (DELETE FROM applications WHERE id = $1 RETURNING id, user_id, car_title, customer_name, stage, status)
     INSERT INTO deleted_applications (application_id, car_title, customer_name, phone, stage, status, deleted_by)
     SELECT d.id, d.car_title, d.customer_name, COALESCE((SELECT phone FROM users WHERE id = d.user_id), ''), d.stage, d.status, $2 FROM d
     RETURNING id`, [id, req.user.id]);
  if (!r.rows[0]) return res.status(404).json({ error: 'پرونده پیدا نشد.' });
  res.json({ ok: true });
}));

adminRouter.post('/:id/seen', requirePermission('applications_view'), wrap(async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(400).json({ error: 'پرونده نامعتبر است.' });
  await events.flagAttention(id, false);
  await events.log(id, req.user.id, 'staff', 'seen', '');
  res.json({ ok: true });
}));

adminRouter.get('/:id/events', requirePermission('applications_view'), wrap(async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(400).json({ error: 'پرونده نامعتبر است.' });
  const r = await db.query(
    `SELECT e.id, e.kind, e.detail, e.actor_kind, e.created_at, u.phone, u.full_name
       FROM application_events e LEFT JOIN users u ON u.id = e.actor_user_id
      WHERE e.application_id = $1 ORDER BY e.id DESC LIMIT 300`, [id]);
  res.json({
    events: r.rows.map((x) => ({
      id: x.id, kind: x.kind, detail: x.detail, actorKind: x.actor_kind,
      actor: x.actor_kind === 'staff' ? (x.full_name || x.phone || 'کارمند') : (x.actor_kind === 'customer' ? 'متقاضی' : 'سامانه'),
      createdAt: x.created_at
    }))
  });
}));

module.exports = { smsText, nextState, ensureSchema, customerRouter, adminRouter, validateApplication };
