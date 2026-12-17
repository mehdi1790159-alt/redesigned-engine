'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const bridge = require('./telegram-agent-utils');
const { install } = require('./telegram-agent-install');
const { extractDelivery } = require('./.github/scripts/telegram-agent-replies');

test('conversation context carries the previous answer and latest request', () => {
  const context = bridge.appendConversation('مدیر شرکت: گزارش سئو را بده', 'گزارش آماده است', 'وضعیت تبلیغات چطور است؟');
  assert.match(context, /مدیر: گزارش آماده است/);
  assert.match(context, /مدیر شرکت: وضعیت تبلیغات چطور است؟/);
});

test('Telegram request issue includes stable markers for the manager and reply bridge', () => {
  const id = 'a5a9a2c6-9dd4-4d7f-8acf-3b4e56a9e3b2';
  const body = bridge.requestBody(id, '123456789', '987654321', 'a'.repeat(64), 'مدیر شرکت: گزارش روزانه');
  assert.equal(bridge.getRequestId(body), id);
  assert.match(body, /^TG_TELEGRAM_USER_ID: 123456789$/m);
  assert.match(bridge.getTranscript(body), /گزارش روزانه/);
  assert.equal(bridge.verifyWebhookSecret('valid_secret', 'valid_secret'), true);
  assert.equal(bridge.verifyWebhookSecret('wrong_secret', 'valid_secret'), false);
  assert.equal(bridge.verifyWebhookSecret('', 'valid_secret'), false);
});

test('reply bridge only forwards a marked response to an allowlisted Telegram user', () => {
  const previousAdminIds = process.env.TELEGRAM_ADMIN_IDS;
  const previousSecret = process.env.TELEGRAM_WEBHOOK_SECRET;
  process.env.TELEGRAM_ADMIN_IDS = '123456789';
  process.env.TELEGRAM_WEBHOOK_SECRET = 'test-secret';
  const requestId = 'a5a9a2c6-9dd4-4d7f-8acf-3b4e56a9e3b2';
  const signature = crypto.createHmac('sha256', process.env.TELEGRAM_WEBHOOK_SECRET)
    .update(`${requestId}:123456789`).digest('hex');
  const event = {
    issue: {
      title: '[TELEGRAM] درخواست مدیر',
      body: `TG_MANAGER_REQUEST_ID: ${requestId}\nTG_TELEGRAM_USER_ID: 123456789\nTG_REPLY_SIGNATURE: ${signature}`
    },
    comment: {
      body: `[TG_MANAGER_REPLY:${requestId}] گزارش آماده است.`
    }
  };
  try {
    assert.deepEqual(extractDelivery(event), { userIds: ['123456789'], text: 'گزارش آماده است.' });
    assert.equal(extractDelivery({ ...event, comment: { body: 'پاسخ بدون نشان' } }), null);
    assert.equal(extractDelivery({ ...event, issue: { ...event.issue, body: event.issue.body.replace('123456789', '999999999') } }), null);
    assert.equal(extractDelivery({ ...event, issue: { ...event.issue, body: event.issue.body.replace(signature, '0'.repeat(64)) } }), null);
  } finally {
    if (previousAdminIds === undefined) delete process.env.TELEGRAM_ADMIN_IDS;
    else process.env.TELEGRAM_ADMIN_IDS = previousAdminIds;
    if (previousSecret === undefined) delete process.env.TELEGRAM_WEBHOOK_SECRET;
    else process.env.TELEGRAM_WEBHOOK_SECRET = previousSecret;
  }
});

test('daily growth reports go only to configured Telegram admins', () => {
  const previous = process.env.TELEGRAM_ADMIN_IDS;
  process.env.TELEGRAM_ADMIN_IDS = '123456789,987654321';
  try {
    const delivery = extractDelivery({
      action: 'opened',
      issue: { title: '[GROWTH] گزارش روزانه', body: 'خلاصهٔ عملکرد', html_url: 'https://github.com/example/repo/issues/1' }
    }, 'issues');
    assert.deepEqual(delivery.userIds, ['123456789', '987654321']);
    assert.match(delivery.text, /خلاصهٔ عملکرد/);
    assert.equal(extractDelivery({
      action: 'opened',
      issue: { title: '[IT] گزارش فنی', body: 'جزئیات', html_url: 'https://github.com/example/repo/issues/2' }
    }, 'issues'), null);
  } finally {
    if (previous === undefined) delete process.env.TELEGRAM_ADMIN_IDS;
    else process.env.TELEGRAM_ADMIN_IDS = previous;
  }
});

test('installer preserves existing server code, creates a backup, and is idempotent', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'telegram-install-test-'));
  const serverPath = path.join(directory, 'server.js');
  const source = [
    "const seo = require('./seo');",
    'app.use("/api/bot", customBotRouter);',
    "app.use('/api', auth.loadSession);",
    '  await chatbot.ensureSchema();',
    ''
  ].join('\n');
  try {
    fs.writeFileSync(serverPath, source);
    assert.equal(install(serverPath), true);
    const installed = fs.readFileSync(serverPath, 'utf8');
    assert.match(installed, /app\.use\("\/api\/bot", customBotRouter\);/);
    assert.match(installed, /telegramAgentBridge\.ensureSchema\(\);\n  await chatbot\.ensureSchema/);
    assert.equal(fs.readFileSync(`${serverPath}.before-telegram`, 'utf8'), source);
    assert.equal(install(serverPath), false);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
