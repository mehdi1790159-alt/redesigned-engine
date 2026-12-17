'use strict';
const express = require('express');
const db = require('./db');
const { toNumber } = require('./util');
const { wrap } = require('./auth');

const COLUMNS = `id, name, description, min_down_percent, max_months, interval_months,
                 monthly_rate, active, display_order`;

function toDto(r) {
  return {
    id: r.id,
    name: r.name,
    description: r.description,
    minDownPercent: Number(r.min_down_percent),
    maxMonths: r.max_months,
    intervalMonths: r.interval_months,
    monthlyRate: Number(r.monthly_rate),
    active: r.active,
    displayOrder: r.display_order
  };
}

// اعتبارسنجی ورودی؛ خروجی: { error } یا { value }
function validatePlan(body, { requireActive }) {
  const b = body || {};
  const errors = [];

  const name = String(b.name === undefined || b.name === null ? '' : b.name).trim();
  if (!name) errors.push('نام طرح را وارد کنید.');
  if (name.length > 100) errors.push('نام طرح حداکثر ۱۰۰ نویسه باشد.');

  const description = String(b.description === undefined || b.description === null ? '' : b.description).trim();
  if (description.length > 500) errors.push('توضیح حداکثر ۵۰۰ نویسه باشد.');

  const minDown = toNumber(b.minDownPercent);
  if (Number.isNaN(minDown) || minDown < 0 || minDown > 100) {
    errors.push('حداقل پیش‌پرداخت باید عددی بین ۰ تا ۱۰۰ باشد.');
  }

  const maxMonths = toNumber(b.maxMonths);
  if (!Number.isInteger(maxMonths) || maxMonths < 1 || maxMonths > 600) {
    errors.push('حداکثر مدت باید عدد صحیح بین ۱ تا ۶۰۰ ماه باشد.');
  }

  const interval = toNumber(b.intervalMonths);
  if (!Number.isInteger(interval) || interval < 1) {
    errors.push('فاصله اقساط باید عدد صحیح و حداقل ۱ ماه باشد.');
  } else if (Number.isInteger(maxMonths) && interval > maxMonths) {
    errors.push('فاصله اقساط نمی‌تواند از حداکثر مدت بیشتر باشد.');
  }

  const rate = toNumber(b.monthlyRate);
  if (Number.isNaN(rate) || rate < 0 || rate > 100) {
    errors.push('نرخ سود ماهانه باید عددی بین ۰ تا ۱۰۰ باشد.');
  }

  let order = 0;
  if (b.displayOrder !== undefined && b.displayOrder !== null && String(b.displayOrder).trim() !== '') {
    order = toNumber(b.displayOrder);
    if (!Number.isInteger(order) || Math.abs(order) > 1000000) {
      errors.push('ترتیب نمایش باید عدد صحیح باشد.');
    }
  }

  let active = true;
  if (typeof b.active === 'boolean') active = b.active;
  else if (requireActive && b.active !== undefined) errors.push('مقدار فعال بودن نامعتبر است.');

  if (errors.length) return { error: errors };
  return { value: { name, description, minDown, maxMonths, interval, rate, order, active } };
}

function parseId(req) {
  return /^\d+$/.test(req.params.id) && Number(req.params.id) < 2147483647 ? Number(req.params.id) : null;
}

// ---------- مسیر عمومی: فقط طرح‌های فعال (برای ماشین‌حساب و کاتالوگ) ----------
const publicRouter = express.Router();
publicRouter.get('/plans', wrap(async (req, res) => {
  const r = await db.query(
    `SELECT ${COLUMNS} FROM installment_plans WHERE active = TRUE ORDER BY display_order, id`
  );
  res.json({ plans: r.rows.map(toDto) });
}));

// ---------- مسیر مدیر ----------
const adminRouter = express.Router();

adminRouter.get('/', wrap(async (req, res) => {
  const r = await db.query(`SELECT ${COLUMNS} FROM installment_plans ORDER BY display_order, id`);
  res.json({ plans: r.rows.map(toDto) });
}));

adminRouter.post('/', wrap(async (req, res) => {
  const v = validatePlan(req.body, { requireActive: false });
  if (v.error) return res.status(400).json({ error: v.error.join(' ') });
  const p = v.value;
  const r = await db.query(
    `INSERT INTO installment_plans
       (name, description, min_down_percent, max_months, interval_months, monthly_rate, active, display_order)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     RETURNING ${COLUMNS}`,
    [p.name, p.description, p.minDown, p.maxMonths, p.interval, p.rate, p.active, p.order]
  );
  res.status(201).json({ plan: toDto(r.rows[0]) });
}));

adminRouter.put('/:id', wrap(async (req, res) => {
  const id = parseId(req);
  if (!id) return res.status(400).json({ error: 'شناسه نامعتبر است.' });
  const v = validatePlan(req.body, { requireActive: false });
  if (v.error) return res.status(400).json({ error: v.error.join(' ') });
  const p = v.value;
  const r = await db.query(
    `UPDATE installment_plans
        SET name = $1, description = $2, min_down_percent = $3, max_months = $4,
            interval_months = $5, monthly_rate = $6, active = $7, display_order = $8,
            updated_at = now()
      WHERE id = $9
      RETURNING ${COLUMNS}`,
    [p.name, p.description, p.minDown, p.maxMonths, p.interval, p.rate, p.active, p.order, id]
  );
  if (!r.rows[0]) return res.status(404).json({ error: 'طرح پیدا نشد.' });
  res.json({ plan: toDto(r.rows[0]) });
}));

adminRouter.patch('/:id/active', wrap(async (req, res) => {
  const id = parseId(req);
  if (!id) return res.status(400).json({ error: 'شناسه نامعتبر است.' });
  if (!req.body || typeof req.body.active !== 'boolean') {
    return res.status(400).json({ error: 'مقدار فعال بودن نامعتبر است.' });
  }
  const r = await db.query(
    `UPDATE installment_plans SET active = $1, updated_at = now() WHERE id = $2 RETURNING ${COLUMNS}`,
    [req.body.active, id]
  );
  if (!r.rows[0]) return res.status(404).json({ error: 'طرح پیدا نشد.' });
  res.json({ plan: toDto(r.rows[0]) });
}));

module.exports = { publicRouter, adminRouter, validatePlan };
