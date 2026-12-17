'use strict';
// چت‌بات پاسخگو: پاسخ‌ها از «دانش» ثبت‌شده توسط مدیر انتخاب می‌شود (بدون هوش مصنوعی خارجی)
const express = require('express');
const db = require('./db');
const { wrap } = require('./auth');

const clean = (v, max) => String(v === undefined || v === null ? '' : v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim().slice(0, max);

async function ensureSchema() {
  await db.query(`
    CREATE TABLE IF NOT EXISTS chat_kb (
      id SERIAL PRIMARY KEY,
      question TEXT NOT NULL,
      keywords TEXT NOT NULL DEFAULT '',
      answer TEXT NOT NULL,
      active BOOLEAN NOT NULL DEFAULT TRUE,
      sort INT NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`);
  await db.query(`
    CREATE TABLE IF NOT EXISTS chat_unanswered (
      id SERIAL PRIMARY KEY,
      text TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`);
  const n = Number((await db.query('SELECT count(*) AS n FROM chat_kb')).rows[0].n);
  if (n === 0) {
    const seed = [
      ['پیش از کارشناسی خودرو پولی گرفته می‌شود؟', 'پیش پول پرداخت وجه کارشناس کارشناسی دریافت مبلغ', 'خیر. هیچ مبلغی تحت هیچ عنوان تا تحویل خودرو دریافت نمی‌شود و پرداخت وجه بعد از بررسی خودرو توسط کارشناس معتمد شما و تأیید سلامت خودرو انجام می‌شود.'],
      ['شرایط اقساط و مدت بازپرداخت چیست؟', 'اقساط قسط بازپرداخت ماه مدت بهره سود', 'امکان خرید تمامی خودروهای موجود با بازپرداخت ۶ تا ۳۶ ماه به انتخاب متقاضی و با نرخ بهرهٔ مصوب بانک مرکزی وجود دارد. با ماشین‌حساب صفحهٔ هر خودرو می‌توانید قسط را حساب کنید.'],
      ['خودروی مدنظرم در نمایشگاه نیست، چه کنم؟', 'ناموجود موجود نیست نداره سفارش درخواست خودرو', 'نام، تیپ و مدل خودرو را در کادر «درخواست خودروی ناموجود» صفحهٔ اول بنویسید. همکاران ما در کمتر از ۲۴ ساعت قیمت و شرایط پرداخت را ارسال می‌کنند و ظرف ۷۲ ساعت خودرو را موجود می‌کنیم.'],
      ['مراحل خرید چیست؟', 'مراحل خرید روند چطور مراحل', 'مراحل خرید را در صفحهٔ «مراحل خرید» ببینید: انتخاب خودرو، ماشین‌حساب، دریافت کاتالوگ، ثبت درخواست و تکمیل فرم‌ها، بارگذاری مدارک، پیش‌فاکتور و قرارداد، مراجعه و کارشناسی، پرداخت، دفترخانه و پلاک و تحویل.'],
      ['چطور با شما تماس بگیرم؟', 'تماس شماره تلفن واتساپ آدرس نشانی', 'تلفن: ۰۲۱۹۱۶۹۰۹۰۴ — واتساپ: ۰۹۱۹۲۳۱۹۳۲۵. همچنین در بخش «تماس با ما» اطلاعات کامل هست.'],
      ['بیمه بدنه هدیه دارید؟', 'بیمه بدنه هدیه آذر جایزه', 'بیمهٔ بدنهٔ یک‌سال هدیهٔ میعاد خودرو به ۵۰ خریدار عزیزی است که در آذرماه خریدشان تکمیل شود.']
    ];
    for (let i = 0; i < seed.length; i++) {
      await db.query('INSERT INTO chat_kb (question, keywords, answer, sort) VALUES ($1, $2, $3, $4)', [seed[i][0], seed[i][1], seed[i][2], i]);
    }
  }
}

// ---------- جستجوی پاسخ ----------
const STOP = new Set(['و', 'از', 'به', 'در', 'که', 'را', 'با', 'این', 'آن', 'من', 'شما', 'است', 'هست', 'می', 'برای', 'یا', 'تا', 'هم', 'چه', 'چی', 'چطور', 'چگونه', 'آیا', 'ها', 'های', 'یه', 'یک', 'ی']);

function normalize(s) {
  return String(s || '')
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/ي/g, 'ی').replace(/ك/g, 'ک').replace(/ۀ/g, 'ه').replace(/[‌‍ـ]/g, ' ')
    .replace(/[ً-ٟ]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ').trim();
}
const tokens = (s) => normalize(s).split(' ').filter((t) => t.length > 1 && !STOP.has(t));

// امتیاز هر ورودی: کلیدواژه‌های ثبت‌شده وزن بیشتری از کلمات سؤال دارند
function score(msgTokens, msgNorm, e) {
  let sc = 0;
  const kw = new Set(tokens(e.keywords));
  const q = new Set(tokens(e.question));
  msgTokens.forEach((t) => {
    if (kw.has(t)) sc += 3;
    else if (q.has(t)) sc += 2;
    else {
      // پیشوند مشترک برای حالت‌های جمع و صرف (مثلاً «خودروها» و «خودرو»)
      const hit = (arr) => { for (const k of arr) { if (t.length >= 4 && k.length >= 4 && (t.startsWith(k) || k.startsWith(t))) return true; } return false; };
      if (hit(kw)) sc += 1.5;
      else if (hit(q)) sc += 1;
    }
  });
  const phrase = normalize(e.question);
  if (phrase && msgNorm.includes(phrase)) sc += 6;
  return sc;
}

function pick(message, entries) {
  const norm = normalize(message);
  const toks = tokens(message);
  if (!toks.length) return null;
  let best = null;
  entries.forEach((e) => {
    const s = score(toks, norm, e);
    if (!best || s > best.s) best = { s, e };
  });
  return best && best.s >= 3 ? best.e : null;
}

// ---------- مسیر عمومی ----------
const publicRouter = express.Router();
const hits = new Map();
function limited(ip) {
  const now = Date.now();
  const arr = (hits.get(ip) || []).filter((t) => now - t < 60000);
  arr.push(now);
  hits.set(ip, arr);
  if (hits.size > 5000) hits.clear();
  return arr.length > 20;
}

publicRouter.get('/chat/suggestions', wrap(async (req, res) => {
  const r = await db.query('SELECT id, question FROM chat_kb WHERE active = TRUE ORDER BY sort, id LIMIT 5');
  res.json({ suggestions: r.rows });
}));

publicRouter.post('/chat', wrap(async (req, res) => {
  if (limited(req.ip || '')) return res.status(429).json({ error: 'کمی صبر کنید و دوباره بپرسید.' });
  const message = clean((req.body || {}).message, 300);
  if (message.length < 2) return res.status(400).json({ error: 'سؤال خود را بنویسید.' });
  const id = Number((req.body || {}).suggestionId);
  const entries = (await db.query('SELECT id, question, keywords, answer FROM chat_kb WHERE active = TRUE')).rows;
  let found = Number.isInteger(id) ? entries.filter((e) => e.id === id)[0] : null;
  if (!found) found = pick(message, entries);
  if (found) return res.json({ answer: found.answer, found: true });
  const cnt = Number((await db.query("SELECT count(*) AS n FROM chat_unanswered WHERE created_at > now() - interval '1 day'")).rows[0].n);
  if (cnt < 300) await db.query('INSERT INTO chat_unanswered (text) VALUES ($1)', [message]);
  res.json({
    found: false,
    answer: 'پاسخ این سؤال را در اختیار ندارم. سؤال شما برای کارشناسان ثبت شد. برای پاسخ سریع‌تر با ۰۲۱۹۱۶۹۰۹۰۴ تماس بگیرید یا در واتساپ ۰۹۱۹۲۳۱۹۳۲۵ پیام بدهید.'
  });
}));

// ---------- مسیر مدیر (فقط مدیر) ----------
const adminRouter = express.Router();
adminRouter.use((req, res, next) => {
  if (!req.user || req.user.role !== 'admin') return res.status(403).json({ error: 'فقط مدیر به این بخش دسترسی دارد.' });
  next();
});

function readEntry(b) {
  const question = clean(b.question, 200);
  const keywords = clean(b.keywords, 400);
  const answer = clean(b.answer, 1500);
  if (question.length < 3) return { error: 'سؤال را بنویسید.' };
  if (answer.length < 3) return { error: 'پاسخ را بنویسید.' };
  return { value: { question, keywords, answer, active: b.active !== false } };
}

adminRouter.get('/kb', wrap(async (req, res) => {
  const r = await db.query('SELECT id, question, keywords, answer, active FROM chat_kb ORDER BY sort, id');
  res.json({ entries: r.rows });
}));

adminRouter.post('/kb', wrap(async (req, res) => {
  const v = readEntry(req.body || {});
  if (v.error) return res.status(400).json({ error: v.error });
  const n = Number((await db.query('SELECT count(*) AS n FROM chat_kb')).rows[0].n);
  if (n >= 300) return res.status(409).json({ error: 'حداکثر ۳۰۰ پرسش ثبت می‌شود.' });
  const r = await db.query('INSERT INTO chat_kb (question, keywords, answer, active, sort) VALUES ($1, $2, $3, $4, $5) RETURNING id', [v.value.question, v.value.keywords, v.value.answer, v.value.active, n]);
  res.status(201).json({ id: r.rows[0].id });
}));

adminRouter.put('/kb/:id', wrap(async (req, res) => {
  const id = Number(req.params.id);
  const v = readEntry(req.body || {});
  if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'شناسه نامعتبر است.' });
  if (v.error) return res.status(400).json({ error: v.error });
  const r = await db.query('UPDATE chat_kb SET question = $1, keywords = $2, answer = $3, active = $4, updated_at = now() WHERE id = $5 RETURNING id', [v.value.question, v.value.keywords, v.value.answer, v.value.active, id]);
  if (!r.rows[0]) return res.status(404).json({ error: 'پیدا نشد.' });
  res.json({ ok: true });
}));

adminRouter.delete('/kb/:id', wrap(async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'شناسه نامعتبر است.' });
  await db.query('DELETE FROM chat_kb WHERE id = $1', [id]);
  res.json({ ok: true });
}));

adminRouter.get('/unanswered', wrap(async (req, res) => {
  const r = await db.query('SELECT id, text, created_at FROM chat_unanswered ORDER BY id DESC LIMIT 100');
  res.json({ items: r.rows });
}));

adminRouter.delete('/unanswered/:id', wrap(async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'شناسه نامعتبر است.' });
  await db.query('DELETE FROM chat_unanswered WHERE id = $1', [id]);
  res.json({ ok: true });
}));

module.exports = { ensureSchema, publicRouter, adminRouter, normalize, tokens, pick };
