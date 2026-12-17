'use strict';
// مطالبات: ثبت، پیگیری (اقدام‌ها)، وصول و گزارش سن بدهی
const express = require('express');
const db = require('./db');
const sms = require('./sms');
const Jalali = require('./jalali');
const ledger = require('./ledger');
const { wrap } = require('./auth');
const { requirePermission } = require('./permissions');
const { normalizePhone } = require('./util');

const { clean, num, isT, parseDate, D, TS } = ledger;
const STATUS = ['open', 'promised', 'legal', 'paid', 'written_off'];
const KINDS = ['call', 'sms', 'whatsapp', 'notice', 'visit', 'promise', 'note'];

async function ensureSchema() {
  await db.query(`CREATE TABLE IF NOT EXISTS recv_items (
    id SERIAL PRIMARY KEY, party_id INT NOT NULL REFERENCES acc_parties(id), title TEXT NOT NULL, amount BIGINT NOT NULL CHECK (amount > 0),
    due_date DATE, application_id INT, status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','promised','legal','paid','written_off')),
    notes TEXT NOT NULL DEFAULT '', legal_case_id INT, created_by INT, created_at TIMESTAMPTZ NOT NULL DEFAULT now(), closed_at TIMESTAMPTZ)`);
  await db.query(`CREATE TABLE IF NOT EXISTS recv_actions (
    id SERIAL PRIMARY KEY, item_id INT NOT NULL REFERENCES recv_items(id) ON DELETE CASCADE,
    kind TEXT NOT NULL, text TEXT NOT NULL DEFAULT '', promise_date DATE, promise_amount BIGINT, by_user INT, created_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
  await db.query(`CREATE TABLE IF NOT EXISTS recv_payments (
    id SERIAL PRIMARY KEY, item_id INT NOT NULL REFERENCES recv_items(id) ON DELETE CASCADE, amount BIGINT NOT NULL CHECK (amount > 0),
    paid_on DATE NOT NULL DEFAULT CURRENT_DATE, method TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '', entry_id INT, by_user INT, created_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
  await db.query('CREATE INDEX IF NOT EXISTS recv_items_status_idx ON recv_items (status, due_date)');
  await db.query('CREATE INDEX IF NOT EXISTS recv_actions_item_idx ON recv_actions (item_id, id)');
  await db.query('CREATE INDEX IF NOT EXISTS recv_payments_item_idx ON recv_payments (item_id, id)');
}

const BASE = `SELECT i.id, i.title, i.amount, ${D('i.due_date')} AS due_date, i.status, i.notes, i.application_id, i.legal_case_id, ${TS('i.created_at')} AS created_at,
  p.id AS party_id, p.name AS party_name, p.phone AS party_phone,
  COALESCE((SELECT sum(amount) FROM recv_payments WHERE item_id = i.id), 0) AS paid,
  (SELECT ${D('max(promise_date)')} FROM recv_actions WHERE item_id = i.id AND promise_date IS NOT NULL) AS promise_date,
  (SELECT ${D('max(created_at)')} FROM recv_actions WHERE item_id = i.id) AS last_action
  FROM recv_items i JOIN acc_parties p ON p.id = i.party_id`;

function dto(r) {
  const amount = num(r.amount), paid = num(r.paid);
  const today = Jalali.todayIso();
  let overdue = 0;
  if (r.due_date && amount - paid > 0 && !['paid', 'written_off'].includes(r.status) && r.due_date < today) {
    overdue = Math.round((Date.parse(today) - Date.parse(r.due_date)) / 86400000);
  }
  return {
    id: Number(r.id), title: r.title, amount, paid, remaining: Math.max(0, amount - paid), dueDate: r.due_date || null, status: r.status, notes: r.notes,
    applicationId: r.application_id ? Number(r.application_id) : null, legalCaseId: r.legal_case_id ? Number(r.legal_case_id) : null, createdAt: r.created_at,
    party: { id: Number(r.party_id), name: r.party_name, phone: r.party_phone }, promiseDate: r.promise_date || null, lastAction: r.last_action || null, overdueDays: overdue
  };
}

const router = express.Router();
router.use(requirePermission('receivables'));

router.get('/', wrap(async (req, res) => {
  const status = STATUS.includes(req.query.status) ? req.query.status : '';
  const q = clean(req.query.q, 60);
  const partyId = Number(req.query.partyId) || 0;
  const rows = (await db.query(`${BASE} WHERE ($1 = '' OR i.status = $1) AND ($2 = '' OR p.name ILIKE '%' || $2 || '%' OR i.title ILIKE '%' || $2 || '%') AND ($3 = 0 OR p.id = $3) ORDER BY i.status IN ('paid','written_off'), i.due_date NULLS LAST, i.id DESC LIMIT 300`, [status, q, partyId])).rows;
  const list = rows.map(dto);
  const open = list.filter((x) => !['paid', 'written_off'].includes(x.status));
  res.json({ items: list, totalRemaining: open.reduce((s, x) => s + x.remaining, 0), overdueRemaining: open.filter((x) => x.overdueDays > 0).reduce((s, x) => s + x.remaining, 0) });
}));

router.get('/report/aging', wrap(async (req, res) => {
  const rows = (await db.query(`${BASE} WHERE i.status NOT IN ('paid','written_off')`)).rows.map(dto).filter((x) => x.remaining > 0);
  const buckets = [['not_due', 'سررسید نشده'], ['d30', '۱ تا ۳۰ روز'], ['d60', '۳۱ تا ۶۰ روز'], ['d90', '۶۱ تا ۹۰ روز'], ['d90p', 'بیش از ۹۰ روز']].map((b) => ({ key: b[0], title: b[1], total: 0, count: 0 }));
  rows.forEach((x) => {
    const k = x.overdueDays <= 0 ? 0 : x.overdueDays <= 30 ? 1 : x.overdueDays <= 60 ? 2 : x.overdueDays <= 90 ? 3 : 4;
    buckets[k].total += x.remaining; buckets[k].count += 1;
  });
  const byParty = {};
  rows.forEach((x) => { const k = x.party.id; byParty[k] = byParty[k] || { id: k, name: x.party.name, total: 0, count: 0 }; byParty[k].total += x.remaining; byParty[k].count += 1; });
  res.json({ buckets, total: rows.reduce((s, x) => s + x.remaining, 0), parties: Object.values(byParty).sort((a, b) => b.total - a.total).slice(0, 30) });
}));

// پیگیری امروز: سررسید گذشته یا قول‌وقرار رسیده، و در ۷ روز اخیر اقدامی نشده
router.get('/report/today', wrap(async (req, res) => {
  const today = Jalali.todayIso();
  const rows = (await db.query(`${BASE} WHERE i.status IN ('open','promised')`)).rows.map(dto).filter((x) => x.remaining > 0);
  const due = rows.filter((x) => {
    if (x.promiseDate) return x.promiseDate <= today;
    if (!x.dueDate || x.dueDate > today) return false;
    return !x.lastAction || (Date.parse(today) - Date.parse(x.lastAction)) / 86400000 >= 7;
  }).sort((a, b) => b.overdueDays - a.overdueDays);
  res.json({ items: due });
}));

router.post('/', wrap(async (req, res) => {
  const b = req.body || {};
  const title = clean(b.title, 200);
  const amount = Math.round(num(b.amount));
  if (title.length < 2) return res.status(400).json({ error: 'عنوان مطالبه را بنویسید.' });
  if (!(amount > 0) || amount > 1e13) return res.status(400).json({ error: 'مبلغ نامعتبر است.' });
  let partyId = Number(b.partyId) || 0;
  if (!partyId) {
    const name = clean(b.partyName, 120);
    if (name.length < 2) return res.status(400).json({ error: 'بدهکار را انتخاب کنید یا نام او را بنویسید.' });
    const p = await ledger.partyByName(name, req.user.id, true);
    partyId = Number(p.id);
    const ph = normalizePhone(b.partyPhone);
    if (ph) await db.query("UPDATE acc_parties SET phone = $1 WHERE id = $2 AND phone = ''", [ph, partyId]);
  } else if (!(await db.query('SELECT 1 FROM acc_parties WHERE id = $1', [partyId])).rows[0]) {
    return res.status(400).json({ error: 'بدهکار پیدا نشد.' });
  }
  const due = b.dueDate ? parseDate(b.dueDate) : null;
  if (b.dueDate && !due) return res.status(400).json({ error: 'تاریخ سررسید را مثل ۱۴۰۵/۰۹/۲۴ بنویسید.' });
  const r = await db.query('INSERT INTO recv_items (party_id, title, amount, due_date, application_id, notes, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id',
    [partyId, title, amount, due, Number(b.applicationId) || null, clean(b.notes, 500), req.user.id]);
  res.status(201).json({ id: Number(r.rows[0].id) });
}));

async function loadItem(id) {
  const row = (await db.query(`${BASE} WHERE i.id = $1`, [id])).rows[0];
  return row ? dto(row) : null;
}

router.get('/:id', wrap(async (req, res) => {
  const id = Number(req.params.id);
  const item = await loadItem(id);
  if (!item) return res.status(404).json({ error: 'مطالبه پیدا نشد.' });
  const actions = (await db.query(`SELECT a.id, a.kind, a.text, ${D('a.promise_date')} AS promise_date, a.promise_amount, ${TS('a.created_at')} AS at, u.full_name FROM recv_actions a LEFT JOIN users u ON u.id = a.by_user WHERE a.item_id = $1 ORDER BY a.id DESC`, [id])).rows;
  const payments = (await db.query(`SELECT id, amount, ${D('paid_on')} AS paid_on, method, note, entry_id FROM recv_payments WHERE item_id = $1 ORDER BY id DESC`, [id])).rows;
  res.json({
    item,
    actions: actions.map((a) => ({ id: Number(a.id), kind: a.kind, text: a.text, promiseDate: a.promise_date || null, promiseAmount: a.promise_amount ? num(a.promise_amount) : null, at: a.at, by: a.full_name || '' })),
    payments: payments.map((p) => ({ id: Number(p.id), amount: num(p.amount), paidOn: p.paid_on, method: p.method, note: p.note, entryId: p.entry_id ? Number(p.entry_id) : null }))
  });
}));

router.put('/:id', wrap(async (req, res) => {
  const id = Number(req.params.id); const b = req.body || {};
  const item = await loadItem(id);
  if (!item) return res.status(404).json({ error: 'مطالبه پیدا نشد.' });
  if (['paid', 'written_off'].includes(item.status)) return res.status(409).json({ error: 'مطالبهٔ بسته‌شده قابل ویرایش نیست.' });
  const due = b.dueDate === undefined ? undefined : (b.dueDate ? parseDate(b.dueDate) : null);
  if (b.dueDate && !due) return res.status(400).json({ error: 'تاریخ سررسید نامعتبر است.' });
  const amount = b.amount === undefined ? null : Math.round(num(b.amount));
  if (amount !== null && (amount <= 0 || amount < item.paid)) return res.status(400).json({ error: 'مبلغ نمی‌تواند کمتر از مبلغ وصول‌شده باشد.' });
  await db.query('UPDATE recv_items SET title = COALESCE($1, title), amount = COALESCE($2, amount), due_date = CASE WHEN $3 THEN $4::date ELSE due_date END, notes = COALESCE($5, notes), legal_case_id = CASE WHEN $6 THEN $7::int ELSE legal_case_id END WHERE id = $8',
    [b.title === undefined ? null : clean(b.title, 200) || null, amount, due !== undefined, due === undefined ? null : due, b.notes === undefined ? null : clean(b.notes, 500),
      b.legalCaseId !== undefined, b.legalCaseId ? Number(b.legalCaseId) : null, id]);
  res.json({ ok: true });
}));

router.post('/:id/actions', wrap(async (req, res) => {
  const id = Number(req.params.id); const b = req.body || {};
  const item = await loadItem(id);
  if (!item) return res.status(404).json({ error: 'مطالبه پیدا نشد.' });
  if (['paid', 'written_off'].includes(item.status)) return res.status(409).json({ error: 'مطالبه بسته شده است.' });
  const kind = KINDS.includes(b.kind) ? b.kind : 'note';
  const text = clean(b.text, 600);
  if (text.length < 2) return res.status(400).json({ error: 'توضیح اقدام را بنویسید.' });
  const pd = b.promiseDate ? parseDate(b.promiseDate) : null;
  if (b.promiseDate && !pd) return res.status(400).json({ error: 'تاریخ قول را مثل ۱۴۰۵/۰۹/۲۴ بنویسید.' });
  const pa = b.promiseAmount ? Math.round(num(b.promiseAmount)) : null;
  let smsNote = '';
  if (b.sendSms) {
    const ph = normalizePhone(item.party.phone);
    if (!ph) return res.status(400).json({ error: 'شمارهٔ موبایل بدهکار ثبت نشده است.' });
    try { await sms.sendSms(ph, text, 'service'); smsNote = ' (پیامک ارسال شد)'; }
    catch (e) { return res.status(502).json({ error: 'پیامک ارسال نشد (' + e.code + '). اقدام ثبت نشد.' }); }
  }
  await db.query('INSERT INTO recv_actions (item_id, kind, text, promise_date, promise_amount, by_user) VALUES ($1, $2, $3, $4, $5, $6)', [id, b.sendSms ? 'sms' : kind, text + smsNote, pd, pa, req.user.id]);
  if (pd && item.status === 'open') await db.query("UPDATE recv_items SET status = 'promised' WHERE id = $1", [id]);
  res.status(201).json({ ok: true });
}));

router.post('/:id/payments', wrap(async (req, res) => {
  const id = Number(req.params.id); const b = req.body || {};
  const item = await loadItem(id);
  if (!item) return res.status(404).json({ error: 'مطالبه پیدا نشد.' });
  if (['paid', 'written_off'].includes(item.status)) return res.status(409).json({ error: 'مطالبه بسته شده است.' });
  const amount = Math.round(num(b.amount));
  if (!(amount > 0)) return res.status(400).json({ error: 'مبلغ وصول را وارد کنید.' });
  if (amount > item.remaining) return res.status(400).json({ error: 'مبلغ از مانده‌ی مطالبه (' + item.remaining.toLocaleString('en-US') + ') بیشتر است.' });
  const date = b.date ? parseDate(b.date) : Jalali.todayIso();
  if (!date) return res.status(400).json({ error: 'تاریخ نامعتبر است.' });
  let entryId = null;
  if (b.bankAccount) {
    const bank = await ledger.accountByRef(b.bankAccount);
    const recv = await ledger.accountByRef('1201');
    if (!bank || !recv) return res.status(400).json({ error: 'حساب بانک/صندوق پیدا نشد.' });
    try {
      entryId = await ledger.createDraft({
        date, description: 'وصول مطالبه «' + item.title + '» از ' + item.party.name,
        lines: [{ accountId: Number(bank.id), debit: amount, credit: 0 }, { accountId: Number(recv.id), partyId: item.party.id, debit: 0, credit: amount }],
        source: 'receivable', userId: req.user.id
      });
    } catch (e) { return res.status(400).json({ error: e.message }); }
  }
  await db.query('INSERT INTO recv_payments (item_id, amount, paid_on, method, note, entry_id, by_user) VALUES ($1, $2, $3, $4, $5, $6, $7)', [id, amount, date, clean(b.method, 40), clean(b.note, 300), entryId, req.user.id]);
  const left = item.remaining - amount;
  if (left <= 0) await db.query("UPDATE recv_items SET status = 'paid', closed_at = now() WHERE id = $1", [id]);
  res.status(201).json({ ok: true, remaining: left, draftEntryId: entryId });
}));

router.post('/:id/write-off', requirePermission('ledger_approve'), wrap(async (req, res) => {
  const id = Number(req.params.id);
  const reason = clean((req.body || {}).reason, 300);
  if (reason.length < 3) return res.status(400).json({ error: 'دلیل سوخت‌شدن را بنویسید.' });
  const r = await db.query("UPDATE recv_items SET status = 'written_off', closed_at = now() WHERE id = $1 AND status NOT IN ('paid','written_off') RETURNING id", [id]);
  if (!r.rows.length) return res.status(409).json({ error: 'مطالبه پیدا نشد یا قبلاً بسته شده است.' });
  await db.query("INSERT INTO recv_actions (item_id, kind, text, by_user) VALUES ($1, 'note', $2, $3)", [id, 'سوخت‌شده: ' + reason, req.user.id]);
  res.json({ ok: true });
}));

// مطالبه را بدون تغییر دیگر مبالغ «در دست اقدام حقوقی» علامت می‌زند (توسط واحد حقوقی هم استفاده می‌شود)
async function markLegal(itemId, caseId) {
  await db.query("UPDATE recv_items SET status = 'legal', legal_case_id = $2 WHERE id = $1 AND status NOT IN ('paid','written_off')", [itemId, caseId]);
}

module.exports = { router, ensureSchema, markLegal, isT };
