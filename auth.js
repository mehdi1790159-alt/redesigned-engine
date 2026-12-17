'use strict';
const crypto = require('node:crypto');
const express = require('express');
const config = require('./config');
const db = require('./db');
const sms = require('./sms');
const { normalizePhone, normalizeDigits } = require('./util');

const OTP_TTL_MS = 2 * 60 * 1000;
const OTP_MAX_ATTEMPTS = 5;
const OTP_MAX_PER_HOUR = 30;
const OTP_MAX_PER_DAY = 100;
// سقف کل کدهای ارسالی در ۲۴ ساعت برای همه کاربران (حفاظت از اعتبار پنل پیامک)
const OTP_GLOBAL_PER_DAY = Number(process.env.OTP_DAILY_LIMIT) || 3000;
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const hmac = (s) => crypto.createHmac('sha256', config.sessionSecret).update(String(s)).digest('hex');
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// ---------- محدودیت تعداد درخواست بر اساس IP (در حافظه) ----------
const limiterMaps = [];
function ipLimiter(max, windowMs) {
  const ipHits = new Map();
  limiterMaps.push(ipHits);
  return (req, res, next) => {
    const now = Date.now();
    const key = req.ip || 'unknown';
    let rec = ipHits.get(key);
    if (!rec || rec.resetAt < now) {
      rec = { count: 0, resetAt: now + windowMs };
      ipHits.set(key, rec);
    }
    rec.count += 1;
    if (rec.count > max) {
      return res.status(429).json({ error: 'تعداد درخواست‌ها زیاد است. کمی بعد دوباره تلاش کنید.' });
    }
    next();
  };
}
setInterval(() => {
  const now = Date.now();
  for (const m of limiterMaps) for (const [k, v] of m) if (v.resetAt < now) m.delete(k);
}, 10 * 60 * 1000).unref();

// ---------- کوکی و نشست ----------
function parseCookies(header) {
  const out = {};
  String(header || '').split(';').forEach((part) => {
    const i = part.indexOf('=');
    if (i <= 0) return;
    const k = part.slice(0, i).trim();
    try {
      out[k] = decodeURIComponent(part.slice(i + 1).trim());
    } catch (e) {
      /* کوکی خراب نادیده گرفته می‌شود */
    }
  });
  return out;
}

function cookieHeader(value, maxAgeSec) {
  const parts = ['sid=' + value, 'Path=/', 'HttpOnly', 'SameSite=Lax', 'Max-Age=' + maxAgeSec];
  if (config.isProd) parts.push('Secure');
  return parts.join('; ');
}

async function loadSession(req, res, next) {
  try {
    req.user = null;
    const sid = parseCookies(req.headers.cookie).sid;
    if (sid && /^[a-f0-9]{64}$/.test(sid)) {
      const r = await db.query(
        `SELECT u.id, u.phone, u.full_name, u.role, u.active, (u.password_hash IS NOT NULL) AS has_password, s.portal
           FROM sessions s JOIN users u ON u.id = s.user_id
          WHERE s.token_hash = $1 AND s.expires_at > now()`,
        [hmac(sid)]
      );
      if (r.rows[0] && r.rows[0].active) req.user = r.rows[0];
    }
    next();
  } catch (err) {
    next(err);
  }
}

// فقط کاربر واردشده از بخش کارکنان با یکی از نقش‌های داده‌شده
function requireStaffRole(roles) {
  return (req, res, next) => {
    if (!req.user || req.user.portal !== 'staff') {
      return res.status(401).json({ error: 'ابتدا وارد بخش کارکنان شوید.' });
    }
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({ error: 'دسترسی مجاز نیست.' });
    }
    next();
  };
}

// ---------- مسیرها ----------
const router = express.Router();
router.use(ipLimiter(30, 10 * 60 * 1000));

function validPortal(p) {
  return p === 'customer' || p === 'staff' ? p : null;
}

// هر IP در ساعت فقط چند بار می‌تواند کد بخواهد (جلوگیری از ارسال انبوه به شماره‌های مختلف)
router.post('/request-code', ipLimiter(60, 60 * 60 * 1000), wrap(async (req, res) => {
  const phone = normalizePhone(req.body && req.body.phone);
  const portal = validPortal(req.body && req.body.portal);
  if (!phone || !portal) {
    return res.status(400).json({ error: 'شماره موبایل نامعتبر است.' });
  }

  // بخش کارکنان: ثبت‌نام آزاد وجود ندارد. پاسخ برای همه یکسان است تا وجود حساب فاش نشود.
  if (portal === 'staff') {
    const u = (await db.query('SELECT role, active FROM users WHERE phone = $1', [phone])).rows[0];
    if (!u || !u.active || !['staff', 'admin'].includes(u.role)) {
      return res.json({ ok: true });
    }
  } else {
    const u = (await db.query('SELECT active FROM users WHERE phone = $1', [phone])).rows[0];
    if (u && !u.active) return res.json({ ok: true });
  }

  const recent = (await db.query(
    `SELECT
       count(*) FILTER (WHERE created_at > now() - interval '30 seconds') AS last_minute,
       count(*) FILTER (WHERE created_at > now() - interval '1 hour') AS last_hour,
       count(*) AS last_day
     FROM otp_codes WHERE phone = $1 AND created_at > now() - interval '1 day'`,
    [phone]
  )).rows[0];
  if (Number(recent.last_minute) > 0) {
    return res.status(429).json({ error: 'کمی صبر کنید و بعد از ۳۰ ثانیه دوباره کد بخواهید.' });
  }
  if (Number(recent.last_hour) >= OTP_MAX_PER_HOUR) {
    return res.status(429).json({ error: 'تعداد درخواست کد بیش از حد مجاز است. بعداً تلاش کنید.' });
  }

  if (Number(recent.last_day) >= OTP_MAX_PER_DAY) {
    return res.status(429).json({ error: 'سقف درخواست کد برای امروز پر شده است. فردا دوباره تلاش کنید یا تماس بگیرید.' });
  }
  const total = (await db.query("SELECT count(*) AS n FROM otp_codes WHERE created_at > now() - interval '1 day'")).rows[0];
  if (Number(total.n) >= OTP_GLOBAL_PER_DAY) {
    console.error('سقف روزانه کد تأیید پر شد.');
    return res.status(429).json({ error: 'ارسال کد موقتاً محدود شده است. بعداً تلاش کنید یا با ما تماس بگیرید.' });
  }

  const smsReady = sms.isConfigured();
  if (!smsReady && !(config.devLogOtp && !config.isProd)) {
    return res.status(503).json({ error: 'سرویس پیامک هنوز راه‌اندازی نشده است.' });
  }

  const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  const ins = await db.query(
    `INSERT INTO otp_codes (phone, code_hash, expires_at)
     VALUES ($1, $2, now() + ($3 || ' milliseconds')::interval) RETURNING id`,
    [phone, hmac(phone + ':' + code), String(OTP_TTL_MS)]
  );
  const otpId = ins.rows[0].id;

  if (!smsReady) {
    // فقط توسعه روی کامپیوتر شخصی: ارسال واقعی انجام نمی‌شود
    console.log('[DEV] کد تأیید برای ' + phone + ': ' + code);
    return res.json({ ok: true, dev: true, message: 'حالت توسعه: کد در لاگ سرور چاپ شد و پیامکی ارسال نشد.' });
  }

  try {
    await sms.sendSms(phone, 'میعاد خودرو: کد تأیید شما ' + code + ' است. این کد را به کسی ندهید.', 'otp');
  } catch (err) {
    await db.query('UPDATE otp_codes SET used = TRUE WHERE id = $1', [otpId]);
    console.error('خطای ارسال پیامک:', err.code, err.detail ? String(err.detail).slice(0, 200) : '');
    return res.status(502).json({ error: 'ارسال پیامک تأیید نشد. بعداً دوباره تلاش کنید یا با پشتیبانی تماس بگیرید.' });
  }
  res.json({ ok: true });
}));

router.post('/verify', wrap(async (req, res) => {
  const phone = normalizePhone(req.body && req.body.phone);
  const portal = validPortal(req.body && req.body.portal);
  const code = normalizeDigits(req.body && req.body.code).trim();
  const bad = () => res.status(400).json({ error: 'کد نادرست یا منقضی شده است.' });
  if (!phone || !portal || !/^\d{6}$/.test(code)) return bad();

  const row = (await db.query(
    `SELECT id, code_hash, attempts FROM otp_codes
      WHERE phone = $1 AND used = FALSE AND expires_at > now()
      ORDER BY id DESC LIMIT 1`,
    [phone]
  )).rows[0];
  if (!row || row.attempts >= OTP_MAX_ATTEMPTS) return bad();

  const given = Buffer.from(hmac(phone + ':' + code));
  const stored = Buffer.from(row.code_hash);
  if (given.length !== stored.length || !crypto.timingSafeEqual(given, stored)) {
    await db.query('UPDATE otp_codes SET attempts = attempts + 1 WHERE id = $1', [row.id]);
    return bad();
  }
  // مصرف یک‌بار و اتمی
  const used = await db.query('UPDATE otp_codes SET used = TRUE WHERE id = $1 AND used = FALSE RETURNING id', [row.id]);
  if (!used.rows[0]) return bad();

  let user = (await db.query('SELECT id, role, active FROM users WHERE phone = $1', [phone])).rows[0];
  if (portal === 'staff') {
    if (!user || !user.active || !['staff', 'admin'].includes(user.role)) {
      return res.status(403).json({ error: 'دسترسی مجاز نیست.' });
    }
  } else if (!user) {
    user = (await db.query(
      `INSERT INTO users (phone, role) VALUES ($1, 'customer')
       ON CONFLICT (phone) DO UPDATE SET phone = EXCLUDED.phone
       RETURNING id, role, active`,
      [phone]
    )).rows[0];
  } else if (!user.active) {
    return res.status(403).json({ error: 'دسترسی مجاز نیست.' });
  }

  await createSession(res, user.id, portal);
  res.json({ ok: true, role: user.role, portal });
}));

async function createSession(res, userId, portal) {
  const token = crypto.randomBytes(32).toString('hex');
  await db.query(
    `INSERT INTO sessions (user_id, token_hash, portal, expires_at)
     VALUES ($1, $2, $3, now() + ($4 || ' milliseconds')::interval)`,
    [userId, hmac(token), portal, String(SESSION_TTL_MS)]
  );
  res.setHeader('Set-Cookie', cookieHeader(token, Math.floor(SESSION_TTL_MS / 1000)));
}

// ---------- ورود با رمز عبور ----------
const scrypt = (pw, salt) => new Promise((resolve, reject) => {
  crypto.scrypt(pw, salt, 32, (err, key) => (err ? reject(err) : resolve(key)));
});
const PW_MAX_FAILS = 5;
const PW_LOCK_MINUTES = 10;

async function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(pw, salt);
  return 'scrypt$' + salt.toString('hex') + '$' + key.toString('hex');
}

async function checkPassword(pw, stored) {
  const parts = String(stored || '').split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const salt = Buffer.from(parts[1], 'hex');
  const want = Buffer.from(parts[2], 'hex');
  const got = await scrypt(pw, salt);
  return want.length === got.length && crypto.timingSafeEqual(want, got);
}

function validPassword(pw) {
  return typeof pw === 'string' && pw.length >= 8 && pw.length <= 72;
}

router.post('/login-password', ipLimiter(60, 60 * 60 * 1000), wrap(async (req, res) => {
  const phone = normalizePhone(req.body && req.body.phone);
  const portal = validPortal(req.body && req.body.portal);
  const pw = req.body && req.body.password;
  const bad = () => res.status(400).json({ error: 'شماره یا رمز عبور نادرست است. می‌توانید با کد پیامکی وارد شوید.' });
  if (!phone || !portal || typeof pw !== 'string' || pw.length > 200) return bad();

  const u = (await db.query(
    'SELECT id, role, active, password_hash, pw_failed, pw_locked_until FROM users WHERE phone = $1',
    [phone]
  )).rows[0];
  if (u && u.pw_locked_until && new Date(u.pw_locked_until) > new Date()) {
    return res.status(429).json({ error: 'چند بار رمز اشتباه وارد شد. ' + PW_LOCK_MINUTES + ' دقیقه بعد دوباره تلاش کنید یا با کد پیامکی وارد شوید.' });
  }
  // برای شماره‌های بدون حساب هم یک محاسبه انجام می‌شود تا زمان پاسخ چیزی فاش نکند
  const ok = await checkPassword(pw, u && u.password_hash ? u.password_hash : 'scrypt$00$00');
  if (!u || !u.password_hash || !ok) {
    if (u && u.password_hash) {
      const failed = u.pw_failed + 1;
      if (failed >= PW_MAX_FAILS) {
        await db.query(
          "UPDATE users SET pw_failed = 0, pw_locked_until = now() + ($2 || ' minutes')::interval WHERE id = $1",
          [u.id, String(PW_LOCK_MINUTES)]
        );
      } else {
        await db.query('UPDATE users SET pw_failed = $2 WHERE id = $1', [u.id, failed]);
      }
    }
    return bad();
  }
  if (!u.active || (portal === 'staff' && !['staff', 'admin'].includes(u.role))) {
    return res.status(403).json({ error: 'دسترسی مجاز نیست.' });
  }
  await db.query('UPDATE users SET pw_failed = 0, pw_locked_until = NULL WHERE id = $1', [u.id]);
  await createSession(res, u.id, portal);
  res.json({ ok: true, role: u.role, portal });
}));

// تعیین یا تغییر رمز عبور (فقط پس از ورود با کد پیامکی یا رمز)
router.post('/set-password', wrap(async (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'ابتدا وارد شوید.' });
  const pw = req.body && req.body.password;
  if (!validPassword(pw)) {
    return res.status(400).json({ error: 'رمز عبور باید بین ۸ تا ۷۲ نویسه باشد.' });
  }
  await db.query('UPDATE users SET password_hash = $2, pw_failed = 0, pw_locked_until = NULL WHERE id = $1',
    [req.user.id, await hashPassword(pw)]);
  res.json({ ok: true });
}));

router.post('/logout', wrap(async (req, res) => {
  const sid = parseCookies(req.headers.cookie).sid;
  if (sid && /^[a-f0-9]{64}$/.test(sid)) {
    await db.query('DELETE FROM sessions WHERE token_hash = $1', [hmac(sid)]);
  }
  res.setHeader('Set-Cookie', cookieHeader('', 0));
  res.json({ ok: true });
}));

module.exports = { router, loadSession, requireStaffRole, wrap };
