'use strict';
const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const db = require('./db');
const { decodeId } = require('./cars');

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

const cache = {};
function template(file) {
  if (!cache[file]) cache[file] = fs.readFileSync(path.join(__dirname, file), 'utf8');
  return cache[file];
}

function esc(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// داده‌های ساخت‌یافته داخل <script>؛ نویسه < حذف می‌شود تا بسته‌شدن تگ ممکن نباشد
function ldJson(obj) {
  return '<script type="application/ld+json">' + JSON.stringify(obj).replace(/</g, '\\u003c') + '</script>';
}

function truncate(s, n) {
  const t = String(s).replace(/\s+/g, ' ').trim();
  return t.length > n ? t.slice(0, n - 1) + '…' : t;
}

// آدرس سایت فقط از تنظیمات خوانده می‌شود، نه از هدر Host درخواست
function baseUrl() {
  try {
    const u = new URL((process.env.PUBLIC_BASE_URL || '').trim());
    return u.protocol === 'https:' ? u.origin : '';
  } catch (e) {
    return '';
  }
}

// تصویر پیش‌نمایش لینک (پیامک، واتساپ، تلگرام، آیمسج). آدرس باید کامل (https) باشد.
function ogImageTags(url, alt, sized) {
  return [
    '<meta property="og:image" content="' + esc(url) + '">',
    '<meta property="og:image:secure_url" content="' + esc(url) + '">',
    // اندازه فقط برای تصویر پیش‌فرض سایت اعلام می‌شود؛ تصویر خودروها اندازهٔ دیگری دارند
    sized ? '<meta property="og:image:type" content="image/jpeg">' : '',
    sized ? '<meta property="og:image:width" content="1200">' : '',
    sized ? '<meta property="og:image:height" content="630">' : '',
    '<meta property="og:image:alt" content="' + esc(alt) + '">',
    '<meta name="twitter:card" content="summary_large_image">',
    '<meta name="twitter:image" content="' + esc(url) + '">'
  ].filter(Boolean).join('\n');
}

function absUrl(u, base) {
  const v = String(u || '').trim();
  if (!v) return '';
  if (/^https:\/\//i.test(v)) return v;
  if (v.startsWith('/') && !v.startsWith('//') && base) return base + v;
  return '';
}

function homeHead(base) {
  if (!base) return '';
  const org = {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    name: 'میعاد خودرو',
    url: base,
    telephone: '+982191690904'
  };
  return [
    '<link rel="canonical" href="' + esc(base) + '/">',
    '<meta property="og:url" content="' + esc(base) + '/">',
    ogImageTags(base + '/og-image.jpg', 'میعاد خودرو', true),
    ldJson(org)
  ].join('\n');
}

// خروجی: { title, head } برای صفحه یک خودروی فعال
function carHead(car, base) {
  const cond = car.car_condition === 'new' ? 'صفر' : 'کارکرده';
  const price = Number(car.price);
  const title = car.title + ' | میعاد خودرو';
  const desc = truncate(
    car.title + (car.model_year ? ' سال ' + car.model_year : '') + ' ' + cond + '، قیمت ' +
      price.toLocaleString('fa-IR') + ' تومان. مشاهده مشخصات و محاسبه اقساط در میعاد خودرو.',
    160
  );
  const tags = [
    '<meta name="description" content="' + esc(desc) + '">',
    '<meta property="og:type" content="product">',
    '<meta property="og:locale" content="fa_IR">',
    '<meta property="og:site_name" content="میعاد خودرو">',
    '<meta property="og:title" content="' + esc(title) + '">',
    '<meta property="og:description" content="' + esc(desc) + '">'
  ];
  // تصویر خودرو؛ اگر نداشت یا آدرسش کامل نبود، تصویر پیش‌فرض سایت
  const own = absUrl(car.image_url, base);
  const img = own || (base ? base + '/og-image.jpg' : '');
  if (img) tags.push(ogImageTags(img, car.title, !own));

  const product = {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: car.title,
    description: truncate(car.description || desc, 300),
    // قیمت در سایت به تومان است و schema.org ریال می‌خواهد
    offers: { '@type': 'Offer', price: String(price * 10), priceCurrency: 'IRR' }
  };
  if (img) product.image = img;
  if (base) {
    const url = base + '/car.html?id=' + car.id;
    tags.push('<link rel="canonical" href="' + esc(url) + '">');
    tags.push('<meta property="og:url" content="' + esc(url) + '">');
    product.offers.url = url;
  }
  tags.push(ldJson(product));
  return { title, head: tags.join('\n') };
}

const router = express.Router();

router.get(['/', '/index.html'], (req, res) => {
  const head = homeHead(baseUrl());
  res.type('html').send(template('index.html').replace('<!--SEO_HEAD-->', () => head));
});

router.get('/car.html', wrap(async (req, res) => {
  const html = template('car.html');
  const id = decodeId(req.query.id);
  let car = null;
  if (id) {
    const r = await db.query(
      `SELECT id, title, car_condition, price, model_year, description, image_url
         FROM cars WHERE id = $1 AND active = TRUE AND (poa_expires_at IS NULL OR poa_expires_at >= current_date) AND (offer_valid_until IS NULL OR offer_valid_until >= current_date)`,
      [id]
    );
    car = r.rows[0] || null;
  }
  if (!car) {
    // خودروی نامعتبر یا غیرفعال: صفحه نمایش داده می‌شود ولی ایندکس نمی‌شود
    return res.status(404).type('html')
      .send(html.replace('<!--SEO_HEAD-->', () => '<meta name="robots" content="noindex">'));
  }
  const seo = carHead(car, baseUrl());
  res.type('html').send(
    html
      .replace('<title>مشخصات خودرو | میعاد خودرو</title>', () => '<title>' + esc(seo.title) + '</title>')
      .replace('<!--SEO_HEAD-->', () => seo.head)
  );
}));

router.get('/robots.txt', (req, res) => {
  const base = baseUrl();
  const lines = ['User-agent: *', 'Allow: /', 'Disallow: /admin/', 'Disallow: /api/'];
  if (base) lines.push('', 'Sitemap: ' + base + '/sitemap.xml');
  res.type('text/plain').send(lines.join('\n') + '\n');
});

router.get('/sitemap.xml', wrap(async (req, res) => {
  const base = baseUrl();
  if (!base) return res.status(404).type('text/plain').send('PUBLIC_BASE_URL تنظیم نشده است.\n');
  const r = await db.query('SELECT id, updated_at FROM cars WHERE active = TRUE AND (poa_expires_at IS NULL OR poa_expires_at >= current_date) AND (offer_valid_until IS NULL OR offer_valid_until >= current_date) ORDER BY id');
  const urls = ['<url><loc>' + esc(base) + '/</loc></url>'];
  r.rows.forEach((c) => {
    urls.push(
      '<url><loc>' + esc(base + '/car.html?id=' + c.id) + '</loc><lastmod>' +
        new Date(c.updated_at).toISOString() + '</lastmod></url>'
    );
  });
  res.type('application/xml').send(
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + urls.join('\n') + '\n</urlset>\n'
  );
}));

module.exports = { router, homeHead, carHead, esc, baseUrl };
