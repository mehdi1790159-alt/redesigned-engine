'use strict';
// فراخوانی مدل زبانی (API سازگار با OpenAI)؛ کلید فقط از متغیر محیطی AI_API_KEY خوانده می‌شود
const config = require('./config');

class AiError extends Error {
  constructor(message, code) { super(message); this.code = code || 'AI'; }
}

function isConfigured() { return Boolean(config.ai.key); }

async function chat({ messages, tools, toolChoice, temperature }) {
  if (!isConfigured()) throw new AiError('کلید هوش مصنوعی (AI_API_KEY) در تنظیمات سایت گذاشته نشده است.', 'NOT_CONFIGURED');
  const body = { model: config.ai.model, messages, temperature: temperature === undefined ? 0 : temperature };
  if (tools && tools.length) { body.tools = tools.map((t) => ({ type: 'function', function: t })); body.tool_choice = toolChoice || 'auto'; }
  let res;
  try {
    res = await fetch(config.ai.baseUrl + '/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + config.ai.key },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(config.ai.timeoutMs)
    });
  } catch (e) {
    throw new AiError('ارتباط با سرویس هوش مصنوعی برقرار نشد. کمی بعد دوباره تلاش کنید.', 'NETWORK');
  }
  const txt = await res.text();
  if (!res.ok) {
    console.error('هوش مصنوعی: پاسخ HTTP', res.status, txt.slice(0, 160));
    throw new AiError('سرویس هوش مصنوعی خطا داد (' + res.status + ').', 'HTTP_' + res.status);
  }
  let j;
  try { j = JSON.parse(txt); } catch (e) { throw new AiError('پاسخ سرویس هوش مصنوعی خوانده نشد.', 'BAD_JSON'); }
  const m = j && j.choices && j.choices[0] && j.choices[0].message;
  if (!m) throw new AiError('پاسخ خالی از سرویس هوش مصنوعی.', 'EMPTY');
  const calls = (m.tool_calls || []).map((c) => {
    let args = {};
    try { args = JSON.parse(c.function.arguments || '{}'); } catch (e) { args = {}; }
    return { name: c.function.name, args };
  });
  return { text: String(m.content || '').trim(), calls };
}

module.exports = { AiError, isConfigured, chat };
