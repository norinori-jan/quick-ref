/* quick-ref: table-pad「🧩 塊」とのリンク
   ・読書棚のコードブロックの「🧩 塊に」と、メモ編集画面の「🧩 table-pad で塊にする」で、
     そのコマンドを table-pad に送る（URL の #fromqr= で渡す。通信は使わない）。
   ・table-pad から届いた塊は、本体の #import= で、メモとして登録される（このファイルは関係しない）。
   単独で動く1ファイル。 */
(function () {
  'use strict';
  if (window.__qrChunkLink) return;
  window.__qrChunkLink = true;
  var TP_URL = 'https://norinori-jan.github.io/table-pad/';

  function b64(json) { return btoa(unescape(encodeURIComponent(json))); }
  function toast(msg) {
    try { if (typeof showToast === 'function') { showToast(msg); return; } } catch (e) { }
    var d = document.createElement('div'); d.textContent = msg;
    d.style.cssText = 'position:fixed;left:50%;bottom:90px;transform:translateX(-50%);background:#222;color:#fff;padding:8px 14px;border-radius:10px;z-index:99999;font-size:14px';
    document.body.appendChild(d); setTimeout(function () { d.remove(); }, 2600);
  }
  function clip(text) {
    try { if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(text); } catch (e) { }
    return Promise.reject();
  }
  function send(title, code) {
    code = String(code || '').replace(/ /g, ' ').replace(/\r\n/g, '\n').trim();
    if (!code) { toast('送るコマンドがありません'); return; }
    title = String(title || '').replace(/^[■\s]+/, '').trim().slice(0, 80) || 'quick-ref から';
    var url = TP_URL + '#fromqr=' + b64(JSON.stringify({ v: 1, items: [{ t: title, code: code }] }));
    if (url.length > 60000) {
      clip(code).then(function () { toast('長いのでコピーしました。table-pad の 🧩 塊 →「自分の塊」に貼ってください'); }, function () { toast('長すぎて送れません'); });
      return;
    }
    location.href = url;
  }

  /* ---- 読書棚: コードブロックの下の「コピー」の横に出す ---- */
  function heading(codeEl) {
    var e = codeEl.previousElementSibling, n = 0;
    while (e && n < 6) { if (e.classList && e.classList.contains('rp-h')) return e.textContent; e = e.previousElementSibling; n++; }
    var t = document.getElementById('readerBookTitle');
    return (t && t.textContent) || '';
  }
  function decorate() {
    var bars = document.querySelectorAll('#readerApp .rp-copybar:not([data-ck])');
    Array.prototype.forEach.call(bars, function (bar) {
      bar.setAttribute('data-ck', '1');
      var code = bar.previousElementSibling;
      if (!code || !code.classList || !code.classList.contains('rp-code')) return;
      var b = document.createElement('button'); b.type = 'button'; b.className = 'rp-copy'; b.textContent = '🧩 塊に'; b.title = 'table-pad に送って、.ps1 や VS Code タスクにする';
      b.addEventListener('click', function (e) { e.stopPropagation(); send(heading(code), code.textContent.replace(/^\$ /, '')); });
      bar.insertBefore(b, bar.firstChild);
    });
  }

  /* ---- メモ編集画面 ---- */
  function memoButton() {
    var body = document.getElementById('fBody');
    if (!body || document.getElementById('ckToTp')) return;
    var b = document.createElement('button'); b.type = 'button'; b.id = 'ckToTp'; b.className = 'expand-btn'; b.textContent = '🧩 table-pad で塊にする';
    b.addEventListener('click', function () {
      var t = document.getElementById('fTitle');
      send(t && t.value, body.innerText);
    });
    var anchor = document.getElementById('expandMemoBtn');
    if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(b, anchor.nextSibling); else body.parentNode.insertBefore(b, body.nextSibling);
  }

  var timer = 0;
  function tick() { timer = 0; try { decorate(); memoButton(); } catch (e) { } }
  function start() {
    tick();
    new MutationObserver(function () { if (!timer) timer = setTimeout(tick, 250); }).observe(document.body, { childList: true, subtree: true });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
  window.qrChunkLink = { send: send, _t: { b64: b64 } };
})();
