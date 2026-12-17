'use strict';
// واحد مالی: دفتر چک‌ها (صیاد و کاغذی)، حساب‌های شرکت، صورت هزینهٔ متقاضی، هزینه‌های جاری و تنظیمات
const express = require('express');
const db = require('./db');
const sms = require('./sms');
const events = require('./events');
const appForms = require('./application-forms');
const Jalali = require('./jalali');
const { wrap } = require('./auth');
const { requirePermission } = require('./permissions');

const MAX_AMOUNT = 9e12;
const CHEQUE_STATUS = ['pending', 'submitted', 'cleared', 'bounced', 'replaced'];
const NEXT = {
  pending: ['submitted', 'cleared', 'bounced', 'replaced'],
  submitted: ['pending', 'cleared', 'bounced'],
  bounced: ['pending', 'replaced'],
  cleared: [],
  replaced: []
};
const STAGE_ORDER = ['forms', 'documents', 'contract', 'appointment', 'inspection', 'payment', 'notary', 'delivery', 'closed'];

const DEFAULTS = {
  poaFee: 0, copyPageFee: 0, caseFee: 0,
  basePct: 10, commissionPct: 8,
  revealAt: 'delivery', // 'delivery' یا 'preinvoice'
  remindDays: 0,        // ۰ = پیامک یادآوری چک خاموش
  approvalOver: 0       // هزینهٔ جاری بالاتر از این مبلغ منتظر تأیید مدیر می‌ماند؛ ۰ = خاموش
};

const clean = (v, max) => String(v === undefined || v === null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const latin = (v) => String(v === undefined || v === null ? '' : v).replace(/[۰-۹]/g, (d) => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d)).replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[٬,،\s]/g, '');
function amountOf(v, allowZero) {
  const t = latin(v);
  if (!/^\d{1,13}$/.test(t)) return null;
  const n = Number(t);
  if (n > MAX_AMOUNT || (!allowZero && n < 1)) return null;
  return n;
}
function isoOf(v) {
  const s = latin(v);
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    const [y, m, d] = s.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d && y >= 2000 && y <= 2100 ? s : null;
  }
  return Jalali.parseToIso(v);
}
const idOf = (v) => (/^\d{1,9}$/.test(String(v)) && Number(v) > 0 && Number(v) < 2147483647 ? Number(v) : null);

async function ensureSchema() {
  await db.query(`
    CREATE TABLE IF NOT EXISTS bank_accounts (
      id SERIAL PRIMARY KEY, title TEXT NOT NULL, bank TEXT NOT NULL DEFAULT '', account_no TEXT NOT NULL DEFAULT '',
      active BOOLEAN NOT NULL DEFAULT TRUE, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`);
  await db.query(`
    CREATE TABLE IF NOT EXISTS cheques (
      id SERIAL PRIMARY KEY,
      application_id INT REFERENCES applications(id) ON DELETE SET NULL,
      kind TEXT NOT NULL CHECK (kind IN ('sayad', 'paper')),
      cheque_no TEXT NOT NULL DEFAULT '', sayad_id TEXT NOT NULL DEFAULT '', bank TEXT NOT NULL DEFAULT '',
      amount BIGINT NOT NULL CHECK (amount > 0), issuer TEXT NOT NULL DEFAULT '',
      due_date DATE NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'submitted', 'cleared', 'bounced', 'replaced')),
      location TEXT NOT NULL DEFAULT '', holder TEXT NOT NULL DEFAULT '',
      account_id INT REFERENCES bank_accounts(id) ON DELETE SET NULL, cleared_on DATE,
      note TEXT NOT NULL DEFAULT '', remind_sent_at TIMESTAMPTZ,
      created_by INT REFERENCES users(id) ON DELETE SET NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`);
  await db.query('CREATE INDEX IF NOT EXISTS cheques_due_idx ON cheques (due_date, status)');
  await db.query('CREATE INDEX IF NOT EXISTS cheques_app_idx ON cheques (application_id)');
  await db.query(`
    CREATE TABLE IF NOT EXISTS cheque_events (
      id SERIAL PRIMARY KEY, cheque_id INT NOT NULL REFERENCES cheques(id) ON DELETE CASCADE,
      kind TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '', user_id INT REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`);
  await db.query(`
    CREATE TABLE IF NOT EXISTS case_costs (
      application_id INT PRIMARY KEY REFERENCES applications(id) ON DELETE CASCADE,
      items JSONB NOT NULL DEFAULT '[]'::jsonb, financed BIGINT NOT NULL DEFAULT 0,
      pct NUMERIC NOT NULL DEFAULT 0, discount_note TEXT NOT NULL DEFAULT '',
      pages INT NOT NULL DEFAULT 0, insurance_months INT, insurance_amount BIGINT NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'announced')),
      announced_at TIMESTAMPTZ, announced_by INT REFERENCES users(id) ON DELETE SET NULL,
      updated_by INT REFERENCES users(id) ON DELETE SET NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`);
  await db.query(`
    CREATE TABLE IF NOT EXISTS expenses (
      id SERIAL PRIMARY KEY, title TEXT NOT NULL, amount BIGINT NOT NULL CHECK (amount > 0),
      category TEXT NOT NULL DEFAULT '', spent_on DATE NOT NULL,
      account_id INT REFERENCES bank_accounts(id) ON DELETE SET NULL,
      application_id INT REFERENCES applications(id) ON DELETE SET NULL,
      note TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'recorded' CHECK (status IN ('recorded', 'pending', 'approved', 'rejected')),
      created_by INT REFERENCES users(id) ON DELETE SET NULL, decided_by INT REFERENCES users(id) ON DELETE SET NULL,
      decided_at TIMESTAMPTZ, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`);
  await db.query('CREATE INDEX IF NOT EXISTS expenses_date_idx ON expenses (spent_on)');
  await db.query(`
    CREATE TABLE IF NOT EXISTS car_purchases (
      id SERIAL PRIMARY KEY, car_id INT REFERENCES cars(id) ON DELETE SET NULL,
      title TEXT NOT NULL, seller TEXT NOT NULL DEFAULT '', model TEXT NOT NULL DEFAULT 'direct' CHECK (model IN ('direct', 'poa')),
      total BIGINT NOT NULL CHECK (total > 0), planned_on DATE, note TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'approved', 'cancelled')),
      created_by INT REFERENCES users(id) ON DELETE SET NULL, approved_by INT REFERENCES users(id) ON DELETE SET NULL,
      approved_at TIMESTAMPTZ, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`);
  await db.query(`
    CREATE TABLE IF NOT EXISTS purchase_payments (
      id SERIAL PRIMARY KEY, purchase_id INT NOT NULL REFERENCES car_purchases(id) ON DELETE CASCADE,
      amount BIGINT NOT NULL CHECK (amount > 0), account_id INT REFERENCES bank_accounts(id) ON DELETE SET NULL,
      paid_on DATE NOT NULL, ref TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '',
      created_by INT REFERENCES users(id) ON DELETE SET NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`);
  await db.query('CREATE INDEX IF NOT EXISTS purchase_payments_idx ON purchase_payments (purchase_id)');
  // دفتر امانی: پولی که بابت بیمه و دفترخانه از متقاضی گرفته و به بیمه‌گر/دفترخانه پرداخت می‌شود (درآمد یا هزینهٔ شرکت نیست)
  await db.query(`
    CREATE TABLE IF NOT EXISTS case_trust_entries (
      id SERIAL PRIMARY KEY, application_id INT NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
      direction TEXT NOT NULL CHECK (direction IN ('in', 'out')), kind TEXT NOT NULL DEFAULT 'other' CHECK (kind IN ('insurance', 'notary', 'other')),
      amount BIGINT NOT NULL CHECK (amount > 0), account_id INT REFERENCES bank_accounts(id) ON DELETE SET NULL,
      occurred_on DATE NOT NULL, ref TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '', overdraw BOOLEAN NOT NULL DEFAULT FALSE,
      created_by INT REFERENCES users(id) ON DELETE SET NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`);
  await db.query('CREATE INDEX IF NOT EXISTS case_trust_app_idx ON case_trust_entries (application_id)');
  // نقش «مالی و چک» (اگر قبلاً ساخته شده) دسترسی مالی می‌گیرد؛ یک بار
  const done = (await db.query("SELECT 1 FROM site_settings WHERE key = 'fin_perm_v1'")).rows[0];
  if (!done) {
    await db.query(`UPDATE roles SET permissions = permissions || '"finance"'::jsonb
                     WHERE name = 'مالی و چک' AND NOT (permissions @> '"finance"'::jsonb)`);
    await db.query("INSERT INTO site_settings (key, value) VALUES ('fin_perm_v1', '1') ON CONFLICT (key) DO NOTHING");
  }
}

// ---------- تنظیمات ----------
async function getSettings() {
  const row = (await db.query("SELECT value FROM site_settings WHERE key = 'finance_settings'")).rows[0];
  let v = {};
  try { v = row ? JSON.parse(row.value) : {}; } catch (e) { v = {}; }
  const s = Object.assign({}, DEFAULTS);
  for (const k of ['poaFee', 'copyPageFee', 'caseFee', 'approvalOver']) if (Number.isFinite(v[k]) && v[k] >= 0 && v[k] <= MAX_AMOUNT) s[k] = Math.round(v[k]);
  for (const k of ['basePct', 'commissionPct']) if (Number.isFinite(v[k]) && v[k] >= 0 && v[k] <= 100) s[k] = v[k];
  if (v.revealAt === 'preinvoice' || v.revealAt === 'delivery') s.revealAt = v.revealAt;
  if (Number.isInteger(v.remindDays) && v.remindDays >= 0 && v.remindDays <= 30) s.remindDays = v.remindDays;
  return s;
}
function parseSettings(b) {
  const out = {};
  for (const k of ['poaFee', 'copyPageFee', 'caseFee', 'approvalOver']) {
    const n = amountOf(b[k], true);
    if (n === null) return { error: 'مبلغ‌ها را به‌صورت عدد صحیح و مثبت (تومان) وارد کنید.' };
    out[k] = n;
  }
  for (const k of ['basePct', 'commissionPct']) {
    const n = Number(latin(b[k]));
    if (!Number.isFinite(n) || n < 0 || n > 100) return { error: 'درصد کمیسیون باید بین ۰ تا ۱۰۰ باشد.' };
    out[k] = n;
  }
  if (out.commissionPct > out.basePct) return { error: 'درصد اعمال‌شده نباید از درصد پایه بیشتر باشد.' };
  if (b.revealAt !== 'delivery' && b.revealAt !== 'preinvoice') return { error: 'زمان نمایش هزینه‌ها نامعتبر است.' };
  out.revealAt = b.revealAt;
  const rd = Number(latin(b.remindDays));
  if (!Number.isInteger(rd) || rd < 0 || rd > 30) return { error: 'روزهای یادآوری باید بین ۰ تا ۳۰ باشد.' };
  out.remindDays = rd;
  return { value: out };
}

// ---------- محاسبهٔ صورت هزینه ----------
function financedOf(a) {
  const t = a.terms || {};
  if (a.payment_type !== 'installment') return 0;
  if (Number.isFinite(Number(t.financed)) && Number(t.financed) > 0) return Math.round(Number(t.financed));
  const price = Number(a.car_price) || 0, down = Number(t.down) || 0;
  return Math.max(0, Math.round(price - down));
}
function buildItems(s, inp) {
  const items = [];
  if (s.caseFee > 0) items.push({ kind: 'case_fee', title: 'تشکیل پرونده', amount: s.caseFee, payee: 'company' });
  const notary = 2 * s.poaFee + inp.pages * s.copyPageFee;
  if (notary > 0) items.push({ kind: 'notary', title: 'دفترخانه (دو وکالت و برابر اصل مدارک)', amount: notary, payee: 'notary' });
  if (inp.insuranceAmount > 0) {
    items.push({ kind: 'insurance', title: 'بیمهٔ بدنه' + (inp.insuranceMonths ? ' (' + inp.insuranceMonths + ' ماه)' : ''), amount: inp.insuranceAmount, payee: 'insurer' });
  }
  const commission = Math.round(inp.financed * inp.pct / 100);
  if (commission > 0) items.push({ kind: 'commission', title: 'کمیسیون شرکت', amount: commission, payee: 'company' });
  inp.extra.forEach((x) => items.push({ kind: 'other', title: x.title, amount: x.amount, payee: 'company' }));
  return items;
}
const itemTotal = (items) => items.reduce((s, i) => s + Number(i.amount || 0), 0);

async function appRow(id) {
  return (await db.query(
    `SELECT a.id, a.user_id, a.car_title, a.car_price, a.payment_type, a.terms, a.stage, a.status, a.access_token, u.phone
       FROM applications a JOIN users u ON u.id = a.user_id WHERE a.id = $1`, [id])).rows[0];
}
const costDto = (c) => ({
  status: c.status, financed: Number(c.financed), pct: Number(c.pct), discountNote: c.discount_note, pages: c.pages,
  insuranceMonths: c.insurance_months, insuranceAmount: Number(c.insurance_amount), items: c.items,
  total: itemTotal(c.items), announcedAt: c.announced_at
});

// ---------- چک‌ها ----------
const CH_COLS = `c.id, c.application_id, c.kind, c.cheque_no, c.sayad_id, c.bank, c.amount, c.issuer, c.due_date::text AS due_date, c.status,
                 c.location, c.holder, c.account_id, c.cleared_on::text AS cleared_on, c.note, ba.title AS account_title`;
const chequeDto = (r) => ({
  id: r.id, applicationId: r.application_id, kind: r.kind, chequeNo: r.cheque_no, sayadId: r.sayad_id, bank: r.bank,
  amount: Number(r.amount), issuer: r.issuer, dueDate: r.due_date, status: r.status, location: r.location, holder: r.holder,
  accountId: r.account_id, accountTitle: r.account_title || '', clearedOn: r.cleared_on, note: r.note
});
async function chequeEvent(chequeId, userId, kind, detail) {
  await db.query('INSERT INTO cheque_events (cheque_id, kind, detail, user_id) VALUES ($1, $2, $3, $4)', [chequeId, kind, String(detail || '').slice(0, 500), userId || null]);
}
function parseChequeBase(b) {
  const kind = b.kind === 'paper' ? 'paper' : (b.kind === 'sayad' ? 'sayad' : '');
  if (!kind) return { error: 'نوع چک را انتخاب کنید (صیاد یا کاغذی).' };
  const amount = amountOf(b.amount);
  if (amount === null) return { error: 'مبلغ چک را به‌صورت عدد صحیح (تومان) وارد کنید.' };
  const sayadId = latin(b.sayadId);
  if (kind === 'sayad' && sayadId && !/^\d{16}$/.test(sayadId)) return { error: 'شناسهٔ صیاد باید ۱۶ رقم باشد.' };
  let appId = null;
  if (b.applicationId !== undefined && b.applicationId !== null && String(b.applicationId).trim() !== '') {
    appId = idOf(latin(b.applicationId));
    if (!appId) return { error: 'شمارهٔ پرونده نامعتبر است.' };
  }
  return { value: {
    kind, amount, sayadId, appId, chequeNo: clean(latin(b.chequeNo), 40), bank: clean(b.bank, 60),
    issuer: clean(b.issuer, 100), note: clean(b.note, 300), location: clean(b.location, 80), holder: clean(b.holder, 80)
  } };
}

const adminRouter = express.Router();
adminRouter.use(requirePermission('finance'));

adminRouter.get('/settings', wrap(async (req, res) => { res.json({ settings: await getSettings() }); }));
adminRouter.put('/settings', requirePermission('finance_approve'), wrap(async (req, res) => {
  const p = parseSettings(req.body || {});
  if (p.error) return res.status(400).json({ error: p.error });
  await db.query("INSERT INTO site_settings (key, value) VALUES ('finance_settings', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()", [JSON.stringify(p.value)]);
  res.json({ ok: true, settings: await getSettings() });
}));

// حساب‌ها
adminRouter.get('/accounts', wrap(async (req, res) => {
  const r = await db.query('SELECT id, title, bank, account_no, active FROM bank_accounts ORDER BY active DESC, id');
  res.json({ accounts: r.rows.map((x) => ({ id: x.id, title: x.title, bank: x.bank, accountNo: x.account_no, active: x.active })) });
}));
adminRouter.post('/accounts', requirePermission('finance_approve'), wrap(async (req, res) => {
  const b = req.body || {};
  const title = clean(b.title, 80);
  if (title.length < 2) return res.status(400).json({ error: 'عنوان حساب را بنویسید.' });
  const r = await db.query('INSERT INTO bank_accounts (title, bank, account_no) VALUES ($1, $2, $3) RETURNING id', [title, clean(b.bank, 60), clean(latin(b.accountNo), 40)]);
  res.status(201).json({ id: r.rows[0].id });
}));
adminRouter.post('/accounts/:id/active', requirePermission('finance_approve'), wrap(async (req, res) => {
  const id = idOf(req.params.id);
  if (!id) return res.status(400).json({ error: 'حساب نامعتبر است.' });
  const r = await db.query('UPDATE bank_accounts SET active = $1 WHERE id = $2 RETURNING id', [!!(req.body || {}).active, id]);
  if (!r.rows[0]) return res.status(404).json({ error: 'حساب پیدا نشد.' });
  res.json({ ok: true });
}));

// خلاصهٔ داشبورد
adminRouter.get('/summary', wrap(async (req, res) => {
  const today = Jalali.todayIso();
  const rows = (await db.query("SELECT due_date::text AS d, amount FROM cheques WHERE status IN ('pending', 'submitted') ORDER BY due_date")).rows;
  const addDays = (iso, n) => { const [y, m, d] = iso.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };
  const in7 = addDays(today, 7), in30 = addDays(today, 30);
  const sum = { overdue: [0, 0], today: [0, 0], week: [0, 0], month: [0, 0], all: [0, 0] };
  const months = {};
  rows.forEach((r) => {
    const a = Number(r.amount);
    const put = (k) => { sum[k][0] += 1; sum[k][1] += a; };
    put('all');
    if (r.d < today) put('overdue');
    else if (r.d === today) put('today');
    if (r.d >= today && r.d <= in7) put('week');
    if (r.d >= today && r.d <= in30) put('month');
    const mk = Jalali.monthKey(r.d);
    if (!months[mk]) months[mk] = { key: mk, count: 0, amount: 0 };
    months[mk].count += 1; months[mk].amount += a;
  });
  const cleared = (await db.query(
    `SELECT COALESCE(ba.title, 'بدون حساب') AS title, count(*) AS n, COALESCE(sum(c.amount), 0) AS total
       FROM cheques c LEFT JOIN bank_accounts ba ON ba.id = c.account_id WHERE c.status = 'cleared' GROUP BY 1 ORDER BY 3 DESC`)).rows;
  const bounced = (await db.query("SELECT count(*) AS n, COALESCE(sum(amount), 0) AS total FROM cheques WHERE status = 'bounced'")).rows[0];
  const pendingExp = Number((await db.query("SELECT count(*) AS n FROM expenses WHERE status = 'pending'")).rows[0].n);
  const fmt = (p) => ({ count: p[0], amount: p[1] });
  res.json({
    today, overdue: fmt(sum.overdue), dueToday: fmt(sum.today), next7: fmt(sum.week), next30: fmt(sum.month), open: fmt(sum.all),
    months: Object.keys(months).sort().map((k) => Object.assign({ label: Jalali.monthLabel(k) }, months[k])),
    clearedByAccount: cleared.map((x) => ({ title: x.title, count: Number(x.n), amount: Number(x.total) })),
    bounced: { count: Number(bounced.n), amount: Number(bounced.total) }, pendingExpenses: pendingExp
  });
}));

// فهرست چک‌ها
adminRouter.get('/cheques', wrap(async (req, res) => {
  const where = [], vals = [];
  const q = req.query || {};
  if (q.status === 'open') where.push("c.status IN ('pending', 'submitted')");
  else if (CHEQUE_STATUS.includes(q.status)) { vals.push(q.status); where.push('c.status = $' + vals.length); }
  if (q.app && idOf(q.app)) { vals.push(idOf(q.app)); where.push('c.application_id = $' + vals.length); }
  const from = q.from ? isoOf(q.from) : null, to = q.to ? isoOf(q.to) : null;
  if (from) { vals.push(from); where.push('c.due_date >= $' + vals.length); }
  if (to) { vals.push(to); where.push('c.due_date <= $' + vals.length); }
  if (q.q) {
    vals.push('%' + clean(q.q, 40).replace(/[%_\\]/g, '') + '%');
    where.push(`(c.issuer ILIKE $${vals.length} OR c.cheque_no ILIKE $${vals.length} OR c.sayad_id ILIKE $${vals.length})`);
  }
  const r = await db.query(
    `SELECT ${CH_COLS} FROM cheques c LEFT JOIN bank_accounts ba ON ba.id = c.account_id
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY c.due_date, c.id LIMIT 500`, vals);
  res.json({ cheques: r.rows.map(chequeDto) });
}));

async function checkApp(appId) {
  if (!appId) return true;
  return !!(await db.query('SELECT 1 FROM applications WHERE id = $1', [appId])).rows[0];
}

adminRouter.post('/cheques', wrap(async (req, res) => {
  const b = req.body || {};
  const p = parseChequeBase(b);
  if (p.error) return res.status(400).json({ error: p.error });
  const v = p.value;
  const due = isoOf(b.dueDate);
  if (!due) return res.status(400).json({ error: 'تاریخ سررسید را درست وارد کنید (مثلاً ۱۴۰۵/۰۹/۲۴).' });
  if (!(await checkApp(v.appId))) return res.status(404).json({ error: 'پرونده‌ای با این شماره پیدا نشد.' });
  const count = b.count === undefined || b.count === '' ? 1 : Number(latin(b.count));
  const interval = b.intervalMonths === undefined || b.intervalMonths === '' ? 1 : Number(latin(b.intervalMonths));
  if (!Number.isInteger(count) || count < 1 || count > 60) return res.status(400).json({ error: 'تعداد چک باید بین ۱ تا ۶۰ باشد.' });
  if (!Number.isInteger(interval) || interval < 1 || interval > 12) return res.status(400).json({ error: 'فاصلهٔ ماه‌ها باید بین ۱ تا ۱۲ باشد.' });
  if (count > 1 && v.sayadId) return res.status(400).json({ error: 'برای ثبت دسته‌ای، شناسهٔ صیاد را بعداً برای هر چک جدا وارد کنید.' });
  const ids = [];
  for (let i = 0; i < count; i++) {
    const d = i === 0 ? due : Jalali.addMonthsIso(due, i * interval);
    const r = await db.query(
      `INSERT INTO cheques (application_id, kind, cheque_no, sayad_id, bank, amount, issuer, due_date, note, location, holder, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING id`,
      [v.appId, v.kind, count === 1 ? v.chequeNo : '', v.sayadId, v.bank, v.amount, v.issuer, d, v.note, v.location, v.holder, req.user.id]);
    ids.push(r.rows[0].id);
    await chequeEvent(r.rows[0].id, req.user.id, 'created', 'ثبت چک' + (v.location ? ' — محل نگهداری: ' + v.location : ''));
  }
  res.status(201).json({ ok: true, ids });
}));

adminRouter.put('/cheques/:id', wrap(async (req, res) => {
  const id = idOf(req.params.id);
  if (!id) return res.status(400).json({ error: 'چک نامعتبر است.' });
  const cur = (await db.query('SELECT status FROM cheques WHERE id = $1', [id])).rows[0];
  if (!cur) return res.status(404).json({ error: 'چک پیدا نشد.' });
  if (!['pending', 'submitted', 'bounced'].includes(cur.status)) return res.status(409).json({ error: 'چک وصول‌شده یا تعویض‌شده قابل ویرایش نیست.' });
  const b = req.body || {};
  const p = parseChequeBase(b);
  if (p.error) return res.status(400).json({ error: p.error });
  const due = isoOf(b.dueDate);
  if (!due) return res.status(400).json({ error: 'تاریخ سررسید را درست وارد کنید.' });
  const v = p.value;
  if (!(await checkApp(v.appId))) return res.status(404).json({ error: 'پرونده‌ای با این شماره پیدا نشد.' });
  await db.query(
    `UPDATE cheques SET application_id = $1, kind = $2, cheque_no = $3, sayad_id = $4, bank = $5, amount = $6, issuer = $7, due_date = $8, note = $9
      WHERE id = $10`,
    [v.appId, v.kind, v.chequeNo, v.sayadId, v.bank, v.amount, v.issuer, due, v.note, id]);
  await chequeEvent(id, req.user.id, 'edited', 'ویرایش مشخصات چک');
  res.json({ ok: true });
}));

// محل نگهداری و تحویل‌گیرنده (برای چک کاغذی)
adminRouter.post('/cheques/:id/custody', wrap(async (req, res) => {
  const id = idOf(req.params.id);
  if (!id) return res.status(400).json({ error: 'چک نامعتبر است.' });
  const b = req.body || {};
  const location = clean(b.location, 80), holder = clean(b.holder, 80);
  if (!location) return res.status(400).json({ error: 'محل نگهداری را بنویسید.' });
  const cur = (await db.query('SELECT location, holder FROM cheques WHERE id = $1', [id])).rows[0];
  if (!cur) return res.status(404).json({ error: 'چک پیدا نشد.' });
  await db.query('UPDATE cheques SET location = $1, holder = $2 WHERE id = $3', [location, holder, id]);
  await chequeEvent(id, req.user.id, 'custody',
    'از «' + (cur.location || '—') + (cur.holder ? ' / ' + cur.holder : '') + '» به «' + location + (holder ? ' / ' + holder : '') + '»' + (clean(b.note, 200) ? ' | ' + clean(b.note, 200) : ''));
  res.json({ ok: true });
}));

adminRouter.post('/cheques/:id/status', wrap(async (req, res) => {
  const id = idOf(req.params.id);
  if (!id) return res.status(400).json({ error: 'چک نامعتبر است.' });
  const b = req.body || {};
  const to = String(b.status || '');
  if (!CHEQUE_STATUS.includes(to)) return res.status(400).json({ error: 'وضعیت نامعتبر است.' });
  const cur = (await db.query('SELECT status, kind FROM cheques WHERE id = $1', [id])).rows[0];
  if (!cur) return res.status(404).json({ error: 'چک پیدا نشد.' });
  if (!NEXT[cur.status].includes(to)) return res.status(409).json({ error: 'این تغییر وضعیت مجاز نیست.' });
  const note = clean(b.note, 300);
  let accountId = null, clearedOn = null;
  if (to === 'cleared') {
    accountId = idOf(latin(b.accountId));
    clearedOn = isoOf(b.date);
    if (!accountId || !(await db.query('SELECT 1 FROM bank_accounts WHERE id = $1 AND active = TRUE', [accountId])).rows[0]) {
      return res.status(400).json({ error: 'حسابی که مبلغ وصول‌شده به آن واریز شده را انتخاب کنید.' });
    }
    if (!clearedOn) return res.status(400).json({ error: 'تاریخ وصول را درست وارد کنید.' });
  }
  if ((to === 'bounced' || to === 'replaced') && !note) return res.status(400).json({ error: 'دلیل را بنویسید.' });
  const r = await db.query(
    `UPDATE cheques SET status = $1, account_id = $2, cleared_on = $3, note = CASE WHEN $4 <> '' THEN $4 ELSE note END
      WHERE id = $5 AND status = $6 RETURNING id`, [to, accountId, clearedOn, note, id, cur.status]);
  if (!r.rows[0]) return res.status(409).json({ error: 'وضعیت چک همین الان تغییر کرد. صفحه را تازه کنید.' });
  await chequeEvent(id, req.user.id, 'status', cur.status + ' ← ' + to + (accountId ? ' | حساب ' + accountId : '') + (note ? ' | ' + note : ''));
  res.json({ ok: true });
}));

adminRouter.get('/cheques/:id/events', wrap(async (req, res) => {
  const id = idOf(req.params.id);
  if (!id) return res.status(400).json({ error: 'چک نامعتبر است.' });
  const r = await db.query(
    `SELECT e.kind, e.detail, e.created_at, COALESCE(u.full_name, u.phone, '') AS who
       FROM cheque_events e LEFT JOIN users u ON u.id = e.user_id WHERE e.cheque_id = $1 ORDER BY e.id`, [id]);
  res.json({ events: r.rows.map((x) => ({ kind: x.kind, detail: x.detail, at: x.created_at, who: x.who })) });
}));

// ---------- هزینه‌های جاری ----------
adminRouter.get('/expenses', wrap(async (req, res) => {
  const q = req.query || {};
  const where = [], vals = [];
  const from = q.from ? isoOf(q.from) : null, to = q.to ? isoOf(q.to) : null;
  if (from) { vals.push(from); where.push('e.spent_on >= $' + vals.length); }
  if (to) { vals.push(to); where.push('e.spent_on <= $' + vals.length); }
  if (['recorded', 'pending', 'approved', 'rejected'].includes(q.status)) { vals.push(q.status); where.push('e.status = $' + vals.length); }
  const r = await db.query(
    `SELECT e.id, e.title, e.amount, e.category, e.spent_on::text AS spent_on, e.account_id, e.application_id, e.note, e.status,
            ba.title AS account_title, COALESCE(u.full_name, u.phone, '') AS by_name
       FROM expenses e LEFT JOIN bank_accounts ba ON ba.id = e.account_id LEFT JOIN users u ON u.id = e.created_by
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY e.spent_on DESC, e.id DESC LIMIT 500`, vals);
  const list = r.rows.map((x) => ({
    id: x.id, title: x.title, amount: Number(x.amount), category: x.category, spentOn: x.spent_on, accountTitle: x.account_title || '',
    applicationId: x.application_id, note: x.note, status: x.status, by: x.by_name
  }));
  const byCat = {};
  list.filter((x) => x.status !== 'rejected').forEach((x) => { const k = x.category || 'سایر'; byCat[k] = (byCat[k] || 0) + x.amount; });
  res.json({ expenses: list, byCategory: Object.keys(byCat).map((k) => ({ category: k, amount: byCat[k] })).sort((a, b) => b.amount - a.amount) });
}));

adminRouter.post('/expenses', wrap(async (req, res) => {
  const b = req.body || {};
  const title = clean(b.title, 120);
  if (title.length < 2) return res.status(400).json({ error: 'عنوان هزینه را بنویسید.' });
  const amount = amountOf(b.amount);
  if (amount === null) return res.status(400).json({ error: 'مبلغ را به‌صورت عدد صحیح (تومان) وارد کنید.' });
  const spent = b.spentOn ? isoOf(b.spentOn) : Jalali.todayIso();
  if (!spent) return res.status(400).json({ error: 'تاریخ را درست وارد کنید.' });
  let accountId = null;
  if (b.accountId !== undefined && b.accountId !== null && String(b.accountId) !== '') {
    accountId = idOf(latin(b.accountId));
    if (!accountId || !(await db.query('SELECT 1 FROM bank_accounts WHERE id = $1', [accountId])).rows[0]) return res.status(400).json({ error: 'حساب نامعتبر است.' });
  }
  let appId = null;
  if (b.applicationId !== undefined && b.applicationId !== null && String(b.applicationId).trim() !== '') {
    appId = idOf(latin(b.applicationId));
    if (!appId || !(await checkApp(appId))) return res.status(404).json({ error: 'پرونده‌ای با این شماره پیدا نشد.' });
  }
  const s = await getSettings();
  const needs = s.approvalOver > 0 && amount > s.approvalOver && req.user.role !== 'admin' && !(req.user.permissions || []).includes('finance_approve');
  const r = await db.query(
    `INSERT INTO expenses (title, amount, category, spent_on, account_id, application_id, note, status, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
    [title, amount, clean(b.category, 40), spent, accountId, appId, clean(b.note, 300), needs ? 'pending' : 'recorded', req.user.id]);
  if (needs) events.notifyStaff('یک هزینهٔ جاری منتظر تأیید مدیر است: ' + title, 'finance_approve');
  res.status(201).json({ id: r.rows[0].id, status: needs ? 'pending' : 'recorded' });
}));

adminRouter.post('/expenses/:id/decision', requirePermission('finance_approve'), wrap(async (req, res) => {
  const id = idOf(req.params.id);
  if (!id) return res.status(400).json({ error: 'هزینه نامعتبر است.' });
  const approve = (req.body || {}).approve === true;
  const r = await db.query(
    "UPDATE expenses SET status = $1, decided_by = $2, decided_at = now() WHERE id = $3 AND status = 'pending' RETURNING id",
    [approve ? 'approved' : 'rejected', req.user.id, id]);
  if (!r.rows[0]) return res.status(409).json({ error: 'این هزینه منتظر تأیید نیست.' });
  res.json({ ok: true });
}));

// ---------- صورت هزینهٔ متقاضی ----------
adminRouter.get('/costs/:appId', wrap(async (req, res) => {
  const id = idOf(req.params.appId);
  if (!id) return res.status(400).json({ error: 'پرونده نامعتبر است.' });
  const a = await appRow(id);
  if (!a) return res.status(404).json({ error: 'پرونده پیدا نشد.' });
  const s = await getSettings();
  const saved = (await db.query('SELECT * FROM case_costs WHERE application_id = $1', [id])).rows[0];
  const financed = financedOf(a);
  res.json({
    settings: { basePct: s.basePct, commissionPct: s.commissionPct, revealAt: s.revealAt },
    financed, saved: saved ? costDto(saved) : null,
    preview: saved ? null : (() => {
      const items = buildItems(s, { pages: 0, insuranceAmount: 0, insuranceMonths: a.terms && a.terms.months ? Number(a.terms.months) : null, financed, pct: s.commissionPct, extra: [] });
      return { items, total: itemTotal(items), pct: s.commissionPct, insuranceMonths: a.terms && a.terms.months ? Number(a.terms.months) : null };
    })()
  });
}));

adminRouter.put('/costs/:appId', wrap(async (req, res) => {
  const id = idOf(req.params.appId);
  if (!id) return res.status(400).json({ error: 'پرونده نامعتبر است.' });
  const a = await appRow(id);
  if (!a) return res.status(404).json({ error: 'پرونده پیدا نشد.' });
  const cur = (await db.query('SELECT status FROM case_costs WHERE application_id = $1', [id])).rows[0];
  if (cur && cur.status === 'announced' && req.user.role !== 'admin' && !(req.user.permissions || []).includes('finance_approve')) {
    return res.status(409).json({ error: 'هزینه‌ها اعلام شده‌اند و فقط مدیر می‌تواند آن‌ها را تغییر دهد.' });
  }
  const b = req.body || {};
  const s = await getSettings();
  const pages = b.pages === undefined || b.pages === '' ? 0 : Number(latin(b.pages));
  if (!Number.isInteger(pages) || pages < 0 || pages > 2000) return res.status(400).json({ error: 'تعداد برگ‌ها نامعتبر است.' });
  const insuranceAmount = b.insuranceAmount === undefined || b.insuranceAmount === '' ? 0 : amountOf(b.insuranceAmount, true);
  if (insuranceAmount === null) return res.status(400).json({ error: 'مبلغ بیمه را به‌صورت عدد صحیح (تومان) وارد کنید.' });
  const im = b.insuranceMonths === undefined || b.insuranceMonths === '' || b.insuranceMonths === null ? null : Number(latin(b.insuranceMonths));
  if (im !== null && (!Number.isInteger(im) || im < 1 || im > 120)) return res.status(400).json({ error: 'مدت بیمه نامعتبر است.' });
  const pct = b.pct === undefined || b.pct === '' ? s.commissionPct : Number(latin(b.pct));
  if (!Number.isFinite(pct) || pct < 0 || pct > s.basePct) return res.status(400).json({ error: 'درصد کمیسیون باید بین ۰ و درصد پایه (' + s.basePct + ') باشد.' });
  const discountNote = clean(b.discountNote, 200);
  if (pct < s.basePct && !discountNote) return res.status(400).json({ error: 'برای تخفیف کمیسیون دلیل (یا نام تأییدکننده) را بنویسید.' });
  const extra = [];
  for (const x of (Array.isArray(b.extra) ? b.extra.slice(0, 5) : [])) {
    const t = clean(x && x.title, 80), am = amountOf(x && x.amount);
    if (!t && (x && (x.amount === '' || x.amount === undefined))) continue;
    if (!t || am === null) return res.status(400).json({ error: 'ردیف اضافی را با عنوان و مبلغ درست وارد کنید.' });
    extra.push({ title: t, amount: am });
  }
  const financed = financedOf(a);
  const prev = cur ? (await db.query('SELECT items FROM case_costs WHERE application_id = $1', [id])).rows[0].items : [];
  const items = buildItems(s, { pages, insuranceAmount, insuranceMonths: im, financed, pct, extra });
  // وضعیت پرداخت ردیف‌های قبلی (هم‌نوع) حفظ شود
  items.forEach((it) => {
    const old = prev.find((p) => p.kind === it.kind && p.title === it.title);
    if (old) { ['customerPaidAt', 'receiptNo', 'payeePaidAt'].forEach((k) => { if (old[k]) it[k] = old[k]; }); }
  });
  await db.query(
    `INSERT INTO case_costs (application_id, items, financed, pct, discount_note, pages, insurance_months, insurance_amount, updated_by, updated_at)
     VALUES ($1, $2::jsonb, $3, $4, $5, $6, $7, $8, $9, now())
     ON CONFLICT (application_id) DO UPDATE SET items = EXCLUDED.items, financed = EXCLUDED.financed, pct = EXCLUDED.pct,
       discount_note = EXCLUDED.discount_note, pages = EXCLUDED.pages, insurance_months = EXCLUDED.insurance_months,
       insurance_amount = EXCLUDED.insurance_amount, updated_by = EXCLUDED.updated_by, updated_at = now()`,
    [id, JSON.stringify(items), financed, pct, discountNote, pages, im, insuranceAmount, req.user.id]);
  await events.log(id, req.user.id, 'staff', 'costs_saved', 'صورت هزینهٔ متقاضی ذخیره شد — جمع ' + itemTotal(items) + ' تومان');
  res.json({ ok: true, items, total: itemTotal(items) });
}));

adminRouter.post('/costs/:appId/announce', wrap(async (req, res) => {
  const id = idOf(req.params.appId);
  if (!id) return res.status(400).json({ error: 'پرونده نامعتبر است.' });
  const a = await appRow(id);
  const c = (await db.query('SELECT * FROM case_costs WHERE application_id = $1', [id])).rows[0];
  if (!a || !c) return res.status(404).json({ error: 'اول صورت هزینه را ذخیره کنید.' });
  if (!c.items.length) return res.status(409).json({ error: 'صورت هزینه خالی است.' });
  if (c.status === 'announced') return res.status(409).json({ error: 'هزینه‌ها قبلاً اعلام شده‌اند.' });
  await db.query("UPDATE case_costs SET status = 'announced', announced_at = now(), announced_by = $1 WHERE application_id = $2", [req.user.id, id]);
  await events.log(id, req.user.id, 'staff', 'costs_announced', 'هزینه‌ها به متقاضی اعلام شد — جمع ' + itemTotal(c.items) + ' تومان');
  let smsSent = false;
  try {
    const base = events.baseUrl();
    if (base && sms.isConfigured()) {
      await sms.sendSms(a.phone, base + '/panel.html\nمیعاد خودرو: صورت هزینه‌های پروندهٔ شما اعلام شد. لطفاً از «پرونده‌های من» ببینید.');
      smsSent = true;
    }
  } catch (err) { console.error('خطای پیامک اعلام هزینه:', err && err.code ? err.code : ''); }
  res.json({ ok: true, smsSent });
}));

// ثبت پرداخت متقاضی یا پرداخت به طرف ثالث (بیمه، دفترخانه) برای هر ردیف
adminRouter.post('/costs/:appId/items/:idx/paid', wrap(async (req, res) => {
  const id = idOf(req.params.appId), idx = Number(req.params.idx);
  if (!id || !Number.isInteger(idx) || idx < 0 || idx > 30) return res.status(400).json({ error: 'درخواست نامعتبر است.' });
  const c = (await db.query('SELECT items, status FROM case_costs WHERE application_id = $1', [id])).rows[0];
  if (!c || !c.items[idx]) return res.status(404).json({ error: 'ردیف پیدا نشد.' });
  if (c.status !== 'announced') return res.status(409).json({ error: 'اول هزینه‌ها باید اعلام شوند.' });
  const b = req.body || {};
  const it = c.items[idx];
  const who = b.who === 'payee' ? 'payee' : 'customer';
  if (who === 'customer') {
    const receipt = clean(latin(b.receiptNo), 40);
    if (!receipt) return res.status(400).json({ error: 'شمارهٔ رسید رسمی را بنویسید.' });
    it.customerPaidAt = new Date().toISOString(); it.receiptNo = receipt;
  } else {
    if (it.payee === 'company') return res.status(400).json({ error: 'این ردیف درآمد شرکت است و پرداخت به شخص ثالث ندارد.' });
    if (!it.customerPaidAt) return res.status(409).json({ error: 'اول دریافت از متقاضی را ثبت کنید.' });
    it.payeePaidAt = new Date().toISOString();
  }
  await db.query('UPDATE case_costs SET items = $1::jsonb WHERE application_id = $2', [JSON.stringify(c.items), id]);
  await events.log(id, req.user.id, 'staff', 'costs_paid', (who === 'customer' ? 'دریافت از متقاضی: ' : 'پرداخت به ' + (it.payee === 'insurer' ? 'بیمه' : 'دفترخانه') + ': ') + it.title);
  res.json({ ok: true });
}));

// ---------- مسیر متقاضی: دیدن هزینه‌های اعلام‌شده ----------
const customerRouter = express.Router();
customerRouter.get('/my/applications/:id/costs', appForms.requireCustomer, wrap(async (req, res) => {
  const a = await appForms.ownApp(req, res);
  if (!a) return;
  const c = (await db.query('SELECT * FROM case_costs WHERE application_id = $1', [a.id])).rows[0];
  if (!c) return res.json({ visible: false });
  const s = await getSettings();
  const early = s.revealAt === 'preinvoice' && STAGE_ORDER.indexOf(a.stage) >= STAGE_ORDER.indexOf('contract');
  if (!(c.status === 'announced' || early)) return res.json({ visible: false });
  res.json({
    visible: true, announced: c.status === 'announced', total: itemTotal(c.items),
    items: c.items.map((i) => ({ title: i.title, amount: Number(i.amount), paid: !!i.customerPaidAt, receiptNo: i.receiptNo || '' }))
  });
}));

// ---------- یادآوری پیامکی سررسید چک ----------
async function sendReminders() {
  try {
    const s = await getSettings();
    if (!s.remindDays || !sms.isConfigured() || !events.baseUrl()) return 0;
    const rows = (await db.query(
      `SELECT c.id, c.amount, c.due_date::text AS due, u.phone
         FROM cheques c JOIN applications a ON a.id = c.application_id JOIN users u ON u.id = a.user_id
        WHERE c.status = 'pending' AND c.remind_sent_at IS NULL
          AND c.due_date <= (current_date + ($1 || ' days')::interval)::date AND c.due_date >= current_date LIMIT 200`, [String(s.remindDays)])).rows;
    let n = 0;
    for (const r of rows) {
      try {
        await sms.sendSms(r.phone, 'میعاد خودرو: یادآوری سررسید چک ' + Number(r.amount).toLocaleString('fa-IR') + ' تومانی شما در تاریخ ' + Jalali.format(r.due) + '. لطفاً موجودی حساب را تأمین کنید.');
        await db.query('UPDATE cheques SET remind_sent_at = now() WHERE id = $1', [r.id]);
        n++;
      } catch (err) { console.error('خطای یادآوری چک:', err && err.code ? err.code : ''); }
    }
    return n;
  } catch (err) {
    console.error('خطای یادآوری چک‌ها:', err && err.code ? err.code : '');
    return 0;
  }
}

// ---------- خرید خودرو (پرداختی‌ها) ----------
const PURCHASE_SELECT = `SELECT p.id, p.car_id, p.title, p.seller, p.model, p.total, p.planned_on::text AS planned_on, p.note, p.status,
       p.created_by, p.approved_by, COALESCE(pp.paid, 0) AS paid
  FROM car_purchases p LEFT JOIN (SELECT purchase_id, sum(amount) AS paid FROM purchase_payments GROUP BY purchase_id) pp ON pp.purchase_id = p.id`;
const purchaseDto = (r) => ({
  id: r.id, carId: r.car_id, title: r.title, seller: r.seller, model: r.model, total: Number(r.total), paid: Number(r.paid),
  remaining: Math.max(0, Number(r.total) - Number(r.paid)), plannedOn: r.planned_on, note: r.note, status: r.status
});
const isManager = (u) => u.role === 'admin' || (u.permissions || []).includes('finance_approve');

adminRouter.get('/purchases', wrap(async (req, res) => {
  const r = await db.query(`${PURCHASE_SELECT} ORDER BY (p.status = 'cancelled'), p.id DESC LIMIT 300`);
  res.json({ purchases: r.rows.map(purchaseDto) });
}));

adminRouter.post('/purchases', wrap(async (req, res) => {
  const b = req.body || {};
  const title = clean(b.title, 140);
  if (title.length < 2) return res.status(400).json({ error: 'مشخصات خودرو را بنویسید.' });
  const total = amountOf(b.total);
  if (total === null) return res.status(400).json({ error: 'مبلغ خرید را به‌صورت عدد صحیح (تومان) وارد کنید.' });
  const planned = b.plannedOn ? isoOf(b.plannedOn) : null;
  if (b.plannedOn && !planned) return res.status(400).json({ error: 'تاریخ برنامه‌ریزی‌شدهٔ پرداخت را درست وارد کنید.' });
  let carId = null;
  if (b.carId !== undefined && b.carId !== null && String(b.carId).trim() !== '') {
    carId = idOf(latin(b.carId));
    if (!carId || !(await db.query('SELECT 1 FROM cars WHERE id = $1', [carId])).rows[0]) return res.status(404).json({ error: 'خودرویی با این شناسه پیدا نشد.' });
  }
  const r = await db.query(
    'INSERT INTO car_purchases (car_id, title, seller, model, total, planned_on, note, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id',
    [carId, title, clean(b.seller, 100), b.model === 'poa' ? 'poa' : 'direct', total, planned, clean(b.note, 300), req.user.id]);
  events.notifyStaff('یک خرید خودرو منتظر تأیید مدیر مالی است: ' + title, 'finance_approve');
  res.status(201).json({ id: r.rows[0].id });
}));

adminRouter.post('/purchases/:id/approve', requirePermission('finance_approve'), wrap(async (req, res) => {
  const id = idOf(req.params.id);
  if (!id) return res.status(400).json({ error: 'خرید نامعتبر است.' });
  const cur = (await db.query('SELECT created_by, status FROM car_purchases WHERE id = $1', [id])).rows[0];
  if (!cur) return res.status(404).json({ error: 'خرید پیدا نشد.' });
  if (cur.status !== 'planned') return res.status(409).json({ error: 'این خرید منتظر تأیید نیست.' });
  if (cur.created_by === req.user.id && req.user.role !== 'admin') return res.status(403).json({ error: 'ثبت‌کننده نمی‌تواند همان خرید را تأیید کند.' });
  await db.query("UPDATE car_purchases SET status = 'approved', approved_by = $1, approved_at = now() WHERE id = $2 AND status = 'planned'", [req.user.id, id]);
  res.json({ ok: true });
}));

adminRouter.post('/purchases/:id/cancel', requirePermission('finance_approve'), wrap(async (req, res) => {
  const id = idOf(req.params.id);
  if (!id) return res.status(400).json({ error: 'خرید نامعتبر است.' });
  const paid = Number((await db.query('SELECT COALESCE(sum(amount), 0) AS n FROM purchase_payments WHERE purchase_id = $1', [id])).rows[0].n);
  if (paid > 0) return res.status(409).json({ error: 'برای این خرید پرداخت ثبت شده و قابل لغو نیست.' });
  const r = await db.query("UPDATE car_purchases SET status = 'cancelled' WHERE id = $1 AND status <> 'cancelled' RETURNING id", [id]);
  if (!r.rows[0]) return res.status(404).json({ error: 'خرید پیدا نشد یا قبلاً لغو شده است.' });
  res.json({ ok: true });
}));

adminRouter.post('/purchases/:id/payments', wrap(async (req, res) => {
  const id = idOf(req.params.id);
  if (!id) return res.status(400).json({ error: 'خرید نامعتبر است.' });
  const p = (await db.query(`${PURCHASE_SELECT} WHERE p.id = $1`, [id])).rows[0];
  if (!p) return res.status(404).json({ error: 'خرید پیدا نشد.' });
  if (p.status !== 'approved') return res.status(409).json({ error: 'پرداخت فقط برای خرید تأییدشده ثبت می‌شود.' });
  const b = req.body || {};
  const amount = amountOf(b.amount);
  if (amount === null) return res.status(400).json({ error: 'مبلغ پرداخت را درست وارد کنید.' });
  if (amount > Number(p.total) - Number(p.paid)) return res.status(409).json({ error: 'مبلغ از باقی‌ماندهٔ خرید بیشتر است.' });
  const accountId = idOf(latin(b.accountId));
  if (!accountId || !(await db.query('SELECT 1 FROM bank_accounts WHERE id = $1 AND active = TRUE', [accountId])).rows[0]) {
    return res.status(400).json({ error: 'حساب پرداخت‌کننده را انتخاب کنید.' });
  }
  const paidOn = b.paidOn ? isoOf(b.paidOn) : Jalali.todayIso();
  if (!paidOn) return res.status(400).json({ error: 'تاریخ پرداخت را درست وارد کنید.' });
  const ref = clean(latin(b.ref), 60);
  if (!ref) return res.status(400).json({ error: 'شمارهٔ پیگیری یا رسید بانکی را بنویسید.' });
  if (p.approved_by === req.user.id && req.user.role !== 'admin') return res.status(403).json({ error: 'تأییدکنندهٔ خرید نمی‌تواند خودش پرداخت را ثبت کند.' });
  await db.query('INSERT INTO purchase_payments (purchase_id, amount, account_id, paid_on, ref, note, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7)',
    [id, amount, accountId, paidOn, ref, clean(b.note, 200), req.user.id]);
  res.status(201).json({ ok: true });
}));

adminRouter.get('/purchases/:id/payments', wrap(async (req, res) => {
  const id = idOf(req.params.id);
  if (!id) return res.status(400).json({ error: 'خرید نامعتبر است.' });
  const r = await db.query(
    `SELECT pp.amount, pp.paid_on::text AS paid_on, pp.ref, pp.note, ba.title AS account_title
       FROM purchase_payments pp LEFT JOIN bank_accounts ba ON ba.id = pp.account_id WHERE pp.purchase_id = $1 ORDER BY pp.id`, [id]);
  res.json({ payments: r.rows.map((x) => ({ amount: Number(x.amount), paidOn: x.paid_on, ref: x.ref, note: x.note, account: x.account_title || '' })) });
}));


// ---------- دفتر امانی هزینه‌های پرونده ----------
const PASS_PAYEES = ['insurer', 'notary'];
const passThroughOf = (items) => (Array.isArray(items) ? items : []).filter((i) => PASS_PAYEES.includes(i.payee)).reduce((s, i) => s + Number(i.amount || 0), 0);
const TRUST_KINDS = ['insurance', 'notary', 'other'];
async function trustSums(appId) {
  const r = (await db.query(
    `SELECT COALESCE(sum(amount) FILTER (WHERE direction = 'in'), 0) AS rin, COALESCE(sum(amount) FILTER (WHERE direction = 'out'), 0) AS rout
       FROM case_trust_entries WHERE application_id = $1`, [appId])).rows[0];
  return { received: Number(r.rin), paid: Number(r.rout) };
}

adminRouter.get('/trust', wrap(async (req, res) => {
  const r = await db.query(
    `SELECT a.id, a.car_title, c.items, c.status AS cost_status,
            COALESCE(sum(t.amount) FILTER (WHERE t.direction = 'in'), 0) AS rin,
            COALESCE(sum(t.amount) FILTER (WHERE t.direction = 'out'), 0) AS rout
       FROM applications a
       LEFT JOIN case_costs c ON c.application_id = a.id
       LEFT JOIN case_trust_entries t ON t.application_id = a.id
      WHERE c.application_id IS NOT NULL OR t.id IS NOT NULL
      GROUP BY a.id, a.car_title, c.items, c.status
      ORDER BY a.id DESC LIMIT 300`);
  const rows = r.rows.map((x) => {
    const expected = passThroughOf(x.items);
    const received = Number(x.rin), paid = Number(x.rout);
    return { applicationId: x.id, carTitle: x.car_title, announced: x.cost_status === 'announced', expected, received, paid, balance: received - paid, toCollect: Math.max(0, expected - received) };
  });
  res.json({
    rows,
    heldTotal: rows.reduce((s, x) => s + Math.max(0, x.balance), 0),
    overdrawn: rows.filter((x) => x.balance < 0).length,
    toCollectTotal: rows.filter((x) => x.announced).reduce((s, x) => s + x.toCollect, 0)
  });
}));

adminRouter.get('/trust/:appId', wrap(async (req, res) => {
  const id = idOf(req.params.appId);
  if (!id) return res.status(400).json({ error: 'پرونده نامعتبر است.' });
  const c = (await db.query('SELECT items FROM case_costs WHERE application_id = $1', [id])).rows[0];
  const sums = await trustSums(id);
  const e = await db.query(
    `SELECT t.id, t.direction, t.kind, t.amount, t.occurred_on::text AS d, t.ref, t.note, t.overdraw, ba.title AS account_title
       FROM case_trust_entries t LEFT JOIN bank_accounts ba ON ba.id = t.account_id WHERE t.application_id = $1 ORDER BY t.id`, [id]);
  res.json({
    expected: passThroughOf(c && c.items), received: sums.received, paid: sums.paid, balance: sums.received - sums.paid,
    entries: e.rows.map((x) => ({ id: x.id, direction: x.direction, kind: x.kind, amount: Number(x.amount), date: x.d, ref: x.ref, note: x.note, overdraw: x.overdraw, account: x.account_title || '' }))
  });
}));

adminRouter.post('/trust', wrap(async (req, res) => {
  const b = req.body || {};
  const appId = idOf(latin(b.applicationId));
  if (!appId || !(await db.query('SELECT 1 FROM applications WHERE id = $1', [appId])).rows[0]) return res.status(400).json({ error: 'شمارهٔ پرونده را درست وارد کنید.' });
  const direction = b.direction === 'in' || b.direction === 'out' ? b.direction : null;
  if (!direction) return res.status(400).json({ error: 'نوع ثبت را انتخاب کنید (دریافت از متقاضی یا پرداخت).' });
  const kind = TRUST_KINDS.includes(b.kind) ? b.kind : 'other';
  const amount = amountOf(b.amount);
  if (amount === null) return res.status(400).json({ error: 'مبلغ را درست وارد کنید.' });
  const accountId = idOf(latin(b.accountId));
  if (!accountId || !(await db.query('SELECT 1 FROM bank_accounts WHERE id = $1 AND active = TRUE', [accountId])).rows[0]) return res.status(400).json({ error: 'حساب را انتخاب کنید.' });
  const date = b.date ? isoOf(b.date) : Jalali.todayIso();
  if (!date) return res.status(400).json({ error: 'تاریخ را درست وارد کنید.' });
  const ref = clean(latin(b.ref), 60);
  if (!ref) return res.status(400).json({ error: 'شمارهٔ پیگیری یا رسید بانکی را بنویسید.' });
  let overdraw = false;
  if (direction === 'out') {
    const sums = await trustSums(appId);
    if (amount > sums.received - sums.paid) {
      if (!(b.confirmOverdraw === true && isManager(req.user))) {
        return res.status(409).json({ error: 'مبلغ از موجودی امانیِ این پرونده بیشتر است؛ یعنی شرکت از پول خودش می‌پردازد. ابتدا دریافت از متقاضی را ثبت کنید. فقط مدیر مالی می‌تواند با تأیید صریح ادامه بدهد.' });
      }
      overdraw = true;
    }
  }
  await db.query(
    `INSERT INTO case_trust_entries (application_id, direction, kind, amount, account_id, occurred_on, ref, note, overdraw, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [appId, direction, kind, amount, accountId, date, ref, clean(b.note, 200), overdraw, req.user.id]);
  res.status(201).json({ ok: true, overdraw });
}));

// ---------- پیش‌بینی نقدینگی ----------
adminRouter.get('/forecast', wrap(async (req, res) => {
  const opening = req.query && req.query.opening ? amountOf(req.query.opening, true) : 0;
  if (opening === null) return res.status(400).json({ error: 'موجودی فعلی را به‌صورت عدد صحیح وارد کنید.' });
  const today = Jalali.todayIso();
  const curKey = Jalali.monthKey(today);
  const months = {};
  const at = (k) => (months[k] = months[k] || { key: k, actualIn: 0, actualOut: 0, planIn: 0, planOut: 0 });
  const put = (iso, field, amt, planned) => {
    let k = Jalali.monthKey(iso);
    if (planned && k < curKey) k = curKey; // سررسید گذشته در ماه جاری حساب می‌شود
    at(k)[field] += Number(amt);
  };
  (await db.query("SELECT due_date::text AS d, amount FROM cheques WHERE status IN ('pending', 'submitted')")).rows.forEach((r) => put(r.d, 'planIn', r.amount, true));
  (await db.query("SELECT cleared_on::text AS d, amount FROM cheques WHERE status = 'cleared' AND cleared_on IS NOT NULL")).rows.forEach((r) => put(r.d, 'actualIn', r.amount, false));
  (await db.query("SELECT to_char(confirmed_at AT TIME ZONE 'Asia/Tehran', 'YYYY-MM-DD') AS d, amount FROM application_payments WHERE status = 'confirmed' AND confirmed_at IS NOT NULL")).rows.forEach((r) => put(r.d, 'actualIn', r.amount, false));
  (await db.query('SELECT paid_on::text AS d, amount FROM purchase_payments')).rows.forEach((r) => put(r.d, 'actualOut', r.amount, false));
  (await db.query("SELECT spent_on::text AS d, amount FROM expenses WHERE status IN ('recorded', 'approved')")).rows.forEach((r) => put(r.d, 'actualOut', r.amount, false));
  (await db.query(`${PURCHASE_SELECT} WHERE p.status = 'approved'`)).rows.forEach((r) => {
    const rem = Number(r.total) - Number(r.paid);
    if (rem > 0) put(r.planned_on || today, 'planOut', rem, true);
  });
  // پورسانت شرکت: در روز تحویل خودرو (بستن پرونده) درآمد می‌شود. برای پرونده‌های در مراحل پایانی، در ماه جاری برنامه‌ریزی می‌شود.
  const st = await getSettings();
  const comm = { actual: 0, planned: 0 };
  (await db.query(
    `SELECT c.items, to_char(a.closed_at AT TIME ZONE 'Asia/Tehran', 'YYYY-MM-DD') AS d
       FROM applications a JOIN case_costs c ON c.application_id = a.id
      WHERE a.status = 'completed' AND a.closed_at IS NOT NULL AND c.status = 'announced'`)).rows.forEach((r) => {
    const amt = (r.items || []).filter((i) => i.kind === 'commission').reduce((x, i) => x + Number(i.amount || 0), 0);
    if (amt > 0) { put(r.d, 'actualIn', amt, false); comm.actual += amt; }
  });
  (await db.query(
    `SELECT a.id, a.payment_type, a.car_price, a.terms, c.items, c.status AS cost_status
       FROM applications a LEFT JOIN case_costs c ON c.application_id = a.id
      WHERE a.status = 'in_progress' AND a.stage IN ('payment', 'notary', 'delivery')`)).rows.forEach((r) => {
    let amt = 0;
    if (r.cost_status === 'announced') amt = (r.items || []).filter((i) => i.kind === 'commission').reduce((x, i) => x + Number(i.amount || 0), 0);
    else amt = Math.round(financedOf(r) * st.commissionPct / 100);
    if (amt > 0) { put(today, 'planIn', amt, true); comm.planned += amt; }
  });
  const keys = Object.keys(months).sort();
  let cum = opening, minCum = opening;
  const rows = keys.map((k) => {
    const m = months[k];
    const future = k >= curKey;
    const net = future ? m.planIn - m.planOut : 0;
    if (future) { cum += net; if (cum < minCum) minCum = cum; }
    return { key: k, label: Jalali.monthLabel(k), future, actualIn: m.actualIn, actualOut: m.actualOut, planIn: m.planIn, planOut: m.planOut, net, balance: future ? cum : null };
  });
  const openPurchases = (await db.query(`${PURCHASE_SELECT} WHERE p.status IN ('planned', 'approved')`)).rows.map(purchaseDto);
  res.json({
    opening, rows, peakGap: Math.max(0, -minCum), endBalance: cum, commission: comm,
    awaitingApproval: openPurchases.filter((p) => p.status === 'planned').reduce((s, p) => s + p.total, 0)
  });
}));

module.exports = { ensureSchema, adminRouter, customerRouter, sendReminders, getSettings, buildItems, financedOf, NEXT };
