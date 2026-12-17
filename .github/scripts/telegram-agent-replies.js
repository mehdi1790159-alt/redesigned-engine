'use strict';

const fs = require('node:fs');
const crypto = require('node:crypto');

function allowedAdminIds() {
  return new Set(String(process.env.TELEGRAM_ADMIN_IDS || '')
    .split(',').map((id) => id.trim()).filter((id) => /^\d{1,20}$/.test(id)));
}

function allowedGitHubLogins() {
  return new Set(String(process.env.GITHUB_ADMIN_LOGINS || '')
    .split(',')
    .map((login) => login.trim().toLowerCase())
    .filter((login) => /^[a-z0-9-]{1,39}$/.test(login) && !login.startsWith('-') && !login.endsWith('-')));
}

function plainText(value, maxLength = 3900) {
  return Array.from(String(value || '')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .trim()).slice(0, maxLength).join('');
}

function extractDelivery(event, eventName = 'issue_comment') {
  const issue = event && event.issue;
  if (!issue) return null;
  const allowedLogins = allowedGitHubLogins();

  if (eventName === 'issues' && event.action === 'opened' && String(issue.title || '').startsWith('[GROWTH]')) {
    const userIds = [...allowedAdminIds()];
    const report = plainText(issue.body, 3400);
    const author = String(issue.user && issue.user.login || '').toLowerCase();
    if (!userIds.length || !report || !allowedLogins.has(author)) return null;
    const link = plainText(issue.html_url, 300);
    return {
      userIds,
      text: plainText(`گزارش روزانهٔ مدیر ایجنت‌ها\n${report}\n\n${link}`)
    };
  }

  const comment = event && event.comment;
  if (eventName !== 'issue_comment' || !comment || !String(issue.title || '').startsWith('[TELEGRAM]')) return null;
  const author = String(comment.user && comment.user.login || '').toLowerCase();
  if (!allowedLogins.has(author)) return null;

  const issueBody = String(issue.body || '');
  const requestId = issueBody.match(/^TG_MANAGER_REQUEST_ID:\s*([a-f0-9-]{36})\s*$/m)?.[1];
  const userId = issueBody.match(/^TG_TELEGRAM_USER_ID:\s*(\d{1,20})\s*$/m)?.[1];
  const signature = issueBody.match(/^TG_REPLY_SIGNATURE:\s*([a-f0-9]{64})\s*$/m)?.[1];
  const secret = process.env.TELEGRAM_WEBHOOK_SECRET || '';
  if (!requestId || !userId || !signature || !secret || !allowedAdminIds().has(userId)) return null;
  const expected = crypto.createHmac('sha256', secret).update(`${requestId}:${userId}`).digest('hex');
  const receivedBytes = Buffer.from(signature, 'hex');
  const expectedBytes = Buffer.from(expected, 'hex');
  if (receivedBytes.length !== expectedBytes.length || !crypto.timingSafeEqual(receivedBytes, expectedBytes)) return null;

  const marker = `[TG_MANAGER_REPLY:${requestId}]`;
  const commentBody = String(comment.body || '');
  if (!commentBody.startsWith(marker)) return null;

  const text = plainText(commentBody.slice(marker.length));
  return text ? { userIds: [userId], text } : null;
}

async function main() {
  const eventPath = process.env.GITHUB_EVENT_PATH;
  if (!eventPath) throw new Error('GitHub event payload is unavailable.');
  const event = JSON.parse(fs.readFileSync(eventPath, 'utf8'));
  const eventName = process.env.GITHUB_EVENT_NAME || 'issue_comment';
  const delivery = extractDelivery(event, eventName);
  if (!delivery) return;

  const token = process.env.TELEGRAM_BOT_TOKEN || '';
  if (!token) throw new Error('Telegram bot token is not configured.');

  for (const userId of delivery.userIds) {
    let response;
    try {
      response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          chat_id: userId,
          text: delivery.text,
          disable_web_page_preview: true
        }),
        signal: AbortSignal.timeout(10000),
        redirect: 'error'
      });
    } catch {
      throw new Error('Telegram API is unreachable.');
    }
    let result;
    try { result = await response.json(); } catch { result = null; }
    if (!response.ok || !result || result.ok !== true) {
      throw new Error(`Telegram delivery failed (${response.status}).`);
    }
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err && err.message ? err.message : 'Telegram reply delivery failed.');
    process.exitCode = 1;
  });
}

module.exports = { extractDelivery };
