'use strict';
// فهرست فشردهٔ کارتی: هر مورد یک ردیف کوچک؛ با لمس آن، صفحهٔ کامل همان مورد باز می‌شود.
(function () {
  var sheet = null, openKey = null, closeFn = null;

  function close(fromPop) {
    if (!sheet) return;
    sheet.remove();
    sheet = null;
    openKey = null;
    document.body.classList.remove('sheet-open');
    if (!fromPop && history.state && history.state.compactSheet) history.back();
  }
  window.addEventListener('popstate', function () { close(true); });

  function open(key, title, build) {
    if (sheet) { sheet.remove(); sheet = null; }
    else { try { history.pushState({ compactSheet: 1 }, ''); } catch (e) { /* بدون تاریخچه */ } }
    openKey = key;
    var back = el('button', { type: 'button', class: 'btn small', text: '› بازگشت به فهرست' });
    back.addEventListener('click', function () { close(false); });
    var body = el('div', { class: 'sheet-body stack' });
    sheet = el('div', { class: 'sheet', role: 'dialog', 'aria-label': title }, [
      el('div', { class: 'sheet-bar' }, [back, el('strong', { class: 'sheet-title', text: title })]), body
    ]);
    document.body.appendChild(sheet);
    document.body.classList.add('sheet-open');
    body.appendChild(build());
    sheet.scrollTop = 0;
  }

  // opts: key(item), row(item) → {title, sub, badge, on, flag}, detail(item) → Element
  function list(container, items, opts) {
    container.textContent = '';
    container.classList.add('clist');
    var reopen = null, found = false;
    items.forEach(function (it) {
      var r = opts.row(it);
      var key = String(opts.key(it));
      var btn = el('button', { type: 'button', class: 'crow' + (r.flag ? ' flag' : '') }, [
        el('span', { class: 'crow-main' }, [
          el('span', { class: 'crow-title', text: r.title }),
          el('span', { class: 'crow-sub', text: r.sub || '' })
        ]),
        el('span', { class: 'badge' + (r.on ? ' on' : ''), text: r.badge || '' }),
        el('span', { class: 'crow-go', 'aria-hidden': 'true', text: '‹' })
      ]);
      var go = function () { open(key, r.title, function () { return opts.detail(it); }); };
      btn.addEventListener('click', go);
      container.appendChild(btn);
      if (openKey === key || opts.openKey === key) { reopen = go; found = true; }
    });
    if (reopen) reopen();
    else if (openKey !== null && !found) close(false);
  }

  window.Compact = { list: list, close: function () { close(false); }, isOpen: function () { return !!sheet; } };
})();
