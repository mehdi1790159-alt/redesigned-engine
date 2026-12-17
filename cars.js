'use strict';
const express = require('express');
const db = require('./db');
const { normalizeDigits } = require('./util');

const COLUMNS = `id, title, car_condition, price, model_year, mileage_km, description,
                 image_url, active, display_order, stock_code, sale_model, trim_name, ivr_code,
                 poa_expires_at::text AS poa_expires_at, offer_valid_until::text AS offer_valid_until`;

// خودرو فقط وقتی به متقاضی نشان داده می‌شود که فعال باشد و وکالت یا اعتبار پیشنهادش تمام نشده باشد
const VISIBLE = `active = TRUE AND (poa_expires_at IS NULL OR poa_expires_at >= current_date)
                 AND (offer_valid_until IS NULL OR offer_valid_until >= current_date)`;

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// جدول در شروع برنامه (در صورت نبودن) ساخته می‌شود
async function ensureSchema() {
  await db.query(`
    CREATE TABLE IF NOT EXISTS cars (
      id SERIAL PRIMARY KEY,
      title TEXT NOT NULL,
      car_condition TEXT NOT NULL CHECK (car_condition IN ('new', 'used')),
      price BIGINT NOT NULL CHECK (price > 0),
      model_year INT,
      mileage_km INT,
      description TEXT NOT NULL DEFAULT '',
      image_url TEXT NOT NULL DEFAULT '',
      active BOOLEAN NOT NULL DEFAULT TRUE,
      display_order INT NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);
  for (const col of [
    "stock_code TEXT NOT NULL DEFAULT ''", "sale_model TEXT NOT NULL DEFAULT 'direct'",
    'poa_expires_at DATE', 'offer_valid_until DATE', "trim_name TEXT NOT NULL DEFAULT ''",
    "ivr_code TEXT NOT NULL DEFAULT ''"
  ]) await db.query('ALTER TABLE cars ADD COLUMN IF NOT EXISTS ' + col);
  await db.query("CREATE UNIQUE INDEX IF NOT EXISTS cars_ivr_code_uq ON cars (ivr_code) WHERE ivr_code <> ''");
  // خودروهای قدیمی که هنوز کد تلفنی ندارند
  const old = (await db.query("SELECT id FROM cars WHERE ivr_code = '' ORDER BY id")).rows;
  for (const r of old) await assignIvrCode(r.id);
  await db.query(`
    CREATE TABLE IF NOT EXISTS car_price_history (
      id SERIAL PRIMARY KEY,
      car_id INT NOT NULL REFERENCES cars(id) ON DELETE CASCADE,
      old_price BIGINT,
      new_price BIGINT NOT NULL,
      changed_by INT REFERENCES users(id) ON DELETE SET NULL,
      changed_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`);
  await db.query(`
    CREATE TABLE IF NOT EXISTS car_images (
      id SERIAL PRIMARY KEY,
      car_id INT NOT NULL REFERENCES cars(id) ON DELETE CASCADE,
      mime TEXT NOT NULL,
      data BYTEA NOT NULL,
      sort INT NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`);
  await db.query('CREATE INDEX IF NOT EXISTS car_images_idx ON car_images (car_id, sort, id)');
  await db.query('CREATE INDEX IF NOT EXISTS car_price_history_idx ON car_price_history (car_id, id DESC)');
}

// کد دو رقمی تلفنی (۱۰ تا ۹۹)؛ کوچک‌ترین کد آزاد خودکار داده می‌شود
async function assignIvrCode(carId) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const used = new Set((await db.query("SELECT ivr_code FROM cars WHERE ivr_code <> ''")).rows.map((x) => x.ivr_code));
    let code = '';
    for (let n = 10; n <= 99; n++) if (!used.has(String(n))) { code = String(n); break; }
    if (!code) return '';
    try {
      const r = await db.query("UPDATE cars SET ivr_code = $1 WHERE id = $2 AND ivr_code = '' RETURNING ivr_code", [code, carId]);
      return r.rows[0] ? r.rows[0].ivr_code : '';
    } catch (e) {
      if (e && e.code === '23505') continue; // همزمان کس دیگری همین کد را گرفت
      throw e;
    }
  }
  return '';
}

const today = () => new Date().toISOString().slice(0, 10);

function toDto(r) {
  return {
    id: r.id,
    title: r.title,
    condition: r.car_condition,
    price: Number(r.price),
    modelYear: r.model_year,
    mileageKm: r.mileage_km,
    description: r.description,
    imageUrl: r.image_url,
    active: r.active,
    displayOrder: r.display_order,
    stockCode: r.stock_code,
    ivrCode: r.ivr_code,
    trim: r.trim_name,
    saleModel: r.sale_model,
    poaExpiresAt: r.poa_expires_at,
    offerValidUntil: r.offer_valid_until,
    hidden: !!(r.active && ((r.poa_expires_at && r.poa_expires_at < today()) || (r.offer_valid_until && r.offer_valid_until < today())))
  };
}

// تصاویر گالری هر خودرو؛ اولین تصویر عکس اصلی است
async function withImages(rows) {
  const dtos = rows.map(toDto);
  if (!dtos.length) return dtos;
  const im = (await db.query('SELECT id, car_id FROM car_images WHERE car_id = ANY($1::int[]) ORDER BY sort, id', [dtos.map((d) => d.id)])).rows;
  dtos.forEach((d) => {
    d.images = im.filter((x) => x.car_id === d.id).map((x) => '/api/car-images/' + x.id);
    if (d.images.length) d.imageUrl = d.images[0];
  });
  return dtos;
}

// عدد صحیح غیرمنفی؛ جداکننده هزارگان و ارقام فارسی پذیرفته می‌شود. نامعتبر = NaN
function parseWhole(value) {
  const s = normalizeDigits(value).replace(/[\s,٬،]/g, '');
  if (!/^\d{1,15}$/.test(s)) return NaN;
  return Number(s);
}

function isBlank(v) {
  return v === undefined || v === null || String(v).trim() === '';
}

function validateCar(body) {
  const b = body || {};
  const errors = [];

  const title = String(isBlank(b.title) ? '' : b.title).trim();
  if (!title) errors.push('نام خودرو را وارد کنید.');
  if (title.length > 120) errors.push('نام خودرو حداکثر ۱۲۰ نویسه باشد.');

  const condition = b.condition;
  if (condition !== 'new' && condition !== 'used') errors.push('نوع خودرو (صفر یا کارکرده) را انتخاب کنید.');

  const price = parseWhole(b.price);
  if (Number.isNaN(price) || price < 1 || price > 100000000000000) {
    errors.push('قیمت باید عددی صحیح و بیشتر از صفر (به تومان) باشد.');
  }

  let modelYear = null;
  if (!isBlank(b.modelYear)) {
    modelYear = parseWhole(b.modelYear);
    if (Number.isNaN(modelYear) || modelYear < 1300 || modelYear > 2100) {
      errors.push('سال ساخت باید عددی بین ۱۳۰۰ تا ۲۱۰۰ باشد.');
    }
  }

  let mileage = null;
  if (condition === 'used' && !isBlank(b.mileageKm)) {
    mileage = parseWhole(b.mileageKm);
    if (Number.isNaN(mileage) || mileage > 2000000) {
      errors.push('کارکرد باید عددی بین ۰ تا ۲٬۰۰۰٬۰۰۰ کیلومتر باشد.');
    }
  }

  const description = String(isBlank(b.description) ? '' : b.description).trim();
  if (description.length > 1000) errors.push('توضیح حداکثر ۱۰۰۰ نویسه باشد.');

  let imageUrl = '';
  if (!isBlank(b.imageUrl)) {
    imageUrl = String(b.imageUrl).trim();
    let ok = false;
    try {
      ok = imageUrl.length <= 500 && new URL(imageUrl).protocol === 'https:';
    } catch (e) {
      ok = false;
    }
    if (!ok) errors.push('نشانی تصویر باید یک لینک https معتبر (حداکثر ۵۰۰ نویسه) باشد.');
  }

  let order = 0;
  if (!isBlank(b.displayOrder)) {
    const s = normalizeDigits(b.displayOrder).replace(/[\s,٬،]/g, '');
    if (/^-?\d{1,7}$/.test(s)) order = Number(s);
    else errors.push('ترتیب نمایش باید عدد صحیح باشد.');
  }

  const active = typeof b.active === 'boolean' ? b.active : true;

  const stockCode = String(isBlank(b.stockCode) ? '' : b.stockCode).replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
  if (stockCode.length > 40) errors.push('کد موجودی حداکثر ۴۰ نویسه باشد.');
  const trim = String(isBlank(b.trim) ? '' : b.trim).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (trim.length > 60) errors.push('تیپ حداکثر ۶۰ نویسه باشد.');
  const saleModel = isBlank(b.saleModel) ? 'direct' : b.saleModel;
  if (saleModel !== 'direct' && saleModel !== 'poa') errors.push('مدل فروش نامعتبر است.');
  const dateOrNull = (v, label) => {
    if (isBlank(v)) return null;
    const s = String(v).trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(new Date(s + 'T00:00:00Z').getTime())) { errors.push(label + ' نامعتبر است.'); return null; }
    return s;
  };
  const poaExpiresAt = saleModel === 'poa' ? dateOrNull(b.poaExpiresAt, 'تاریخ پایان وکالت') : null;
  const offerValidUntil = dateOrNull(b.offerValidUntil, 'تاریخ اعتبار پیشنهاد');

  if (errors.length) return { error: errors };
  return { value: { title, condition, price, modelYear, mileage, description, imageUrl, order, active, stockCode, saleModel, poaExpiresAt, offerValidUntil, trim } };
}

// شناسه خودرو در لینک پیامک با حروف a تا j نوشته می‌شود (a=۰ تا j=۹)، چون برخی مسیرهای پیامک
// ارقام را فارسی می‌کنند و لینک می‌شکند. ارقام لاتین، فارسی و عربی هم پذیرفته می‌شوند.
const CODE_DIGITS = 'abcdefghij';

function encodeId(id) {
  return String(id).split('').map((d) => CODE_DIGITS[Number(d)]).join('');
}

function decodeId(raw) {
  let s = normalizeDigits(raw).trim().toLowerCase();
  if (/^[a-j]{1,9}$/.test(s)) s = s.split('').map((ch) => CODE_DIGITS.indexOf(ch)).join('');
  if (!/^\d{1,9}$/.test(s)) return null;
  const n = Number(s);
  return n >= 1 && n < 2147483647 ? n : null;
}

function parseId(req) {
  return decodeId(req.params.id);
}

// ---------- مسیر عمومی: فقط خودروهای فعال ----------
const publicRouter = express.Router();

publicRouter.get('/cars', wrap(async (req, res) => {
  const params = [];
  let sql = `SELECT ${COLUMNS} FROM cars WHERE ${VISIBLE}`;
  const cond = req.query.condition;
  if (cond === 'new' || cond === 'used') {
    params.push(cond);
    sql += ' AND car_condition = $1';
  }
  sql += ' ORDER BY display_order, id';
  const r = await db.query(sql, params);
  res.json({ cars: await withImages(r.rows) });
}));

publicRouter.get('/cars/:id', wrap(async (req, res) => {
  const id = parseId(req);
  if (!id) return res.status(404).json({ error: 'خودرو پیدا نشد.' });
  const r = await db.query(`SELECT ${COLUMNS} FROM cars WHERE id = $1 AND ${VISIBLE}`, [id]);
  if (!r.rows[0]) return res.status(404).json({ error: 'خودرو پیدا نشد.' });
  res.json({ car: (await withImages([r.rows[0]]))[0] });
}));

publicRouter.get('/car-images/:id', wrap(async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) return res.status(404).end();
  const r = (await db.query('SELECT mime, data FROM car_images WHERE id = $1', [id])).rows[0];
  if (!r) return res.status(404).end();
  res.set({ 'Content-Type': r.mime, 'Cache-Control': 'public, max-age=86400', 'X-Content-Type-Options': 'nosniff' });
  res.send(r.data);
}));

// ---------- مسیر مدیر ----------
const adminRouter = express.Router();

adminRouter.get('/', wrap(async (req, res) => {
  const r = await db.query(`SELECT ${COLUMNS} FROM cars ORDER BY display_order, id`);
  res.json({ cars: await withImages(r.rows) });
}));

adminRouter.post('/', wrap(async (req, res) => {
  const v = validateCar(req.body);
  if (v.error) return res.status(400).json({ error: v.error.join(' ') });
  const c = v.value;
  const r = await db.query(
    `INSERT INTO cars (title, car_condition, price, model_year, mileage_km, description, image_url, active, display_order,
                       stock_code, sale_model, poa_expires_at, offer_valid_until, trim_name)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
     RETURNING ${COLUMNS}`,
    [c.title, c.condition, c.price, c.modelYear, c.mileage, c.description, c.imageUrl, c.active, c.order,
      c.stockCode, c.saleModel, c.poaExpiresAt, c.offerValidUntil, c.trim]
  );
  await db.query('INSERT INTO car_price_history (car_id, old_price, new_price, changed_by) VALUES ($1, NULL, $2, $3)', [r.rows[0].id, c.price, req.user && req.user.id]);
  r.rows[0].ivr_code = await assignIvrCode(r.rows[0].id);
  res.status(201).json({ car: (await withImages([r.rows[0]]))[0] });
}));

adminRouter.put('/:id', wrap(async (req, res) => {
  const id = parseId(req);
  if (!id) return res.status(400).json({ error: 'شناسه نامعتبر است.' });
  const v = validateCar(req.body);
  if (v.error) return res.status(400).json({ error: v.error.join(' ') });
  const c = v.value;
  const old = (await db.query('SELECT price FROM cars WHERE id = $1', [id])).rows[0];
  const r = await db.query(
    `UPDATE cars
        SET title = $1, car_condition = $2, price = $3, model_year = $4, mileage_km = $5,
            description = $6, image_url = $7, active = $8, display_order = $9, updated_at = now(),
            stock_code = $11, sale_model = $12, poa_expires_at = $13, offer_valid_until = $14, trim_name = $15
      WHERE id = $10
      RETURNING ${COLUMNS}`,
    [c.title, c.condition, c.price, c.modelYear, c.mileage, c.description, c.imageUrl, c.active, c.order, id,
      c.stockCode, c.saleModel, c.poaExpiresAt, c.offerValidUntil, c.trim]
  );
  if (!r.rows[0]) return res.status(404).json({ error: 'خودرو پیدا نشد.' });
  if (old && Number(old.price) !== c.price) {
    await db.query('INSERT INTO car_price_history (car_id, old_price, new_price, changed_by) VALUES ($1, $2, $3, $4)', [id, old.price, c.price, req.user && req.user.id]);
  }
  res.json({ car: (await withImages([r.rows[0]]))[0] });
}));

adminRouter.get('/:id/history', wrap(async (req, res) => {
  const id = parseId(req);
  if (!id) return res.status(400).json({ error: 'شناسه نامعتبر است.' });
  const r = await db.query('SELECT old_price, new_price, changed_at FROM car_price_history WHERE car_id = $1 ORDER BY id DESC LIMIT 50', [id]);
  res.json({ history: r.rows.map((x) => ({ oldPrice: x.old_price === null ? null : Number(x.old_price), newPrice: Number(x.new_price), changedAt: x.changed_at })) });
}));

const IMG_URL = /^data:(image\/jpeg|image\/png|image\/webp);base64,([A-Za-z0-9+/=]+)$/;
const MAX_IMG = 500 * 1024;
const MAX_IMAGES = 8;

adminRouter.post('/:id/images', wrap(async (req, res) => {
  const id = parseId(req);
  if (!id) return res.status(400).json({ error: 'شناسه نامعتبر است.' });
  const m = IMG_URL.exec(String((req.body || {}).dataUrl || ''));
  if (!m) return res.status(400).json({ error: 'فقط تصویر JPEG، PNG یا WebP پذیرفته می‌شود.' });
  const buf = Buffer.from(m[2], 'base64');
  if (!buf.length || buf.length > MAX_IMG) return res.status(400).json({ error: 'حجم هر تصویر باید کمتر از ۵۰۰ کیلوبایت باشد.' });
  const car = (await db.query('SELECT id FROM cars WHERE id = $1', [id])).rows[0];
  if (!car) return res.status(404).json({ error: 'خودرو پیدا نشد.' });
  const n = Number((await db.query('SELECT count(*) AS n FROM car_images WHERE car_id = $1', [id])).rows[0].n);
  if (n >= MAX_IMAGES) return res.status(409).json({ error: 'حداکثر ' + MAX_IMAGES + ' تصویر برای هر خودرو.' });
  const mx = (await db.query('SELECT COALESCE(max(sort), 0) AS s FROM car_images WHERE car_id = $1', [id])).rows[0].s;
  const r = await db.query('INSERT INTO car_images (car_id, mime, data, sort) VALUES ($1, $2, $3, $4) RETURNING id', [id, m[1], buf, Number(mx) + 1]);
  res.status(201).json({ id: r.rows[0].id });
}));

adminRouter.delete('/:id/images/:imgId', wrap(async (req, res) => {
  const id = parseId(req);
  const imgId = Number(req.params.imgId);
  if (!id || !Number.isInteger(imgId) || imgId < 1) return res.status(400).json({ error: 'شناسه نامعتبر است.' });
  await db.query('DELETE FROM car_images WHERE id = $1 AND car_id = $2', [imgId, id]);
  res.json({ ok: true });
}));

adminRouter.post('/:id/images/:imgId/cover', wrap(async (req, res) => {
  const id = parseId(req);
  const imgId = Number(req.params.imgId);
  if (!id || !Number.isInteger(imgId) || imgId < 1) return res.status(400).json({ error: 'شناسه نامعتبر است.' });
  const mn = (await db.query('SELECT COALESCE(min(sort), 0) AS s FROM car_images WHERE car_id = $1', [id])).rows[0].s;
  const r = await db.query('UPDATE car_images SET sort = $1 WHERE id = $2 AND car_id = $3 RETURNING id', [Number(mn) - 1, imgId, id]);
  if (!r.rows[0]) return res.status(404).json({ error: 'تصویر پیدا نشد.' });
  res.json({ ok: true });
}));

adminRouter.patch('/:id/active', wrap(async (req, res) => {
  const id = parseId(req);
  if (!id) return res.status(400).json({ error: 'شناسه نامعتبر است.' });
  if (!req.body || typeof req.body.active !== 'boolean') {
    return res.status(400).json({ error: 'مقدار فعال بودن نامعتبر است.' });
  }
  const r = await db.query(
    `UPDATE cars SET active = $1, updated_at = now() WHERE id = $2 RETURNING ${COLUMNS}`,
    [req.body.active, id]
  );
  if (!r.rows[0]) return res.status(404).json({ error: 'خودرو پیدا نشد.' });
  res.json({ car: (await withImages([r.rows[0]]))[0] });
}));

module.exports = { assignIvrCode, ensureSchema, publicRouter, adminRouter, validateCar, encodeId, decodeId };
