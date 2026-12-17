'use strict';
// واحد حقوقی: پرونده‌های حقوقی، مراحل، ابلاغیه‌ها، جلسات با یادآور، دسترسی وکیل و چت‌بات حقوقی
const express = require('express');
const db = require('./db');
const sms = require('./sms');
const ai = require('./ai');
const Jalali = require('./jalali');
const ledger = require('./ledger');
const receivables = require('./receivables');
const { wrap } = require('./auth');
const { requirePermission } = require('./permissions');
const { normalizePhone } = require('./util');

const { clean, num, isT, parseDate, D, TS } = ledger;
const KINDS = ['چک برگشتی', 'مدنی (خواسته مالی)', 'کیفری', 'شورای حل اختلاف', 'اجرای ثبت', 'اجرای احکام', 'تخلیه و مالکیت', 'سایر'];
const STATUS = { open: 'در جریان', suspended: 'متوقف', settled: 'صلح و سازش', won: 'ختم به نفع میعاد', lost: 'ختم به ضرر میعاد', closed: 'مختومه' };
const STEP_KINDS = ['filing', 'notice_received', 'notice_sent', 'hearing_held', 'expert', 'ruling', 'appeal', 'execution', 'payment', 'note'];
const STEP_LABEL = { filing: 'ثبت شکایت/دادخواست', notice_received: 'ابلاغ دریافت شد', notice_sent: 'ابلاغ ارسال شد', hearing_held: 'جلسه برگزار شد', expert: 'کارشناسی', ruling: 'رأی/قرار', appeal: 'تجدیدنظر/اعتراض', execution: 'اجرای حکم', payment: 'وصول وجه', note: 'یادداشت' };
const EVENT_KINDS = ['hearing', 'deadline', 'meeting', 'other'];
const EVENT_LABEL = { hearing: 'جلسه', deadline: 'مهلت', meeting: 'قرار ملاقات', other: 'سایر' };
const MIMES = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
const REMIND_HOURS = [72, 24, 3];

async function ensureSchema() {
  await db.query(`CREATE TABLE IF NOT EXISTS legal_cases (
    id SERIAL PRIMARY KEY, title TEXT NOT NULL, case_no TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL DEFAULT 'سایر', court TEXT NOT NULL DEFAULT '',
    our_role TEXT NOT NULL DEFAULT '', counterparty TEXT NOT NULL DEFAULT '', party_id INT, amount BIGINT NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','suspended','settled','won','lost','closed')), stage TEXT NOT NULL DEFAULT '',
    summary TEXT NOT NULL DEFAULT '', recv_item_id INT, application_id INT, opened_on DATE NOT NULL DEFAULT CURRENT_DATE, closed_on DATE, result TEXT NOT NULL DEFAULT '',
    created_by INT, created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
  await db.query(`CREATE TABLE IF NOT EXISTS legal_access (
    case_id INT NOT NULL REFERENCES legal_cases(id) ON DELETE CASCADE, user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    can_edit BOOLEAN NOT NULL DEFAULT FALSE, see_money BOOLEAN NOT NULL DEFAULT FALSE, PRIMARY KEY (case_id, user_id))`);
  await db.query(`CREATE TABLE IF NOT EXISTS legal_steps (
    id SERIAL PRIMARY KEY, case_id INT NOT NULL REFERENCES legal_cases(id) ON DELETE CASCADE, step_date DATE NOT NULL DEFAULT CURRENT_DATE,
    kind TEXT NOT NULL DEFAULT 'note', title TEXT NOT NULL, text TEXT NOT NULL DEFAULT '', by_user INT, created_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
  await db.query(`CREATE TABLE IF NOT EXISTS legal_events (
    id SERIAL PRIMARY KEY, case_id INT NOT NULL REFERENCES legal_cases(id) ON DELETE CASCADE, kind TEXT NOT NULL DEFAULT 'hearing', title TEXT NOT NULL,
    at TIMESTAMPTZ NOT NULL, place TEXT NOT NULL DEFAULT '', needs_presence BOOLEAN NOT NULL DEFAULT TRUE, done BOOLEAN NOT NULL DEFAULT FALSE,
    created_by INT, created_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
  await db.query('CREATE INDEX IF NOT EXISTS legal_events_at_idx ON legal_events (at)');
  await db.query(`CREATE TABLE IF NOT EXISTS legal_reminders (
    event_id INT NOT NULL REFERENCES legal_events(id) ON DELETE CASCADE, hours INT NOT NULL, sent_at TIMESTAMPTZ NOT NULL DEFAULT now(), PRIMARY KEY (event_id, hours))`);
  await db.query(`CREATE TABLE IF NOT EXISTS legal_notices (
    id SERIAL PRIMARY KEY, case_id INT NOT NULL REFERENCES legal_cases(id) ON DELETE CASCADE, direction TEXT NOT NULL DEFAULT 'received' CHECK (direction IN ('received','sent')),
    kind TEXT NOT NULL DEFAULT '', number TEXT NOT NULL DEFAULT '', notice_on DATE NOT NULL DEFAULT CURRENT_DATE, deadline_on DATE, summary TEXT NOT NULL DEFAULT '',
    file_id INT, event_id INT, by_user INT, created_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
  await db.query(`CREATE TABLE IF NOT EXISTS legal_files (
    id SERIAL PRIMARY KEY, case_id INT NOT NULL REFERENCES legal_cases(id) ON DELETE CASCADE, name TEXT NOT NULL, mime TEXT NOT NULL, size INT NOT NULL,
    data BYTEA NOT NULL, by_user INT, created_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
  await db.query(`CREATE TABLE IF NOT EXISTS unit_notifications (
    id SERIAL PRIMARY KEY, user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE, kind TEXT NOT NULL DEFAULT '', title TEXT NOT NULL, body TEXT NOT NULL DEFAULT '',
    link TEXT NOT NULL DEFAULT '', created_at TIMESTAMPTZ NOT NULL DEFAULT now(), read_at TIMESTAMPTZ)`);
  await db.query('CREATE INDEX IF NOT EXISTS unit_notifications_user_idx ON unit_notifications (user_id, id)');
}

// ---------- دسترسی ----------
const has = (req, k) => (req.user.permissions || []).indexOf(k) !== -1;
const isFull = (req) => req.user.role === 'admin' || has(req, 'legal');

// دسترسی کاربر به یک پرونده؛ null = ندارد
async function accessFor(req, caseId) {
  if (isFull(req)) return { full: true, edit: true, money: true };
  if (!has(req, 'legal_lawyer')) return null;
  const a = (await db.query('SELECT can_edit, see_money FROM legal_access WHERE case_id = $1 AND user_id = $2', [caseId, req.user.id])).rows[0];
  return a ? { full: false, edit: isT(a.can_edit), money: isT(a.see_money) } : null;
}

// ---------- زمان ----------
function tsFrom(dateText, timeText) {
  const iso = parseDate(dateText);
  if (!iso) return null;
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(timeText || '09:00').replace(/[۰-۹]/g, (d) => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d)).trim());
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return null;
  return iso + 'T' + ('0' + m[1]).slice(-2) + ':' + m[2] + ':00+03:30';
}
const LOCAL = (col, fmt) => `to_char(${col} AT TIME ZONE 'Asia/Tehran', '${fmt}')`;
const faDate = (iso) => (iso ? Jalali.format(iso) : '');

function eventDto(r) {
  return {
    id: Number(r.id), caseId: Number(r.case_id), caseTitle: r.case_title || '', kind: r.kind, kindLabel: EVENT_LABEL[r.kind] || r.kind, title: r.title,
    date: r.ldate, time: r.ltime, at: r.at, place: r.place, needsPresence: isT(r.needs_presence), done: isT(r.done)
  };
}
const EVENT_SQL = `e.id, e.case_id, e.kind, e.title, ${TS('e.at')} AS at, ${LOCAL('e.at', 'YYYY-MM-DD')} AS ldate, ${LOCAL('e.at', 'HH24:MI')} AS ltime, e.place, e.needs_presence, e.done`;

// ---------- عملیات مشترک (مسیرها و چت‌بات) ----------
async function addStep(caseId, userId, a) {
  const title = clean(a.title, 200);
  if (title.length < 2) throw new Error('عنوان مرحله را بنویسید.');
  const kind = STEP_KINDS.includes(a.kind) ? a.kind : 'note';
  const date = a.date ? parseDate(a.date) : Jalali.todayIso();
  if (!date) throw new Error('تاریخ مرحله نامعتبر است.');
  await db.query('INSERT INTO legal_steps (case_id, step_date, kind, title, text, by_user) VALUES ($1, $2, $3, $4, $5, $6)', [caseId, date, kind, title, clean(a.text, 1500), userId]);
  const stage = clean(a.stageAfter, 120);
  await db.query('UPDATE legal_cases SET stage = CASE WHEN $2 <> \'\' THEN $2 ELSE stage END, updated_at = now() WHERE id = $1', [caseId, stage]);
}

async function addEvent(caseId, userId, a) {
  const title = clean(a.title, 200);
  if (title.length < 2) throw new Error('عنوان جلسه یا مهلت را بنویسید.');
  const ts = tsFrom(a.date, a.time);
  if (!ts) throw new Error('تاریخ یا ساعت نامعتبر است (مثال: ۱۴۰۵/۰۹/۲۴ و ۱۰:۳۰).');
  const kind = EVENT_KINDS.includes(a.kind) ? a.kind : 'hearing';
  const r = await db.query('INSERT INTO legal_events (case_id, kind, title, at, place, needs_presence, created_by) VALUES ($1, $2, $3, $4::timestamptz, $5, $6, $7) RETURNING id',
    [caseId, kind, title, ts, clean(a.place, 200), a.needsPresence === undefined ? kind === 'hearing' : !!a.needsPresence, userId]);
  const id = Number(r.rows[0].id);
  // اگر کمتر از یکی از زمان‌های یادآور مانده، همان لحظه یادآور می‌رود؛ بالاتری‌ها دوباره نمی‌روند
  setImmediate(() => sendReminders().catch(() => {}));
  return id;
}

async function addNotice(caseId, userId, a) {
  const direction = a.direction === 'sent' ? 'sent' : 'received';
  const noticeOn = a.noticeDate ? parseDate(a.noticeDate) : Jalali.todayIso();
  const deadline = a.deadlineDate ? parseDate(a.deadlineDate) : null;
  if (!noticeOn || (a.deadlineDate && !deadline)) throw new Error('تاریخ ابلاغیه یا مهلت نامعتبر است.');
  const summary = clean(a.summary, 1000);
  if (summary.length < 2 && !clean(a.kind, 80)) throw new Error('خلاصهٔ ابلاغیه را بنویسید.');
  let eventId = null;
  if (deadline) {
    eventId = await addEvent(caseId, userId, { kind: 'deadline', title: 'مهلت ابلاغیه ' + (clean(a.number, 40) || clean(a.kind, 60) || ''), date: deadline, time: '09:00', needsPresence: false });
  }
  const r = await db.query('INSERT INTO legal_notices (case_id, direction, kind, number, notice_on, deadline_on, summary, event_id, by_user) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id',
    [caseId, direction, clean(a.kind, 80), clean(a.number, 40), noticeOn, deadline, summary, eventId, userId]);
  await addStep(caseId, userId, { kind: direction === 'received' ? 'notice_received' : 'notice_sent', title: (direction === 'received' ? 'ابلاغ دریافت شد' : 'ابلاغ ارسال شد') + (a.kind ? ': ' + clean(a.kind, 80) : ''), text: summary, date: noticeOn });
  return Number(r.rows[0].id);
}

async function createCase(userId, a) {
  const title = clean(a.title, 200);
  if (title.length < 3) throw new Error('عنوان پرونده را بنویسید.');
  const kind = KINDS.includes(a.kind) ? a.kind : 'سایر';
  let partyId = null;
  const cp = clean(a.counterparty, 120);
  if (cp) { const p = await ledger.partyByName(cp, userId, false); partyId = p ? Number(p.id) : null; }
  const r = await db.query('INSERT INTO legal_cases (title, case_no, kind, court, our_role, counterparty, party_id, amount, summary, recv_item_id, application_id, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING id',
    [title, clean(a.caseNo, 60), kind, clean(a.court, 160), clean(a.ourRole, 40), cp, partyId, Math.max(0, Math.round(num(a.amount))), clean(a.summary, 2000), Number(a.recvItemId) || null, Number(a.applicationId) || null, userId]);
  const id = Number(r.rows[0].id);
  await addStep(id, userId, { kind: 'filing', title: 'ثبت پرونده در سامانه', text: '', stageAfter: clean(a.stage, 120) || 'ثبت اولیه' });
  if (Number(a.recvItemId)) await receivables.markLegal(Number(a.recvItemId), id);
  return id;
}

async function setStatus(caseId, a) {
  const status = Object.keys(STATUS).includes(a.status) ? a.status : null;
  if (!status) throw new Error('وضعیت نامعتبر است.');
  const closed = ['settled', 'won', 'lost', 'closed'].includes(status);
  await db.query('UPDATE legal_cases SET status = $2, closed_on = CASE WHEN $3 THEN COALESCE(closed_on, CURRENT_DATE) ELSE NULL END, result = CASE WHEN $4 <> \'\' THEN $4 ELSE result END, updated_at = now() WHERE id = $1',
    [caseId, status, closed, clean(a.result, 1000)]);
}

// ---------- مسیرها ----------
const router = express.Router();
router.use(requirePermission('legal', 'legal_lawyer'));

router.get('/meta', wrap(async (req, res) => {
  res.json({ full: isFull(req), isAdmin: req.user.role === 'admin', kinds: KINDS, status: STATUS, stepKinds: STEP_LABEL, eventKinds: EVENT_LABEL, aiReady: ai.isConfigured() });
}));

async function caseRow(id) {
  return (await db.query(`SELECT c.*, ${D('c.opened_on')} AS opened, ${D('c.closed_on')} AS closed FROM legal_cases c WHERE c.id = $1`, [id])).rows[0];
}
function caseDto(r, acc) {
  return {
    id: Number(r.id), title: r.title, caseNo: r.case_no, kind: r.kind, court: r.court, ourRole: r.our_role, counterparty: r.counterparty, amount: acc.money ? num(r.amount) : null,
    status: r.status, statusLabel: STATUS[r.status], stage: r.stage, summary: r.summary, result: r.result, opened: r.opened, closed: r.closed || null,
    recvItemId: r.recv_item_id ? Number(r.recv_item_id) : null, applicationId: r.application_id ? Number(r.application_id) : null
  };
}

router.get('/cases', wrap(async (req, res) => {
  const status = Object.keys(STATUS).includes(req.query.status) ? req.query.status : '';
  const q = clean(req.query.q, 60);
  let rows;
  if (isFull(req)) {
    rows = (await db.query(`SELECT c.*, ${D('c.opened_on')} AS opened, ${D('c.closed_on')} AS closed, true AS m FROM legal_cases c WHERE ($1 = '' OR c.status = $1) AND ($2 = '' OR c.title ILIKE '%' || $2 || '%' OR c.case_no ILIKE '%' || $2 || '%' OR c.counterparty ILIKE '%' || $2 || '%') ORDER BY (c.status = 'open') DESC, c.updated_at DESC LIMIT 300`, [status, q])).rows;
  } else {
    rows = (await db.query(`SELECT c.*, ${D('c.opened_on')} AS opened, ${D('c.closed_on')} AS closed, a.see_money AS m FROM legal_cases c JOIN legal_access a ON a.case_id = c.id AND a.user_id = $3 WHERE ($1 = '' OR c.status = $1) AND ($2 = '' OR c.title ILIKE '%' || $2 || '%' OR c.case_no ILIKE '%' || $2 || '%') ORDER BY (c.status = 'open') DESC, c.updated_at DESC LIMIT 300`, [status, q, req.user.id])).rows;
  }
  const ids = rows.map((r) => Number(r.id));
  const next = ids.length ? (await db.query(`SELECT DISTINCT ON (case_id) case_id, ${EVENT_SQL} FROM legal_events e WHERE case_id = ANY($1::int[]) AND NOT done AND at > now() ORDER BY case_id, at`, ['{' + ids.join(',') + '}'])).rows : [];
  const nextBy = {}; next.forEach((e) => { nextBy[Number(e.case_id)] = eventDto(e); });
  res.json({ cases: rows.map((r) => Object.assign(caseDto(r, { money: isT(r.m) }), { nextEvent: nextBy[Number(r.id)] || null })) });
}));

router.post('/cases', wrap(async (req, res) => {
  if (!isFull(req)) return res.status(403).json({ error: 'ثبت پروندهٔ جدید فقط برای واحد حقوقی و مدیر است.' });
  try { res.status(201).json({ id: await createCase(req.user.id, req.body || {}) }); } catch (e) { res.status(400).json({ error: e.message }); }
}));

router.get('/cases/:id', wrap(async (req, res) => {
  const id = Number(req.params.id);
  const acc = await accessFor(req, id);
  if (!acc) return res.status(404).json({ error: 'پرونده پیدا نشد.' });
  const c = await caseRow(id);
  if (!c) return res.status(404).json({ error: 'پرونده پیدا نشد.' });
  const steps = (await db.query(`SELECT s.id, ${D('s.step_date')} AS d, s.kind, s.title, s.text, u.full_name FROM legal_steps s LEFT JOIN users u ON u.id = s.by_user WHERE s.case_id = $1 ORDER BY s.step_date DESC, s.id DESC`, [id])).rows;
  const events = (await db.query(`SELECT ${EVENT_SQL} FROM legal_events e WHERE e.case_id = $1 ORDER BY e.at`, [id])).rows;
  const notices = (await db.query(`SELECT id, direction, kind, number, ${D('notice_on')} AS d, ${D('deadline_on')} AS dl, summary FROM legal_notices WHERE case_id = $1 ORDER BY notice_on DESC, id DESC`, [id])).rows;
  const files = (await db.query('SELECT id, name, mime, size FROM legal_files WHERE case_id = $1 ORDER BY id DESC', [id])).rows;
  let access = [];
  if (isFull(req)) access = (await db.query('SELECT a.user_id, u.full_name, u.phone, a.can_edit, a.see_money FROM legal_access a JOIN users u ON u.id = a.user_id WHERE a.case_id = $1', [id])).rows;
  let recv = null;
  if (acc.money && c.recv_item_id) recv = (await db.query('SELECT i.id, i.title, i.amount, i.status FROM recv_items i WHERE i.id = $1', [Number(c.recv_item_id)])).rows[0] || null;
  res.json({
    case: caseDto(c, acc), canEdit: acc.edit, full: acc.full,
    steps: steps.map((s) => ({ id: Number(s.id), date: s.d, kind: s.kind, kindLabel: STEP_LABEL[s.kind] || s.kind, title: s.title, text: s.text, by: s.full_name || '' })),
    events: events.map(eventDto),
    notices: notices.map((n) => ({ id: Number(n.id), direction: n.direction, kind: n.kind, number: n.number, date: n.d, deadline: n.dl || null, summary: n.summary })),
    files: files.map((f) => ({ id: Number(f.id), name: f.name, mime: f.mime, size: num(f.size) })),
    access: access.map((a) => ({ userId: Number(a.user_id), name: a.full_name || a.phone, canEdit: isT(a.can_edit), seeMoney: isT(a.see_money) })),
    receivable: recv ? { id: Number(recv.id), title: recv.title, amount: num(recv.amount), status: recv.status } : null
  });
}));

router.put('/cases/:id', wrap(async (req, res) => {
  const id = Number(req.params.id); const b = req.body || {};
  const acc = await accessFor(req, id);
  if (!acc) return res.status(404).json({ error: 'پرونده پیدا نشد.' });
  if (!acc.edit) return res.status(403).json({ error: 'دسترسی ویرایش این پرونده را ندارید.' });
  try {
    if (b.stage !== undefined) await db.query('UPDATE legal_cases SET stage = $1, updated_at = now() WHERE id = $2', [clean(b.stage, 120), id]);
    if (b.summary !== undefined) await db.query('UPDATE legal_cases SET summary = $1, updated_at = now() WHERE id = $2', [clean(b.summary, 2000), id]);
    if (b.caseNo !== undefined) await db.query('UPDATE legal_cases SET case_no = $1, updated_at = now() WHERE id = $2', [clean(b.caseNo, 60), id]);
    if (b.court !== undefined) await db.query('UPDATE legal_cases SET court = $1, updated_at = now() WHERE id = $2', [clean(b.court, 160), id]);
    if (b.status !== undefined) await setStatus(id, b);
    if (acc.full && b.amount !== undefined) await db.query('UPDATE legal_cases SET amount = $1 WHERE id = $2', [Math.max(0, Math.round(num(b.amount))), id]);
    res.json({ ok: true });
  } catch (e) { res.status(400).json({ error: e.message }); }
}));

function writeGuard(handler) {
  return wrap(async (req, res) => {
    const id = Number(req.params.id);
    const acc = await accessFor(req, id);
    if (!acc) return res.status(404).json({ error: 'پرونده پیدا نشد.' });
    if (!acc.edit) return res.status(403).json({ error: 'دسترسی ویرایش این پرونده را ندارید.' });
    try { await handler(req, res, id); } catch (e) { res.status(400).json({ error: e.message }); }
  });
}
router.post('/cases/:id/steps', writeGuard(async (req, res, id) => { await addStep(id, req.user.id, req.body || {}); res.status(201).json({ ok: true }); }));
router.post('/cases/:id/events', writeGuard(async (req, res, id) => { res.status(201).json({ id: await addEvent(id, req.user.id, req.body || {}) }); }));
router.post('/cases/:id/notices', writeGuard(async (req, res, id) => { res.status(201).json({ id: await addNotice(id, req.user.id, req.body || {}) }); }));

router.put('/events/:eid', wrap(async (req, res) => {
  const eid = Number(req.params.eid); const b = req.body || {};
  const e = (await db.query('SELECT case_id FROM legal_events WHERE id = $1', [eid])).rows[0];
  if (!e) return res.status(404).json({ error: 'رویداد پیدا نشد.' });
  const acc = await accessFor(req, Number(e.case_id));
  if (!acc || !acc.edit) return res.status(403).json({ error: 'دسترسی ویرایش این پرونده را ندارید.' });
  if (b.done !== undefined) await db.query('UPDATE legal_events SET done = $1 WHERE id = $2', [!!b.done, eid]);
  if (b.date) {
    const ts = tsFrom(b.date, b.time);
    if (!ts) return res.status(400).json({ error: 'تاریخ یا ساعت نامعتبر است.' });
    await db.query('UPDATE legal_events SET at = $1::timestamptz WHERE id = $2', [ts, eid]);
    await db.query('DELETE FROM legal_reminders WHERE event_id = $1', [eid]);
    setImmediate(() => sendReminders().catch(() => {}));
  }
  res.json({ ok: true });
}));

router.delete('/events/:eid', wrap(async (req, res) => {
  const eid = Number(req.params.eid);
  const e = (await db.query('SELECT case_id FROM legal_events WHERE id = $1', [eid])).rows[0];
  if (!e) return res.status(404).json({ error: 'رویداد پیدا نشد.' });
  const acc = await accessFor(req, Number(e.case_id));
  if (!acc || !acc.edit) return res.status(403).json({ error: 'دسترسی ویرایش این پرونده را ندارید.' });
  await db.query('DELETE FROM legal_events WHERE id = $1', [eid]);
  res.json({ ok: true });
}));

// فایل‌ها (تصویر ابلاغیه، رأی، لایحه)
router.post('/cases/:id/files', writeGuard(async (req, res, id) => {
  const b = req.body || {};
  const mime = String(b.mime || '');
  if (!MIMES.includes(mime)) throw new Error('فقط تصویر (jpg/png/webp) یا PDF پذیرفته می‌شود.');
  const buf = Buffer.from(String(b.data || ''), 'base64');
  if (buf.length < 50) throw new Error('فایل خالی است.');
  if (buf.length > 1900 * 1024) throw new Error('حجم فایل بیش از ۱٫۹ مگابایت است.');
  if (num((await db.query('SELECT count(*) AS n FROM legal_files WHERE case_id = $1', [id])).rows[0].n) >= 60) throw new Error('حداکثر ۶۰ فایل برای هر پرونده.');
  const r = await db.query('INSERT INTO legal_files (case_id, name, mime, size, data, by_user) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id', [id, clean(b.name, 120) || 'فایل', mime, buf.length, buf, req.user.id]);
  res.status(201).json({ id: Number(r.rows[0].id) });
}));

router.get('/files/:fid', wrap(async (req, res) => {
  const f = (await db.query('SELECT case_id, name, mime, data FROM legal_files WHERE id = $1', [Number(req.params.fid)])).rows[0];
  if (!f) return res.status(404).json({ error: 'فایل پیدا نشد.' });
  const acc = await accessFor(req, Number(f.case_id));
  if (!acc) return res.status(404).json({ error: 'فایل پیدا نشد.' });
  const data = Buffer.isBuffer(f.data) ? f.data : Buffer.from(String(f.data).replace(/^\\x/, ''), 'hex');
  res.set({ 'Content-Type': f.mime, 'Content-Disposition': 'inline; filename*=UTF-8\'\'' + encodeURIComponent(f.name), 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
  res.send(data);
}));

// ---------- وکیل و دسترسی (فقط مدیر) ----------
router.get('/lawyers', wrap(async (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'فقط مدیر.' });
  const rows = (await db.query("SELECT u.id, u.full_name, u.phone FROM users u JOIN roles r ON r.id = u.role_id WHERE u.role = 'staff' AND u.active = TRUE AND r.permissions ? 'legal_lawyer' ORDER BY u.full_name")).rows;
  res.json({ lawyers: rows.map((u) => ({ id: Number(u.id), name: u.full_name || u.phone, phone: u.phone })) });
}));

router.put('/cases/:id/access', wrap(async (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'فقط مدیر می‌تواند دسترسی وکیل را تعیین کند.' });
  const id = Number(req.params.id); const b = req.body || {};
  const userId = Number(b.userId);
  if (!(await caseRow(id))) return res.status(404).json({ error: 'پرونده پیدا نشد.' });
  if (b.remove) { await db.query('DELETE FROM legal_access WHERE case_id = $1 AND user_id = $2', [id, userId]); return res.json({ ok: true }); }
  const ok = (await db.query("SELECT 1 FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = $1 AND u.role = 'staff' AND r.permissions ? 'legal_lawyer'", [userId])).rows[0];
  if (!ok) return res.status(400).json({ error: 'این کاربر نقش وکیل ندارد. ابتدا در «نقش‌ها» دسترسی «وکیل» را به نقشش بدهید.' });
  await db.query('INSERT INTO legal_access (case_id, user_id, can_edit, see_money) VALUES ($1, $2, $3, $4) ON CONFLICT (case_id, user_id) DO UPDATE SET can_edit = EXCLUDED.can_edit, see_money = EXCLUDED.see_money', [id, userId, !!b.canEdit, !!b.seeMoney]);
  res.json({ ok: true });
}));

router.post('/cases/:id/link-receivable', wrap(async (req, res) => {
  if (!isFull(req)) return res.status(403).json({ error: 'دسترسی ندارید.' });
  const id = Number(req.params.id); const itemId = Number((req.body || {}).itemId);
  if (!(await caseRow(id)) || !(await db.query('SELECT 1 FROM recv_items WHERE id = $1', [itemId])).rows[0]) return res.status(404).json({ error: 'پرونده یا مطالبه پیدا نشد.' });
  await db.query('UPDATE legal_cases SET recv_item_id = $1 WHERE id = $2', [itemId, id]);
  await receivables.markLegal(itemId, id);
  res.json({ ok: true });
}));

// ---------- تقویم ----------
async function visibleEvents(req, days) {
  const lim = Math.min(Math.max(Number(days) || 60, 1), 365);
  const full = isFull(req);
  return (await db.query(
    `SELECT ${EVENT_SQL}, c.title AS case_title FROM legal_events e JOIN legal_cases c ON c.id = e.case_id
     WHERE NOT e.done AND e.at > now() - interval '1 day' AND e.at < now() + ($1 || ' days')::interval
       AND ($2 OR EXISTS (SELECT 1 FROM legal_access a WHERE a.case_id = e.case_id AND a.user_id = $3)) ORDER BY e.at LIMIT 200`, [String(lim), full, req.user.id])).rows.map(eventDto);
}
router.get('/calendar', wrap(async (req, res) => { res.json({ events: await visibleEvents(req, req.query.days) }); }));

function icsEscape(s) { return String(s || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n'); }
function icsFor(list) {
  const out = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Miaad Khodro//Legal//FA', 'CALSCALE:GREGORIAN'];
  list.forEach((e) => {
    const start = new Date(e.at);
    const end = new Date(start.getTime() + 60 * 60 * 1000);
    const f = (d) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
    out.push('BEGIN:VEVENT', 'UID:legal-' + e.id + '@miaad', 'DTSTAMP:' + f(new Date()), 'DTSTART:' + f(start), 'DTEND:' + f(end),
      'SUMMARY:' + icsEscape(e.kindLabel + ': ' + e.title), 'DESCRIPTION:' + icsEscape('پرونده: ' + e.caseTitle), 'LOCATION:' + icsEscape(e.place));
    [[1440, 'یک روز مانده'], [180, 'سه ساعت مانده']].forEach((a) => out.push('BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:' + a[1], 'TRIGGER:-PT' + a[0] + 'M', 'END:VALARM'));
    out.push('END:VEVENT');
  });
  out.push('END:VCALENDAR');
  return out.join('\r\n');
}
router.get('/calendar.ics', wrap(async (req, res) => {
  res.set({ 'Content-Type': 'text/calendar; charset=utf-8', 'Content-Disposition': 'attachment; filename="legal-calendar.ics"', 'Cache-Control': 'private, no-store' });
  res.send(icsFor(await visibleEvents(req, 180)));
}));

// ---------- اعلان‌ها ----------
router.get('/notifications', wrap(async (req, res) => {
  const rows = (await db.query(`SELECT id, kind, title, body, link, ${TS('created_at')} AS at, read_at IS NOT NULL AS read FROM unit_notifications WHERE user_id = $1 ORDER BY id DESC LIMIT 30`, [req.user.id])).rows;
  res.json({ unread: rows.filter((r) => !isT(r.read)).length, items: rows.map((r) => ({ id: Number(r.id), kind: r.kind, title: r.title, body: r.body, link: r.link, at: r.at, read: isT(r.read) })) });
}));
router.post('/notifications/read', wrap(async (req, res) => {
  await db.query('UPDATE unit_notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL', [req.user.id]);
  res.json({ ok: true });
}));

// ---------- چت‌بات حقوقی ----------
const LTOOLS = [
  { name: 'create_case', description: 'پرونده حقوقی جدید.', parameters: { type: 'object', properties: { title: { type: 'string' }, kind: { type: 'string', enum: KINDS }, case_no: { type: 'string' }, court: { type: 'string' }, our_role: { type: 'string' }, counterparty: { type: 'string' }, amount: { type: 'integer', description: 'خواسته به تومان' }, summary: { type: 'string' } }, required: ['title'] } },
  { name: 'add_step', description: 'ثبت یک مرحله یا اتفاق در پرونده.', parameters: { type: 'object', properties: { case_id: { type: 'integer' }, date_jalali: { type: 'string' }, kind: { type: 'string', enum: STEP_KINDS }, title: { type: 'string' }, text: { type: 'string' }, stage_after: { type: 'string', description: 'مرحلهٔ جدید پرونده، اگر تغییر کرد' } }, required: ['title'] } },
  { name: 'add_notice', description: 'ثبت ابلاغیه دریافتی یا ارسالی؛ اگر مهلت دارد deadline_jalali را بده تا یادآور ساخته شود.', parameters: { type: 'object', properties: { case_id: { type: 'integer' }, direction: { type: 'string', enum: ['received', 'sent'] }, kind: { type: 'string' }, number: { type: 'string' }, notice_date_jalali: { type: 'string' }, deadline_jalali: { type: 'string' }, summary: { type: 'string' } }, required: ['summary'] } },
  { name: 'add_event', description: 'جلسه، مهلت یا قرار؛ در تقویم با یادآور ثبت می‌شود.', parameters: { type: 'object', properties: { case_id: { type: 'integer' }, kind: { type: 'string', enum: EVENT_KINDS }, title: { type: 'string' }, date_jalali: { type: 'string' }, time: { type: 'string', description: 'HH:MM به وقت تهران' }, place: { type: 'string' }, needs_presence: { type: 'boolean' } }, required: ['title', 'date_jalali'] } },
  { name: 'set_status', description: 'تغییر وضعیت پرونده (ختم، صلح، متوقف).', parameters: { type: 'object', properties: { case_id: { type: 'integer' }, status: { type: 'string', enum: Object.keys(STATUS) }, result: { type: 'string' } }, required: ['status'] } },
  { name: 'ask_user', description: 'اگر اطلاعات ناقص است یا پرونده مشخص نیست فقط یک سؤال کوتاه بپرس.', parameters: { type: 'object', properties: { question: { type: 'string' } }, required: ['question'] } }
];

function summarizeAction(tool, a) {
  const d = (x) => (x ? ' — ' + x : '');
  if (tool === 'create_case') return 'پروندهٔ جدید: ' + clean(a.title, 120) + d(clean(a.kind, 40)) + (a.amount ? ' — خواسته ' + Number(a.amount).toLocaleString('en-US') + ' تومان' : '');
  if (tool === 'add_step') return 'مرحله: ' + clean(a.title, 120) + d(a.date_jalali) + (a.stage_after ? ' ← مرحلهٔ پرونده: ' + clean(a.stage_after, 60) : '');
  if (tool === 'add_notice') return (a.direction === 'sent' ? 'ابلاغ ارسالی: ' : 'ابلاغ دریافتی: ') + clean(a.summary, 120) + (a.deadline_jalali ? ' — مهلت ' + a.deadline_jalali : '');
  if (tool === 'add_event') return (EVENT_LABEL[a.kind] || 'جلسه') + ': ' + clean(a.title, 120) + ' — ' + clean(a.date_jalali, 20) + ' ' + clean(a.time || '۰۹:۰۰', 8);
  if (tool === 'set_status') return 'وضعیت پرونده: ' + (STATUS[a.status] || a.status);
  return tool;
}

router.post('/agent', wrap(async (req, res) => {
  const b = req.body || {};
  const text = clean(b.text, 2000);
  if (text.length < 3 && !b.image) return res.status(400).json({ error: 'متن یا تصویر ابلاغیه را بفرستید.' });
  if (!ai.isConfigured()) return res.status(503).json({ error: 'کلید هوش مصنوعی (AI_API_KEY) هنوز در Render گذاشته نشده است.' });
  const caseId = Number(b.caseId) || 0;
  if (caseId && !(await accessFor(req, caseId))) return res.status(404).json({ error: 'پرونده پیدا نشد.' });
  const full = isFull(req);
  const cases = (await db.query(full
    ? "SELECT id, title, case_no, stage FROM legal_cases WHERE status = 'open' ORDER BY updated_at DESC LIMIT 40"
    : "SELECT c.id, c.title, c.case_no, c.stage FROM legal_cases c JOIN legal_access a ON a.case_id = c.id AND a.user_id = $1 WHERE c.status = 'open' ORDER BY c.updated_at DESC LIMIT 40", full ? [] : [req.user.id])).rows;
  const t = Jalali.todayIso();
  const sys = [
    'تو منشی حقوقی شرکت «میعاد خودرو» هستی. کاربر متن یا عکس ابلاغیه/رأی/اتفاق پرونده را می‌دهد و تو آن را با ابزارها به اقدام ثبتی تبدیل می‌کنی. هیچ مشاورهٔ حقوقی نده و چیزی از خودت نساز.',
    'قواعد: ۱) فقط چیزهایی که در متن یا تصویر هست را ثبت کن. ۲) تاریخ‌ها شمسی (مثل 1405/09/24)؛ اگر نامشخص است ask_user. ۳) ابلاغیهٔ دارای مهلت: add_notice با deadline_jalali. ۴) جلسهٔ دادرسی: add_event با ساعت. ۵) اگر پروندهٔ مربوط روشن نیست از case_id بپرس؛ فقط از شناسه‌های فهرست زیر استفاده کن.',
    caseId ? 'کاربر روی پروندهٔ شمارهٔ ' + caseId + ' کار می‌کند؛ case_id را همین بگذار.' : 'پرونده انتخاب نشده است.',
    'امروز: ' + t + ' = ' + Jalali.format(t).replace(/[۰-۹]/g, (d) => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d)),
    'پرونده‌های باز:\n' + (cases.map((c) => `${c.id}: ${c.title}${c.case_no ? ' (' + c.case_no + ')' : ''}${c.stage ? ' — ' + c.stage : ''}`).join('\n') || '(هنوز نیست)')
  ].join('\n');
  const content = [{ type: 'text', text: text || 'این تصویر را ثبت کن.' }];
  const img = String(b.image || '');
  if (img) {
    if (!/^data:image\/(jpeg|png|webp);base64,/.test(img) || img.length > 2600 * 1024) return res.status(400).json({ error: 'تصویر نامعتبر یا بزرگ است.' });
    content.push({ type: 'image_url', image_url: { url: img } });
  }
  let out;
  try { out = await ai.chat({ messages: [{ role: 'system', content: sys }, { role: 'user', content: img ? content : text }], tools: LTOOLS }); }
  catch (e) { return res.status(502).json({ error: e.message }); }
  const actions = [], notes = [];
  out.calls.forEach((c, i) => {
    if (c.name === 'ask_user') { notes.push(clean(c.args.question, 300)); return; }
    if (!LTOOLS.some((x) => x.name === c.name)) return;
    const args = Object.assign({}, c.args);
    if (caseId && c.name !== 'create_case') args.case_id = caseId;
    actions.push({ id: i + 1, tool: c.name, args, summary: summarizeAction(c.name, args) });
  });
  let reply = out.text;
  if (notes.length) reply = (reply ? reply + '\n' : '') + notes.join('\n');
  if (!reply && actions.length) reply = 'این موارد آماده ثبت است؛ بررسی و تأیید کنید.';
  if (!reply) reply = 'متوجه نشدم؛ لطفاً دقیق‌تر بگویید.';
  res.json({ reply, actions });
}));

// اجرای اقدام‌های تأییدشده (همهٔ ورودی‌ها دوباره بررسی می‌شود)
router.post('/agent/apply', wrap(async (req, res) => {
  const list = Array.isArray((req.body || {}).actions) ? req.body.actions.slice(0, 10) : [];
  const done = [], failed = [];
  for (const act of list) {
    const a = act.args || {};
    try {
      if (act.tool === 'create_case') {
        if (!isFull(req)) throw new Error('ثبت پروندهٔ جدید فقط برای واحد حقوقی و مدیر است.');
        const id = await createCase(req.user.id, { title: a.title, kind: a.kind, caseNo: a.case_no, court: a.court, ourRole: a.our_role, counterparty: a.counterparty, amount: a.amount, summary: a.summary });
        done.push({ tool: act.tool, caseId: id });
        continue;
      }
      const caseId = Number(a.case_id);
      const acc = caseId ? await accessFor(req, caseId) : null;
      if (!acc || !acc.edit) throw new Error('برای این پرونده دسترسی ثبت ندارید یا پرونده مشخص نیست.');
      if (act.tool === 'add_step') await addStep(caseId, req.user.id, { date: a.date_jalali, kind: a.kind, title: a.title, text: a.text, stageAfter: a.stage_after });
      else if (act.tool === 'add_notice') await addNotice(caseId, req.user.id, { direction: a.direction, kind: a.kind, number: a.number, noticeDate: a.notice_date_jalali, deadlineDate: a.deadline_jalali, summary: a.summary });
      else if (act.tool === 'add_event') await addEvent(caseId, req.user.id, { kind: a.kind, title: a.title, date: a.date_jalali, time: a.time, place: a.place, needsPresence: a.needs_presence });
      else if (act.tool === 'set_status') await setStatus(caseId, { status: a.status, result: a.result });
      else throw new Error('اقدام نامعتبر است.');
      done.push({ tool: act.tool, caseId });
    } catch (e) { failed.push({ tool: act.tool, error: e.message }); }
  }
  res.json({ done, failed });
}));

// ---------- یادآور خودکار ----------
let reminding = false;
async function recipientsFor(caseId) {
  return (await db.query(
    `SELECT DISTINCT u.id, u.phone, u.full_name FROM users u LEFT JOIN roles r ON r.id = u.role_id
     WHERE u.active = TRUE AND u.role IN ('admin', 'staff') AND (u.role = 'admin' OR r.permissions ? 'legal' OR u.id IN (SELECT user_id FROM legal_access WHERE case_id = $1))`, [caseId])).rows;
}
async function sendReminders() {
  if (reminding) return;
  reminding = true;
  try {
    const rows = (await db.query(
      `SELECT ${EVENT_SQL}, c.title AS case_title, c.case_no, extract(epoch FROM (e.at - now())) / 3600.0 AS hrs
       FROM legal_events e JOIN legal_cases c ON c.id = e.case_id WHERE NOT e.done AND e.at > now() AND e.at <= now() + interval '72 hours'`)).rows;
    for (const e of rows) {
      const left = Number(e.hrs);
      const due = REMIND_HOURS.filter((h) => left <= h);
      if (!due.length) continue;
      const tight = Math.min.apply(null, due);
      const sent = (await db.query('SELECT hours FROM legal_reminders WHERE event_id = $1', [Number(e.id)])).rows.map((r) => Number(r.hours));
      if (sent.includes(tight)) continue;
      // آستانه‌های بزرگ‌تر هم ثبت می‌شود تا دوباره نیایند
      for (const h of due) await db.query('INSERT INTO legal_reminders (event_id, hours) VALUES ($1, $2) ON CONFLICT DO NOTHING', [Number(e.id), h]);
      if (!sent.length || tight < Math.min.apply(null, sent)) {
        const when = faDate(e.ldate) + ' ساعت ' + e.ltime;
        const title = (EVENT_LABEL[e.kind] || 'رویداد') + ' حقوقی ' + (tight <= 3 ? 'تا چند ساعت دیگر' : tight <= 24 ? 'فردا/امروز' : 'تا سه روز دیگر') + ': ' + e.title;
        const body = 'پرونده: ' + e.case_title + (e.case_no ? ' (' + e.case_no + ')' : '') + ' — ' + when + (e.place ? ' — ' + e.place : '') + (isT(e.needs_presence) ? ' — نیاز به حضور' : '');
        for (const u of await recipientsFor(Number(e.case_id))) {
          await db.query('INSERT INTO unit_notifications (user_id, kind, title, body, link) VALUES ($1, $2, $3, $4, $5)', [Number(u.id), 'legal_event', title, body, '/admin/legal.html#case-' + Number(e.case_id)]);
          const ph = normalizePhone(u.phone);
          if (ph && sms.isConfigured()) { try { await sms.sendSms(ph, 'میعاد خودرو - یادآوری حقوقی: ' + e.title + ' | ' + e.case_title + ' | ' + when, 'service'); } catch (err) { /* پیامک خطا داد؛ اعلان سایت ثبت شده است */ } }
        }
      }
    }
  } finally { reminding = false; }
}

module.exports = { router, ensureSchema, sendReminders };
