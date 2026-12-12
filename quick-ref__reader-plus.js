/* quick-ref reader plus: clip passages, search in book, full-text view, print, pinch zoom, width / line height.
   Works on top of the reader (#readerApp). Own data: localStorage 'qr-readerplus-v1'. Reads books from IndexedDB 'quickRefReaderDB'. */
(function () {
  'use strict';
  var KEY = 'qr-readerplus-v1';
  var app = document.getElementById('readerApp');
  if (!app || app.getAttribute('data-rp') === '1') return;
  app.setAttribute('data-rp', '1');

  /* ---------- storage ---------- */
  function load() {
    var o = {};
    try { o = JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch (e) { o = {}; }
    if (!Array.isArray(o.clips)) o.clips = [];
    if (!Array.isArray(o.later)) o.later = [];
    if (!o.pref || typeof o.pref !== 'object') o.pref = {};
    return o;
  }
  var S = load();
  function save() { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { toast('保存できませんでした（端末の空き容量）'); } }
  function el(tag, attrs, kids) {
    var e = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      var v = attrs[k];
      if (k === 'class') e.className = v;
      else if (k === 'text') e.textContent = v;
      else if (k.slice(0, 2) === 'on') e.addEventListener(k.slice(2), v);
      else if (v === true) e.setAttribute(k, '');
      else if (v !== false && v != null) e.setAttribute(k, v);
    });
    (kids || []).forEach(function (c) { if (c) e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
    return e;
  }
  function $(s, r) { return (r || document).querySelector(s); }
  function $$(s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); }

  /* ---------- styles ---------- */
  var css = [
    '#readerApp[data-rp-w="n"] .reader-article{max-width:26em}',
    '#readerApp[data-rp-w="l"] .reader-article{max-width:50em}',
    '#readerApp[data-rp-w="f"] .reader-article{max-width:none}',
    '#readerApp[data-rp-lh] .reader-article,#readerApp[data-rp-lh] .rp-full{line-height:var(--rp-lh)!important}',
    '#readerApp .rp-code{display:block;font-family:ui-monospace,Menlo,Consolas,"Courier New",monospace;font-size:.86em;line-height:1.55;white-space:pre-wrap;overflow-wrap:anywhere;writing-mode:horizontal-tb;text-align:left;text-indent:0;margin:.3em 0 0!important;padding:.7em .8em;border-radius:10px 10px 0 0;background:#0f141c;color:#e6edf3;border:1px solid #0f141c;user-select:text;-webkit-user-select:text}',
    '#readerApp .rp-copybar{writing-mode:horizontal-tb;display:flex;justify-content:flex-end;margin:0 0 .8em;padding:0;background:#0f141c;border-radius:0 0 10px 10px}',
    '#readerApp .rp-copy{min-height:44px;padding:6px 16px;border:0;border-radius:0 0 10px 10px;background:transparent;color:#9ecbff;font:600 14px -apple-system,BlinkMacSystemFont,"Hiragino Sans",sans-serif}',
    '#readerApp .rp-h{font-weight:700;margin-top:1.4em;padding-left:.2em;border-left:4px solid var(--reader-accent,#8a5a2b)}',
    '#readerApp .rp-warn{color:#b42335;font-weight:600;font-size:.92em}',
    '#readerApp .rp-note{color:var(--reader-sub,#7a746b);font-size:.92em}',
    '.rp-mark{background:var(--reader-highlight,#fff1c9);color:inherit;border-radius:3px;box-shadow:0 0 0 2px var(--reader-highlight,#fff1c9)}',
    '.rp-flash{outline:3px solid var(--reader-accent,#8a5a2b);outline-offset:3px;border-radius:4px}',
    '#readerApp.rp-pick .reader-paragraph{cursor:pointer;outline:1px dashed var(--reader-line,#ccc);outline-offset:3px}',
    '#rpPanel{position:absolute;inset:0;z-index:50;padding-top:env(safe-area-inset-top,0px);box-sizing:border-box;display:flex;flex-direction:column;background:var(--reader-bg,#fbfaf7);color:var(--reader-fg,#26231f)}',
    '#rpPanel[hidden]{display:none}',
    '#rpPanel .rp-head{display:flex;align-items:center;gap:6px;padding:6px 8px;border-bottom:1px solid var(--reader-line,#ddd)}',
    '#rpPanel .rp-head b{flex:1;font-size:15px}',
    '#rpPanel .rp-tabs{display:flex;gap:6px;padding:6px 8px;border-bottom:1px solid var(--reader-line,#ddd);overflow-x:auto}',
    '#rpPanel .rp-tabs button{white-space:nowrap;flex:none}',
    '#rpPanel .rp-tabs button[aria-pressed="true"],#rpPanel .rp-seg button[aria-pressed="true"]{background:var(--reader-accent,#8a5a2b);color:#fff}',
    '#rpPanel .rp-body{flex:1;overflow:auto;padding:10px 12px calc(env(safe-area-inset-bottom,0px) + 24px);-webkit-overflow-scrolling:touch}',
    '#rpPanel .rp-row{display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin:6px 0}',
    '#rpPanel .rp-card{border:1px solid var(--reader-line,#ddd);background:var(--reader-card,#fff);border-radius:12px;padding:10px 12px;margin:8px 0}',
    '#rpPanel .rp-q{margin:0 0 6px;line-height:1.7;white-space:pre-wrap;overflow-wrap:anywhere}',
    '#rpPanel .rp-meta{font-size:12px;color:var(--reader-sub,#7a746b);margin:0 0 6px}',
    '#rpPanel input[type=search],#rpPanel input[type=text],#rpPanel textarea{width:100%;padding:9px 10px;border:1px solid var(--reader-line,#ccc);border-radius:10px;background:var(--reader-card,#fff);color:inherit;font:inherit;font-size:15px}',
    '#rpPanel textarea{min-height:56px}',
    '#rpPanel .rp-seg{display:flex;flex:1;border:1px solid var(--reader-line,#ccc);border-radius:10px;overflow:hidden}',
    '#rpPanel .rp-seg button{flex:1;border:0;border-right:1px solid var(--reader-line,#ccc);border-radius:0}',
    '#rpPanel .rp-lab{width:5.5em;flex:none;font-size:13px;color:var(--reader-sub,#7a746b)}',
    '#rpPanel .rp-full{font-size:var(--rp-fs,17px);line-height:var(--rp-lh,1.9);max-width:46em;margin:0 auto;user-select:text;-webkit-user-select:text}',
    '#rpPanel .rp-full h3{font-size:1.25em;margin:1.6em 0 .5em;padding-top:.4em;border-top:1px solid var(--reader-line,#ddd)}',
    '#rpPanel .rp-full p{margin:.4em 0;overflow-wrap:anywhere}',
    '#rpPanel .rp-hit{background:var(--reader-highlight,#fff1c9);border-radius:3px}',
    '#rpSel{position:fixed;left:50%;bottom:calc(env(safe-area-inset-bottom,0px) + 76px);transform:translateX(-50%);z-index:60;min-height:44px;padding:8px 18px;border:0;border-radius:99px;background:var(--reader-accent,#8a5a2b);color:#fff;font:600 15px -apple-system,BlinkMacSystemFont,"Hiragino Sans",sans-serif;box-shadow:0 4px 14px rgba(0,0,0,.3)}',
    '#rpPanel button.rp-main{background:var(--reader-accent,#8a5a2b);color:#fff;border-color:var(--reader-accent,#8a5a2b);font-weight:700}',
    '#rpPanel .rp-guide{border-color:var(--reader-accent,#8a5a2b);background:var(--reader-highlight,#fff1c9)}',
    '#rpPanel button{min-height:44px}',
    '#rpSel[hidden]{display:none}',
    '#rpToast{position:fixed;left:50%;top:calc(env(safe-area-inset-top,0px) + 64px);transform:translateX(-50%);z-index:70;max-width:86%;padding:8px 14px;border-radius:10px;background:rgba(30,30,30,.92);color:#fff;font:13px/1.5 -apple-system,sans-serif}',
    '#rpToast[hidden]{display:none}',
    '@media print{html.rp-printing body>*:not(#readerApp){display:none!important}',
    'html.rp-printing #readerApp{position:static!important;display:block!important;height:auto!important;overflow:visible!important;background:#fff!important}',
    'html.rp-printing #readerApp>*:not(#rpPanel){display:none!important}',
    'html.rp-printing #rpPanel{position:static!important;display:block!important;color:#000!important;background:#fff!important}',
    'html.rp-printing #rpPanel .rp-head,html.rp-printing #rpPanel .rp-tabs,html.rp-printing #rpPanel .rp-ctl{display:none!important}',
    'html.rp-printing #rpPanel .rp-body{overflow:visible!important;padding:0!important}',
    'html.rp-printing #rpPanel .rp-full{max-width:none!important;font-size:11pt!important}',
    'html.rp-printing #rpPanel .rp-full h3{break-after:avoid}}'
  ].join('\n');
  document.head.appendChild(el('style', { id: 'rpStyle', text: css }));

  /* ---------- helpers ---------- */
  var toastEl = el('div', { id: 'rpToast', hidden: true, role: 'status' });
  app.appendChild(toastEl);
  var toastT = 0;
  function toast(msg) { toastEl.textContent = msg; toastEl.hidden = false; clearTimeout(toastT); toastT = setTimeout(function () { toastEl.hidden = true; }, 2200); }
  function bookTitle() { var h = $('#readerBookTitle'); return h ? h.textContent.trim() : ''; }
  function chapTitleShown() { var h = $('#readerArticle h3'); return h ? h.textContent.trim() : ''; }
  function stripOld(t) { return String(t || '').replace(/^古い層[\s　]*/, ''); }
  function openDb() {
    return new Promise(function (res, rej) {
      var r; try { r = indexedDB.open('quickRefReaderDB'); } catch (e) { rej(e); return; }
      r.onsuccess = function () { res(r.result); };
      r.onerror = function () { rej(r.error); };
    });
  }
  var bookCache = { title: '', book: null };
  function getBook() {
    var t = bookTitle();
    if (bookCache.book && bookCache.title === t) return Promise.resolve(bookCache.book);
    return openDb().then(function (db) {
      return new Promise(function (res, rej) {
        var tx = db.transaction('books', 'readonly'), rq = tx.objectStore('books').getAll();
        tx.oncomplete = function () {
          var b = (rq.result || []).filter(function (x) { return x.title === t; })[0] || null;
          bookCache = { title: t, book: b }; db.close(); res(b);
        };
        tx.onerror = function () { rej(tx.error); };
      });
    });
  }
  function curChapterIndex(book) {
    var h = chapTitleShown(), i;
    for (i = 0; i < book.chapters.length; i++) if (stripOld(book.chapters[i].title) === h || book.chapters[i].title === h) return i;
    return 0;
  }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }

  /* ---------- preferences (width / line height) ---------- */
  function applyPref() {
    var p = S.pref;
    if (p.w && p.w !== 'm') app.setAttribute('data-rp-w', p.w); else app.removeAttribute('data-rp-w');
    if (p.lh) { app.setAttribute('data-rp-lh', '1'); app.style.setProperty('--rp-lh', String(p.lh)); }
    else { app.removeAttribute('data-rp-lh'); app.style.removeProperty('--rp-lh'); }
    app.style.setProperty('--rp-fs', (p.fs || 17) + 'px');
  }
  applyPref();

  /* ---------- clips ---------- */
  function clipsFor(bt) { return S.clips.filter(function (c) { return c.bt === bt; }); }
  function addClip(text, ci, ct, bt) {
    text = String(text || '').replace(/\r/g, '').trim().slice(0, 3000);
    if (text.length < 2) return false;
    bt = bt || bookTitle();
    if (S.clips.some(function (c) { return c.bt === bt && c.ci === ci && c.t === text; })) { toast('もう抜き出してあります'); return false; }
    S.clips.push({ id: 'c' + Date.now().toString(36) + Math.floor(Math.random() * 1e4).toString(36), bt: bt, ci: ci, ct: ct, t: text, n: '', at: Date.now() });
    save(); toast('✂ 抜き出しました（' + clipsFor(bt).length + '件）'); markAll(); return true;
  }
  function removeClip(id) { S.clips = S.clips.filter(function (c) { return c.id !== id; }); save(); markAll(); }

  /* ---------- command blocks: paragraphs that start with "$ " become code boxes with a copy button ---------- */
  function copyCode(text, btn) {
    var done = function (ok) { toast(ok ? '📋 コピーしました' : 'コピーできませんでした。長押しで選んでコピーしてください'); if (btn && ok) { var o = btn.textContent; btn.textContent = '✓ コピーしました'; setTimeout(function () { btn.textContent = o; }, 1500); } };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(function () { done(true); }, function () { done(false); });
    else done(false);
  }
  function decorate(root, sel) {
    $$(sel, root).forEach(function (p) {
      var t = p.textContent;
      if (p.getAttribute('data-rp-deco')) return;
      p.setAttribute('data-rp-deco', '1');
      if (/^\$ /.test(t)) {
        p.classList.add('rp-code');
        var bar = el('div', { class: 'rp-copybar' }, [el('button', { type: 'button', class: 'rp-copy', text: '📋 コピー', onclick: function (e) { e.stopPropagation(); copyCode(p.textContent.replace(/^\$ /, ''), e.currentTarget); } })]);
        if (p.nextSibling) p.parentNode.insertBefore(bar, p.nextSibling); else p.parentNode.appendChild(bar);
      } else if (/^■ /.test(t)) p.classList.add('rp-h');
      else if (/^⚠/.test(t)) p.classList.add('rp-warn');
      else if (/^※ /.test(t)) p.classList.add('rp-note');
    });
  }

  /* ---------- highlight marks inside the article ---------- */
  var mo = null;
  function markAll() {
    var art = $('#readerArticle');
    if (!art) return;
    if (mo) mo.disconnect();
    decorate(art, '.reader-paragraph');
    $$('mark.rp-mark', art).forEach(function (m) { var p = m.parentNode; while (m.firstChild) p.insertBefore(m.firstChild, m); p.removeChild(m); p.normalize(); });
    var bt = bookTitle(), h = chapTitleShown();
    clipsFor(bt).filter(function (c) { return stripOld(c.ct) === h || c.ct === h; }).forEach(function (c) {
      c.t.split(/\n+/).map(function (s) { return s.trim(); }).filter(function (s) { return s.length >= 2; }).forEach(function (piece) {
        $$('.reader-paragraph', art).some(function (p) {
          var w = document.createTreeWalker(p, NodeFilter.SHOW_TEXT, null), n;
          while ((n = w.nextNode())) {
            if (n.parentNode.classList && n.parentNode.classList.contains('rp-mark')) continue;
            var i = n.nodeValue.indexOf(piece);
            if (i >= 0) {
              var mid = n.splitText(i); mid.splitText(piece.length);
              var m = el('mark', { class: 'rp-mark', 'data-cid': c.id }); mid.parentNode.insertBefore(m, mid); m.appendChild(mid);
              return true;
            }
          }
          return false;
        });
      });
    });
    observe();
  }
  function observe() {
    var art = $('#readerArticle');
    if (!art) return;
    if (!mo) mo = new MutationObserver(function () { clearTimeout(observe.t); observe.t = setTimeout(markAll, 60); });
    mo.observe(art, { childList: true });
  }
  observe(); markAll();
  document.addEventListener('click', function (e) {
    var m = e.target.closest && e.target.closest('mark.rp-mark');
    if (m && app.contains(m) && confirm('この抜き出しを外しますか？')) removeClip(m.getAttribute('data-cid'));
  });

  /* ---------- pick mode: tap a paragraph to clip it ---------- */
  document.addEventListener('click', function (e) {
    if (!app.classList.contains('rp-pick')) return;
    var p = e.target.closest && e.target.closest('#readerArticle .reader-paragraph');
    if (!p || e.target.closest('mark.rp-mark')) return;
    var sel = window.getSelection && window.getSelection().toString().trim();
    if (sel) return;
    var txt = p.textContent.trim(), bt = bookTitle(), h = chapTitleShown();
    var ex = S.clips.filter(function (c) { return c.bt === bt && stripOld(c.ct) === h && c.t === txt; })[0];
    if (ex) { removeClip(ex.id); toast('外しました'); } else addClip(txt, 0, h, bt);
    getBook().then(function (b) { if (!b) return; var ci = curChapterIndex(b); S.clips.forEach(function (c) { if (c.bt === bt && c.ct === h) c.ci = ci; }); save(); });
  });

  /* ---------- selection button ---------- */
  var selBtn = el('button', { id: 'rpSel', type: 'button', hidden: true, text: '✂ 抜き出す' });
  app.appendChild(selBtn);
  var lastSel = null;
  document.addEventListener('selectionchange', function () {
    clearTimeout(document.__rpSelT);
    document.__rpSelT = setTimeout(function () {
      var s = window.getSelection && window.getSelection();
      if (!s || s.isCollapsed || app.getAttribute('aria-hidden') === 'true') { if (!document.__rpKeep) { selBtn.hidden = true; } return; }
      var t = s.toString().trim();
      var node = s.anchorNode && (s.anchorNode.nodeType === 3 ? s.anchorNode.parentNode : s.anchorNode);
      var inArt = node && node.closest && node.closest('#readerArticle');
      var inFull = node && node.closest && node.closest('#rpPanel .rp-full');
      if (t.length < 2 || !(inArt || inFull)) { selBtn.hidden = true; return; }
      var ci = 0, ct = chapTitleShown();
      if (inFull) { var sec = node.closest('[data-ci]'); ci = sec ? Number(sec.getAttribute('data-ci')) : 0; ct = sec ? sec.getAttribute('data-ct') : ct; }
      lastSel = { t: t, ci: ci, ct: ct, full: !!inFull };
      selBtn.hidden = false;
    }, 120);
  });
  selBtn.addEventListener('pointerdown', function (e) { e.preventDefault(); document.__rpKeep = true; });
  selBtn.addEventListener('mousedown', function (e) { e.preventDefault(); });
  selBtn.addEventListener('click', function () {
    document.__rpKeep = false;
    if (!lastSel) return;
    var L = lastSel;
    getBook().then(function (b) {
      var ci = L.ci;
      if (!L.full && b) ci = curChapterIndex(b);
      addClip(L.t, ci, L.ct);
      if (L.full) renderFullTab(true);
    });
    selBtn.hidden = true;
    try { window.getSelection().removeAllRanges(); } catch (e) { }
    lastSel = null;
  });

  /* ---------- panel ---------- */
  var panel = el('div', { id: 'rpPanel', hidden: true, role: 'dialog', 'aria-label': '読書ツール' });
  app.appendChild(panel);
  var tab = 'clips', scopeAll = false;
  var TABS = [['clips', '✂ 抜き出し'], ['later', '🔖 あとで読む'], ['find', '🔍 検索'], ['full', '📄 全文'], ['view', 'Aa 表示']];
  function openPanel(t) { if (t) tab = t; panel.hidden = false; renderPanel(); }
  function closePanel() { panel.hidden = true; app.classList.remove('rp-pick'); }
  function renderPanel() {
    panel.textContent = '';
    panel.appendChild(el('div', { class: 'rp-head' }, [el('b', { text: '読書ツール：' + bookTitle() }), el('button', { type: 'button', text: '閉じる', onclick: closePanel })]));
    var tabs = el('div', { class: 'rp-tabs' });
    TABS.forEach(function (t) { tabs.appendChild(el('button', { type: 'button', 'aria-pressed': String(tab === t[0]), text: t[1], onclick: function () { tab = t[0]; renderPanel(); } })); });
    panel.appendChild(tabs);
    var body = el('div', { class: 'rp-body', id: 'rpBody' });
    panel.appendChild(body);
    if (tab === 'clips') renderClips(body);
    else if (tab === 'later') renderLater(body);
    else if (tab === 'find') renderFind(body);
    else if (tab === 'full') renderFull(body);
    else renderView(body);
  }

  /* clips tab */
  function clipsMarkdown(bt) {
    var list = scopeAll ? S.clips : clipsFor(bt), out = '# 抜き出し' + (scopeAll ? '（すべて）' : '：' + bt) + '\n\n', cur = '';
    list.slice().sort(function (a, b) { return a.bt === b.bt ? (a.ci - b.ci) || (a.at - b.at) : a.bt < b.bt ? -1 : 1; }).forEach(function (c) {
      var head = (scopeAll ? c.bt + ' / ' : '') + c.ct;
      if (head !== cur) { out += '## ' + head + '\n\n'; cur = head; }
      out += c.t.split('\n').map(function (l) { return '> ' + l; }).join('\n') + '\n\n';
      if (c.n) out += c.n + '\n\n';
    });
    return out;
  }
  function download(name, text, type) {
    var blob = new Blob([text], { type: type || 'text/markdown' }), a = el('a', { href: URL.createObjectURL(blob), download: name });
    document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 800);
  }
  function renderClips(body) {
    var bt = bookTitle(), list = scopeAll ? S.clips.slice() : clipsFor(bt);
    list.sort(function (a, b) { return a.bt === b.bt ? (a.ci - b.ci) || (a.at - b.at) : a.bt < b.bt ? -1 : 1; });
    if (!S.pref.seen) {
      body.appendChild(el('div', { class: 'rp-card rp-guide' }, [
        el('p', { class: 'rp-q', style: 'font-weight:700', text: 'はじめての方へ：3つだけ覚えれば使えます' }),
        el('p', { class: 'rp-q', text: '① 本文の文章を指で選ぶ → 下に出る「✂ 抜き出す」を押す。' }),
        el('p', { class: 'rp-q', text: '② 続きは明日読む、と思ったら 🔖 あとで読む の「今の場所に印を付ける」を押す。' }),
        el('p', { class: 'rp-q', text: '③ 抜き出した文は、この画面の「1文ずつ別のメモに」で quick-ref のメモになります。' }),
        el('div', { class: 'rp-row' }, [el('button', { type: 'button', text: 'わかった（この説明を閉じる）', onclick: function () { S.pref.seen = 1; save(); renderPanel(); } })])]));
    }
    body.appendChild(el('p', { class: 'rp-meta', text: '文章を選ぶと「✂ 抜き出す」が出ます。選びにくいときは、下の「段落タップで抜き出す」を押して、段落をタップします。' }));
    body.appendChild(el('div', { class: 'rp-row' }, [
      el('button', { type: 'button', text: '段落タップで抜き出す', onclick: function () { app.classList.add('rp-pick'); panel.hidden = true; toast('段落をタップ。もう一度タップで外せます。✂ で終了'); showPickDone(); } }),
      el('div', { class: 'rp-seg' }, [
        el('button', { type: 'button', 'aria-pressed': String(!scopeAll), text: 'この本', onclick: function () { scopeAll = false; renderPanel(); } }),
        el('button', { type: 'button', 'aria-pressed': String(scopeAll), text: 'すべての本', onclick: function () { scopeAll = true; renderPanel(); } })])
    ]));
    body.appendChild(el('div', { class: 'rp-row' }, [
      el('button', { type: 'button', text: 'コピー', disabled: !list.length, onclick: function () { var t = clipsMarkdown(bt); if (navigator.clipboard) navigator.clipboard.writeText(t).then(function () { toast('コピーしました'); }, function () { toast('コピーできませんでした'); }); else toast('この端末ではコピーできません'); } }),
      el('button', { type: 'button', text: 'Markdownで保存', disabled: !list.length, onclick: function () { download('抜き出し_' + (scopeAll ? 'すべて' : bt) + '.md', clipsMarkdown(bt)); } }),
      el('button', { type: 'button', text: 'まとめて1件のメモに', disabled: !list.length, onclick: function () { toMemo(bt); } }),
      el('button', { type: 'button', text: '1文ずつ別のメモに', class: 'rp-main', disabled: !list.length, onclick: function () { sentenceMemos(list); } })
    ]));
    body.appendChild(el('p', { class: 'rp-meta', text: '「1文ずつ別のメモに」：抜き出した文章を、。！？で区切り、1文を1件のメモにします（タグ：抜き出し・本の題名）。同じ文は、もう一度押しても増えません。' }));
    if (!list.length) body.appendChild(el('p', { class: 'rp-meta', text: 'まだ抜き出しはありません。' }));
    list.forEach(function (c) {
      var ta = el('textarea', { placeholder: 'ひとことメモ（任意）', 'aria-label': 'メモ' }); ta.value = c.n || '';
      ta.addEventListener('change', function () { c.n = ta.value; save(); });
      body.appendChild(el('div', { class: 'rp-card' }, [
        el('p', { class: 'rp-meta', text: (scopeAll ? c.bt + ' / ' : '') + c.ct }),
        el('p', { class: 'rp-q', text: c.t }), ta,
        el('div', { class: 'rp-row' }, [
          el('button', { type: 'button', text: 'コピー', onclick: function () { if (navigator.clipboard) navigator.clipboard.writeText(c.t).then(function () { toast('コピーしました'); }); } }),
          el('button', { type: 'button', text: '本文へ', disabled: c.bt !== bt, onclick: function () { jump(c.ci, c.t.split('\n')[0]); } }),
          el('button', { type: 'button', text: '🔖 あとで', onclick: function () { addLater(c.bt, c.ci, c.ct, c.t.split('\n')[0]); renderPanel(); } }),
          el('button', { type: 'button', text: '削除', onclick: function () { removeClip(c.id); renderPanel(); } })])
      ]));
    });
  }
  var pickBar = null;
  function showPickDone() {
    if (pickBar) pickBar.remove();
    pickBar = el('button', { id: 'rpSel', type: 'button', text: '✓ 抜き出しを終える', onclick: function () { app.classList.remove('rp-pick'); pickBar.remove(); pickBar = null; openPanel('clips'); } });
    app.appendChild(pickBar);
  }
  function toMemo(bt) {
    if (typeof dbPut !== 'function') { toast('メモ登録は quick-ref の画面で使えます'); return; }
    var list = scopeAll ? S.clips : clipsFor(bt);
    var md = clipsMarkdown(bt).replace(/^# .*\n\n/, '');
    var now = Date.now();
    var item = { id: 'clips-' + (scopeAll ? 'all' : bt.replace(/[^\w぀-ヿ一-鿿]+/g, '_').slice(0, 40)), title: ('✂ 抜き出し：' + (scopeAll ? 'すべての本' : bt)).slice(0, 60),
      tags: ['抜き出し'], url: '', sensitive: false, body: esc(md).replace(/\n/g, '<br>'), fields: [], encBody: null, encFields: null, createdAt: now, updatedAt: now };
    Promise.resolve(dbPut(item)).then(function () { return typeof reload === 'function' ? reload() : null; }).then(function () { toast('メモに登録しました（' + list.length + '件）'); }, function () { toast('登録できませんでした'); });
  }

  /* one memo per sentence */
  function sentences(t) {
    var out = [];
    String(t).split(/\n+/).forEach(function (line) {
      (line.match(/[^。！？!?]+[。！？!?]?[」』）)]?/g) || []).forEach(function (s) { s = s.trim(); if (s.length >= 4) out.push(s); });
    });
    return out;
  }
  function slug(s) { var h = 5381, i; s = String(s); for (i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0; return (h >>> 0).toString(36); }
  function sentenceMemos(list) {
    if (typeof dbPut !== 'function') { toast('メモ登録は quick-ref の画面で使えます'); return; }
    var jobs = [], now = Date.now();
    list.forEach(function (c) {
      sentences(c.t).forEach(function (s) {
        var body = esc(s) + '<br><br>出典：' + esc(c.bt + ' / ' + stripOld(c.ct)) + (c.n ? '<br>ひとこと：' + esc(c.n) : '');
        jobs.push({ id: 'clip-' + slug(c.bt + '|' + s), title: ('✂ ' + s).slice(0, 60), tags: ['抜き出し', c.bt.slice(0, 30)], url: '', sensitive: false, body: body, fields: [], encBody: null, encFields: null, createdAt: now, updatedAt: now });
      });
    });
    if (!jobs.length) { toast('1文にできる文章がありません'); return; }
    if (!confirm(jobs.length + '件のメモを登録します。よろしいですか？\n（同じ文は上書きされ、増えません）')) return;
    jobs.reduce(function (p, it) { return p.then(function () { return dbPut(it); }); }, Promise.resolve())
      .then(function () { return typeof reload === 'function' ? reload() : null; })
      .then(function () { toast('メモに登録しました（' + jobs.length + '件）。メモ一覧のタグ「抜き出し」で見られます'); }, function () { toast('登録できませんでした'); });
  }

  /* read later */
  function firstVisibleParagraph() {
    var sc = $('#readerScroll'), r = sc ? sc.getBoundingClientRect() : { top: 0, bottom: innerHeight, left: 0, right: innerWidth }, ps = $$('#readerArticle .reader-paragraph'), i, q;
    for (i = 0; i < ps.length; i++) { q = ps[i].getBoundingClientRect(); if (q.bottom > r.top + 8 && q.top < r.bottom && q.right > r.left && q.left < r.right) return ps[i]; }
    return ps[0] || null;
  }
  function addLater(bt, ci, ct, snip) {
    snip = String(snip || '').trim().slice(0, 60);
    if (S.later.some(function (x) { return x.bt === bt && x.ci === ci && x.s === snip; })) { toast('もう印が付いています'); return; }
    S.later.push({ id: 'l' + Date.now().toString(36) + Math.floor(Math.random() * 1e4).toString(36), bt: bt, ci: ci, ct: ct, s: snip, done: false, at: Date.now() });
    save(); toast('🔖 あとで読む に入れました');
  }
  function renderLater(body) {
    var bt = bookTitle();
    body.appendChild(el('p', { class: 'rp-meta', text: '読みかけの場所や、あとで読み返したい場所に印を付けます。「読む」で、その場所に飛びます。' }));
    body.appendChild(el('div', { class: 'rp-row' }, [el('button', { type: 'button', class: 'rp-main', text: '🔖 今の場所に印を付ける', onclick: function () {
      getBook().then(function (b) {
        var p = firstVisibleParagraph(), ci = b ? curChapterIndex(b) : 0;
        if (!p) { toast('本文の場所が見つかりませんでした'); return; }
        addLater(bt, ci, chapTitleShown(), p.textContent); renderPanel();
      });
    } })]));
    var list = S.later.slice().sort(function (a, b) { return (a.done - b.done) || (b.at - a.at); });
    if (!list.length) body.appendChild(el('p', { class: 'rp-meta', text: 'まだ印はありません。本を読みながら、このボタンを押してください。' }));
    list.forEach(function (x) {
      body.appendChild(el('div', { class: 'rp-card', style: x.done ? 'opacity:.55' : '' }, [
        el('p', { class: 'rp-meta', text: x.bt + ' / ' + stripOld(x.ct) + (x.done ? '（読んだ）' : '') }),
        el('p', { class: 'rp-q', text: x.s || '（章の先頭）' }),
        el('div', { class: 'rp-row' }, [
          el('button', { type: 'button', text: '読む', disabled: x.bt !== bt, onclick: function () { jump(x.ci, x.s); } }),
          el('button', { type: 'button', text: x.done ? '未読に戻す' : '読んだ', onclick: function () { x.done = !x.done; save(); renderPanel(); } }),
          el('button', { type: 'button', text: '削除', onclick: function () { S.later = S.later.filter(function (y) { return y.id !== x.id; }); save(); renderPanel(); } })]),
        x.bt !== bt ? el('p', { class: 'rp-meta', text: '別の本の印です。その本を開くと「読む」が使えます。' }) : null]));
    });
  }

  /* jump to a chapter / paragraph */
  function jump(ci, snippet) {
    closePanel();
    getBook().then(function (b) {
      if (!b) return;
      var go = function () {
        setTimeout(function () {
          var ps = $$('#readerArticle .reader-paragraph'), key = String(snippet || '').slice(0, 20), target = null;
          ps.some(function (p) { if (key && p.textContent.indexOf(key) >= 0) { target = p; return true; } return false; });
          if (target) { target.scrollIntoView({ block: 'center', inline: 'center' }); target.classList.add('rp-flash'); setTimeout(function () { target.classList.remove('rp-flash'); }, 2200); }
        }, 320);
      };
      if (curChapterIndex(b) === ci) { go(); return; }
      var tocBtn = $('[data-reader-toc]');
      if (tocBtn) tocBtn.click();
      setTimeout(function () { var cb = $('[data-reader-chapter="' + ci + '"]'); if (cb) cb.click(); go(); }, 80);
    });
  }

  /* search tab */
  function renderFind(body) {
    var inp = el('input', { type: 'search', placeholder: 'この本の中を探す（2文字以上）', autocomplete: 'off', 'aria-label': '本の中を検索' });
    var out = el('div');
    body.appendChild(inp); body.appendChild(out);
    var T = 0;
    function run() {
      var q = inp.value.trim();
      out.textContent = '';
      if (q.length < 2) { out.appendChild(el('p', { class: 'rp-meta', text: '2文字以上で探せます。' })); return; }
      getBook().then(function (b) {
        if (!b) { out.appendChild(el('p', { class: 'rp-meta', text: '本のデータを読めませんでした。' })); return; }
        var ql = q.toLowerCase(), hits = [];
        b.chapters.forEach(function (ch, ci) {
          ch.paragraphs.forEach(function (p) {
            var i = p.toLowerCase().indexOf(ql);
            if (i >= 0 && hits.length < 200) hits.push({ ci: ci, ct: ch.title, p: p, i: i });
          });
        });
        out.appendChild(el('p', { class: 'rp-meta', text: hits.length + '件' + (hits.length >= 200 ? '（先頭200件）' : '') }));
        hits.forEach(function (h) {
          var a = Math.max(0, h.i - 24), z = Math.min(h.p.length, h.i + q.length + 40);
          var sn = el('p', { class: 'rp-q' }, [(a > 0 ? '…' : '') + h.p.slice(a, h.i), el('span', { class: 'rp-hit', text: h.p.slice(h.i, h.i + q.length) }), h.p.slice(h.i + q.length, z) + (z < h.p.length ? '…' : '')]);
          out.appendChild(el('div', { class: 'rp-card' }, [el('p', { class: 'rp-meta', text: h.ct }), sn,
            el('div', { class: 'rp-row' }, [el('button', { type: 'button', text: '本文へ', onclick: function () { jump(h.ci, h.p.slice(Math.max(0, h.i - 5), h.i + 15)); } }),
              el('button', { type: 'button', text: '✂ 抜き出す', onclick: function () { addClip(h.p, h.ci, h.ct, b.title); } })])]));
        });
      });
    }
    inp.addEventListener('input', function () { clearTimeout(T); T = setTimeout(run, 200); });
    run(); setTimeout(function () { try { inp.focus(); } catch (e) { } }, 50);
  }

  /* full text tab */
  var fullBody = null;
  function renderFull(body) {
    fullBody = body;
    var ctl = el('div', { class: 'rp-ctl' });
    body.appendChild(ctl);
    var holder = el('div', { class: 'rp-full', id: 'rpFull' });
    body.appendChild(holder);
    getBook().then(function (b) {
      if (!b) { holder.textContent = '本のデータを読めませんでした。'; return; }
      var sel = el('select', { 'aria-label': '章へ移動', style: 'flex:1;min-width:0;min-height:44px;font-size:15px;border-radius:10px' });
      sel.appendChild(el('option', { value: '', text: '章へ移動…' }));
      b.chapters.forEach(function (ch, i) { sel.appendChild(el('option', { value: String(i), text: (i + 1) + '. ' + stripOld(ch.title) })); });
      sel.addEventListener('change', function () { var t = $('[data-ci="' + sel.value + '"]', holder); if (t) t.scrollIntoView({ block: 'start' }); });
      ctl.appendChild(el('div', { class: 'rp-row' }, [
        el('button', { type: 'button', text: 'A−', onclick: function () { S.pref.fs = Math.max(12, (S.pref.fs || 17) - 1); save(); applyPref(); } }),
        el('button', { type: 'button', text: 'A＋', onclick: function () { S.pref.fs = Math.min(44, (S.pref.fs || 17) + 1); save(); applyPref(); } }),
        sel,
        el('button', { type: 'button', text: '印刷／PDF', onclick: printFull })]));
      ctl.appendChild(el('p', { class: 'rp-meta', text: '2本指で広げる／つまむと、文字の大きさが変わります。文章を選ぶと抜き出せます。' }));
      renderFullTab(false, b, holder);
    });
  }
  function renderFullTab(keepScroll, b, holder) {
    holder = holder || $('#rpFull');
    if (!holder) return;
    var go = function (book) {
      var top = keepScroll && fullBody ? fullBody.scrollTop : 0;
      holder.textContent = '';
      holder.appendChild(el('h2', { text: book.title, style: 'margin:.2em 0' }));
      if (book.subtitle) holder.appendChild(el('p', { class: 'rp-meta', text: book.subtitle }));
      var clips = clipsFor(book.title);
      book.chapters.forEach(function (ch, ci) {
        var sec = el('section', { 'data-ci': String(ci), 'data-ct': ch.title }, [el('h3', { text: stripOld(ch.title) })]);
        ch.paragraphs.forEach(function (p) {
          var node = el('p', { text: p });
          clips.filter(function (c) { return c.ci === ci || c.ct === ch.title; }).forEach(function (c) {
            c.t.split(/\n+/).forEach(function (piece) {
              piece = piece.trim(); if (piece.length < 2) return;
              var tn = node.firstChild; if (!tn || tn.nodeType !== 3) return;
              var i = tn.nodeValue.indexOf(piece);
              if (i >= 0) { var mid = tn.splitText(i); mid.splitText(piece.length); var m = el('mark', { class: 'rp-mark' }); mid.parentNode.insertBefore(m, mid); m.appendChild(mid); }
            });
          });
          sec.appendChild(node);
        });
        holder.appendChild(sec);
      });
      decorate(holder, 'p');
      if (fullBody) fullBody.scrollTop = top;
    };
    if (b) go(b); else getBook().then(function (bk) { if (bk) go(bk); });
  }
  function printFull() {
    var root = document.documentElement;
    root.classList.add('rp-printing');
    var done = function () { root.classList.remove('rp-printing'); window.removeEventListener('afterprint', done); };
    window.addEventListener('afterprint', done);
    setTimeout(function () { window.print(); setTimeout(done, 1500); }, 100);
  }

  /* view tab */
  function renderView(body) {
    function seg(label, key, opts, def) {
      var cur = S.pref[key] == null ? def : S.pref[key];
      var s = el('div', { class: 'rp-seg' });
      opts.forEach(function (o) { s.appendChild(el('button', { type: 'button', 'aria-pressed': String(String(cur) === String(o[0])), text: o[1], onclick: function () { S.pref[key] = o[0] === def ? null : o[0]; if (S.pref[key] == null) delete S.pref[key]; save(); applyPref(); renderPanel(); } })); });
      body.appendChild(el('div', { class: 'rp-row' }, [el('span', { class: 'rp-lab', text: label }), s]));
    }
    body.appendChild(el('div', { class: 'rp-row' }, [el('span', { class: 'rp-lab', text: '文字の大きさ' }),
      el('button', { type: 'button', text: 'A−', onclick: function () { var b = $('[data-reader-font="-1"]'); if (b) b.click(); } }),
      el('button', { type: 'button', text: 'A＋', onclick: function () { var b = $('[data-reader-font="1"]'); if (b) b.click(); } }),
      el('span', { class: 'rp-meta', text: '本文は2本指のつまみ／広げるでも変えられます' })]));
    seg('本文の幅', 'w', [['n', '狭い'], ['m', '標準'], ['l', '広い'], ['f', '全幅']], 'm');
    seg('行の間隔', 'lh', [['1.6', '詰める'], ['', '標準'], ['2.2', 'ゆったり'], ['2.6', '広い']], '');
    body.appendChild(el('p', { class: 'rp-meta', text: '設定はこの端末に保存されます。' }));
  }

  /* ---------- pinch zoom ---------- */
  function pinch(target, onStep) {
    var d0 = 0;
    function dist(e) { var a = e.touches[0], b = e.touches[1]; return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY); }
    target.addEventListener('touchstart', function (e) { d0 = e.touches.length === 2 ? dist(e) : 0; }, { passive: true });
    target.addEventListener('touchmove', function (e) {
      if (e.touches.length !== 2 || !d0) return;
      e.preventDefault();
      var d = dist(e), r = d / d0;
      if (r > 1.12) { onStep(1); d0 = d; } else if (r < 0.89) { onStep(-1); d0 = d; }
    }, { passive: false });
    target.addEventListener('touchend', function () { d0 = 0; }, { passive: true });
  }
  var scroll = $('#readerScroll');
  if (scroll) pinch(scroll, function (dir) { var b = $('[data-reader-font="' + dir + '"]'); if (b) b.click(); });
  pinch(panel, function (dir) {
    if (tab !== 'full') return;
    S.pref.fs = Math.min(44, Math.max(12, (S.pref.fs || 17) + dir * 2)); save(); applyPref();
  });

  /* ---------- open button in the reader bar + cleanup ---------- */
  var bar = $('.reader-bar', app);
  if (bar && !$('[data-rp-open]', bar)) {
    var btn = el('button', { type: 'button', 'data-rp-open': '', 'aria-label': '読書ツール（抜き出し・あとで読む・検索・全文）', text: '✂ 道具', onclick: function () { openPanel('clips'); } });
    var toc = $('[data-reader-toc]', bar);
    if (toc) bar.insertBefore(btn, toc); else bar.appendChild(btn);
  }
  new MutationObserver(function () {
    if (app.getAttribute('aria-hidden') === 'true') { closePanel(); selBtn.hidden = true; if (pickBar) { pickBar.remove(); pickBar = null; } }
    else {
      markAll();
      if (!S.pref.hint) { S.pref.hint = 1; save(); setTimeout(function () { toast('文章を指で選ぶと「✂ 抜き出す」が出ます。右上の「✂ 道具」で、あとで読む・検索もできます'); }, 900); }
    }
  }).observe(app, { attributes: true, attributeFilter: ['aria-hidden'] });
  window.ReaderPlus = { open: openPanel, clips: function () { return S.clips.slice(); } };
})();
