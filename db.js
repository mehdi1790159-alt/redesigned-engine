'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { Pool } = require('pg');
const config = require('./config');

// تنظیمات SSL فقط از متغیرهای DB_SSL و DB_SSL_CA خوانده می‌شود؛ پارامترهای ssl داخل آدرس حذف می‌شوند
// چون کتابخانه pg آن‌ها را بر تنظیمات صریح ترجیح می‌دهد و ممکن است بررسی گواهی را سست کند.
function buildPoolConfig() {
  const cfg = { max: config.dbPoolMax };
  let cs = config.databaseUrl;
  if (cs) {
    try {
      const u = new URL(cs);
      ['sslmode', 'sslrootcert', 'sslcert', 'sslkey', 'ssl'].forEach((k) => u.searchParams.delete(k));
      cs = u.toString();
    } catch (e) {
      /* آدرس همان‌طور که هست استفاده می‌شود */
    }
    cfg.connectionString = cs;
  }
  if (config.dbSslCa) cfg.ssl = { ca: config.dbSslCa, rejectUnauthorized: true };
  else if (config.dbSsl) cfg.ssl = { rejectUnauthorized: true };
  return cfg;
}

const pool = new Pool(buildPoolConfig());

pool.on('error', (err) => {
  console.error('خطای اتصال دیتابیس:', err.code || err.message);
});

function query(text, params) {
  return pool.query(text, params);
}

async function migrate() {
  const sql = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
  await pool.query(sql);
}

async function ensureAdmin(phone) {
  if (!phone) return;
  await pool.query(
    `INSERT INTO users (phone, role, active) VALUES ($1, 'admin', TRUE)
     ON CONFLICT (phone) DO UPDATE SET role = 'admin', active = TRUE`,
    [phone]
  );
}

async function cleanup() {
  await pool.query(`DELETE FROM otp_codes WHERE created_at < now() - interval '1 day'`);
  await pool.query(`DELETE FROM sessions WHERE expires_at < now()`);
}

module.exports = { pool, query, migrate, ensureAdmin, cleanup };
