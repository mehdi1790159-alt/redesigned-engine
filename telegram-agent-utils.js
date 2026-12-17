'use strict';

const crypto = require('node:crypto');
const MAX_MESSAGE_LENGTH = 3000;
const MAX_CONTEXT_LENGTH = 9000;

function cleanText(value, maxLength = MAX_MESSAGE_LENGTH) {
  return String(value || '')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .trim().slice(0, maxLength);
}

function getRequestId(body) {
  const match = String(body || '').match(/^TG_MANAGER_REQUEST_ID:\s*([a-f0-9-]{36})\s*$/m);
  return match ? match[1] : '';
}

function getTranscript(body) {
  const marker = 'TG_CONVERSATION_TRANSCRIPT:\n';
  const start = String(body || '').indexOf(marker);
  return start < 0 ? '' : String(body).slice(start + marker.length).trim();
}

function appendConversation(previous, reply, message) {
  const items = [];
  if (previous) items.push(previous);
  if (reply) items.push('مدیر: ' + cleanText(reply, 2000));
  const cleanMessage = cleanText(message);
  if (cleanMessage) items.push('مدیر شرکت: ' + cleanMessage);
  return items.join('\n\n').slice(-MAX_CONTEXT_LENGTH);
}

function requestBody(requestId, userId, updateId, signature, transcript) {
  return [
    `TG_MANAGER_REQUEST_ID: ${requestId}`,
    `TG_TELEGRAM_USER_ID: ${userId}`,
    `TG_REPLY_SIGNATURE: ${signature}`,
    `TG_UPDATE_ID: ${updateId}`,
    'TG_MANAGER_REQUEST',
    '',
    'TG_CONVERSATION_TRANSCRIPT:',
    transcript
  ].join('\n');
}

function verifyWebhookSecret(received, expected) {
  if (!received || !expected) return false;
  const left = Buffer.from(received);
  const right = Buffer.from(expected);
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

module.exports = {
  cleanText,
  getRequestId,
  getTranscript,
  appendConversation,
  requestBody,
  verifyWebhookSecret
};
