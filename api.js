'use strict';
// فراخوانی API؛ خطا با پیام فارسی سرور پرتاب می‌شود
async function api(path, options) {
  const opts = options || {};
  const res = await fetch(path, {
    method: opts.method || 'GET',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body)
  });
  let data = null;
  try {
    data = await res.json();
  } catch (e) {
    data = null;
  }
  if (!res.ok) {
    const err = new Error((data && data.error) || 'خطا در ارتباط با سرور.');
    err.status = res.status;
    throw err;
  }
  return data;
}

// ساخت عنصر DOM بدون innerHTML (برای جلوگیری از XSS)
function el(tag, attrs, children) {
  const node = document.createElement(tag);
  Object.keys(attrs || {}).forEach((k) => {
    if (k === 'text') node.textContent = attrs[k];
    else if (k === 'class') node.className = attrs[k];
    else node.setAttribute(k, attrs[k]);
  });
  (children || []).forEach((c) => node.appendChild(c));
  return node;
}

function toFa(n) {
  return String(n).replace(/[0-9]/g, (d) => '۰۱۲۳۴۵۶۷۸۹'[d]);
}
