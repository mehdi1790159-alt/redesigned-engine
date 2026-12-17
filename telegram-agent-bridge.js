'use strict';

const crypto = require('node:crypto');
const express = require('express');
const db = require('./db');
const {
  cleanText,
  getRequestId,
  getTranscript,
  appendConversation,
  requestBody,
  verifyWebhookSecret
} = require('./telegram-agent-utils');

const router = express.Router();

function adminIds() {
  return new Set(String(process.env.TELEGRAM_ADMIN_IDS || '')
    .split(',').map((id) => id.trim()).filter((id) => /^\d{1,20}$/.test(id)));
}

function githubAdminLogins() {
  return new Set(String(process.env.GITHUB_ADMIN_LOGINS || '')
    .split(',')
    .map((login) => login.trim().toLowerCase())
    .filter((login) => /^[a-z0-9-]{1,39}$/.test(login) && !login.startsWith('-') && !login.endsWith('-')));
}

function webhookAuthorized(req) {
  const expected = process.env.TELEGRAM_WEBHOOK_SECRET || '';
  const received = req.get('x-telegram-bot-api-secret-token') || '';
  return verifyWebhookSecret(received, expected);
}

async function telegramRequest(method, payload) {
  const token = process.env.TELEGRAM_BOT_TOKEN || '';
  if (!token) throw new Error('Telegram is not configured.');
  let response;
  try {
    response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(10000),
      redirect: 'error'
    });
  } catch {
    throw new Error('Telegram API is unreachable.');
  }
  let result;
  try { result = await response.json(); } catch { result = null; }
  if (!response.ok || !result || result.ok !== true) {
    throw new Error(`Telegram API request failed (${response.status}).`);
  }
  return result.result;
}

async function sendTelegramMessage(chatId, text) {
  await telegramRequest('sendMessage', {
    chat_id: chatId,
    text: cleanText(text, 3900),
    disable_web_page_preview: true
  });
}

function githubRepository() {
  const value = process.env.GITHUB_REPOSITORY || 'mehdi1790159-alt/masirno-app';
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(value)) {
    throw new Error('GitHub repository configuration is invalid.');
  }
  return value;
}

async function githubRequest(path, method = 'GET', body) {
  const token = process.env.GITHUB_ISSUES_TOKEN || '';
  if (!token) throw new Error('GitHub issue access is not configured.');
  let response;
  try {
    response = await fetch(`https://api.github.com${path}`, {
      method,
      headers: {
        accept: 'application/vnd.github+json',
        authorization: `Bearer ${token}`,
        'x-github-api-version': '2022-11-28',
        ...(body ? { 'content-type': 'application/json' } : {})
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(15000),
      redirect: 'error'
    });
  } catch {
    throw new Error('GitHub API is unreachable.');
  }
  let result;
  try { result = await response.json(); } catch { result = null; }
  if (!response.ok || !result) {
    throw new Error(`GitHub issue request failed (${response.status}).`);
  }
  return result;
}

async function previousConversation(userId) {
  const row = (await db.query(
    'SELECT issue_number FROM telegram_agent_threads WHERE telegram_user_id = $1',
    [userId]
  )).rows[0];
  if (!row) return '';

  const repoPath = githubRepository().split('/').map(encodeURIComponent).join('/');
  const issue = await githubRequest(`/repos/${repoPath}/issues/${row.issue_number}`);
  const comments = await githubRequest(`/repos/${repoPath}/issues/${row.issue_number}/comments?per_page=100`);
  const requestId = getRequestId(issue.body);
  const allowedLogins = githubAdminLogins();
  let latestReply = '';
  if (Array.isArray(comments) && requestId) {
    const marker = `[TG_MANAGER_REPLY:${requestId}]`;
    for (const comment of comments) {
      if (!allowedLogins.has(String(comment.user && comment.user.login || '').toLowerCase())) continue;
      const body = String(comment.body || '');
      if (body.startsWith(marker)) latestReply = body.slice(marker.length).trim();
    }
  }
  return appendConversation(getTranscript(issue.body), latestReply, '');
}

async function claimUpdate(updateId) {
  const inserted = await db.query(
    `INSERT INTO telegram_agent_updates (update_id, status)
     VALUES ($1, 'processing')
     ON CONFLICT (update_id) DO NOTHING
     RETURNING update_id`,
    [updateId]
  );
  if (inserted.rows[0]) return 'claimed';

  const existing = (await db.query(
    'SELECT status, updated_at FROM telegram_agent_updates WHERE update_id = $1',
    [updateId]
  )).rows[0];
  if (!existing || existing.status === 'done') return 'done';
  if (existing.status === 'processing' && Date.now() - new Date(existing.updated_at).getTime() < 5 * 60 * 1000) {
    return 'processing';
  }

  const retried = await db.query(
    `UPDATE telegram_agent_updates SET status = 'processing', updated_at = now()
     WHERE update_id = $1
       AND (status = 'failed' OR (status = 'processing' AND updated_at < now() - interval '5 minutes'))
     RETURNING update_id`,
    [updateId]
  );
  return retried.rows[0] ? 'claimed' : 'processing';
}

async function finishUpdate(updateId, status, issueNumber = null) {
  await db.query(
    'UPDATE telegram_agent_updates SET status = $2, issue_number = $3, updated_at = now() WHERE update_id = $1',
    [updateId, status, issueNumber]
  );
}

async function processMessage(update, message) {
  const userId = String(message.from && message.from.id || '');
  const chatId = String(message.chat && message.chat.id || '');
  if (!/^\d{1,20}$/.test(userId) || !message.chat || message.chat.type !== 'private' || chatId !== userId) return 'done';

  const text = cleanText(message.text);
  const isCommand = /^\/(?:id|start|help)(?:@\w+)?$/.test(text);
  const isAdmin = adminIds().has(userId);
  if (!isAdmin && !isCommand) return 'done';

  const updateId = String(update.update_id);
  if (!/^\d{1,20}$/.test(updateId)) return 'done';
  const claim = await claimUpdate(updateId);
  if (claim !== 'claimed') return claim;
  try {
    if (isCommand) {
      const reply = isAdmin
        ? `ربات به سامانهٔ مدیر ایجنت‌ها متصل است.\nشناسهٔ تلگرام شما: ${userId}\nدرخواست یا نام گزارش را به‌صورت پیام متنی ارسال کنید.`
        : `این شناسه هنوز دسترسی ندارد: ${userId}\nبرای فعال‌سازی، شناسه را فقط از مسیر امن به مدیر سامانه بدهید.`;
      await sendTelegramMessage(chatId, reply);
      await finishUpdate(updateId, 'done');
      return 'done';
    }
    if (!text) {
      await sendTelegramMessage(chatId, 'لطفاً درخواست را به‌صورت متن ارسال کنید.');
      await finishUpdate(updateId, 'done');
      return 'done';
    }

    const transcript = appendConversation(await previousConversation(userId), '', text);
    const requestId = crypto.randomUUID();
    const repoPath = githubRepository().split('/').map(encodeURIComponent).join('/');
    const signature = crypto.createHmac('sha256', process.env.TELEGRAM_WEBHOOK_SECRET)
      .update(`${requestId}:${userId}`).digest('hex');
    const issue = await githubRequest(`/repos/${repoPath}/issues`, 'POST', {
      title: `[TELEGRAM] درخواست مدیر #${userId}`,
      body: requestBody(requestId, userId, updateId, signature, transcript)
    });
    if (!Number.isInteger(issue.number) || !issue.html_url) {
      throw new Error('GitHub did not return a valid issue.');
    }
    await db.query(
      `INSERT INTO telegram_agent_threads (telegram_user_id, issue_number, updated_at)
       VALUES ($1, $2, now())
       ON CONFLICT (telegram_user_id)
       DO UPDATE SET issue_number = EXCLUDED.issue_number, updated_at = now()`,
      [userId, issue.number]
    );
    await finishUpdate(updateId, 'done', issue.number);
    try {
      await sendTelegramMessage(chatId, `درخواست به مدیر ایجنت‌ها ارجاع شد. پاسخ در همین گفتگو ارسال می‌شود.\n${issue.html_url}`);
    } catch {
      console.error('خطای ارسال تأیید دریافت درخواست تلگرام.');
    }
    return 'done';
  } catch (err) {
    try {
      await finishUpdate(updateId, 'failed');
    } catch {
      console.error('خطای ثبت وضعیت درخواست تلگرام.');
    }
    throw err;
  }
}

router.post('/webhook', async (req, res) => {
  if (!webhookAuthorized(req)) return res.sendStatus(401);
  if (!process.env.TELEGRAM_BOT_TOKEN) {
    return res.status(503).json({ error: 'اتصال ربات کامل پیکربندی نشده است.' });
  }
  const update = req.body || {};
  const message = update.message;
  if (!Number.isInteger(update.update_id) || !message || typeof message !== 'object') return res.sendStatus(200);
  try {
    const status = await processMessage(update, message);
    if (status === 'processing') return res.sendStatus(503);
    return res.sendStatus(200);
  } catch (err) {
    console.error('خطای پل تلگرام:', err && err.message ? err.message : 'unknown');
    return res.sendStatus(500);
  }
});

async function ensureSchema() {
  await db.query(`
    CREATE TABLE IF NOT EXISTS telegram_agent_threads (
      telegram_user_id BIGINT PRIMARY KEY,
      issue_number INT NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`);
  await db.query(`
    CREATE TABLE IF NOT EXISTS telegram_agent_updates (
      update_id BIGINT PRIMARY KEY,
      status TEXT NOT NULL CHECK (status IN ('processing', 'done', 'failed')),
      issue_number INT,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`);
}

async function registerWebhook() {
  const token = process.env.TELEGRAM_BOT_TOKEN || '';
  const secret = process.env.TELEGRAM_WEBHOOK_SECRET || '';
  const base = (process.env.PUBLIC_BASE_URL || '').replace(/\/+$/, '');
  if (!token || secret.length < 32 || !/^https:\/\/[A-Za-z0-9.-]+(?::\d+)?$/.test(base)
    || !/^[A-Za-z0-9_-]{32,256}$/.test(secret)) {
    throw new Error('Set TELEGRAM_BOT_TOKEN, TELEGRAM_WEBHOOK_SECRET and an HTTPS PUBLIC_BASE_URL first.');
  }
  const url = `${base}/api/telegram/webhook`;
  const current = await telegramRequest('getWebhookInfo', {});
  if (current && current.url && current.url !== url) {
    throw new Error('The Telegram bot already has a different webhook configured.');
  }
  await telegramRequest('setWebhook', {
    url,
    secret_token: secret,
    allowed_updates: ['message'],
    drop_pending_updates: false
  });
  console.log('Telegram webhook registered.');
}

if (require.main === module) {
  if (process.argv[2] !== 'set-webhook') {
    console.error('Usage: node telegram-agent-bridge.js set-webhook');
    process.exitCode = 2;
  } else {
    registerWebhook().catch(() => {
      console.error('Telegram webhook registration failed; check the configured environment variables and Telegram API access.');
      process.exitCode = 1;
    });
  }
}

module.exports = {
  router,
  ensureSchema,
  registerWebhook,
};
