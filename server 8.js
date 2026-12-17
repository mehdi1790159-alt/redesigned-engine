'use strict';
const path = require('node:path');
const express = require('express');
const config = require('./config');
const db = require('./db');
const auth = require('./auth');
const plans = require('./plans');
const cars = require('./cars');
const catalog = require('./catalog');
const apps = require('./applications');
const reqs = require('./requirements');
const appForms = require('./application-forms');
const seo = require('./seo');

const app = express();
if (config.trustProxy) app.set('trust proxy', config.trustProxy);
app.disable('x-powered-by');

// هدرهای امنیتی
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  // صفحه‌های ورود، مدیریت و API نباید در نتایج جستجو بیایند
  if (req.path.startsWith('/admin/') || req.path.startsWith('/api/') || req.path === '/login.html' || req.path === '/panel.html' || req.path === '/fill.html') {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  }
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; img-src 'self' data: https:; style-src 'self'; script-src 'self'; frame-ancestors 'none'; form-action 'self'"
  );
  next();
});

// بارگذاری تصویر فرم (تا چند صد کیلوبایت) فقط برای مدیر واردشده و فقط در همین مسیر
app.use('/api/admin/plan-requirements', auth.loadSession, auth.requireStaffRole(['admin']), express.json({ limit: '2400kb' }));
app.use('/api/my/applications', express.json({ limit: '250kb' }));
app.use(express.json({ limit: '20kb' }));

// درخواست‌های تغییردهنده باید از همین دامنه بیایند (محافظت در برابر CSRF، علاوه بر SameSite)
app.use('/api', (req, res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const origin = req.get('origin');
  if (origin) {
    let host = '';
    try {
      host = new URL(origin).host;
    } catch (e) {
      host = '';
    }
    if (host !== req.get('host')) {
      return res.status(403).json({ error: 'درخواست نامعتبر است.' });
    }
  }
  if (!req.is('application/json')) {
    return res.status(415).json({ error: 'فقط JSON پذیرفته می‌شود.' });
  }
  next();
});

app.use('/api', auth.loadSession);
app.use('/api/auth', auth.router);

app.get('/api/me', (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'وارد نشده‌اید.' });
  res.json({ phone: req.user.phone, role: req.user.role, portal: req.user.portal, hasPassword: !!req.user.has_password });
});

app.use('/api', plans.publicRouter);
app.use('/api/admin/plans', auth.requireStaffRole(['admin']), plans.adminRouter);
app.use('/api', cars.publicRouter);
app.use('/api/admin/cars', auth.requireStaffRole(['admin']), cars.adminRouter);
app.use('/api', catalog.publicRouter);
app.use('/api/admin/catalog-requests', auth.requireStaffRole(['admin']), catalog.adminRouter);

app.use('/api/admin/plan-requirements', auth.requireStaffRole(['admin']), reqs.adminRouter);
app.use('/api', apps.customerRouter);
app.use('/api', appForms.customerRouter);
app.use('/api/admin/applications', auth.requireStaffRole(['admin', 'staff']), apps.adminRouter);
app.use('/api/admin/applications', auth.requireStaffRole(['admin', 'staff']), appForms.adminRouter);

app.use('/api', (req, res) => res.status(404).json({ error: 'پیدا نشد.' }));

// صفحه نخست، صفحه خودرو، robots.txt و sitemap.xml (با متاتگ‌های سئو)
app.use(seo.router);

// در این نسخه همه فایل‌ها کنار هم‌اند؛ پس فقط این فهرست مجاز سرو می‌شود (آدرس ← نام فایل)
// تا کد سرور و فایل‌های تنظیمات هرگز از بیرون قابل دریافت نباشند.
const STATIC_FILES = {
  '/': 'index.html',
  '/index.html': 'index.html',
  '/login.html': 'login.html',
  '/admin/plans.html': 'plans.html',
  '/css/app.css': 'app.css',
  '/js/api.js': 'api.js',
  '/js/login.js': 'login.js',
  '/js/plans.js': 'admin-plans.js',
  '/car.html': 'car.html',
  '/admin/cars.html': 'admin-cars.html',
  '/js/home.js': 'home.js',
  '/js/car.js': 'car.js',
  '/js/calc.js': 'calc.js',
  '/js/admin-cars.js': 'admin-cars.js',
  '/admin/leads.html': 'admin-leads.html',
  '/js/admin-leads.js': 'admin-leads.js',
  '/admin/requirements.html': 'admin-requirements.html',
  '/js/admin-requirements.js': 'admin-requirements.js',
  '/fill.html': 'fill.html',
  '/js/fill.js': 'fill.js',
  '/js/formcanvas.js': 'formcanvas.js',
  '/panel.html': 'panel.html',
  '/js/panel.js': 'panel.js',
  '/js/labels.js': 'labels.js',
  '/admin/applications.html': 'admin-applications.html',
  '/js/admin-applications.js': 'admin-applications.js'
};
app.get(Object.keys(STATIC_FILES), (req, res) => {
  res.sendFile(path.join(__dirname, STATIC_FILES[req.path]));
});

// خطای کلی (جزئیات داخلی به کاربر نشان داده نمی‌شود)
app.use((err, req, res, next) => {
  if (err && err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'ورودی نامعتبر است.' });
  }
  if (err && err.type === 'entity.too.large') {
    return res.status(413).json({ error: 'حجم اطلاعات ارسالی زیاد است.' });
  }
  console.error('خطای سرور:', err && err.code ? err.code : '', err && err.message ? err.message : '');
  if (res.headersSent) return next(err);
  res.status(500).json({ error: 'خطای داخلی سرور.' });
});

async function start() {
  await db.migrate();
  await cars.ensureSchema();
  await catalog.ensureSchema();
  await reqs.ensureSchema();
  await apps.ensureSchema();
  await appForms.ensureSchema();
  await db.ensureAdmin(config.adminPhone);
  await db.cleanup();
  setInterval(() => db.cleanup().catch(() => {}), 60 * 60 * 1000).unref();
  app.listen(config.port, () => {
    console.log('مسیرنو روی پورت ' + config.port + ' اجرا شد.');
  });
}

start().catch((err) => {
  console.error('اجرای سرور ناموفق بود:', err && err.message ? err.message : err);
  process.exit(1);
});
