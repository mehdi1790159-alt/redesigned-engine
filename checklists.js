'use strict';
// فرم‌های داخلی (چک‌لیست) هر نقش و هر مرحلهٔ پرونده + قفل‌های کنترلی بین مراحل
const express = require('express');
const db = require('./db');
const events = require('./events');
const { wrap } = require('./auth');
const { requirePermission, KEYS } = require('./permissions');

const chk = (key, label) => ({ key, label, type: 'check' });
const txt = (key, label, extra) => Object.assign({ key, label, type: 'text' }, extra || {});

// perms: هر کارمندی که یکی از این دسترسی‌ها را دارد می‌تواند فرم را پر کند؛ adminOnly: فقط مدیر
const FORMS = [
  {
    key: 'intake', title: 'ثبت و تشکیل پرونده', owner: 'فروش و پرونده', perms: ['followup', 'catalog_leads', 'forms_review'],
    fields: [
      chk('car_checked', 'انتخاب خودرو و شرایط پرداخت با متقاضی بررسی شد'),
      txt('terms', 'شرایط توافق‌شده (پیش‌پرداخت، مدت، طرح)'),
      txt('calls', 'خلاصهٔ تماس‌ها و تعهدات متقاضی'),
      chk('forms_sent', 'کاتالوگ و فرم‌ها برای متقاضی ارسال شد'),
      chk('handed', 'پروندهٔ اولیهٔ کامل به مسئول اسناد تحویل شد')
    ]
  },
  {
    key: 'coordination', title: 'پیگیری و هماهنگی مشتری', owner: 'پیگیری و هماهنگی مشتری', perms: ['followup', 'scheduling'],
    fields: [
      chk('missing_followed', 'نواقص فرم و مدارک پیگیری شد'),
      chk('attendance', 'حضور متقاضی و کارشناس مورد اعتمادش تأیید شد'),
      chk('program_sent', 'برنامهٔ روز معامله به متقاضی اطلاع داده شد'),
      chk('draft_sent', 'پیش‌نویس قرارداد و پیش‌فاکتور از مسیر امن ارسال شد'),
      txt('note', 'توضیحات')
    ]
  },
  {
    key: 'docs_check', title: 'کنترل مدارک و قرارداد', owner: 'اسناد و قرارداد', perms: ['documents_review', 'contracts'],
    fields: [
      chk('car_scans', 'اسکن مدارک خودرو با مشخصات ثبت‌شده تطبیق داده شد'),
      chk('identity', 'هویت متقاضی و کامل بودن مدارک بررسی شد'),
      chk('poa', 'اعتبار وکالت‌نامه بررسی شد (یا خودرو مالکیت مستقیم شرکت است)'),
      txt('poa_expiry', 'تاریخ پایان اعتبار وکالت (در صورت وجود)'),
      chk('contract_ready', 'قرارداد و پیش‌فاکتور تفکیکی آماده شد'),
      txt('note', 'توضیحات')
    ]
  },
  {
    key: 'inspection_report', title: 'گزارش کارشناسی', owner: 'عملیات و میدانی', perms: ['operations'],
    fields: [
      txt('start', 'ساعت شروع', { required: true }),
      txt('end', 'ساعت پایان', { required: true }),
      chk('expert', 'کارشناس مورد اعتماد متقاضی حضور داشت'),
      chk('report', 'گزارش و مغایرت‌ها ثبت شد'),
      txt('discrepancies', 'مغایرت‌ها (اگر نیست بنویسید: ندارد)', { required: true }),
      { key: 'decision', label: 'تصمیم متقاضی', type: 'select', options: ['ادامه می‌دهد', 'انصراف'], required: true }
    ]
  },
  {
    key: 'finance_check', title: 'کنترل مالی و چک‌ها', owner: 'مالی و چک', perms: ['payments'],
    fields: [
      chk('amount', 'مبلغ قرارداد و پیش‌فاکتور با پرداخت مورد انتظار مطابقت دارد'),
      chk('deposit', 'واریزی از مسیر بانکی معتبر دیده و استعلام شد'),
      chk('official_receipt', 'رسید رسمی پس از تأیید وجه صادر شد'),
      chk('cheques', 'مشخصات چک‌ها بررسی شد (در صورت خرید اقساطی)'),
      chk('sayad', 'وضعیت چک‌ها در سامانهٔ صیاد ثبت و تأیید شد (در صورت شمول)'),
      chk('schedule', 'سررسیدها و تعهدات اقساطی ثبت شد'),
      chk('no_open_discrepancy', 'هیچ مغایرت حل‌نشده‌ای وجود ندارد'),
      txt('note', 'توضیحات')
    ]
  },
  {
    key: 'notary_prep', title: 'آماده‌سازی دفترخانه و پلاک', owner: 'اسناد و قرارداد / عملیات', perms: ['documents_review', 'contracts', 'operations'],
    fields: [
      chk('contract_final', 'قرارداد نهایی امضاشده با پرونده تطبیق داده شد'),
      chk('ids', 'هویت‌ها بررسی شد'),
      chk('originals', 'اصل مدارک از گاوصندوق خارج و ثبت شد'),
      txt('receipt_no', 'شمارهٔ رسید خروج اسناد', { required: true }),
      chk('poa_recheck', 'اعتبار وکالت دوباره کنترل شد (در صورت وجود)'),
      chk('authority', 'اختیار نمایندهٔ شرکت مستند شد'),
      chk('customer_poa', 'متن وکالت متقاضی قبل از امضا تأیید شد (در صورت وجود)')
    ]
  },
  {
    key: 'delivery_checklist', title: 'چک‌لیست تحویل خودرو', owner: 'عملیات و میدانی', perms: ['operations'],
    fields: [
      chk('match', 'خودرو با قرارداد مطابقت دارد'),
      chk('mileage', 'کارکرد و ظاهر بررسی شد'),
      chk('keys', 'کلیدها و ملحقات تحویل شد'),
      chk('docs', 'مدارک و اسناد پلاک و انتقال تحویل شد'),
      chk('receipts', 'رسیدهای مالی تحویل شد'),
      chk('insurance', 'بیمهٔ بدنه انجام و مدارکش بایگانی شد'),
      chk('report', 'صورت‌جلسهٔ تحویل توسط دو طرف امضا شد'),
      txt('when', 'تاریخ و ساعت تحویل', { required: true })
    ]
  },
  {
    key: 'handover_ceo', title: 'تحویل چک‌ها و مدارک به مدیرعامل', owner: 'عملیات و میدانی', perms: ['operations'],
    fields: [
      chk('originals', 'همهٔ اصل مدارک بازگردانده و تطبیق داده شد'),
      chk('cheques', 'چک‌ها و مدارک با رسید به مدیرعامل تحویل شد'),
      chk('minutes', 'صورت‌جلسه امضا شد')
    ]
  },
  {
    key: 'final_review', title: 'کنترل کیفیت و تأیید نهایی', owner: 'مدیرعامل', perms: [], adminOnly: true,
    fields: [
      chk('steps', 'همهٔ مراحل کامل شده است'),
      chk('finance', 'امور مالی کامل و بدون مغایرت است'),
      chk('docs', 'مدارک و اسناد کامل است'),
      chk('insurance', 'بیمه انجام شده است'),
      chk('delivery', 'تحویل کامل شده است'),
      chk('complaints', 'شکایت حل‌نشده‌ای وجود ندارد'),
      txt('note', 'توضیحات مدیرعامل')
    ]
  }
];
const BY_KEY = Object.fromEntries(FORMS.map((f) => [f.key, f]));

// قفل‌ها: برای انجام هر اقدام، این فرم‌ها باید «تکمیل‌شده» باشند. با CHECKLIST_LOCKS=off غیرفعال می‌شود.
const LOCKS = {
  preinvoice: ['docs_check'],
  inspection_approve: ['inspection_report'],
  payment_to_notary: ['finance_check'],
  notary_to_delivery: ['notary_prep'],
  close: ['delivery_checklist', 'handover_ceo', 'final_review']
};

async function ensureSchema() {
  await db.query(`
    CREATE TABLE IF NOT EXISTS case_checklists (
      application_id INT NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
      form_key TEXT NOT NULL,
      data JSONB NOT NULL DEFAULT '{}'::jsonb,
      status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'done')),
      updated_by INT REFERENCES users(id) ON DELETE SET NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      completed_by INT REFERENCES users(id) ON DELETE SET NULL,
      completed_at TIMESTAMPTZ,
      PRIMARY KEY (application_id, form_key)
    )`);
  await seedRoles();
}

// ۵ نقش پیش‌فرض (یک بار)؛ مدیر بعداً می‌تواند هر کدام را ویرایش یا حذف کند
const DEFAULT_ROLES = [
  { name: 'فروش و پرونده', permissions: ['applications_view', 'forms_review', 'catalog_leads', 'followup', 'cars_plans'] },
  { name: 'پیگیری و هماهنگی مشتری', permissions: ['applications_view', 'followup', 'scheduling', 'complaints', 'catalog_leads'] },
  { name: 'اسناد و قرارداد', permissions: ['applications_view', 'documents_review', 'contracts', 'forms_review'] },
  { name: 'مالی و چک', permissions: ['applications_view', 'payments'] },
  { name: 'عملیات و میدانی', permissions: ['applications_view', 'operations', 'scheduling'] }
];
async function seedRoles() {
  const done = (await db.query("SELECT 1 FROM site_settings WHERE key = 'roles_seeded_v1'")).rows[0];
  if (done) return;
  for (const r of DEFAULT_ROLES) {
    const perms = r.permissions.filter((k) => KEYS.includes(k));
    await db.query('INSERT INTO roles (name, permissions) VALUES ($1, $2::jsonb) ON CONFLICT (name) DO NOTHING', [r.name, JSON.stringify(perms)]);
  }
  await db.query("INSERT INTO site_settings (key, value) VALUES ('roles_seeded_v1', '1') ON CONFLICT (key) DO NOTHING");
}

// فیلدهای اجباری هر فرم: همهٔ تیک‌ها و فیلدهایی که required دارند (یا انتخابی‌اند)
function isComplete(form, data) {
  return form.fields.every((f) => {
    const v = data[f.key];
    if (f.type === 'check') return v === true;
    if (f.type === 'select') return typeof v === 'string' && f.options.includes(v);
    return f.required ? typeof v === 'string' && v.trim() !== '' : true;
  });
}

function cleanData(form, input) {
  const src = input && typeof input === 'object' ? input : {};
  const out = {};
  for (const f of form.fields) {
    const v = src[f.key];
    if (f.type === 'check') out[f.key] = v === true;
    else if (f.type === 'select') out[f.key] = typeof v === 'string' && f.options.includes(v) ? v : '';
    else out[f.key] = String(v === undefined || v === null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 500);
  }
  return out;
}

const locksOn = () => String(process.env.CHECKLIST_LOCKS || '').toLowerCase() !== 'off';

// عنوان فرم‌های تکمیل‌نشدهٔ لازم برای یک قفل
async function missing(appId, lockName) {
  if (!locksOn()) return [];
  const keys = LOCKS[lockName] || [];
  if (!keys.length) return [];
  const rows = (await db.query("SELECT form_key FROM case_checklists WHERE application_id = $1 AND status = 'done'", [appId])).rows;
  const done = new Set(rows.map((r) => r.form_key));
  return keys.filter((k) => !done.has(k)).map((k) => BY_KEY[k].title);
}

// پیام خطای آمادهٔ پاسخ (409) یا null
async function lockError(appId, lockName) {
  const m = await missing(appId, lockName);
  if (!m.length) return null;
  return 'ابتدا این فرم داخلی باید تکمیل شود: ' + m.map((t) => '«' + t + '»').join('، ') + '.';
}

const canFill = (user, form) => user.role === 'admin' || (!form.adminOnly && form.perms.some((p) => (user.permissions || []).includes(p)));

const router = express.Router();

router.get('/:id/checklists', requirePermission('applications_view'), wrap(async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1 || id > 2147483646) return res.status(400).json({ error: 'پرونده نامعتبر است.' });
  const rows = (await db.query(
    `SELECT c.*, u.full_name AS done_name, u.phone AS done_phone FROM case_checklists c LEFT JOIN users u ON u.id = c.completed_by WHERE c.application_id = $1`, [id])).rows;
  const by = Object.fromEntries(rows.map((r) => [r.form_key, r]));
  res.json({
    locks: locksOn(),
    forms: FORMS.map((f) => {
      const r = by[f.key];
      return {
        key: f.key, title: f.title, owner: f.owner, fields: f.fields, canEdit: canFill(req.user, f),
        status: r ? r.status : 'empty', data: r ? r.data : {},
        completedAt: r && r.completed_at ? r.completed_at : null, completedBy: r && r.status === 'done' ? (r.done_name || r.done_phone || '') : ''
      };
    })
  });
}));

router.post('/:id/checklists/:key', requirePermission('applications_view'), wrap(async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1 || id > 2147483646) return res.status(400).json({ error: 'پرونده نامعتبر است.' });
  const form = BY_KEY[req.params.key];
  if (!form) return res.status(404).json({ error: 'فرم پیدا نشد.' });
  if (!canFill(req.user, form)) return res.status(403).json({ error: 'پر کردن این فرم برای نقش شما مجاز نیست.' });
  const app = (await db.query('SELECT id FROM applications WHERE id = $1', [id])).rows[0];
  if (!app) return res.status(404).json({ error: 'پرونده پیدا نشد.' });
  const b = req.body || {};
  const data = cleanData(form, b.data);
  const complete = b.complete === true;
  if (complete && !isComplete(form, data)) return res.status(400).json({ error: 'برای تکمیل فرم همهٔ موارد باید تیک خورده و فیلدهای الزامی پر باشند.' });
  const status = complete ? 'done' : 'draft';
  await db.query(
    `INSERT INTO case_checklists (application_id, form_key, data, status, updated_by, updated_at, completed_by, completed_at)
     VALUES ($1, $2, $3::jsonb, $4, $5, now(), $6, $7)
     ON CONFLICT (application_id, form_key) DO UPDATE
       SET data = EXCLUDED.data, status = EXCLUDED.status, updated_by = EXCLUDED.updated_by, updated_at = now(),
           completed_by = EXCLUDED.completed_by, completed_at = EXCLUDED.completed_at`,
    [id, form.key, JSON.stringify(data), status, req.user.id, complete ? req.user.id : null, complete ? new Date() : null]);
  await events.log(id, req.user.id, 'staff', 'checklist', 'فرم «' + form.title + '» ' + (complete ? 'تکمیل شد' : 'به‌صورت پیش‌نویس ذخیره شد'));
  res.json({ ok: true, status });
}));

module.exports = { FORMS, LOCKS, ensureSchema, seedRoles, missing, lockError, isComplete, cleanData, router };
