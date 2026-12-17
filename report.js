'use strict';
// گزارش مدیریتی: شمارنده‌های فروش، تماس، پیام، پرونده و موارد بی‌پاسخ در یک بازهٔ زمانی
const express = require('express');
const db = require('./db');
const Jalali = require('./jalali');
const { wrap } = require('./auth');

const STAGES = ['forms', 'documents', 'contract', 'appointment', 'inspection', 'payment', 'notary', 'delivery', 'closed'];
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const DAY = "(created_at AT TIME ZONE 'Asia/Tehran')::date BETWEEN $1::date AND $2::date";

async function ensureSchema() {
  await db.query('CREATE TABLE IF NOT EXISTS sms_log (id SERIAL PRIMARY KEY, phone TEXT NOT NULL DEFAULT \'\', kind TEXT NOT NULL DEFAULT \'service\', ok BOOLEAN NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now())');
  await db.query('CREATE INDEX IF NOT EXISTS sms_log_created_idx ON sms_log (created_at)');
  await db.query(`CREATE TABLE IF NOT EXISTS report_manual (
    day DATE NOT NULL, key TEXT NOT NULL, value INT NOT NULL CHECK (value >= 0 AND value <= 100000),
    updated_by INT REFERENCES users(id) ON DELETE SET NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT now(), PRIMARY KEY (day, key))`);
  await db.query(`CREATE TABLE IF NOT EXISTS wa_clicks (
    id SERIAL PRIMARY KEY, src TEXT NOT NULL, car_id INT, created_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
  await db.query('CREATE INDEX IF NOT EXISTS wa_clicks_created_idx ON wa_clicks (created_at)');
}

// ثبت کلیک روی دکمهٔ واتساپ (عمومی، بدون اطلاعات شخصی)؛ سقف ۳۰ ثبت در دقیقه برای هر IP
const SRC = ['home', 'car', 'contact', 'footer', 'other'];
const hits = new Map();
const publicRouter = express.Router();
publicRouter.post('/wa-click', wrap(async (req, res) => {
  const ip = req.ip || '';
  const now = Date.now();
  const h = (hits.get(ip) || []).filter(t => now - t < 60000);
  if (h.length >= 30) return res.json({ ok: true });
  h.push(now);
  hits.set(ip, h);
  if (hits.size > 5000) hits.clear();
  const b = req.body || {};
  const src = SRC.includes(b.src) ? b.src : 'other';
  const car = Number.isInteger(b.carId) && b.carId > 0 && b.carId < 2147483647 ? b.carId : null;
  await db.query('INSERT INTO wa_clicks (src, car_id) VALUES ($1, $2)', [src, car]);
  res.json({ ok: true });
}));

const n = async (sql, params) => Number((await db.query(sql, params)).rows[0].n);

const router = express.Router();
// عملکرد نیروها فقط برای مدیر کل
const adminOnly = (req, res, next) => (req.user && req.user.role === 'admin' ? next() : res.status(403).json({ error: 'فقط مدیر کل به عملکرد نیروها دسترسی دارد.' }));

async function build(from, to) {
  const q = { from, to };
  const p = [q.from, q.to];
  const live = "status NOT IN ('rejected', 'halted', 'completed')";

  const stageRows = (await db.query(`SELECT stage, count(*) AS n FROM applications WHERE ${live} GROUP BY stage`)).rows;
  const byStage = STAGES.map((s) => ({ stage: s, count: Number((stageRows.find((r) => r.stage === s) || {}).n || 0) }));

  const out = {
    from: q.from, to: q.to,
    sales: {
      catalogSent: await n(`SELECT count(*) AS n FROM catalog_requests WHERE sms_status = 'sent' AND ${DAY}`, p),
      registered: await n(`SELECT count(*) AS n FROM applications WHERE ${DAY}`, p),
      carRequests: await n(`SELECT count(*) AS n FROM car_requests WHERE ${DAY}`, p),
      completed: await n(`SELECT count(*) AS n FROM applications WHERE status = 'completed' AND (updated_at AT TIME ZONE 'Asia/Tehran')::date BETWEEN $1::date AND $2::date`, p),
      withdrawn: await n(`SELECT count(*) AS n FROM applications WHERE status = 'halted' AND (updated_at AT TIME ZONE 'Asia/Tehran')::date BETWEEN $1::date AND $2::date`, p),
      rejected: await n(`SELECT count(*) AS n FROM applications WHERE status = 'rejected' AND (updated_at AT TIME ZONE 'Asia/Tehran')::date BETWEEN $1::date AND $2::date`, p)
    },
    cases: { inProgress: 0, byStage },
    calls: {
      inbound: await n(`SELECT count(*) AS n FROM phone_calls WHERE direction = 'inbound' AND (started_at AT TIME ZONE 'Asia/Tehran')::date BETWEEN $1::date AND $2::date`, p),
      answered: await n(`SELECT count(*) AS n FROM phone_calls WHERE direction = 'inbound' AND status IN ('answered', 'ended') AND (started_at AT TIME ZONE 'Asia/Tehran')::date BETWEEN $1::date AND $2::date`, p),
      missed: await n(`SELECT count(*) AS n FROM phone_calls WHERE direction = 'inbound' AND status IN ('missed', 'unanswered') AND (started_at AT TIME ZONE 'Asia/Tehran')::date BETWEEN $1::date AND $2::date`, p)
    },
    messages: {
      smsSent: await n(`SELECT count(*) AS n FROM sms_log WHERE ok AND kind <> 'otp' AND ${DAY}`, p),
      smsOtp: await n(`SELECT count(*) AS n FROM sms_log WHERE ok AND kind = 'otp' AND ${DAY}`, p),
      smsFailed: await n(`SELECT count(*) AS n FROM sms_log WHERE NOT ok AND ${DAY}`, p),
      whatsappClicks: await n(`SELECT count(*) AS n FROM wa_clicks WHERE ${DAY}`, p),
      whatsappSent: await n("SELECT COALESCE(sum(value), 0) AS n FROM report_manual WHERE key = 'whatsapp_sent' AND day BETWEEN $1::date AND $2::date", p)
    },
    followup: {
      missedCalls: await n("SELECT count(*) AS n FROM phone_calls WHERE direction = 'inbound' AND status IN ('missed', 'unanswered') AND handled_at IS NULL", []),
      newCarRequests: await n("SELECT count(*) AS n FROM car_requests WHERE status = 'new'", []),
      catalogFailed: await n("SELECT count(*) AS n FROM catalog_requests WHERE sms_status IN ('failed', 'pending')", []),
      casesAwaitingReview: await n("SELECT count(*) AS n FROM applications WHERE status IN ('pending_review', 'resubmitted')", [])
    },
    complaints: {
      registered: await n(`SELECT count(*) AS n FROM complaints WHERE ${DAY}`, p),
      open: await n("SELECT count(*) AS n FROM complaints WHERE status = 'open'", []),
      inReview: await n("SELECT count(*) AS n FROM complaints WHERE status = 'in_review'", []),
      resolved: await n(`SELECT count(*) AS n FROM complaints WHERE status = 'resolved' AND ${DAY}`, p)
    }
  };
  out.cases.inProgress = byStage.filter((x) => x.stage !== 'closed').reduce((s, x) => s + x.count, 0);
  return out;
}

const validRange = (from, to) => ISO.test(String(from || '')) && ISO.test(String(to || '')) && from <= to;

router.get('/', wrap(async (req, res) => {
  const q = req.query || {};
  if (!validRange(q.from, q.to)) return res.status(400).json({ error: 'بازهٔ تاریخ نامعتبر است.' });
  res.json(await build(q.from, q.to));
}));

// ثبت دستی تعداد پیام‌های واتساپ (چون واتساپ به سایت وصل نیست)
router.put('/manual', wrap(async (req, res) => {
  const b = req.body || {};
  if (!ISO.test(String(b.day || ''))) return res.status(400).json({ error: 'تاریخ نامعتبر است.' });
  const value = Number(b.value);
  if (!Number.isInteger(value) || value < 0 || value > 100000) return res.status(400).json({ error: 'تعداد باید عدد صحیح بین ۰ تا ۱۰۰٬۰۰۰ باشد.' });
  await db.query(
    `INSERT INTO report_manual (day, key, value, updated_by) VALUES ($1, 'whatsapp_sent', $2, $3)
     ON CONFLICT (day, key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`,
    [b.day, value, req.user.id]);
  res.json({ ok: true });
}));

router.get('/manual', wrap(async (req, res) => {
  const day = String((req.query || {}).day || '');
  if (!ISO.test(day)) return res.status(400).json({ error: 'تاریخ نامعتبر است.' });
  const r = await db.query("SELECT value FROM report_manual WHERE day = $1 AND key = 'whatsapp_sent'", [day]);
  res.json({ value: r.rows[0] ? r.rows[0].value : null });
}));

// ---------- بازه‌های هفته/ماه/فصل شمسی ----------
const addDays = (iso, d) => { const t = new Date(iso + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() + d); return t.toISOString().slice(0, 10); };
const KIND_FA = { weekly: 'هفتگی', monthly: 'ماهانه', seasonal: 'فصلی', custom: 'دلخواه' };
const SEASONS = ['بهار', 'تابستان', 'پاییز', 'زمستان'];

// آخرین بازهٔ کامل‌شده (یا بازهٔ جاری اگر current=true) نسبت به امروز
function periodBounds(kind, today, current) {
  if (kind === 'weekly') {
    const dow = (new Date(today + 'T00:00:00Z').getUTCDay() + 1) % 7; // شنبه = ۰
    const start = addDays(today, -dow - (current ? 0 : 7));
    return { from: start, to: addDays(start, 6) };
  }
  const j = Jalali.isoToJalali(today);
  if (kind === 'monthly') {
    let jy = j.jy, jm = j.jm;
    if (!current) { jm -= 1; if (jm < 1) { jm = 12; jy -= 1; } }
    return { from: Jalali.jalaliToIso({ jy, jm, jd: 1 }), to: Jalali.jalaliToIso({ jy, jm, jd: Jalali.monthLength(jy, jm) }) };
  }
  if (kind === 'seasonal') {
    let jy = j.jy, q = Math.floor((j.jm - 1) / 3);
    if (!current) { q -= 1; if (q < 0) { q = 3; jy -= 1; } }
    const m1 = q * 3 + 1, m3 = q * 3 + 3;
    return { from: Jalali.jalaliToIso({ jy, jm: m1, jd: 1 }), to: Jalali.jalaliToIso({ jy, jm: m3, jd: Jalali.monthLength(jy, m3) }) };
  }
  return null;
}

function titleOf(kind, from, to) {
  const j = Jalali.isoToJalali(from);
  let t = 'گزارش ' + KIND_FA[kind];
  if (kind === 'monthly') t += ' ' + Jalali.monthLabel(Jalali.monthKey(from));
  else if (kind === 'seasonal') t += ' ' + SEASONS[Math.floor((j.jm - 1) / 3)] + ' ' + Jalali.format(from).slice(0, 4);
  return t + ' (' + Jalali.format(from) + ' تا ' + Jalali.format(to) + ')';
}

async function ensureArchiveSchema() {
  await db.query(`CREATE TABLE IF NOT EXISTS report_archive (
    id SERIAL PRIMARY KEY, kind TEXT NOT NULL CHECK (kind IN ('weekly', 'monthly', 'seasonal', 'custom')),
    from_day DATE NOT NULL, to_day DATE NOT NULL, title TEXT NOT NULL, data JSONB NOT NULL,
    auto BOOLEAN NOT NULL DEFAULT FALSE, created_by INT REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
  await db.query('CREATE UNIQUE INDEX IF NOT EXISTS report_archive_period_idx ON report_archive (kind, from_day, to_day) WHERE kind <> \'custom\'');
  await db.query(`CREATE TABLE IF NOT EXISTS staff_reviews (
    id SERIAL PRIMARY KEY, user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('weekly', 'monthly', 'seasonal')), from_day DATE NOT NULL, to_day DATE NOT NULL,
    role_name TEXT NOT NULL DEFAULT '', auto JSONB NOT NULL DEFAULT '{}'::jsonb, scores JSONB NOT NULL DEFAULT '{}'::jsonb,
    note TEXT NOT NULL DEFAULT '', created_by INT REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (user_id, kind, from_day))`);
}

async function archivePeriod(kind, from, to, userId, auto) {
  const data = await build(from, to);
  const r = await db.query(
    `INSERT INTO report_archive (kind, from_day, to_day, title, data, auto, created_by) VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7)
     ON CONFLICT (kind, from_day, to_day) WHERE kind <> 'custom' DO NOTHING RETURNING id`,
    [kind, from, to, titleOf(kind, from, to), JSON.stringify(data), !!auto, userId || null]);
  return r.rows[0] ? r.rows[0].id : null;
}

// هر روز: هفتهٔ/ماه/فصل کامل‌شده را اگر در بایگانی نیست خودکار ذخیره کن
async function autoArchive() {
  try {
    const today = Jalali.todayIso();
    for (const kind of ['weekly', 'monthly', 'seasonal']) {
      const b = periodBounds(kind, today, false);
      await archivePeriod(kind, b.from, b.to, null, true);
    }
  } catch (e) { console.error('بایگانی خودکار گزارش ناموفق بود:', e && e.message ? e.message : e); }
}

router.get('/periods', wrap(async (req, res) => {
  const today = Jalali.todayIso();
  const out = {};
  for (const kind of ['weekly', 'monthly', 'seasonal']) {
    out[kind] = { current: periodBounds(kind, today, true), previous: periodBounds(kind, today, false) };
  }
  res.json(out);
}));

router.get('/archive', wrap(async (req, res) => {
  const kind = String((req.query || {}).kind || '');
  const r = await db.query(
    `SELECT id, kind, from_day::text AS from_day, to_day::text AS to_day, title, auto, created_at FROM report_archive
      WHERE ($1 = '' OR kind = $1) ORDER BY to_day DESC, id DESC LIMIT 200`, [['weekly', 'monthly', 'seasonal', 'custom'].includes(kind) ? kind : '']);
  res.json({ items: r.rows.map((x) => ({ id: x.id, kind: x.kind, from: x.from_day, to: x.to_day, title: x.title, auto: x.auto, createdAt: x.created_at })) });
}));

router.get('/archive/:id', wrap(async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'شناسه نامعتبر است.' });
  const r = (await db.query('SELECT id, kind, title, data, created_at FROM report_archive WHERE id = $1', [id])).rows[0];
  if (!r) return res.status(404).json({ error: 'گزارش پیدا نشد.' });
  res.json({ id: r.id, kind: r.kind, title: r.title, createdAt: r.created_at, data: r.data });
}));

router.post('/archive', wrap(async (req, res) => {
  const b = req.body || {};
  const kind = ['weekly', 'monthly', 'seasonal', 'custom'].includes(b.kind) ? b.kind : 'custom';
  if (!validRange(b.from, b.to)) return res.status(400).json({ error: 'بازهٔ تاریخ نامعتبر است.' });
  const id = await archivePeriod(kind, b.from, b.to, req.user.id, false);
  if (!id) return res.status(409).json({ error: 'گزارش این بازه قبلاً در بایگانی ذخیره شده است.' });
  res.status(201).json({ id });
}));

// ---------- فرم عملکرد هر نیرو ----------
const SCALE = 'امتیاز ۱ (ضعیف) تا ۵ (عالی)';
const FORMS = {
  'فروش و پرونده': ['تعداد پرونده‌های کامل و آمادهٔ بررسی', 'ثبت دقیق تماس‌ها و تعهدات', 'سرعت ارسال کاتالوگ و فرم‌ها به متقاضی', 'پیگیری تکمیل فرم‌ها'],
  'پیگیری و هماهنگی مشتری': ['کاهش تأخیر ناشی از نقص مدارک', 'حضور متقاضی و کارشناس در وقت هماهنگ‌شده', 'جایگزینی پروندهٔ لغوشده', 'ارسال به‌موقع پیش‌فاکتور و قرارداد'],
  'اسناد و قرارداد': ['پرونده‌های بدون نقص سند و قرارداد', 'تطبیق نسخهٔ امضاشده با پرونده', 'ثبت ورود و خروج اسناد اصلی', 'آماده‌سازی به‌موقع اسناد دفترخانه'],
  'مالی و چک': ['صفر بودن تحویل بدون تأیید وجه', 'دقت ثبت چک و سررسیدها', 'رفع به‌موقع مغایرت‌ها', 'گزارش مالی و فهرست چک برای مدیرعامل'],
  'عملیات و میدانی': ['درصد معاملات انجام‌شده در روز برنامه‌ریزی‌شده', 'ثبت زمان گذر هر مرحله', 'گزارش فوری تأخیرها', 'بستن پرونده با مدارک کامل و صورت‌جلسه']
};
const GENERIC = ['کیفیت انجام وظایف', 'سرعت و به‌موقع بودن', 'دقت در ثبت اطلاعات', 'همکاری و پاسخگویی'];
const criteriaFor = (roleName) => FORMS[roleName] || GENERIC;

// آمار خودکار هر نفر از ثبت‌های سامانه
async function autoMetrics(userId, from, to) {
  const p = [userId, from, to];
  const D = (col) => `(${col} AT TIME ZONE 'Asia/Tehran')::date BETWEEN $2::date AND $3::date`;
  return {
    actions: await n(`SELECT count(*) AS n FROM application_events WHERE actor_user_id = $1 AND actor_kind = 'staff' AND ${D('created_at')}`, p),
    casesTouched: await n(`SELECT count(DISTINCT application_id) AS n FROM application_events WHERE actor_user_id = $1 AND actor_kind = 'staff' AND ${D('created_at')}`, p),
    callsHandled: await n(`SELECT count(*) AS n FROM phone_calls WHERE handled_by = $1 AND ${D('handled_at')}`, p),
    paymentsRecorded: await n(`SELECT count(*) AS n FROM application_payments WHERE created_by = $1 AND ${D('created_at')}`, p),
    chequeActions: await n(`SELECT count(*) AS n FROM cheque_events WHERE user_id = $1 AND ${D('created_at')}`, p)
  };
}

router.get('/staff', adminOnly, wrap(async (req, res) => {
  const r = await db.query(
    `SELECT u.id, u.phone, COALESCE(NULLIF(u.full_name, ''), u.phone) AS name, COALESCE(ro.name, '') AS role_name
       FROM users u LEFT JOIN roles ro ON ro.id = u.role_id WHERE u.role = 'staff' ORDER BY u.id`);
  res.json({ staff: r.rows.map((x) => ({ id: x.id, name: x.name, phone: x.phone, roleName: x.role_name, criteria: criteriaFor(x.role_name) })) });
}));

router.get('/reviews', adminOnly, wrap(async (req, res) => {
  const q = req.query || {};
  const kind = ['weekly', 'monthly', 'seasonal'].includes(q.kind) ? q.kind : null;
  const userId = Number(q.userId);
  if (!kind || !Number.isInteger(userId) || userId < 1 || !validRange(q.from, q.to)) return res.status(400).json({ error: 'اطلاعات نامعتبر است.' });
  const u = (await db.query("SELECT u.id, COALESCE(ro.name, '') AS role_name FROM users u LEFT JOIN roles ro ON ro.id = u.role_id WHERE u.id = $1 AND u.role = 'staff'", [userId])).rows[0];
  if (!u) return res.status(404).json({ error: 'کارمند پیدا نشد.' });
  const saved = (await db.query('SELECT id, scores, note, auto, updated_at FROM staff_reviews WHERE user_id = $1 AND kind = $2 AND from_day = $3', [userId, kind, q.from])).rows[0];
  res.json({
    criteria: criteriaFor(u.role_name), scale: SCALE, roleName: u.role_name,
    auto: await autoMetrics(userId, q.from, q.to),
    saved: saved ? { id: saved.id, scores: saved.scores, note: saved.note, updatedAt: saved.updated_at } : null
  });
}));

router.put('/reviews', adminOnly, wrap(async (req, res) => {
  const b = req.body || {};
  const kind = ['weekly', 'monthly', 'seasonal'].includes(b.kind) ? b.kind : null;
  const userId = Number(b.userId);
  if (!kind || !Number.isInteger(userId) || userId < 1 || !validRange(b.from, b.to)) return res.status(400).json({ error: 'اطلاعات نامعتبر است.' });
  const u = (await db.query("SELECT u.id, COALESCE(ro.name, '') AS role_name FROM users u LEFT JOIN roles ro ON ro.id = u.role_id WHERE u.id = $1 AND u.role = 'staff'", [userId])).rows[0];
  if (!u) return res.status(404).json({ error: 'کارمند پیدا نشد.' });
  const crit = criteriaFor(u.role_name);
  const scores = {};
  const given = b.scores && typeof b.scores === 'object' ? b.scores : {};
  for (const c of crit) {
    if (given[c] === undefined || given[c] === null || given[c] === '') continue;
    const v = Number(given[c]);
    if (!Number.isInteger(v) || v < 1 || v > 5) return res.status(400).json({ error: 'امتیازها باید عدد ۱ تا ۵ باشند.' });
    scores[c] = v;
  }
  const note = String(b.note || '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim().slice(0, 1000);
  const auto = await autoMetrics(userId, b.from, b.to);
  await db.query(
    `INSERT INTO staff_reviews (user_id, kind, from_day, to_day, role_name, auto, scores, note, created_by) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8, $9)
     ON CONFLICT (user_id, kind, from_day) DO UPDATE SET scores = EXCLUDED.scores, note = EXCLUDED.note, auto = EXCLUDED.auto, role_name = EXCLUDED.role_name, updated_at = now()`,
    [userId, kind, b.from, b.to, u.role_name, JSON.stringify(auto), JSON.stringify(scores), note, req.user.id]);
  res.json({ ok: true });
}));

router.get('/reviews/history', adminOnly, wrap(async (req, res) => {
  const userId = Number((req.query || {}).userId);
  if (!Number.isInteger(userId) || userId < 1) return res.status(400).json({ error: 'کارمند نامعتبر است.' });
  const r = await db.query(
    `SELECT id, kind, from_day::text AS from_day, to_day::text AS to_day, role_name, auto, scores, note FROM staff_reviews WHERE user_id = $1 ORDER BY from_day DESC LIMIT 60`, [userId]);
  res.json({ items: r.rows.map((x) => {
    const vals = Object.values(x.scores || {});
    return { id: x.id, kind: x.kind, from: x.from_day, to: x.to_day, roleName: x.role_name, auto: x.auto, scores: x.scores, note: x.note, average: vals.length ? Math.round(vals.reduce((a, b) => a + b, 0) / vals.length * 10) / 10 : null };
  }) });
}));

module.exports = { ensureSchema: async () => { await ensureSchema(); await ensureArchiveSchema(); }, router, publicRouter, build, autoArchive, periodBounds };
