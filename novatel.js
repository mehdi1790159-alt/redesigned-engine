'use strict';
// اتصال به مرکز تلفن ابری نواتل (Navaphone): دریافت رویداد تماس (هوک)، تماس با یک کلیک، فهرست تماس‌ها و ضبط مکالمه
const crypto = require('crypto');
const express = require('express');
const db = require('./db');
const { wrap } = require('./auth');
const { normalizePhone, normalizeDigits } = require('./util');

const BASE = (process.env.NOVATEL_BASE || 'https://navaphone.com').replace(/\/+$/, '');
const cfg = () => ({
  token: process.env.NOVATEL_TOKEN || process.env.NOVATEL_API_KEY || process.env.NAVATEL_TOKEN || process.env.NAVATEL_API_KEY || '',
  admin: process.env.NOVATEL_ADMIN || '989226426158',
  trunk: process.env.NOVATEL_TRUNK || '02191690904',
  salesExt: process.env.NOVATEL_SALES_EXT || '111',
  salesPhone: process.env.NOVATEL_SALES_PHONE || '111',
  hookKey: process.env.NOVATEL_HOOK_KEY || '',
  toFormat: process.env.NOVATEL_TO_FORMAT === 'intl' ? 'intl' : 'local'
});

// مقصد تماس برگشتی فقط از این فهرست و تنظیمات سرور خوانده می‌شود؛ مرورگر نمی‌تواند داخلی دلخواه بفرستد.
const CALLBACK_UNITS = Object.freeze({
  sales: { title: 'فروش و مشاوره خرید', targetLabel: 'صف فروش', target: '111', env: ['NOVATEL_CALLBACK_SALES_EXT', 'NOVATEL_SALES_EXT'] },
  documents: { title: 'واحد مدارک', targetLabel: 'داخلی ۱۱۵', target: '115', env: ['NOVATEL_DOCUMENTS_EXT'] },
  delivery: { title: 'تحویل خودرو', targetLabel: 'داخلی ۱۱۶', target: '116', env: ['NOVATEL_DELIVERY_EXT'] },
  finance: { title: 'واحد مالی', targetLabel: 'داخلی ۱۱۷', target: '117', env: ['NOVATEL_FINANCE_EXT'] },
  legal: { title: 'واحد حقوقی', targetLabel: 'داخلی ۱۱۸', target: '118', env: ['NOVATEL_LEGAL_EXT'] },
  ceo: { title: 'دفتر مدیرعامل', targetLabel: 'داخلی ۱۲۰', target: '120', env: ['NOVATEL_CEO_OFFICE_EXT'] },
  operator: { title: 'اپراتور انسانی', targetLabel: 'داخلی ۱۱۰', target: '110', env: ['NOVATEL_OPERATOR_EXT'] }
});

function resolveCallbackDepartment(value) {
  const key = String(value || 'sales').trim().toLowerCase();
  if (key === 'voicemail') return { key, voicemailOnly: true };
  const unit = CALLBACK_UNITS[key];
  if (!unit) return null;
  const configured = unit.env.map((name) => process.env[name]).find((v) => String(v || '').trim());
  const target = normalizeDigits(configured || unit.target).replace(/\D/g, '').slice(0, 20);
  if (!/^\d{2,20}$/.test(target)) return { key, invalidTarget: true };
  return { key, target, title: unit.title, targetLabel: unit.targetLabel };
}

async function ensureSchema() {
  await db.query(`
    CREATE TABLE IF NOT EXISTS phone_calls (
      id SERIAL PRIMARY KEY,
      call_key TEXT NOT NULL UNIQUE,
      direction TEXT NOT NULL DEFAULT 'inbound' CHECK (direction IN ('inbound', 'outbound')),
      customer_phone TEXT NOT NULL DEFAULT '',
      operator_ext TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'ringing' CHECK (status IN ('ringing', 'answered', 'ended', 'missed', 'unanswered')),
      started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      answered_at TIMESTAMPTZ,
      ended_at TIMESTAMPTZ,
      duration INT NOT NULL DEFAULT 0,
      record_path TEXT NOT NULL DEFAULT '',
      handled_by INT REFERENCES users(id) ON DELETE SET NULL,
      handled_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`);
  await db.query('CREATE INDEX IF NOT EXISTS phone_calls_phone_idx ON phone_calls (customer_phone, id DESC)');
  await db.query('CREATE INDEX IF NOT EXISTS phone_calls_started_idx ON phone_calls (started_at DESC)');
  await db.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS extension TEXT');
  await db.query("CREATE UNIQUE INDEX IF NOT EXISTS users_extension_uq ON users (extension) WHERE extension IS NOT NULL AND extension <> ''");
}

// ---------- ابزارها ----------
const pick = (b, ...keys) => {
  for (const k of keys) {
    const v = b[k];
    if (v !== undefined && v !== null && String(v).trim() !== '') return String(v).trim();
  }
  return '';
};

// شمارهٔ ورودی (مثلاً 98912...) را به شکل محلی (0912...) برمی‌گرداند
function localNumber(raw) {
  let d = normalizeDigits(raw || '').replace(/\D/g, '');
  if (d.startsWith('0098')) d = '0' + d.slice(4);
  else if (d.startsWith('98') && d.length >= 11) d = '0' + d.slice(2);
  else if (/^9\d{9}$/.test(d)) d = '0' + d;
  return d.slice(0, 20);
}

const digitsOnly = (v) => normalizeDigits(v || '').replace(/\D/g, '').slice(0, 10);

// فقط مسیر امن فایل ضبط‌شده (حرف، عدد، خط تیره، نقطه و اسلش) پذیرفته می‌شود
function cleanRecord(v) {
  let s = String(v || '').trim();
  const i = s.indexOf('/download/');
  if (i >= 0) s = s.slice(i + '/download/'.length);
  s = s.replace(/^\/+/, '');
  if (!s || s.length > 200 || s.includes('..') || !/^[A-Za-z0-9._\/-]+$/.test(s)) return '';
  return s;
}

function hashEq(a, b) {
  const x = crypto.createHash('sha256').update(String(a)).digest();
  const y = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(x, y);
}

// رویداد را از انتهای آدرس (ringing/answer/hangup) یا از وضعیت داخل بدنه می‌خوانیم
function eventOf(path, body) {
  const last = String(path || '').split('/').filter(Boolean).pop().toLowerCase();
  if (['ringing', 'answer', 'hangup'].includes(last)) return last;
  // آدرس‌های راهنمای نواتل: /Voip/Call (زنگ)، /Voip/Answer، /Voip/Endcall (قطع)
  if (last === 'call') return 'ringing';
  if (last === 'endcall') return 'hangup';
  const st = pick(body, 'eventType', 'callStatus', 'status', 'event').toLowerCase();
  if (st.includes('ring')) return 'ringing';
  if (st.includes('hang') || st.includes('end') || st.includes('complete')) return 'hangup';
  if (st.includes('answer')) return 'answer';
  return 'ringing';
}

const FINAL = ['ended', 'missed', 'unanswered'];

async function recordEvent(path, b) {
  const key = pick(b, 'uniqueId', 'linkedId', 'callID', 'GUID').slice(0, 80);
  if (!key) return { error: 'شناسهٔ تماس ارسال نشده است.' };
  const ev = eventOf(path, b);
  const dir = pick(b, 'direction').toLowerCase().includes('out') ? 'outbound' : 'inbound';
  const customer = localNumber(dir === 'outbound'
    ? pick(b, 'DestinationNumber', 'calledId', 'destination')
    : pick(b, 'PhoneNumber', 'callerId', 'source'));
  // در قالب راهنمای نواتل شمارهٔ داخلی جدا نیست؛ سمتِ کوتاه (۲ تا ۶ رقم) همان داخلی است
  const shortExt = (v) => { const d = normalizeDigits(v || '').replace(/\D/g, ''); return d.length >= 2 && d.length <= 6 ? d : ''; };
  const ext = digitsOnly(pick(b, 'OperatorNumber')) || shortExt(dir === 'outbound' ? pick(b, 'source') : pick(b, 'destination'));
  const duration = Math.max(0, Math.min(86400, parseInt(pick(b, 'duration', 'billableSeconds'), 10) || 0));
  const rec = cleanRecord(pick(b, 'rec_file', 'fileUrl'));
  const cs = pick(b, 'callStatus').toUpperCase().replace(/[\s_-]/g, '');
  const answeredFlag = cs === 'ANSWER' || cs === 'ANSWERED' || pick(b, 'state').toLowerCase() === 'answered'; // «NO ANSWER» پاسخ‌داده‌شده نیست

  const ex = (await db.query('SELECT * FROM phone_calls WHERE call_key = $1', [key])).rows[0];
  if (!ex) {
    let status = 'ringing';
    let answeredAt = null;
    let endedAt = null;
    if (ev === 'answer') { status = 'answered'; answeredAt = new Date(); }
    if (ev === 'hangup') {
      endedAt = new Date();
      status = answeredFlag ? 'ended' : (dir === 'inbound' ? 'missed' : 'unanswered');
      if (answeredFlag) answeredAt = endedAt;
    }
    await db.query(
      `INSERT INTO phone_calls (call_key, direction, customer_phone, operator_ext, status, answered_at, ended_at, duration, record_path)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) ON CONFLICT (call_key) DO NOTHING`,
      [key, dir, customer, ext, status, answeredAt, endedAt, duration, rec]);
    return { ok: true };
  }
  let status = ex.status;
  let answeredAt = ex.answered_at;
  let endedAt = ex.ended_at;
  if (ev === 'answer' && !FINAL.includes(ex.status)) { status = 'answered'; answeredAt = answeredAt || new Date(); }
  if (ev === 'hangup') {
    endedAt = endedAt || new Date();
    const wasAnswered = !!answeredAt || answeredFlag || ex.status === 'answered';
    status = wasAnswered ? 'ended' : (ex.direction === 'inbound' ? 'missed' : 'unanswered');
    if (wasAnswered && !answeredAt) answeredAt = endedAt;
  }
  await db.query(
    `UPDATE phone_calls SET status = $1, answered_at = $2, ended_at = $3,
            customer_phone = CASE WHEN $4 <> '' THEN $4 ELSE customer_phone END,
            operator_ext = CASE WHEN $5 <> '' THEN $5 ELSE operator_ext END,
            duration = GREATEST(duration, $6),
            record_path = CASE WHEN $7 <> '' THEN $7 ELSE record_path END,
            updated_at = now()
      WHERE id = $8`,
    [status, answeredAt, endedAt, customer, ext, duration, rec, ex.id]);
  return { ok: true };
}

// ---------- هوک عمومی (فقط با کلید ApiKey) ----------
const hookRouter = express.Router();
hookRouter.post(['/Voip/Call', '/Voip/Answer', '/Voip/Endcall', '/ringing', '/answer', '/hangup', '/hook', '/hook/ringing', '/hook/answer', '/hook/hangup'], wrap(async (req, res) => {
  const { hookKey } = cfg();
  if (!hookKey) return res.status(503).json({ error: 'هوک نواتل تنظیم نشده است.' });
  const sent = req.get('ApiKey') || '';
  if (!sent || !hashEq(sent, hookKey)) return res.status(401).json({ error: 'کلید نامعتبر است.' });
  const out = await recordEvent(req.path, req.body && typeof req.body === 'object' ? req.body : {});
  if (out.error) return res.status(400).json(out);
  res.json({ ok: true });
}));

// ---------- مسیرهای کارکنان ----------
const adminRouter = express.Router();

const callDto = (r) => ({
  id: r.id, direction: r.direction, phone: r.customer_phone, ext: r.operator_ext, status: r.status,
  startedAt: r.started_at, answeredAt: r.answered_at, endedAt: r.ended_at, duration: r.duration,
  hasRecording: !!r.record_path, handled: !!r.handled_at,
  customerName: r.customer_name || null, applicationId: r.app_id || null
});

const SELECT_CALLS = `
  SELECT c.*, u.full_name AS customer_name,
         (SELECT a.id FROM applications a WHERE a.user_id = u.id ORDER BY a.id DESC LIMIT 1) AS app_id
    FROM phone_calls c
    LEFT JOIN users u ON u.phone = c.customer_phone AND u.role = 'customer'`;

async function myExtension(userId) {
  const r = (await db.query('SELECT extension FROM users WHERE id = $1', [userId])).rows[0];
  return (r && r.extension) || '';
}

adminRouter.get('/config', wrap(async (req, res) => {
  res.json({ configured: !!cfg().token, extension: await myExtension(req.user.id) });
}));

// تماس‌های ورودی در جریان (برای نمایش روی صفحهٔ کارمند)
adminRouter.get('/live', wrap(async (req, res) => {
  const isAdmin = req.user.role === 'admin';
  const ext = await myExtension(req.user.id);
  const r = await db.query(
    `${SELECT_CALLS}
      WHERE c.direction = 'inbound' AND c.status IN ('ringing', 'answered')
        AND c.started_at > now() - interval '3 minutes'
        AND ($1 OR (c.operator_ext <> '' AND c.operator_ext = $2)
             OR NOT EXISTS (SELECT 1 FROM users s WHERE s.extension = c.operator_ext AND s.extension <> ''))
      ORDER BY c.id DESC LIMIT 5`,
    [isAdmin, ext]);
  res.json({ calls: r.rows.map(callDto) });
}));

adminRouter.get('/', wrap(async (req, res) => {
  const filter = String(req.query.filter || 'all');
  const phone = normalizePhone(req.query.phone || '');
  const ext = await myExtension(req.user.id);
  const where = [];
  const params = [];
  if (filter === 'missed') where.push("c.direction = 'inbound' AND c.status = 'missed' AND c.handled_at IS NULL");
  if (filter === 'mine' && ext) { params.push(ext); where.push('c.operator_ext = $' + params.length); }
  if (phone) { params.push(phone); where.push('c.customer_phone = $' + params.length); }
  const sql = SELECT_CALLS + (where.length ? ' WHERE ' + where.join(' AND ') : '') + ' ORDER BY c.id DESC LIMIT ' + (phone ? 10 : 100);
  const r = await db.query(sql, params);
  res.json({ calls: r.rows.map(callDto) });
}));


async function dialCall({ from, to }) {
  const c = cfg();
  if (!c.token) {
    const err = new Error('اتصال نواتل هنوز تنظیم نشده است (توکن).');
    err.code = 'NO_TOKEN';
    throw err;
  }
  const cleanTo = normalizePhone(to);
  if (!cleanTo) {
    const err = new Error('شمارهٔ مقصد نامعتبر است.');
    err.code = 'INVALID_PHONE';
    throw err;
  }

  // آماده‌سازی شماره مشتری طبق مستندات مرکز تلفن ابری نواتل
  const intlTo = '98' + cleanTo.slice(1); // 98912...
  const localTo = cleanTo;                // 0912...
  const primaryTo = c.toFormat === 'local' ? localTo : intlTo;
  const fallbackTo = c.toFormat === 'local' ? intlTo : localTo;

  // آماده‌سازی شماره اپراتور (from)
  let rawFrom = String(from || c.salesExt || '111').trim();
  let primaryFrom = rawFrom;
  let fallbackFrom = rawFrom;

  // اگر شماره اپراتور موبایل باشد (مثلاً 09192319325 یا 989192319325)
  if (/^09\d{9}$/.test(rawFrom)) {
    const intlFrom = '98' + rawFrom.slice(1);
    const localFrom = rawFrom;
    primaryFrom = c.toFormat === 'local' ? localFrom : intlFrom;
    fallbackFrom = c.toFormat === 'local' ? intlFrom : localFrom;
  } else if (/^98\d{10}$/.test(rawFrom)) {
    const intlFrom = rawFrom;
    const localFrom = '0' + rawFrom.slice(2);
    primaryFrom = c.toFormat === 'local' ? localFrom : intlFrom;
    fallbackFrom = c.toFormat === 'local' ? intlFrom : localFrom;
  }

  const primaryAdmin = String(c.admin || '989226426158').trim();
  const fallbackAdmin = primaryAdmin.startsWith('98') ? ('0' + primaryAdmin.slice(2)) : ('98' + primaryAdmin.slice(1));

  async function executeDial(fromNum, toNum, adminNum) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 12000);
    try {
      console.log(`[Novatel dial] Calling click2dial: from=${fromNum}, to=${toNum}, admin=${adminNum}`);
      const r = await fetch(BASE + '/ipbx/api/v1/click2dial/dial', {
        method: 'POST',
        headers: { Authorization: c.token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: fromNum, to: toNum, admin: adminNum }),
        signal: ctl.signal
      });
      const text = await r.text();
      console.log(`[Novatel dial] Response HTTP ${r.status}: ${text}`);
      let json = null;
      try { json = JSON.parse(text); } catch (_) {}
      return { status: r.status, ok: r.ok, text, json };
    } finally {
      clearTimeout(timer);
    }
  }

  let attempt = null;
  try {
    attempt = await executeDial(primaryFrom, primaryTo, primaryAdmin);
  } catch (err) {
    console.error('[Novatel dial] First attempt network error:', err);
    throw new Error('اتصال به مرکز تلفن نواتل برقرار نشد. لطفاً مستقیماً با ۰۲۱۹۱۶۹۰۹۰۴ تماس حاصل فرمایید.');
  }

  // تلاش با فرمت‌های جایگزین در صورت رد شدن درخواست توسط نواتل
  if (!attempt.ok && (attempt.status === 400 || attempt.status === 422 || attempt.status === 404)) {
    console.log('[Novatel dial] Retrying with alternative formats...');
    const alternatives = [
      [fallbackFrom, primaryTo, primaryAdmin],
      [primaryFrom, fallbackTo, primaryAdmin],
      [fallbackFrom, fallbackTo, primaryAdmin],
      [primaryFrom, primaryTo, fallbackAdmin],
      [fallbackFrom, primaryTo, fallbackAdmin]
    ];
    for (const [f, t, a] of alternatives) {
      if (f === primaryFrom && t === primaryTo && a === primaryAdmin) continue;
      try {
        const retry = await executeDial(f, t, a);
        if (retry.ok) {
          attempt = retry;
          break;
        }
      } catch (_) {}
    }
  }

  if (!attempt.ok) {
    const j = attempt.json;
    const msg = (j && (j.message || j.error || j.msg || j.description || j.error_message || j.detail))
      || (attempt.text && attempt.text.length < 80 ? attempt.text : ('کد خطا ' + attempt.status));
    const err = new Error(`مرکز تلفن درخواست را نپذیرفت (${msg}).`);
    err.status = attempt.status;
    throw err;
  }

  // بررسی پاسخ‌های منطقی با HTTP 200 اما وضعیت شکست
  const j = attempt.json;
  if (j && (j.status === false || j.success === false || j.result === 'error')) {
    const msg = j.message || j.error || j.msg || j.error_message || 'خطا در ثبت تماس';
    const err = new Error(`مرکز تلفن نواتل: ${msg}`);
    err.status = 400;
    throw err;
  }

  return { ok: true, data: j };
}

adminRouter.post('/dial', wrap(async (req, res) => {
  const c = cfg();
  if (!c.token) return res.status(503).json({ error: 'اتصال نواتل هنوز تنظیم نشده است (توکن).' });
  let ext = await myExtension(req.user.id);
  if (!ext) ext = c.salesPhone || c.admin;
  if (!ext) return res.status(400).json({ error: 'برای شما شمارهٔ داخلی ثبت نشده است و شماره پیش‌فرضی نیز تعریف نشده است.' });
  const phone = normalizePhone((req.body || {}).phone);
  if (!phone) return res.status(400).json({ error: 'شمارهٔ متقاضی نامعتبر است.' });
  try {
    await dialCall({ from: ext, to: phone });
    res.json({ ok: true });
  } catch (err) {
    res.status(err.status && err.status < 500 ? err.status : 502).json({ error: err.message || 'خطا در برقراری تماس.' });
  }
}));

adminRouter.post('/:id/handled', wrap(async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'تماس نامعتبر است.' });
  const r = await db.query('UPDATE phone_calls SET handled_by = $1, handled_at = now() WHERE id = $2 RETURNING id', [req.user.id, id]);
  if (!r.rows[0]) return res.status(404).json({ error: 'تماس پیدا نشد.' });
  res.json({ ok: true });
}));

// پخش ضبط مکالمه؛ توکن فقط در سرور می‌ماند
adminRouter.get('/:id/recording', wrap(async (req, res) => {
  const have = req.user.permissions || [];
  if (!have.includes('applications_view') && !have.includes('followup')) return res.status(403).json({ error: 'برای شنیدن مکالمه دسترسی ندارید.' });
  const id = Number(req.params.id);
  const row = Number.isInteger(id) && id > 0 ? (await db.query('SELECT record_path FROM phone_calls WHERE id = $1', [id])).rows[0] : null;
  if (!row || !row.record_path) return res.status(404).json({ error: 'ضبطی برای این تماس نیست.' });
  const c = cfg();
  if (!c.token) return res.status(503).json({ error: 'اتصال نواتل هنوز تنظیم نشده است.' });
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 20000);
  try {
    const r = await fetch(BASE + '/ipbx/api/v1/download/' + row.record_path, { headers: { Authorization: c.token }, signal: ctl.signal });
    if (!r.ok) return res.status(502).json({ error: 'فایل ضبط‌شده دریافت نشد (کد ' + r.status + ').' });
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length > 25 * 1024 * 1024) return res.status(502).json({ error: 'فایل ضبط‌شده بسیار بزرگ است.' });
    res.setHeader('Content-Type', /\.wav$/i.test(row.record_path) ? 'audio/wav' : 'audio/mpeg');
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(buf);
  } catch (e) {
    res.status(502).json({ error: 'اتصال به مرکز تلفن برقرار نشد.' });
  } finally {
    clearTimeout(timer);
  }
}));

// ---------- محدودیت درخواست تماس بر اساس IP و شماره (در حافظه) ----------
const callbackIpHits = new Map();
const callbackPhoneHits = new Map();

function callbackRateLimiter(req, res, next) {
  const now = Date.now();
  const ip = req.ip || 'unknown';
  let ipRec = callbackIpHits.get(ip);
  if (!ipRec || ipRec.resetAt < now) {
    ipRec = { count: 0, resetAt: now + 10 * 60 * 1000 };
    callbackIpHits.set(ip, ipRec);
  }
  ipRec.count += 1;
  if (ipRec.count > 5) {
    return res.status(429).json({ error: 'تعداد درخواست‌های تماس شما بیش از حد مجاز است. لطفاً ۱۰ دقیقه دیگر دوباره تلاش کنید.' });
  }

  const phone = normalizePhone((req.body || {}).phone);
  if (phone) {
    let pRec = callbackPhoneHits.get(phone);
    if (!pRec || pRec.resetAt < now) {
      pRec = { count: 0, resetAt: now + 10 * 60 * 1000 };
      callbackPhoneHits.set(phone, pRec);
    }
    pRec.count += 1;
    if (pRec.count > 3) {
      return res.status(429).json({ error: 'برای این شماره قبلاً درخواست ثبت شده است. کارشناسان ما به‌زودی با شما تماس می‌گیرند.' });
    }
  }
  next();
}

setInterval(() => {
  const now = Date.now();
  for (const [k, v] of callbackIpHits) if (v.resetAt < now) callbackIpHits.delete(k);
  for (const [k, v] of callbackPhoneHits) if (v.resetAt < now) callbackPhoneHits.delete(k);
}, 5 * 60 * 1000).unref();

const publicRouter = express.Router();

publicRouter.post('/callback', callbackRateLimiter, wrap(async (req, res) => {
  const selected = resolveCallbackDepartment((req.body || {}).department);
  if (!selected) {
    return res.status(400).json({ error: 'واحد انتخاب‌شده معتبر نیست. لطفاً یکی از واحدهای صفحه را انتخاب کنید.' });
  }
  if (selected.voicemailOnly) {
    return res.status(400).json({ error: 'صندوق پیام تماس برگشتی ندارد؛ با ۰۲۱۹۱۶۹۰۹۰۴ تماس بگیرید و کلید ۷ را وارد کنید.' });
  }
  if (selected.invalidTarget) {
    return res.status(503).json({ error: 'داخلی این واحد در تنظیمات سرور معتبر نیست. لطفاً از تماس مستقیم استفاده کنید.' });
  }

  const c = cfg();
  if (!c.token) {
    return res.status(503).json({
      error: 'سرویس تماس اینترنتی هنوز فعال نشده است. لطفاً مستقیماً با شماره ۰۲۱۹۱۶۹۰۹۰۴ تماس حاصل فرمایید.'
    });
  }
  const phone = normalizePhone((req.body || {}).phone);
  if (!phone) {
    return res.status(400).json({ error: 'شماره موبایل نامعتبر است. لطفاً شماره ۱۱ رقمی (مانند 09121234567) وارد کنید.' });
  }

  try {
    await dialCall({ from: selected.target, to: phone });

    // ثبت در تاریخچه تماس‌های سیستم
    const callKey = 'cb_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
    await db.query(
      "INSERT INTO phone_calls (call_key, direction, customer_phone, operator_ext, status) VALUES ($1, 'outbound', $2, $3, 'ringing') ON CONFLICT (call_key) DO NOTHING",
      [callKey, phone, selected.target]
    ).catch(() => {});

    res.json({
      ok: true,
      department: selected.title,
      target: selected.target,
      message: `درخواست تماس ثبت شد. تا لحظاتی دیگر تلفن شما زنگ خورده و به ${selected.title} (${selected.targetLabel}) متصل می‌شوید.`
    });
  } catch (err) {
    console.error('Callback error:', err);
    res.status(502).json({
      error: err.message || 'برقراری تماس با مرکز تلفن انجام نشد. لطفاً مستقیماً با ۰۲۱۹۱۶۹۰۹۰۴ تماس حاصل فرمایید.'
    });
  }
}));

module.exports = { hashEq, cfg, ensureSchema, hookRouter, adminRouter, publicRouter, recordEvent, localNumber, cleanRecord, dialCall, resolveCallbackDepartment };

