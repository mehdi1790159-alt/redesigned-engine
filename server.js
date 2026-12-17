'use strict';
const path = require('node:path');
const express = require('express');
const config = require('./config');
const db = require('./db');
const auth = require('./auth');
const plans = require('./plans');
const cars = require('./cars');
const catalog = require('./catalog');
const events = require('./events');
const perms = require('./permissions');
const caseflow = require('./caseflow');
const support = require('./support');
const novatel = require('./novatel');
const ivr = require('./ivr');
const operator = require('./operator');
const checklists = require('./checklists');
const finance = require('./finance');
const chatbot = require('./chatbot');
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
app.use('/api/admin/cars/:id/images', auth.loadSession, perms.loadPermissions, perms.requirePermission('cars_plans'), express.json({ limit: '800kb' }));
app.use('/api/admin/plan-requirements', auth.loadSession, perms.loadPermissions, perms.requirePermission('cars_plans'), express.json({ limit: '2400kb' }));
app.use('/api/my/applications/:id/documents', express.json({ limit: '2600kb' }));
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
app.use('/api', perms.loadPermissions);
app.use('/api/auth', auth.router);

app.get('/api/me', (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'وارد نشده‌اید.' });
  res.json({ phone: req.user.phone, role: req.user.role, portal: req.user.portal, hasPassword: !!req.user.has_password, permissions: req.user.permissions || [] });
});

app.use('/api', plans.publicRouter);
app.use('/api/admin/plans', perms.requirePermission('cars_plans'), plans.adminRouter);
app.use('/api', cars.publicRouter);
app.use('/api/admin/cars', perms.requirePermission('cars_plans'), cars.adminRouter);
app.use('/api', catalog.publicRouter);
app.use('/api/admin/finance', auth.requireStaffRole(['admin', 'staff']), finance.adminRouter);
app.use('/api/admin/operator', perms.requirePermission('catalog_leads'), operator.router);
app.use('/api/admin/catalog-requests', perms.requirePermission('catalog_leads'), catalog.adminRouter);
app.use('/api/admin/roles', auth.requireStaffRole(['admin']), perms.rolesRouter);
app.use('/api/admin/staff', auth.requireStaffRole(['admin']), perms.staffRouter);

app.use('/api/admin/plan-requirements', perms.requirePermission('cars_plans'), reqs.adminRouter);
app.use('/api', apps.customerRouter);
app.use('/api', appForms.customerRouter);
app.use('/api', caseflow.customerRouter);
app.use('/api', support.customerRouter);
app.use('/api', finance.customerRouter);
app.use('/api', chatbot.publicRouter);
app.use('/api/admin/applications', auth.requireStaffRole(['admin', 'staff']), apps.adminRouter);
app.use('/api/admin/applications', auth.requireStaffRole(['admin', 'staff']), appForms.adminRouter);
app.use('/api/admin/applications', auth.requireStaffRole(['admin', 'staff']), caseflow.adminRouter);
app.use('/api/admin/applications', auth.requireStaffRole(['admin', 'staff']), checklists.router);
app.use('/api/admin/chat', auth.requireStaffRole(['admin']), chatbot.adminRouter);
app.use('/api/admin/support', auth.requireStaffRole(['admin', 'staff']), support.adminRouter);
app.use('/api/novatel/ivr', ivr.router);
app.use('/api/novatel', novatel.hookRouter);
app.use('/api/admin/calls', perms.requirePermission('applications_view', 'followup', 'catalog_leads'), novatel.adminRouter);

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
  '/css/home.css': 'home.css',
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
  '/admin/roles.html': 'admin-roles.html',
  '/js/admin-roles.js': 'admin-roles.js',
  '/admin/staff.html': 'admin-staff.html',
  '/js/admin-staff.js': 'admin-staff.js',
  '/js/admin-applications.js': 'admin-applications.js',
  '/docs.html': 'docs.html',
  '/js/docs.js': 'docs.js',
  '/contract.html': 'contract.html',
  '/js/contract.js': 'contract.js',
  '/js/admin-case.js': 'admin-case.js',
  '/js/chat-widget.js': 'chat-widget.js',
  '/js/anim.js': 'anim.js',
  '/js/car-options.js': 'car-options.js',
  '/js/request-form.js': 'request-form.js',
  '/admin/chat.html': 'admin-chat.html',
  '/js/admin-chat.js': 'admin-chat.js',
  '/js/admin-gallery.js': 'admin-gallery.js',
  '/support.html': 'support.html',
  '/js/support.js': 'support-page.js',
  '/admin/support.html': 'admin-support.html',
  '/admin/operator.html': 'admin-operator.html',
  '/js/admin-operator.js': 'admin-operator.js',
  '/js/admin-checklists.js': 'admin-checklists.js',
  '/js/jalali.js': 'jalali.js',
  '/admin/finance.html': 'admin-finance.html',
  '/js/admin-finance.js': 'admin-finance.js',
  '/js/admin-costs.js': 'admin-costs.js',
  '/admin/calls.html': 'admin-calls.html',
  '/js/admin-calls.js': 'admin-calls.js',
  '/js/admin-calls-page.js': 'admin-calls-page.js',
  '/js/admin-support.js': 'admin-support.js',
  '/logo.jpg': 'logo.jpg',
  '/bg.jpg': 'bg.jpg',
  '/hero-d.jpg': 'hero-d.jpg',
  '/hero-rtl.jpg': 'hero-rtl.jpg',
  '/panel.jpg': 'panel.jpg',
  '/hero-m.jpg': 'hero-m.jpg',
  '/js/home-extra.js': 'home-extra.js',
  '/favicon.png': 'favicon.png',
  '/process.html': 'process.html',
  '/js/contact.js': 'contact.js',
  '/admin/sms.html': 'admin-sms.html',
  '/js/admin-sms.js': 'admin-sms.js',
  '/terms.html': 'terms.html',
  '/privacy.html': 'privacy.html',
  '/contact.html': 'contact.html',
  '/withdrawal.html': 'withdrawal.html'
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
  await perms.ensureSchema();
  await cars.ensureSchema();
  await catalog.ensureSchema();
  await reqs.ensureSchema();
  await apps.ensureSchema();
  await events.ensureSchema();
  await appForms.ensureSchema();
  await caseflow.ensureSchema();
  await support.ensureSchema();
  await chatbot.ensureSchema();
  await novatel.ensureSchema();
  await ivr.ensureSchema();
  await checklists.ensureSchema();
  await finance.ensureSchema();
  await db.ensureAdmin(config.adminPhone);
  await db.cleanup();
  setInterval(() => caseflow.expireReservations(), 10 * 60 * 1000).unref();
  setInterval(() => finance.sendReminders(), 6 * 60 * 60 * 1000).unref();
  setInterval(() => db.cleanup().catch(() => {}), 60 * 60 * 1000).unref();
  app.listen(config.port, () => {
    console.log('میعاد خودرو روی پورت ' + config.port + ' اجرا شد.');
  });
}

start().catch((err) => {
  console.error('اجرای سرور ناموفق بود:', err && err.message ? err.message : err);
  process.exit(1);
});
