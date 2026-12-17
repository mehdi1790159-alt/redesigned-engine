'use strict';
// دفتر حسابداری دوطرفه + چت‌بات مالی (پیش‌نویس سند با تأیید انسان)
const express = require('express');
const db = require('./db');
const ai = require('./ai');
const Jalali = require('./jalali');
const { wrap } = require('./auth');
const { requirePermission } = require('./permissions');

const clean = (v, max) => String(v === undefined || v === null ? '' : v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim().slice(0, max);
const num = (v) => { const x = Number(v); return Number.isFinite(x) ? x : 0; };
const isT = (v) => v === true || v === 't';
const D = (col) => `to_char(${col}, 'YYYY-MM-DD')`;
const TS = (col) => `to_char(${col} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`;
const GROUPS = { asset: 'دارایی', liability: 'بدهی', equity: 'سرمایه', revenue: 'درآمد', expense: 'هزینه' };

// حساب‌های پیش‌فرض: [کد، نام، گروه، زیرگروه، نیاز به شخص]
const SEED = [
  ['1101', 'صندوق', 'asset', 'نقد و بانک', 0], ['1102', 'بانک کارآفرین', 'asset', 'نقد و بانک', 0], ['1103', 'بانک دیگر (جاری)', 'asset', 'نقد و بانک', 0],
  ['1201', 'مطالبات از اشخاص', 'asset', 'مطالبات', 1], ['1202', 'چک‌های دریافتنی', 'asset', 'مطالبات', 0], ['1203', 'علی‌الحساب و پیش‌پرداخت به اشخاص', 'asset', 'مطالبات', 1],
  ['1301', 'موجودی خودرو', 'asset', 'موجودی', 0], ['1302', 'پیش‌پرداخت خرید خودرو', 'asset', 'موجودی', 1],
  ['2101', 'حساب‌های پرداختنی به اشخاص', 'liability', 'بدهی‌ها', 1], ['2102', 'امانی متقاضیان (هزینه‌های پرونده)', 'liability', 'بدهی‌ها', 0], ['2103', 'بدهی به لیزینگ‌ها و سرمایه‌گذاران', 'liability', 'بدهی‌ها', 1],
  ['3101', 'سرمایه', 'equity', 'سرمایه', 0], ['3102', 'برداشت صاحبان سرمایه', 'equity', 'سرمایه', 0], ['3103', 'سود و زیان انباشته', 'equity', 'سرمایه', 0],
  ['4101', 'سود فروش نقدی', 'revenue', 'سود فروش', 0], ['4201', 'سود فروش اقساطی — با سرمایهٔ شرکت', 'revenue', 'سود فروش', 0],
  ['4202', 'سود فروش اقساطی — با لیزینگ مشرق‌زمین', 'revenue', 'سود فروش', 0], ['4203', 'سود فروش اقساطی — با لیزینگ کارآفرین', 'revenue', 'سود فروش', 0],
  ['4204', 'سود اختلاف مبلغ دریافتی از لیزینگ با مبلغ درخواستی (سرمایه‌گذار)', 'revenue', 'سود فروش', 0],
  ['4301', 'سود کمیسیون فروش', 'revenue', 'کارمزد و خدمات', 0], ['4302', 'سود فروش بیمهٔ بدنه', 'revenue', 'کارمزد و خدمات', 0], ['4303', 'درآمد پرونده‌سازی', 'revenue', 'کارمزد و خدمات', 0],
  ['4304', 'درآمد وکالت', 'revenue', 'کارمزد و خدمات', 0], ['4305', 'درآمد تعویض پلاک', 'revenue', 'کارمزد و خدمات', 0], ['4900', 'سایر درآمدها', 'revenue', 'سایر', 0],
  ['5101', 'حمل‌ونقل و ایاب‌وذهاب', 'expense', 'هزینه‌های جاری', 0], ['5102', 'تعمیر و نگهداری', 'expense', 'هزینه‌های جاری', 0], ['5103', 'تبلیغات و بازاریابی', 'expense', 'هزینه‌های جاری', 0],
  ['5104', 'ملزومات و نوشت‌افزار', 'expense', 'هزینه‌های جاری', 0], ['5105', 'پیامک، نرم‌افزار و خدمات آنلاین', 'expense', 'هزینه‌های جاری', 0], ['5106', 'کارمزد بانکی', 'expense', 'هزینه‌های جاری', 0],
  ['5201', 'پذیرایی', 'expense', 'هزینه‌های ثابت', 0], ['5202', 'اجاره', 'expense', 'هزینه‌های ثابت', 0], ['5203', 'آب، برق و گاز', 'expense', 'هزینه‌های ثابت', 0],
  ['5204', 'اینترنت و تلفن', 'expense', 'هزینه‌های ثابت', 0], ['5205', 'بیمه و عوارض', 'expense', 'هزینه‌های ثابت', 0],
  ['5301', 'هزینه‌های متفرقه', 'expense', 'هزینه‌های متفرقه', 0], ['5302', 'جرائم و خسارات', 'expense', 'هزینه‌های متفرقه', 0],
  ['5401', 'حقوق و دستمزد', 'expense', 'حقوق', 0], ['5402', 'پاداش و اضافه‌کار', 'expense', 'حقوق', 0], ['5403', 'بیمه و مزایای کارکنان', 'expense', 'حقوق', 0]
];

async function ensureSchema() {
  await db.query(`CREATE TABLE IF NOT EXISTS acc_accounts (
    id SERIAL PRIMARY KEY, code TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
    grp TEXT NOT NULL CHECK (grp IN ('asset','liability','equity','revenue','expense')),
    subgrp TEXT NOT NULL DEFAULT '', party_required BOOLEAN NOT NULL DEFAULT FALSE,
    active BOOLEAN NOT NULL DEFAULT TRUE, created_by INT, created_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
  await db.query(`CREATE TABLE IF NOT EXISTS acc_parties (
    id SERIAL PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'person',
    phone TEXT NOT NULL DEFAULT '', national_id TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '',
    active BOOLEAN NOT NULL DEFAULT TRUE, created_by INT, created_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
  await db.query('CREATE INDEX IF NOT EXISTS acc_parties_name_idx ON acc_parties (lower(name))');
  await db.query('CREATE SEQUENCE IF NOT EXISTS acc_doc_seq');
  await db.query(`CREATE TABLE IF NOT EXISTS acc_entries (
    id SERIAL PRIMARY KEY, doc_no INT, entry_date DATE NOT NULL DEFAULT CURRENT_DATE, description TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','posted','void')),
    source TEXT NOT NULL DEFAULT 'manual', agent_text TEXT NOT NULL DEFAULT '',
    created_by INT, approved_by INT, approved_at TIMESTAMPTZ, void_by INT, void_reason TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
  await db.query(`CREATE TABLE IF NOT EXISTS acc_lines (
    id SERIAL PRIMARY KEY, entry_id INT NOT NULL REFERENCES acc_entries(id) ON DELETE CASCADE,
    account_id INT NOT NULL REFERENCES acc_accounts(id), party_id INT REFERENCES acc_parties(id),
    debit BIGINT NOT NULL DEFAULT 0 CHECK (debit >= 0), credit BIGINT NOT NULL DEFAULT 0 CHECK (credit >= 0), memo TEXT NOT NULL DEFAULT '')`);
  await db.query('CREATE INDEX IF NOT EXISTS acc_lines_entry_idx ON acc_lines (entry_id)');
  await db.query('CREATE INDEX IF NOT EXISTS acc_lines_account_idx ON acc_lines (account_id)');
  await db.query('CREATE INDEX IF NOT EXISTS acc_lines_party_idx ON acc_lines (party_id)');
  const n = num((await db.query('SELECT count(*) AS n FROM acc_accounts')).rows[0].n);
  if (n === 0) {
    for (const a of SEED) {
      await db.query('INSERT INTO acc_accounts (code, name, grp, subgrp, party_required) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (code) DO NOTHING', [a[0], a[1], a[2], a[3], a[4] === 1]);
    }
  }
}

// ---------- ابزارهای مشترک ----------
function parseDate(v) {
  const s = String(v || '').trim();
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s) && Number(s.slice(0, 4)) > 1700) return s;
  return Jalali.parseToIso(s);
}
const todayIso = () => Jalali.todayIso();

async function accountByRef(ref) {
  const r = String(ref === undefined || ref === null ? '' : ref).trim();
  if (!r) return null;
  const row = (await db.query('SELECT id, code, name, grp, subgrp, party_required, active FROM acc_accounts WHERE code = $1', [r])).rows[0]
    || (await db.query('SELECT id, code, name, grp, subgrp, party_required, active FROM acc_accounts WHERE name = $1 AND active = TRUE LIMIT 1', [r])).rows[0];
  return row || null;
}

async function partyByName(name, userId, createIfMissing) {
  const n = clean(name, 120);
  if (!n) return null;
  const row = (await db.query('SELECT id, name FROM acc_parties WHERE lower(name) = lower($1) AND active = TRUE ORDER BY id LIMIT 1', [n])).rows[0];
  if (row) return row;
  if (!createIfMissing) return null;
  return (await db.query('INSERT INTO acc_parties (name, created_by) VALUES ($1, $2) RETURNING id, name', [n, userId || null])).rows[0];
}

async function nextCode(grp, subgrp) {
  const base = { asset: 1000, liability: 2000, equity: 3000, revenue: 4000, expense: 5000 }[grp];
  const same = (await db.query('SELECT code FROM acc_accounts WHERE grp = $1 AND subgrp = $2 ORDER BY code', [grp, subgrp])).rows.map((r) => num(r.code));
  let c = same.length ? Math.max.apply(null, same) + 1 : null;
  if (c === null) {
    const all = (await db.query('SELECT code FROM acc_accounts WHERE grp = $1', [grp])).rows.map((r) => num(r.code));
    c = all.length ? (Math.floor((Math.max.apply(null, all) - base) / 100) + 1) * 100 + base + 1 : base + 101;
  }
  while ((await db.query('SELECT 1 FROM acc_accounts WHERE code = $1', [String(c)])).rows[0]) c += 1;
  return String(c);
}

// اعتبارسنجی و آماده‌سازی خطوط سند
async function prepareLines(rawLines) {
  if (!Array.isArray(rawLines) || rawLines.length < 2) throw new Error('سند حداقل دو ردیف (بدهکار و بستانکار) می‌خواهد.');
  if (rawLines.length > 30) throw new Error('تعداد ردیف‌های سند بیش از حد است.');
  const out = [];
  let dr = 0, cr = 0;
  for (const l of rawLines) {
    const acc = (await db.query('SELECT id, name, party_required, active FROM acc_accounts WHERE id = $1', [Number(l.accountId)])).rows[0];
    if (!acc || !isT(acc.active)) throw new Error('حساب انتخاب‌شده نامعتبر یا غیرفعال است.');
    const debit = Math.round(num(l.debit)), credit = Math.round(num(l.credit));
    if (debit < 0 || credit < 0 || (debit > 0 && credit > 0) || (debit === 0 && credit === 0)) throw new Error('در هر ردیف دقیقاً یکی از بدهکار یا بستانکار باید مبلغ مثبت داشته باشد.');
    if (debit > 1e13 || credit > 1e13) throw new Error('مبلغ بیش از حد بزرگ است.');
    let partyId = null;
    if (l.partyId) {
      const p = (await db.query('SELECT id FROM acc_parties WHERE id = $1', [Number(l.partyId)])).rows[0];
      if (!p) throw new Error('شخص انتخاب‌شده پیدا نشد.');
      partyId = Number(p.id);
    }
    if (isT(acc.party_required) && !partyId) throw new Error('برای حساب «' + acc.name + '» انتخاب شخص الزامی است.');
    dr += debit; cr += credit;
    out.push({ account_id: Number(acc.id), party_id: partyId, debit, credit, memo: clean(l.memo, 200) });
  }
  if (dr !== cr) throw new Error('جمع بدهکار (' + dr.toLocaleString('en-US') + ') با جمع بستانکار (' + cr.toLocaleString('en-US') + ') برابر نیست.');
  if (dr === 0) throw new Error('مبلغ سند صفر است.');
  return out;
}

async function createDraft({ date, description, lines, source, agentText, userId }) {
  const prepared = await prepareLines(lines);
  const iso = parseDate(date) || todayIso();
  const desc = clean(description, 400);
  if (!desc) throw new Error('توضیح سند را بنویسید.');
  const r = await db.query(
    `WITH e AS (INSERT INTO acc_entries (entry_date, description, status, source, agent_text, created_by) VALUES ($1, $2, 'draft', $3, $4, $5) RETURNING id),
          l AS (INSERT INTO acc_lines (entry_id, account_id, party_id, debit, credit, memo)
                SELECT e.id, x.account_id, x.party_id, x.debit, x.credit, x.memo FROM e,
                jsonb_to_recordset($6::jsonb) AS x(account_id int, party_id int, debit bigint, credit bigint, memo text) RETURNING 1)
     SELECT id FROM e`,
    [iso, desc, source || 'manual', clean(agentText, 1000), userId || null, JSON.stringify(prepared)]);
  return Number(r.rows[0].id);
}

async function entryDto(id) {
  const e = (await db.query(`SELECT id, doc_no, ${D('entry_date')} AS date, description, status, source, agent_text, created_by, approved_by, ${TS('approved_at')} AS approved_at, void_reason, ${TS('created_at')} AS created_at FROM acc_entries WHERE id = $1`, [id])).rows[0];
  if (!e) return null;
  const lines = (await db.query(
    `SELECT l.id, l.account_id, a.code, a.name AS account_name, l.party_id, p.name AS party_name, l.debit, l.credit, l.memo
     FROM acc_lines l JOIN acc_accounts a ON a.id = l.account_id LEFT JOIN acc_parties p ON p.id = l.party_id WHERE l.entry_id = $1 ORDER BY l.id`, [id])).rows;
  return {
    id: Number(e.id), docNo: e.doc_no === null || e.doc_no === '' ? null : Number(e.doc_no), date: e.date, description: e.description, status: e.status, source: e.source,
    agentText: e.agent_text, approvedAt: e.approved_at || null, voidReason: e.void_reason, createdAt: e.created_at,
    lines: lines.map((l) => ({ id: Number(l.id), accountId: Number(l.account_id), code: l.code, account: l.account_name, partyId: l.party_id ? Number(l.party_id) : null, party: l.party_name || '', debit: num(l.debit), credit: num(l.credit), memo: l.memo })),
    total: lines.reduce((s, l) => s + num(l.debit), 0)
  };
}

// ---------- مسیرها ----------
const router = express.Router();
const view = requirePermission('ledger', 'ledger_approve');
const approve = requirePermission('ledger_approve');

router.get('/accounts', view, wrap(async (req, res) => {
  const rows = (await db.query(
    `SELECT a.id, a.code, a.name, a.grp, a.subgrp, a.party_required, a.active,
            COALESCE(sum(l.debit), 0) AS dr, COALESCE(sum(l.credit), 0) AS cr
     FROM acc_accounts a LEFT JOIN (SELECT l.* FROM acc_lines l JOIN acc_entries e ON e.id = l.entry_id AND e.status = 'posted') l ON l.account_id = a.id
     GROUP BY a.id ORDER BY a.code`)).rows;
  res.json({ groups: GROUPS, accounts: rows.map((a) => ({ id: Number(a.id), code: a.code, name: a.name, grp: a.grp, subgrp: a.subgrp, partyRequired: isT(a.party_required), active: isT(a.active), debit: num(a.dr), credit: num(a.cr) })) });
}));

router.post('/accounts', approve, wrap(async (req, res) => {
  const b = req.body || {};
  const name = clean(b.name, 120);
  const grp = String(b.grp || '');
  if (name.length < 2) return res.status(400).json({ error: 'نام حساب را بنویسید.' });
  if (!GROUPS[grp]) return res.status(400).json({ error: 'گروه حساب نامعتبر است.' });
  const subgrp = clean(b.subgrp, 60);
  if ((await db.query('SELECT 1 FROM acc_accounts WHERE name = $1 AND grp = $2', [name, grp])).rows[0]) return res.status(409).json({ error: 'حسابی با این نام در این گروه هست.' });
  const code = await nextCode(grp, subgrp);
  const r = await db.query('INSERT INTO acc_accounts (code, name, grp, subgrp, party_required, created_by) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id', [code, name, grp, subgrp, !!b.partyRequired, req.user.id]);
  res.status(201).json({ id: Number(r.rows[0].id), code });
}));

router.put('/accounts/:id', approve, wrap(async (req, res) => {
  const b = req.body || {};
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'حساب نامعتبر است.' });
  if (b.name !== undefined) { const n = clean(b.name, 120); if (n.length < 2) return res.status(400).json({ error: 'نام حساب نامعتبر است.' }); await db.query('UPDATE acc_accounts SET name = $1 WHERE id = $2', [n, id]); }
  if (b.active !== undefined) await db.query('UPDATE acc_accounts SET active = $1 WHERE id = $2', [!!b.active, id]);
  res.json({ ok: true });
}));

router.get('/parties', view, wrap(async (req, res) => {
  const q = clean(req.query.q, 60);
  const rows = (await db.query(
    `SELECT p.id, p.name, p.kind, p.phone, p.national_id, p.note, p.active,
            COALESCE(sum(l.debit - l.credit), 0) AS bal
     FROM acc_parties p LEFT JOIN (SELECT l.* FROM acc_lines l JOIN acc_entries e ON e.id = l.entry_id AND e.status = 'posted') l ON l.party_id = p.id
     WHERE ($1 = '' OR p.name ILIKE '%' || $1 || '%') GROUP BY p.id ORDER BY p.name LIMIT 500`, [q])).rows;
  res.json({ parties: rows.map((p) => ({ id: Number(p.id), name: p.name, kind: p.kind, phone: p.phone, nationalId: p.national_id, note: p.note, active: isT(p.active), balance: num(p.bal) })) });
}));

router.post('/parties', view, wrap(async (req, res) => {
  const b = req.body || {};
  const name = clean(b.name, 120);
  if (name.length < 2) return res.status(400).json({ error: 'نام شخص را بنویسید.' });
  const ex = await partyByName(name, null, false);
  if (ex) return res.status(409).json({ error: 'شخصی با این نام هست.' });
  const r = await db.query('INSERT INTO acc_parties (name, kind, phone, national_id, note, created_by) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id',
    [name, ['person', 'company', 'leasing', 'investor', 'staff'].includes(b.kind) ? b.kind : 'person', clean(b.phone, 20), clean(b.nationalId, 20), clean(b.note, 300), req.user.id]);
  res.status(201).json({ id: Number(r.rows[0].id) });
}));

router.put('/parties/:id', view, wrap(async (req, res) => {
  const b = req.body || {}; const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'شخص نامعتبر است.' });
  await db.query('UPDATE acc_parties SET name = COALESCE($1, name), phone = COALESCE($2, phone), national_id = COALESCE($3, national_id), note = COALESCE($4, note), active = COALESCE($5, active) WHERE id = $6',
    [b.name === undefined ? null : clean(b.name, 120) || null, b.phone === undefined ? null : clean(b.phone, 20), b.nationalId === undefined ? null : clean(b.nationalId, 20), b.note === undefined ? null : clean(b.note, 300), b.active === undefined ? null : !!b.active, id]);
  res.json({ ok: true });
}));

router.get('/entries', view, wrap(async (req, res) => {
  const status = ['draft', 'posted', 'void'].includes(req.query.status) ? req.query.status : '';
  const q = clean(req.query.q, 60);
  const from = parseDate(req.query.from), to = parseDate(req.query.to);
  const rows = (await db.query(
    `SELECT e.id FROM acc_entries e WHERE ($1 = '' OR e.status = $1) AND ($2 = '' OR e.description ILIKE '%' || $2 || '%')
       AND ($3::date IS NULL OR e.entry_date >= $3::date) AND ($4::date IS NULL OR e.entry_date <= $4::date)
     ORDER BY e.entry_date DESC, e.id DESC LIMIT 200`, [status, q, from, to])).rows;
  const list = [];
  for (const r of rows) list.push(await entryDto(Number(r.id)));
  res.json({ entries: list });
}));

router.get('/entries/:id', view, wrap(async (req, res) => {
  const e = await entryDto(Number(req.params.id));
  if (!e) return res.status(404).json({ error: 'سند پیدا نشد.' });
  res.json(e);
}));

router.post('/entries', view, wrap(async (req, res) => {
  const b = req.body || {};
  try {
    const id = await createDraft({ date: b.date, description: b.description, lines: b.lines, source: 'manual', userId: req.user.id });
    res.status(201).json({ id });
  } catch (e) { res.status(400).json({ error: e.message }); }
}));

router.put('/entries/:id', view, wrap(async (req, res) => {
  const id = Number(req.params.id); const b = req.body || {};
  const e = (await db.query('SELECT status FROM acc_entries WHERE id = $1', [id])).rows[0];
  if (!e) return res.status(404).json({ error: 'سند پیدا نشد.' });
  if (e.status !== 'draft') return res.status(409).json({ error: 'فقط پیش‌نویس قابل ویرایش است.' });
  try {
    const prepared = await prepareLines(b.lines);
    const iso = parseDate(b.date) || todayIso();
    const desc = clean(b.description, 400);
    if (!desc) return res.status(400).json({ error: 'توضیح سند را بنویسید.' });
    await db.query(
      `WITH d AS (DELETE FROM acc_lines WHERE entry_id = $1 RETURNING 1),
            u AS (UPDATE acc_entries SET entry_date = $2, description = $3 WHERE id = $1 AND status = 'draft' RETURNING id)
       INSERT INTO acc_lines (entry_id, account_id, party_id, debit, credit, memo)
       SELECT $1, x.account_id, x.party_id, x.debit, x.credit, x.memo FROM jsonb_to_recordset($4::jsonb) AS x(account_id int, party_id int, debit bigint, credit bigint, memo text) RETURNING id`,
      [id, iso, desc, JSON.stringify(prepared)]);
    res.json({ ok: true });
  } catch (err) { res.status(400).json({ error: err.message }); }
}));

router.delete('/entries/:id', view, wrap(async (req, res) => {
  const id = Number(req.params.id);
  const r = await db.query("DELETE FROM acc_entries WHERE id = $1 AND status = 'draft' RETURNING id", [id]);
  if (!r.rows.length) return res.status(409).json({ error: 'فقط پیش‌نویس قابل حذف است.' });
  res.json({ ok: true });
}));

router.post('/entries/:id/post', approve, wrap(async (req, res) => {
  const id = Number(req.params.id);
  const e = await entryDto(id);
  if (!e) return res.status(404).json({ error: 'سند پیدا نشد.' });
  if (e.status !== 'draft') return res.status(409).json({ error: 'این سند قبلاً ثبت یا باطل شده است.' });
  const dr = e.lines.reduce((s, l) => s + l.debit, 0), cr = e.lines.reduce((s, l) => s + l.credit, 0);
  if (dr !== cr || dr === 0) return res.status(400).json({ error: 'سند تراز نیست.' });
  const r = await db.query("UPDATE acc_entries SET status = 'posted', doc_no = nextval('acc_doc_seq'), approved_by = $2, approved_at = now() WHERE id = $1 AND status = 'draft' RETURNING doc_no", [id, req.user.id]);
  if (!r.rows.length) return res.status(409).json({ error: 'وضعیت سند همین الان تغییر کرد.' });
  res.json({ ok: true, docNo: Number(r.rows[0].doc_no) });
}));

router.post('/entries/:id/void', approve, wrap(async (req, res) => {
  const id = Number(req.params.id);
  const reason = clean((req.body || {}).reason, 300);
  if (reason.length < 3) return res.status(400).json({ error: 'دلیل ابطال را بنویسید.' });
  const r = await db.query("UPDATE acc_entries SET status = 'void', void_by = $2, void_reason = $3 WHERE id = $1 AND status = 'posted' RETURNING id", [id, req.user.id, reason]);
  if (!r.rows.length) return res.status(409).json({ error: 'فقط سند ثبت‌شده قابل ابطال است.' });
  res.json({ ok: true });
}));

// ---------- چت‌بات مالی ----------
async function agentContext() {
  const accs = (await db.query('SELECT code, name, grp, subgrp FROM acc_accounts WHERE active = TRUE ORDER BY code')).rows;
  const parties = (await db.query('SELECT name FROM acc_parties WHERE active = TRUE ORDER BY id DESC LIMIT 150')).rows.map((p) => p.name);
  return { accs, parties };
}

const TOOLS = [
  {
    name: 'propose_entry',
    description: 'پیش‌نویس یک سند حسابداری دوطرفه بساز. جمع بدهکار باید برابر جمع بستانکار باشد. مبلغ‌ها تومان و عدد صحیح‌اند.',
    parameters: {
      type: 'object',
      properties: {
        date_jalali: { type: 'string', description: 'تاریخ شمسی مثل 1405/09/05؛ اگر کاربر نگفته خالی بگذار' },
        description: { type: 'string', description: 'توضیح کوتاه و رسمی سند به فارسی' },
        lines: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              account: { type: 'string', description: 'کد حساب از فهرست (مثل 5201). اگر حساب مناسبی نیست خالی بگذار و new_account را پر کن' },
              new_account: { type: 'object', description: 'فقط وقتی حساب مناسب در فهرست نیست', properties: { name: { type: 'string' }, grp: { type: 'string', enum: ['asset', 'liability', 'equity', 'revenue', 'expense'] }, subgrp: { type: 'string' } } },
              party: { type: 'string', description: 'نام شخص (برای حساب‌های مطالبات و پرداختنی الزامی؛ در غیر این صورت اختیاری)' },
              debit: { type: 'integer' }, credit: { type: 'integer' }, memo: { type: 'string' }
            },
            required: ['debit', 'credit']
          }
        }
      },
      required: ['description', 'lines']
    }
  },
  { name: 'ask_user', description: 'اگر اطلاعات برای ثبت سند کافی نیست (مبلغ، حساب پرداخت، طرف حساب) فقط یک سؤال کوتاه بپرس.', parameters: { type: 'object', properties: { question: { type: 'string' } }, required: ['question'] } }
];

function systemPrompt(ctx) {
  const t = Jalali.todayIso();
  const accText = ctx.accs.map((a) => `${a.code} ${a.name} [${a.grp}${a.subgrp ? '/' + a.subgrp : ''}]`).join('\n');
  return [
    'تو حسابدار شرکت فروش خودرو «میعاد خودرو» هستی. کاربر فقط رویداد مالی را می‌گوید و تو آن را به سند حسابداری دوطرفه تبدیل می‌کنی.',
    'قواعد: ۱) همیشه با ابزار propose_entry سند بساز. ۲) مبلغ‌ها همه تومان‌اند؛ «۸۰۰ هزار» یعنی ۸۰۰۰۰۰ و «یک میلیون و دویست» یعنی ۱۲۰۰۰۰۰.',
    '۳) هزینه پرداخت‌شده: هزینه بدهکار، حساب بانک/صندوق بستانکار. هزینه نسیه: هزینه بدهکار، حساب‌های پرداختنی (با نام شخص) بستانکار.',
    '۴) دریافت از شخص بابت مطالبه: بانک/صندوق بدهکار، مطالبات از اشخاص (با نام شخص) بستانکار. ایجاد مطالبه: مطالبات از اشخاص بدهکار، درآمد یا حساب مناسب بستانکار.',
    '۵) درآمد دریافتی: بانک بدهکار، حساب درآمد مربوط بستانکار. سود فروش (اختلاف قیمت خرید و فروش) را با نوع فروش (نقدی/اقساطی و تأمین‌کننده) به حساب درآمد درست بزن.',
    '۶) اگر حساب بانک یا مبلغ یا طرف حساب مشخص نیست، ask_user را صدا بزن و حدس نزن. اگر حساب مناسب در فهرست نیست، new_account بده تا حساب جدید زیر همان گروه ساخته شود.',
    '۷) توضیح سند را خودت کوتاه و رسمی بنویس. هیچ اسناد اضافه نساز. یک رویداد = یک سند.',
    'امروز: ' + t + ' (میلادی) = ' + Jalali.format(t).replace(/[۰-۹]/g, (d) => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d)),
    'فهرست حساب‌ها:\n' + accText,
    'اشخاص موجود: ' + (ctx.parties.join('، ') || '(هنوز نیست)')
  ].join('\n');
}

async function resolveAgentEntry(args, userId, agentText) {
  const lines = [];
  for (const l of (Array.isArray(args.lines) ? args.lines : [])) {
    let acc = await accountByRef(l.account);
    if (!acc && l.new_account && l.new_account.name && ['asset', 'liability', 'equity', 'revenue', 'expense'].includes(l.new_account.grp)) {
      const nm = clean(l.new_account.name, 120), sg = clean(l.new_account.subgrp, 60);
      const ex = (await db.query('SELECT id FROM acc_accounts WHERE name = $1 AND grp = $2', [nm, l.new_account.grp])).rows[0];
      if (ex) acc = { id: ex.id };
      else {
        const code = await nextCode(l.new_account.grp, sg);
        const r = await db.query('INSERT INTO acc_accounts (code, name, grp, subgrp, created_by) VALUES ($1, $2, $3, $4, $5) RETURNING id', [code, nm, l.new_account.grp, sg, userId]);
        acc = { id: r.rows[0].id };
      }
    }
    if (!acc) throw new Error('حساب «' + clean(l.account, 40) + '» پیدا نشد.');
    let partyId = null;
    if (l.party) { const p = await partyByName(l.party, userId, true); partyId = p ? Number(p.id) : null; }
    lines.push({ accountId: Number(acc.id), partyId, debit: l.debit, credit: l.credit, memo: l.memo });
  }
  return createDraft({ date: args.date_jalali, description: args.description, lines, source: 'agent', agentText, userId });
}

router.post('/agent', view, wrap(async (req, res) => {
  const text = clean((req.body || {}).text, 1500);
  if (text.length < 3) return res.status(400).json({ error: 'رویداد مالی را بنویسید.' });
  if (!ai.isConfigured()) return res.status(503).json({ error: 'کلید هوش مصنوعی (AI_API_KEY) هنوز در Render گذاشته نشده است.' });
  const history = Array.isArray((req.body || {}).history) ? req.body.history.slice(-6).map((m) => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: clean(m.content, 1200) })) : [];
  const ctx = await agentContext();
  let out;
  try {
    out = await ai.chat({ messages: [{ role: 'system', content: systemPrompt(ctx) }].concat(history, [{ role: 'user', content: text }]), tools: TOOLS });
  } catch (e) { return res.status(502).json({ error: e.message }); }
  const drafts = [], notes = [];
  for (const c of out.calls) {
    if (c.name === 'ask_user') { notes.push(clean(c.args.question, 300)); continue; }
    if (c.name !== 'propose_entry') continue;
    try { drafts.push(await entryDto(await resolveAgentEntry(c.args || {}, req.user.id, text))); }
    catch (e) { notes.push('سند ساخته نشد: ' + e.message); }
  }
  let reply = out.text;
  if (notes.length) reply = (reply ? reply + '\n' : '') + notes.join('\n');
  if (!reply && drafts.length) reply = 'پیش‌نویس آماده است؛ بررسی و تأیید کنید.';
  if (!reply) reply = 'متوجه نشدم؛ لطفاً رویداد را با مبلغ و حساب پرداخت بگویید.';
  res.json({ reply, drafts });
}));

// ---------- گزارش‌ها ----------
function range(q) {
  return { from: parseDate(q.from), to: parseDate(q.to) };
}
const POSTED = "e.status = 'posted' AND ($1::date IS NULL OR e.entry_date >= $1::date) AND ($2::date IS NULL OR e.entry_date <= $2::date)";

router.get('/reports/trial', view, wrap(async (req, res) => {
  const { from, to } = range(req.query);
  const rows = (await db.query(
    `SELECT a.code, a.name, a.grp, a.subgrp, COALESCE(sum(l.debit), 0) AS dr, COALESCE(sum(l.credit), 0) AS cr
     FROM acc_accounts a JOIN acc_lines l ON l.account_id = a.id JOIN acc_entries e ON e.id = l.entry_id AND ${POSTED}
     GROUP BY a.id ORDER BY a.code`, [from, to])).rows;
  const list = rows.map((r) => ({ code: r.code, name: r.name, grp: r.grp, subgrp: r.subgrp, debit: num(r.dr), credit: num(r.cr), balance: num(r.dr) - num(r.cr) }));
  res.json({ rows: list, totalDebit: list.reduce((s, r) => s + r.debit, 0), totalCredit: list.reduce((s, r) => s + r.credit, 0) });
}));

router.get('/reports/ledger', view, wrap(async (req, res) => {
  const { from, to } = range(req.query);
  const acc = await accountByRef(req.query.account);
  if (!acc) return res.status(404).json({ error: 'حساب پیدا نشد.' });
  const opening = (await db.query(
    `SELECT COALESCE(sum(l.debit - l.credit), 0) AS b FROM acc_lines l JOIN acc_entries e ON e.id = l.entry_id AND e.status = 'posted'
     WHERE l.account_id = $1 AND $2::date IS NOT NULL AND e.entry_date < $2::date`, [Number(acc.id), from])).rows[0];
  const rows = (await db.query(
    `SELECT e.id, e.doc_no, ${D('e.entry_date')} AS date, e.description, p.name AS party, l.debit, l.credit, l.memo
     FROM acc_lines l JOIN acc_entries e ON e.id = l.entry_id AND ${POSTED} LEFT JOIN acc_parties p ON p.id = l.party_id
     WHERE l.account_id = $3 ORDER BY e.entry_date, e.id, l.id`, [from, to, Number(acc.id)])).rows;
  let bal = num(opening.b);
  const list = rows.map((r) => { bal += num(r.debit) - num(r.credit); return { entryId: Number(r.id), docNo: r.doc_no ? Number(r.doc_no) : null, date: r.date, description: r.description, party: r.party || '', memo: r.memo, debit: num(r.debit), credit: num(r.credit), balance: bal }; });
  res.json({ account: { code: acc.code, name: acc.name }, opening: num(opening.b), rows: list, closing: bal });
}));

router.get('/reports/party', view, wrap(async (req, res) => {
  const { from, to } = range(req.query);
  const id = Number(req.query.id);
  const p = (await db.query('SELECT id, name, phone FROM acc_parties WHERE id = $1', [id])).rows[0];
  if (!p) return res.status(404).json({ error: 'شخص پیدا نشد.' });
  const opening = (await db.query(
    `SELECT COALESCE(sum(l.debit - l.credit), 0) AS b FROM acc_lines l JOIN acc_entries e ON e.id = l.entry_id AND e.status = 'posted'
     WHERE l.party_id = $1 AND $2::date IS NOT NULL AND e.entry_date < $2::date`, [id, from])).rows[0];
  const rows = (await db.query(
    `SELECT e.id, e.doc_no, ${D('e.entry_date')} AS date, e.description, a.name AS account, l.debit, l.credit
     FROM acc_lines l JOIN acc_entries e ON e.id = l.entry_id AND ${POSTED} JOIN acc_accounts a ON a.id = l.account_id
     WHERE l.party_id = $3 ORDER BY e.entry_date, e.id, l.id`, [from, to, id])).rows;
  let bal = num(opening.b);
  const list = rows.map((r) => { bal += num(r.debit) - num(r.credit); return { entryId: Number(r.id), docNo: r.doc_no ? Number(r.doc_no) : null, date: r.date, description: r.description, account: r.account, debit: num(r.debit), credit: num(r.credit), balance: bal }; });
  res.json({ party: { id: Number(p.id), name: p.name, phone: p.phone }, opening: num(opening.b), rows: list, closing: bal });
}));

// مانده هر شخص: مثبت = بدهکار (از او طلب داریم)، منفی = بستانکار (به او بدهکاریم)
router.get('/reports/parties', view, wrap(async (req, res) => {
  const rows = (await db.query(
    `SELECT p.id, p.name, p.phone, sum(l.debit) AS dr, sum(l.credit) AS cr
     FROM acc_parties p JOIN acc_lines l ON l.party_id = p.id JOIN acc_entries e ON e.id = l.entry_id AND e.status = 'posted'
     GROUP BY p.id HAVING sum(l.debit) <> sum(l.credit) ORDER BY p.name`)).rows;
  const all = rows.map((r) => ({ id: Number(r.id), name: r.name, phone: r.phone, balance: num(r.dr) - num(r.cr) }));
  const debtors = all.filter((r) => r.balance > 0).sort((a, b) => b.balance - a.balance);
  const creditors = all.filter((r) => r.balance < 0).sort((a, b) => a.balance - b.balance);
  res.json({ debtors, creditors, totalDebtors: debtors.reduce((s, r) => s + r.balance, 0), totalCreditors: creditors.reduce((s, r) => s - r.balance, 0) });
}));

router.get('/reports/pnl', view, wrap(async (req, res) => {
  const { from, to } = range(req.query);
  const rows = (await db.query(
    `SELECT a.code, a.name, a.grp, a.subgrp, COALESCE(sum(l.debit), 0) AS dr, COALESCE(sum(l.credit), 0) AS cr
     FROM acc_accounts a JOIN acc_lines l ON l.account_id = a.id JOIN acc_entries e ON e.id = l.entry_id AND ${POSTED}
     WHERE a.grp IN ('revenue', 'expense') GROUP BY a.id ORDER BY a.code`, [from, to])).rows;
  const sections = {};
  let revenue = 0, expense = 0;
  rows.forEach((r) => {
    const amount = r.grp === 'revenue' ? num(r.cr) - num(r.dr) : num(r.dr) - num(r.cr);
    if (r.grp === 'revenue') revenue += amount; else expense += amount;
    const key = r.grp + '|' + (r.subgrp || 'سایر');
    if (!sections[key]) sections[key] = { grp: r.grp, title: r.subgrp || 'سایر', total: 0, accounts: [] };
    sections[key].total += amount;
    sections[key].accounts.push({ code: r.code, name: r.name, amount });
  });
  res.json({ revenue, expense, profit: revenue - expense, sections: Object.values(sections) });
}));

router.get('/reports/balance', view, wrap(async (req, res) => {
  const to = parseDate(req.query.to);
  const rows = (await db.query(
    `SELECT a.code, a.name, a.grp, a.subgrp, COALESCE(sum(l.debit), 0) AS dr, COALESCE(sum(l.credit), 0) AS cr
     FROM acc_accounts a JOIN acc_lines l ON l.account_id = a.id JOIN acc_entries e ON e.id = l.entry_id AND e.status = 'posted' AND ($1::date IS NULL OR e.entry_date <= $1::date)
     GROUP BY a.id ORDER BY a.code`, [to])).rows;
  const out = { asset: [], liability: [], equity: [], profit: 0 };
  rows.forEach((r) => {
    const bal = num(r.dr) - num(r.cr);
    if (r.grp === 'asset') out.asset.push({ code: r.code, name: r.name, amount: bal });
    else if (r.grp === 'liability') out.liability.push({ code: r.code, name: r.name, amount: -bal });
    else if (r.grp === 'equity') out.equity.push({ code: r.code, name: r.name, amount: -bal });
    else out.profit += -bal;
  });
  out.totalAssets = out.asset.reduce((s, r) => s + r.amount, 0);
  out.totalLiabilities = out.liability.reduce((s, r) => s + r.amount, 0);
  out.totalEquity = out.equity.reduce((s, r) => s + r.amount, 0) + out.profit;
  res.json(out);
}));

module.exports = { router, ensureSchema, createDraft, accountByRef, partyByName, parseDate, clean, num, isT, D, TS };
