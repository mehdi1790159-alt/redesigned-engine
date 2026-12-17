'use strict';
const db = require('./db');
const sms = require('./sms');

// تاریخچهٔ هر پرونده: چه کسی، چه کاری، چه زمانی (زمان دقیق در دیتابیس ثبت می‌شود)
async function ensureSchema() {
  await db.query(`
    CREATE TABLE IF NOT EXISTS application_events (
      id SERIAL PRIMARY KEY,
      application_id INT NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
      actor_user_id INT REFERENCES users(id) ON DELETE SET NULL,
      actor_kind TEXT NOT NULL DEFAULT 'system' CHECK (actor_kind IN ('customer', 'staff', 'system')),
      kind TEXT NOT NULL,
      detail TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);
  await db.query('CREATE INDEX IF NOT EXISTS application_events_app_idx ON application_events (application_id, id)');
  // ردّ پرونده‌های حذف‌شده: فقط شناسه و چند مشخصه برای پاسخ‌گویی، نه محتوای فرم‌ها
  await db.query(`
    CREATE TABLE IF NOT EXISTS deleted_applications (
      id SERIAL PRIMARY KEY,
      application_id INT NOT NULL,
      car_title TEXT NOT NULL DEFAULT '',
      customer_name TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT '',
      stage TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT '',
      deleted_by INT REFERENCES users(id) ON DELETE SET NULL,
      deleted_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);
  await db.query('ALTER TABLE applications ADD COLUMN IF NOT EXISTS needs_attention BOOLEAN NOT NULL DEFAULT FALSE');
}

// ثبت رویداد؛ خطا نباید کار اصلی را خراب کند
async function log(appId, actorUserId, actorKind, kind, detail) {
  try {
    await db.query(
      'INSERT INTO application_events (application_id, actor_user_id, actor_kind, kind, detail) VALUES ($1, $2, $3, $4, $5)',
      [appId, actorUserId || null, actorKind, kind, String(detail || '').slice(0, 600)]
    );
  } catch (err) {
    console.error('خطای ثبت رویداد:', err && err.code ? err.code : '');
  }
}

function baseUrl() {
  try {
    const u = new URL((process.env.PUBLIC_BASE_URL || '').trim());
    return u.protocol === 'https:' ? u.origin : '';
  } catch (e) {
    return '';
  }
}

// اعلان به مدیر و کارکنان فعال؛ متن بدون اطلاعات شخصی متقاضی
async function notifyStaff(text, perm) {
  try {
    const base = baseUrl();
    if (!base || !sms.isConfigured()) return;
    // مدیر و کارمندانی که نقششان این دسترسی را دارد
    const rows = (await db.query(
      `SELECT u.phone FROM users u LEFT JOIN roles r ON r.id = u.role_id
        WHERE u.active = TRUE AND (u.role = 'admin' OR (u.role = 'staff' AND r.permissions @> to_jsonb($1::text)))`,
      [perm || 'applications_view'])).rows;
    for (const r of rows) {
      try { await sms.sendSms(r.phone, base + '/admin/applications.html\nمیعاد خودرو (کارکنان): ' + text); }
      catch (err) { console.error('خطای پیامک کارکنان:', err && err.code ? err.code : ''); }
    }
  } catch (err) {
    console.error('خطای اعلان کارکنان:', err && err.code ? err.code : '');
  }
}

async function flagAttention(appId, on) {
  try { await db.query('UPDATE applications SET needs_attention = $1 WHERE id = $2', [!!on, appId]); }
  catch (err) { console.error('خطای نشان توجه:', err && err.code ? err.code : ''); }
}

module.exports = { ensureSchema, log, notifyStaff, flagAttention, baseUrl };
