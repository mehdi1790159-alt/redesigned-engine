'use strict';
(function () {
  if (document.getElementById('chat-fab')) return;
  function el(tag, attrs, kids) {
    var n = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) { if (k === 'text') n.textContent = attrs[k]; else n.setAttribute(k, attrs[k]); });
    (kids || []).forEach(function (c) { n.appendChild(c); });
    return n;
  }
  function post(url, body) {
    return fetch(url, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      .then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error(j.error || 'خطا'); return j; }); });
  }

  var fab = el('button', { id: 'chat-fab', type: 'button', 'aria-label': 'گفتگو با دستیار', text: 'پرسش و پاسخ' });
  var panel = el('section', { id: 'chat-panel', 'aria-label': 'دستیار پاسخگو' });
  panel.hidden = true;
  var head = el('div', { class: 'chat-head' }, [el('strong', { text: 'میعاد' })]);
  var close = el('button', { type: 'button', class: 'chat-x', 'aria-label': 'بستن', text: '×' });
  head.appendChild(close);
  var log = el('div', { class: 'chat-log', role: 'log', 'aria-live': 'polite' });
  var sug = el('div', { class: 'chat-sug' });
  var form = el('form', { class: 'chat-form' });
  var input = el('input', { type: 'text', maxlength: '300', placeholder: 'اگه سوالی داری ازم بپرس...', 'aria-label': 'سؤال' });
  var send = el('button', { type: 'submit', text: 'ارسال' });
  form.appendChild(input); form.appendChild(send);
  [head, log, sug, form].forEach(function (x) { panel.appendChild(x); });
  document.body.appendChild(panel);
  document.body.appendChild(fab);

  function add(kind, text) {
    log.appendChild(el('div', { class: 'chat-msg ' + kind, text: text }));
    log.scrollTop = log.scrollHeight;
  }
  var started = false;
  function openPanel() {
    panel.hidden = false;
    fab.hidden = true;
    if (!started) {
      started = true;
      add('bot', 'سلام! من میعادم و می‌تونم خیلی سریع جواب سؤال‌های شما عزیزان رو بدم. دربارهٔ اقساط، مراحل خرید یا موجودی خودرو بپرس.');
      fetch('/api/chat/suggestions', { credentials: 'same-origin' }).then(function (r) { return r.json(); }).then(function (j) {
        (j.suggestions || []).forEach(function (s) {
          var b = el('button', { type: 'button', text: s.question });
          b.addEventListener('click', function () { ask(s.question, s.id); });
          sug.appendChild(b);
        });
      }).catch(function () {});
    }
    input.focus();
  }
  function ask(text, id) {
    add('me', text);
    sug.hidden = true;
    var wait = el('div', { class: 'chat-msg bot', text: '...' });
    log.appendChild(wait);
    post('/api/chat', { message: text, suggestionId: id || null })
      .then(function (r) { wait.textContent = r.answer; })
      .catch(function (e) { wait.textContent = e.message; })
      .then(function () { log.scrollTop = log.scrollHeight; });
  }
  fab.addEventListener('click', openPanel);
  close.addEventListener('click', function () { panel.hidden = true; fab.hidden = false; });
  form.addEventListener('submit', function (e) {
    e.preventDefault();
    var v = input.value.trim();
    if (v.length < 2) return;
    input.value = '';
    ask(v, null);
  });
})();
