/* quick-ref draft lab: revise (suiko), proofread marks (akaire), manuscript paper (genko / paper layout) and version history for the reading shelf.
   Runs on the device only. Uses the reader IndexedDB (quickRefReaderDB/books) and its own quickRefDraftDB (revs, corr). */
(function () {
'use strict';
if (window.__qrDraftLab) return;
window.__qrDraftLab = 1;
var BOOK_DB = 'quickRefReaderDB', BOOKS = 'books', DRAFT_DB = 'quickRefDraftDB', SETTINGS_KEY = 'reader.v1.settings';
var KINDS = ['誤字・脱字', '表現', '事実の確認', '構成', 'メモ'];
var MAXREV = 40;

/* ---------- small helpers ---------- */
function $(s, r) { return (r || document).querySelector(s); }
function el(tag, attrs, kids) {
  var e = document.createElement(tag);
  if (attrs) Object.keys(attrs).forEach(function (k) {
    var v = attrs[k];
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else if (k.slice(0, 2) === 'on') e.addEventListener(k.slice(2), v);
    else if (v === true) e.setAttribute(k, '');
    else if (v !== false && v != null) e.setAttribute(k, v);
  });
  (kids || []).forEach(function (c) { if (c == null) return; e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
  return e;
}
function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
function clone(o) { return JSON.parse(JSON.stringify(o)); }
function pad(n) { return (n < 10 ? '0' : '') + n; }
function stamp(t) { var d = new Date(t); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()); }
function countChars(book) { var n = 0; book.chapters.forEach(function (c) { c.paragraphs.forEach(function (p) { n += p.length; }); }); return n; }
function dl(name, text, type) { var b = new Blob([text], { type: type || 'text/plain' }); var a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = name; document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500); }
function toast(msg) { var s = $('#dlNote'); if (!s) return; s.textContent = msg; clearTimeout(toast.t); toast.t = setTimeout(function () { if (s.textContent === msg) s.textContent = ''; }, 3500); }

/* ---------- storage ---------- */
var dbs = {};
function openDb(name, ver, up) {
  if (dbs[name]) return dbs[name];
  dbs[name] = new Promise(function (res, rej) {
    if (!window.indexedDB) { rej(new Error('このブラウザーでは端末内保存を使えません')); return; }
    var r = indexedDB.open(name, ver);
    r.onupgradeneeded = function () { up(r.result); };
    r.onsuccess = function () { var d = r.result; d.onversionchange = function () { d.close(); delete dbs[name]; }; res(d); };
    r.onerror = function () { delete dbs[name]; rej(r.error || new Error('保存領域を開けませんでした')); };
    r.onblocked = function () { delete dbs[name]; rej(new Error('保存領域が別の画面で使用中です')); };
  });
  return dbs[name];
}
function bookDb() { return openDb(BOOK_DB, 1, function (d) { if (!d.objectStoreNames.contains(BOOKS)) d.createObjectStore(BOOKS, { keyPath: 'id' }); }); }
function draftDb() { return openDb(DRAFT_DB, 1, function (d) { var a = d.createObjectStore('revs', { keyPath: 'id' }); a.createIndex('book', 'book'); var b = d.createObjectStore('corr', { keyPath: 'id' }); b.createIndex('book', 'book'); }); }
function tx(dbf, store, mode, fn) {
  return dbf().then(function (db) {
    return new Promise(function (res, rej) {
      var t, out;
      try { t = db.transaction(store, mode); out = fn(t.objectStore(store)); } catch (e) { rej(e); return; }
      t.oncomplete = function () { res(out && 'result' in out ? out.result : undefined); };
      t.onerror = t.onabort = function () { rej(t.error || new Error('保存に失敗しました')); };
    });
  });
}
function getAllBooks() { return tx(bookDb, BOOKS, 'readonly', function (s) { return s.getAll(); }); }
function putBook(b) { return tx(bookDb, BOOKS, 'readwrite', function (s) { return s.put(b); }); }
function getRevs(id) { return tx(draftDb, 'revs', 'readonly', function (s) { return s.index('book').getAll(id); }).then(function (a) { return (a || []).sort(function (x, y) { return y.at - x.at; }); }); }
function putRev(r) { return tx(draftDb, 'revs', 'readwrite', function (s) { return s.put(r); }); }
function delRev(id) { return tx(draftDb, 'revs', 'readwrite', function (s) { return s.delete(id); }); }
function getCorrs(id) { return tx(draftDb, 'corr', 'readonly', function (s) { return s.index('book').getAll(id); }).then(function (a) { return (a || []).sort(function (x, y) { return x.at - y.at; }); }); }
function putCorr(c) { return tx(draftDb, 'corr', 'readwrite', function (s) { return s.put(c); }); }
function delCorr(id) { return tx(draftDb, 'corr', 'readwrite', function (s) { return s.delete(id); }); }

/* ---------- diff ---------- */
function align(a, b, eq) {
  var n = a.length, m = b.length;
  if (n * m > 4000000) return null;
  var w = m + 1, dp = new Int32Array((n + 1) * w), i, j;
  for (i = n - 1; i >= 0; i--) for (j = m - 1; j >= 0; j--) dp[i * w + j] = eq(a[i], b[j]) ? dp[(i + 1) * w + j + 1] + 1 : Math.max(dp[(i + 1) * w + j], dp[i * w + j + 1]);
  var ops = []; i = 0; j = 0;
  while (i < n && j < m) {
    if (eq(a[i], b[j])) { ops.push({ t: '=', i: i, j: j }); i++; j++; }
    else if (dp[(i + 1) * w + j] >= dp[i * w + j + 1]) { ops.push({ t: '-', i: i }); i++; }
    else { ops.push({ t: '+', j: j }); j++; }
  }
  while (i < n) ops.push({ t: '-', i: i++ });
  while (j < m) ops.push({ t: '+', j: j++ });
  return ops;
}
function charDiff(a, b) {
  if (a === b) return [{ t: '=', s: a }];
  var p = 0, la = a.length, lb = b.length;
  while (p < la && p < lb && a[p] === b[p]) p++;
  var q = 0;
  while (q < la - p && q < lb - p && a[la - 1 - q] === b[lb - 1 - q]) q++;
  var ma = Array.from(a.slice(p, la - q)), mb = Array.from(b.slice(p, lb - q));
  var segs = [];
  if (p) segs.push({ t: '=', s: a.slice(0, p) });
  var ops = align(ma, mb, function (x, y) { return x === y; });
  if (!ops) { if (ma.length) segs.push({ t: '-', s: ma.join('') }); if (mb.length) segs.push({ t: '+', s: mb.join('') }); }
  else ops.forEach(function (o) {
    var t = o.t, s = t === '+' ? mb[o.j] : ma[o.i], last = segs[segs.length - 1];
    if (last && last.t === t) last.s += s; else segs.push({ t: t, s: s });
  });
  if (q) segs.push({ t: '=', s: a.slice(la - q) });
  return segs;
}
function diffNode(segs, showDel, showAdd) {
  var f = document.createDocumentFragment();
  segs.forEach(function (g) {
    if (g.t === '=') f.appendChild(document.createTextNode(g.s));
    else if (g.t === '-' && showDel) f.appendChild(el('del', { class: 'dl-del', text: g.s }));
    else if (g.t === '+' && showAdd) f.appendChild(el('ins', { class: 'dl-add', text: g.s }));
  });
  return f;
}

/* ---------- checks (suiko) ---------- */
function sentences(p) { var out = [], re = /[^。！？!?]+[。！？!?]*/g, m; while ((m = re.exec(p))) { if (m[0].trim()) out.push({ s: m[0], at: m.index }); } return out; }
function checkBook(book, only) {
  var res = [];
  function add(ci, pi, kind, msg, ex, at) { res.push({ ch: ci, p: pi, kind: kind, msg: msg, ex: ex, at: at || 0 }); }
  var chs = only == null ? book.chapters.map(function (c, i) { return i; }) : [only];
  chs.forEach(function (ci) {
    var c = book.chapters[ci], keitai = 0, jotai = 0, ascii = 0, wide = 0;
    c.paragraphs.forEach(function (p, pi) {
      if (!p.trim()) { add(ci, pi, '空の段落', '中身のない段落です。', '', 0); return; }
      if (/^[ 　]+\S/.test(p) && p.charAt(0) === ' ') add(ci, pi, '行頭の空白', '行頭に半角の空白があります。', p.slice(0, 12), 0);
      var ss = sentences(p), lastEnds = [];
      ss.forEach(function (x) {
        var len = x.s.replace(/[。！？!?]+$/, '').length;
        if (len > 90) add(ci, pi, '長い文', '1つの文が ' + len + ' 字あります。2つに分けられませんか。', x.s.slice(0, 40) + '…', x.at);
        var commas = (x.s.match(/、/g) || []).length;
        if (commas > 5) add(ci, pi, '読点が多い', '1つの文に読点が ' + commas + ' 個あります。', x.s.slice(0, 40) + '…', x.at);
        if (/(です|ます|でした|ました|でしょう)[。！？]?$/.test(x.s)) keitai++; else if (/(だ|である|った|いる|ない|た)[。！？]?$/.test(x.s)) jotai++;
        lastEnds.push(x.s.replace(/[」』）]+$/, '').slice(-3));
      });
      for (var k = 2; k < lastEnds.length; k++) if (lastEnds[k] === lastEnds[k - 1] && lastEnds[k] === lastEnds[k - 2] && /[。]$/.test(lastEnds[k])) { add(ci, pi, '同じ文末の連続', '同じ終わり方が3つ続いています。（' + lastEnds[k] + '）', ss[k].s.slice(0, 30), ss[k].at); break; }
      var m, re = /(を|に|は|が|で|と|も|へ)\1(?![ぁ-ん])|のの(?!ぁ)|、、|。。/g;
      while ((m = re.exec(p))) { add(ci, pi, '重なり', '「' + m[0] + '」と重なっています。', p.slice(Math.max(0, m.index - 6), m.index + 8), m.index); }
      if (/…/.test(p) && /(^|[^…])…($|[^…])/.test(p)) add(ci, pi, '三点リーダー', '「…」が1つだけです。「……」と2つ続けるのが一般的です。', p.slice(Math.max(0, p.search(/(^|[^…])…($|[^…])/) - 6), 14), p.search(/(^|[^…])…($|[^…])/));
      [['「', '」'], ['『', '』'], ['（', '）']].forEach(function (pr) {
        var o = p.split(pr[0]).length - 1, cl = p.split(pr[1]).length - 1;
        if (o !== cl) add(ci, pi, '括弧の対応', '「' + pr[0] + '」と「' + pr[1] + '」の数が合いません。（' + o + ' と ' + cl + '）', p.slice(0, 24) + '…', 0);
      });
      if (/[A-Za-z0-9]\(|\)[ぁ-んァ-ン一-龥]/.test(p)) add(ci, pi, '半角の括弧', '半角の括弧が日本語の文に混ざっています。', p.slice(0, 24) + '…', 0);
      ascii += (p.match(/[0-9]/g) || []).length; wide += (p.match(/[０-９]/g) || []).length;
    });
    if (keitai >= 3 && jotai >= 3) add(ci, 0, '文体の混在', 'です・ます（' + keitai + '）と、だ・である（' + jotai + '）が混ざっています。意図的でなければ、そろえましょう。', '', 0);
    if (ascii && wide) add(ci, 0, '数字の混在', '半角の数字（' + ascii + '）と全角の数字（' + wide + '）が混ざっています。', '', 0);
  });
  return res;
}

/* ---------- manuscript paper layout ---------- */
var HANG = /[、。，．）」』】〕〉》]/;
function genkoLines(blocks, cols) {
  var lines = [];
  blocks.forEach(function (b) {
    var line = { c: [], h: '' }, i;
    lines.push(line);
    for (i = 0; i < (b.indent || 0); i++) line.c.push('');
    Array.from(b.text).forEach(function (ch) {
      if (line.c.length >= cols) { if (HANG.test(ch) && !line.h) { line.h = ch; return; } line = { c: [], h: '' }; lines.push(line); }
      line.c.push(ch);
    });
  });
  return lines;
}
function genkoPages(blocks, cols, rows) {
  var lines = genkoLines(blocks, cols), pages = [];
  for (var i = 0; i < lines.length; i += rows) pages.push(lines.slice(i, i + rows));
  if (!pages.length) pages.push([]);
  return pages;
}
function genkoNode(blocks, vertical, cols, rows, scope) {
  var pages = genkoPages(blocks, cols, rows), box = el('div', { class: 'dl-genko-wrap' });
  pages.forEach(function (lines, pi) {
    var page = el('div', { class: 'dl-genko ' + (vertical ? 'v' : 'h') });
    for (var r = 0; r < rows; r++) {
      var ln = lines[r] || { c: [], h: '' }, row = el('div', { class: 'dl-gl' });
      for (var c = 0; c < cols; c++) row.appendChild(el('span', { class: 'dl-gc', text: ln.c[c] || '' }));
      row.appendChild(el('span', { class: 'dl-gc hang', text: ln.h || '' }));
      page.appendChild(row);
    }
    box.appendChild(el('div', { class: 'dl-pageno', text: scope + '　' + (pi + 1) + ' / ' + pages.length + ' 枚目' }));
    box.appendChild(page);
  });
  box.dataset.pages = String(pages.length);
  return box;
}
function genkoBlocks(book, chIdx) {
  var blocks = [], list = chIdx == null ? book.chapters : [book.chapters[chIdx]];
  if (chIdx == null) blocks.push({ text: book.title, indent: 6 });
  list.forEach(function (c) {
    blocks.push({ text: c.title, indent: 3 });
    c.paragraphs.forEach(function (p) { if (p.length) blocks.push({ text: p, indent: 1 }); });
  });
  return blocks;
}

/* ---------- state ---------- */
var S = null; // {book, ch, mode, fromReader, base, revs, corrs, snapped, saveTimer, paper:{kind,vert,write,scope}, filter}
var app = null;
var themeOf = function () { try { var v = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}'); return ['light', 'sepia', 'dark'].indexOf(v.theme) >= 0 ? v.theme : 'light'; } catch (e) { return 'light'; } };
function baseJson() { return JSON.stringify([S.book.title, S.book.subtitle || '', S.book.chapters, S.book.paper || null]); }
var STATUS = { draft: '執筆中', done: '完成' };
function cleanTag(t) { return String(t || '').replace(/[\s\u3000#,、]+/g, '').slice(0, 20); }

var CSS = '\
#dlApp{position:fixed;inset:0;z-index:20000;display:none;flex-direction:column;background:var(--dl-bg);color:var(--dl-fg);padding:env(safe-area-inset-top,0px) env(safe-area-inset-right,0px) env(safe-area-inset-bottom,0px) env(safe-area-inset-left,0px);font:15px/1.7 -apple-system,BlinkMacSystemFont,"Hiragino Sans","Noto Sans JP",sans-serif;--dl-bg:#fbfaf7;--dl-fg:#26231f;--dl-sub:#6f685d;--dl-line:#ddd5c6;--dl-card:#fff;--dl-ac:#8a5a2b;--dl-red:#c62828;--dl-blue:#1456b8;--dl-del:rgba(198,40,40,.14);--dl-add:rgba(20,86,184,.14)}\
#dlApp.open{display:flex}\
#dlApp[data-th=sepia]{--dl-bg:#f2e8d3;--dl-fg:#3b3226;--dl-sub:#6e604b;--dl-line:#d6c8aa;--dl-card:#f8f1e1}\
#dlApp[data-th=dark]{--dl-bg:#16140f;--dl-fg:#e0dacd;--dl-sub:#a39c8d;--dl-line:#34302a;--dl-card:#1f1c16;--dl-ac:#d9a867;--dl-red:#ff8a80;--dl-blue:#8ab4ff;--dl-del:rgba(255,138,128,.2);--dl-add:rgba(138,180,255,.2)}\
#dlApp,#dlApp *{box-sizing:border-box}\
#dlApp [hidden]{display:none!important}\
#dlApp button,#dlApp select{font:inherit;font-size:14px;min-height:40px;padding:5px 10px;border:1px solid var(--dl-line);border-radius:10px;background:var(--dl-card);color:var(--dl-fg);cursor:pointer}\
#dlApp button.pri{background:var(--dl-ac);border-color:var(--dl-ac);color:#fff}\
#dlApp button[aria-pressed=true]{background:var(--dl-ac);border-color:var(--dl-ac);color:#fff}\
#dlApp button.dng{color:var(--dl-red)}\
#dlApp button:disabled{opacity:.4}\
#dlApp input[type=text],#dlApp textarea{width:100%;font:inherit;padding:8px 10px;border:1px solid var(--dl-line);border-radius:10px;background:var(--dl-card);color:var(--dl-fg)}\
#dlApp textarea{resize:vertical;line-height:1.8}\
.dl-top{display:flex;align-items:center;gap:6px;padding:4px 8px;border-bottom:1px solid var(--dl-line)}\
.dl-top h2{flex:1;min-width:0;margin:0;font-size:15px;text-align:center;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}\
.dl-tabs{display:flex;gap:4px;padding:6px 8px;border-bottom:1px solid var(--dl-line);overflow-x:auto}\
.dl-tabs button{flex:1;white-space:nowrap}\
.dl-body{flex:1;min-height:0;overflow:auto;-webkit-overflow-scrolling:touch;padding:10px 12px 40px;max-width:900px;width:100%;margin:0 auto}\
#dlApp select{flex:1 1 120px;min-width:0;max-width:100%;width:auto}\
.dl-row{display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin:6px 0}\
.dl-sub{color:var(--dl-sub);font-size:13px}\
.dl-note{min-height:1.4em;padding:0 12px;color:var(--dl-sub);font-size:12.5px;text-align:center}\
.dl-card{border:1px solid var(--dl-line);border-radius:12px;background:var(--dl-card);padding:10px 12px;margin:8px 0}\
.dl-para{display:flex;gap:6px;align-items:flex-start;margin:8px 0}\
.dl-para>.dl-tools{display:flex;flex-direction:column;gap:3px}\
.dl-para>.dl-tools button{min-height:32px;min-width:36px;padding:2px 6px;font-size:13px}\
.dl-para>textarea{flex:1;min-height:56px}\
.dl-del{background:var(--dl-del);color:var(--dl-red);text-decoration:line-through}\
.dl-add{background:var(--dl-add);color:var(--dl-blue);text-decoration:underline;text-decoration-style:wavy}\
.dl-text{white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.9}\
.dl-badge{display:inline-block;font-size:12px;padding:0 8px;border-radius:99px;border:1px solid var(--dl-ac);color:var(--dl-ac)}\
.dl-badge.ok{border-color:#2e7d32;color:#2e7d32}.dl-badge.no{border-color:var(--dl-sub);color:var(--dl-sub)}\
.dl-hit{background:rgba(255,200,0,.25)}\
.dl-pageno{margin:14px 0 4px;color:var(--dl-sub);font-size:12px;text-align:center}\
.dl-genko-wrap{--cs:clamp(13px,calc((min(100vw,760px) - 56px) / 21),28px);overflow-x:auto}\
.dl-genko{margin:0 auto;background:#fff;color:#222;border:2px solid #b5442f;width:max-content;max-width:none;display:flex}\
.dl-genko.v{flex-direction:row-reverse}\
.dl-genko.h{flex-direction:column}\
.dl-gl{display:flex}\
.dl-genko.v .dl-gl{flex-direction:column}\
.dl-gc{width:var(--cs);height:var(--cs);border:1px solid rgba(181,68,47,.45);display:flex;align-items:center;justify-content:center;font-size:calc(var(--cs) * .72);line-height:1;font-family:"Hiragino Mincho ProN","Yu Mincho","Noto Serif JP",serif}\
.dl-genko.v .dl-gc{writing-mode:vertical-rl;font-feature-settings:"vert"}\
.dl-gc.hang{border-color:transparent;position:relative;margin-left:calc(var(--cs) * -.1)}\
.dl-genko.v .dl-gc.hang{margin-left:0;margin-top:calc(var(--cs) * -.1)}\
.dl-sheet{background:#fff;color:#111;max-width:794px;margin:12px auto;padding:48px 44px;border:1px solid #ccc;box-shadow:0 1px 6px rgba(0,0,0,.18);font-family:"Hiragino Mincho ProN","Yu Mincho","Noto Serif JP",serif;font-size:14px;line-height:1.9}\
.dl-sheet h1{font-size:20px;text-align:center;margin:0 0 4px}.dl-sheet .sub{text-align:center;margin:0 0 6px;font-size:14px}.dl-sheet .au{text-align:center;margin:0 0 14px;font-size:13px}\
.dl-sheet .abs{border:1px solid #999;padding:8px 12px;margin:10px 0;font-size:13px}.dl-sheet .kw{font-size:13px;margin:0 0 14px}\
.dl-sheet h2{font-size:15px;margin:18px 0 6px;font-weight:700}.dl-sheet p{margin:0;text-indent:1em;text-align:justify}.dl-sheet ol{padding-left:1.6em;font-size:13px}\
.dl-sheet .rh{font-weight:700;margin-top:20px}\
.dl-two{display:grid;grid-template-columns:1fr;gap:10px}\
@media (min-width:900px){.dl-two{grid-template-columns:1fr 1fr}}\
.dl-cnt{font-size:13px;color:var(--dl-sub)}\
@media print{body.dl-printing>*:not(#dlApp){display:none!important}body.dl-printing #dlApp{position:static;display:block!important;background:#fff;color:#000}body.dl-printing .dl-top,body.dl-printing .dl-tabs,body.dl-printing .dl-note,body.dl-printing .dl-noprint{display:none!important}body.dl-printing .dl-body{overflow:visible;padding:0;max-width:none}body.dl-printing .dl-genko{break-inside:avoid}body.dl-printing .dl-pageno{break-before:page}body.dl-printing .dl-sheet{box-shadow:none;border:0;margin:0;padding:0}@page{size:A4;margin:16mm}}';

function ensureApp() {
  if (app) return app;
  var st = el('style'); st.textContent = CSS; document.head.appendChild(st);
  app = el('div', { id: 'dlApp', role: 'dialog', 'aria-modal': 'true', 'aria-label': '推敲' });
  document.body.appendChild(app);
  return app;
}

/* ---------- open / close ---------- */
async function openEditor(id, opts) {
  opts = opts || {};
  ensureApp();
  var books;
  try { books = await getAllBooks(); } catch (e) { alert('本を開けませんでした：' + e.message); return; }
  var book = books.filter(function (b) { return b.id === id; })[0];
  if (!book) { alert('本が見つかりません。'); return; }
  book = clone(book);
  if (!book.meta) book.meta = { status: '', tags: [], shelf: '', doneAt: 0 };
  if (!book.paper) book.paper = { author: '', date: '', abstract: '', keywords: '', refs: '', numbered: true };
  var revs = [], corrs = [];
  try { revs = await getRevs(id); corrs = await getCorrs(id); } catch (e) { /* history unavailable: keep editing */ }
  S = { book: book, ch: Math.min(Math.max(opts.ch || 0, 0), book.chapters.length - 1), mode: opts.mode || 'edit', fromReader: !!opts.fromReader, revs: revs, corrs: corrs, snapped: false, saveTimer: null, dirty: false, checks: null, filter: 'open', paper: { kind: 'genko', vert: true, write: false, scope: 'ch' }, sel: null };
  S.base = baseJson();
  app.dataset.th = themeOf();
  app.classList.add('open');
  document.documentElement.style.overflow = 'hidden';
  render();
}
async function closeEditor() {
  if (!S) return;
  await saveNow();
  var id = S.book.id, from = S.fromReader, memoChanged = S.memoChanged;
  app.classList.remove('open');
  document.documentElement.style.overflow = '';
  S = null;
  var rs = window.ReaderShelf;
  if (memoChanged && typeof window.reload === 'function') { try { await window.reload(); } catch (e) { /* ignore */ } }
  try {
    if (from && rs && rs.openReader) await rs.openReader(id);
    else if (rs && rs.renderLibrary) await rs.renderLibrary();
  } catch (e) { /* ignore */ }
}
function markDirty() {
  S.dirty = true;
  var st = $('#dlSave'); if (st) st.textContent = '保存中…';
  clearTimeout(S.saveTimer);
  S.saveTimer = setTimeout(function () { saveNow(); }, 1200);
}
async function snapshot(label, bookObj) {
  var b = bookObj || S.book;
  var r = { id: uid(), book: S.book.id, at: Date.now(), label: label || '', title: b.title, chapters: clone(b.chapters), chars: countChars(b) };
  await putRev(r);
  S.revs.unshift(r);
  var auto = S.revs.filter(function (x) { return !x.named; });
  while (S.revs.length > MAXREV && auto.length) { var old = auto.pop(); S.revs = S.revs.filter(function (x) { return x.id !== old.id; }); try { await delRev(old.id); } catch (e) { /* ignore */ } }
  return r;
}
async function saveNow() {
  if (!S) return;
  clearTimeout(S.saveTimer);
  if (!S.dirty) { var s0 = $('#dlSave'); if (s0) s0.textContent = '保存済み'; return; }
  try {
    if (!S.snapped && S.base !== baseJson()) {
      var prev = JSON.parse(S.base);
      await snapshot('編集前（自動）', { title: prev[0], chapters: prev[2] });
      S.snapped = true;
    }
    await putBook(S.book);
    await syncMemo(S.book);
    S.dirty = false;
    S.base = S.snapped ? S.base : baseJson();
    var s = $('#dlSave'); if (s) s.textContent = '保存済み ' + stamp(Date.now()).slice(11);
  } catch (e) {
    var s2 = $('#dlSave'); if (s2) s2.textContent = '⚠ 保存できません';
    toast(e && e.name === 'QuotaExceededError' ? '端末の保存容量が足りません。' : '保存できませんでした：' + ((e && e.message) || e));
  }
}

/* ---------- render ---------- */
function render() {
  if (!S) return;
  var b = S.book;
  app.replaceChildren();
  var openN = S.corrs.filter(function (c) { return c.status === 'open'; }).length;
  app.appendChild(el('div', { class: 'dl-top' }, [
    el('button', { type: 'button', text: '‹ 戻る', onclick: function () { closeEditor(); } }),
    el('h2', { text: b.title }),
    el('span', { id: 'dlSave', class: 'dl-sub', text: S.dirty ? '保存中…' : '保存済み' }),
    el('button', { type: 'button', text: '⋯', 'aria-label': '書き出し', onclick: exportMenu })
  ]));
  var tabs = el('div', { class: 'dl-tabs' });
  [['edit', '✎ 推敲'], ['red', '🖍 赤入れ' + (openN ? '（' + openN + '）' : '')], ['paper', '📄 用紙'], ['ver', '🕘 版（' + S.revs.length + '）'], ['book', '📚 本にする']].forEach(function (t) {
    tabs.appendChild(el('button', { type: 'button', 'aria-pressed': String(S.mode === t[0]), text: t[1], onclick: function () { switchMode(t[0]); } }));
  });
  app.appendChild(tabs);
  app.appendChild(el('div', { id: 'dlNote', class: 'dl-note', role: 'status' }));
  var body = el('div', { class: 'dl-body', id: 'dlBody' });
  app.appendChild(body);
  ({ edit: viewEdit, red: viewRed, paper: viewPaper, ver: viewVer, book: viewBook })[S.mode](body);
}
function switchMode(m) {
  syncPendingInputs();
  S.mode = m; S.sel = null;
  render();
}
function syncPendingInputs() { /* edits are written on input; nothing to flush */ }

function chapterBar(body, withOps) {
  var b = S.book;
  var sel = el('select', { 'aria-label': '章', onchange: function () { S.ch = +sel.value; S.checks = null; render(); } });
  b.chapters.forEach(function (c, i) { sel.appendChild(el('option', { value: String(i), text: (i + 1) + '. ' + c.title.slice(0, 28) })); });
  sel.value = String(S.ch);
  var row = el('div', { class: 'dl-row' }, [
    el('button', { type: 'button', text: '‹', disabled: S.ch === 0, onclick: function () { S.ch--; S.checks = null; render(); } }),
    sel,
    el('button', { type: 'button', text: '›', disabled: S.ch >= b.chapters.length - 1, onclick: function () { S.ch++; S.checks = null; render(); } })
  ]);
  if (withOps) {
    row.appendChild(el('button', { type: 'button', text: '＋章', onclick: function () { b.chapters.splice(S.ch + 1, 0, { title: '第' + (b.chapters.length + 1) + '章', layer: '', paragraphs: [''] }); S.ch++; markDirty(); render(); } }));
    row.appendChild(el('button', { type: 'button', text: '章↑', disabled: S.ch === 0, onclick: function () { var t = b.chapters[S.ch]; b.chapters[S.ch] = b.chapters[S.ch - 1]; b.chapters[S.ch - 1] = t; S.ch--; markDirty(); render(); } }));
    row.appendChild(el('button', { type: 'button', text: '章↓', disabled: S.ch >= b.chapters.length - 1, onclick: function () { var t = b.chapters[S.ch]; b.chapters[S.ch] = b.chapters[S.ch + 1]; b.chapters[S.ch + 1] = t; S.ch++; markDirty(); render(); } }));
    row.appendChild(el('button', { type: 'button', class: 'dng', text: '章を消す', disabled: b.chapters.length < 2, onclick: function () { if (!confirm('「' + b.chapters[S.ch].title + '」を消します。（版の履歴から戻せます）')) return; snapshot('章を消す前').then(function () { b.chapters.splice(S.ch, 1); S.ch = Math.min(S.ch, b.chapters.length - 1); markDirty(); render(); }); } }));
  }
  body.appendChild(row);
}
function autoGrow(t) { t.style.height = 'auto'; t.style.height = Math.max(56, t.scrollHeight + 2) + 'px'; }

/* ---------- 推敲 (edit) ---------- */
function viewEdit(body) {
  var b = S.book, c = b.chapters[S.ch];
  chapterBar(body, true);
  var ti = el('input', { type: 'text', value: c.title, 'aria-label': '章の題', oninput: function () { c.title = ti.value; markDirty(); } });
  body.appendChild(ti);
  var cnt = el('div', { class: 'dl-cnt' });
  function upCnt() { var n = c.paragraphs.reduce(function (a, p) { return a + p.length; }, 0); cnt.textContent = 'この章 ' + n + ' 字（400字詰め 約' + (Math.round(n / 40) / 10) + ' 枚）／ 全体 ' + countChars(b) + ' 字'; }
  upCnt();
  body.appendChild(cnt);
  var chk = el('div', { class: 'dl-row' }, [
    el('button', { type: 'button', text: '🔎 この章をチェック', onclick: function () { S.checks = checkBook(b, S.ch); render(); } }),
    el('button', { type: 'button', text: '🔎 全体をチェック', onclick: function () { S.checks = checkBook(b, null); render(); } })
  ]);
  body.appendChild(chk);
  if (S.checks) {
    var box = el('div', { class: 'dl-card' });
    box.appendChild(el('b', { text: S.checks.length ? 'チェック結果 ' + S.checks.length + ' 件' : '気になる点は見つかりませんでした。' }));
    S.checks.slice(0, 80).forEach(function (r) {
      box.appendChild(el('div', { class: 'dl-row' }, [
        el('span', { class: 'dl-badge', text: r.kind }),
        el('span', { class: 'dl-sub', text: (r.ch + 1) + '章 ' + (r.p + 1) + '段落目' }),
        el('button', { type: 'button', text: '開く', onclick: function () { S.ch = r.ch; S.sel = { p: r.p, at: r.at }; render(); } }),
        el('div', { class: 'dl-sub', style: 'flex-basis:100%', text: r.msg + (r.ex ? '　「' + r.ex + '」' : '') })
      ]));
    });
    if (S.checks.length > 80) box.appendChild(el('div', { class: 'dl-sub', text: '…ほか ' + (S.checks.length - 80) + ' 件（章ごとにチェックすると見られます）' }));
    box.appendChild(el('div', { class: 'dl-sub', text: 'この点検は、機械的な目安です。文章が正しいかどうかは、あなたが決めてください。' }));
    body.appendChild(box);
  }
  var list = el('div');
  body.appendChild(list);
  function draw() {
    list.replaceChildren();
    c.paragraphs.forEach(function (p, i) {
      var ta = el('textarea', { 'aria-label': (i + 1) + '段落目', oninput: function () { c.paragraphs[i] = ta.value; autoGrow(ta); upCnt(); markDirty(); } });
      ta.value = p;
      var tools = el('div', { class: 'dl-tools' }, [
        el('button', { type: 'button', text: '↑', 'aria-label': '上へ', disabled: i === 0, onclick: function () { var t = c.paragraphs[i]; c.paragraphs[i] = c.paragraphs[i - 1]; c.paragraphs[i - 1] = t; markDirty(); draw(); } }),
        el('button', { type: 'button', text: '↓', 'aria-label': '下へ', disabled: i === c.paragraphs.length - 1, onclick: function () { var t = c.paragraphs[i]; c.paragraphs[i] = c.paragraphs[i + 1]; c.paragraphs[i + 1] = t; markDirty(); draw(); } }),
        el('button', { type: 'button', text: '＋', 'aria-label': '下に段落を足す', onclick: function () { c.paragraphs.splice(i + 1, 0, ''); markDirty(); draw(); list.children[i + 1].querySelector('textarea').focus(); } }),
        el('button', { type: 'button', text: '✂', 'aria-label': 'カーソルの位置で分ける', onclick: function () { var at = ta.selectionStart; if (!at || at >= ta.value.length) { toast('分けたい位置にカーソルを置いてください。'); return; } c.paragraphs.splice(i, 1, ta.value.slice(0, at), ta.value.slice(at)); markDirty(); draw(); } }),
        el('button', { type: 'button', text: '⛓', 'aria-label': '次の段落とつなげる', disabled: i === c.paragraphs.length - 1, onclick: function () { c.paragraphs.splice(i, 2, c.paragraphs[i] + c.paragraphs[i + 1]); markDirty(); draw(); } }),
        el('button', { type: 'button', class: 'dng', text: '🗑', 'aria-label': '段落を消す', onclick: function () { if (c.paragraphs[i].length > 20 && !confirm('この段落を消します。（版の履歴から戻せます）')) return; c.paragraphs.splice(i, 1); if (!c.paragraphs.length) c.paragraphs.push(''); markDirty(); draw(); } })
      ]);
      var row = el('div', { class: 'dl-para' }, [tools, ta]);
      list.appendChild(row);
      requestAnimationFrame(function () { autoGrow(ta); });
    });
    list.appendChild(el('div', { class: 'dl-row' }, [el('button', { type: 'button', text: '＋ 段落を足す', onclick: function () { c.paragraphs.push(''); markDirty(); draw(); var t = list.querySelectorAll('textarea'); t[t.length - 1].focus(); } })]));
    if (S.sel) {
      var tas = list.querySelectorAll('textarea'), t = tas[S.sel.p];
      if (t) setTimeout(function () { t.scrollIntoView({ block: 'center' }); t.focus({ preventScroll: true }); try { t.setSelectionRange(S.sel.at, Math.min(t.value.length, S.sel.at + 6)); } catch (e) { /* ignore */ } S.sel = null; }, 60);
    }
  }
  draw();
}

/* ---------- 赤入れ (corrections) ---------- */
function locate(c, ch) {
  var ps = S.book.chapters[ch] ? S.book.chapters[ch].paragraphs : [];
  if (ps[c.p] === c.orig) return c.p;
  var k = ps.indexOf(c.orig); if (k >= 0) return k;
  if (ps[c.p] === c.prop) return c.p;
  return -1;
}
async function setStatus(corr, status) { corr.status = status; corr.done = Date.now(); await putCorr(corr); }
async function accept(corr) {
  var ps = S.book.chapters[corr.ch].paragraphs;
  if (corr.prop === corr.orig) { await setStatus(corr, 'accepted'); return; }
  var at = locate(corr, corr.ch);
  if (at < 0) {
    if (!confirm('この段落は、赤入れのあとに変わっています。訂正案で置き換えますか？')) return;
    at = Math.min(corr.p, ps.length - 1);
  }
  if (!S.snapped) { await snapshot('採用前（自動）'); S.snapped = true; }
  if (ps[at] !== corr.prop) { corr.was = ps[at]; ps[at] = corr.prop; }
  corr.p = at;
  await setStatus(corr, 'accepted');
  S.dirty = true; await saveNow();
}
async function revert(corr) {
  var ps = S.book.chapters[corr.ch].paragraphs, at = ps[corr.p] === corr.prop ? corr.p : ps.indexOf(corr.prop);
  if (at < 0) { toast('その段落はすでに変わっているので、自動では戻せません。版の履歴から戻してください。'); return; }
  ps[at] = corr.was != null ? corr.was : corr.orig;
  await setStatus(corr, 'open'); corr.done = 0;
  S.dirty = true; await saveNow();
}
function viewRed(body) {
  var b = S.book, c = b.chapters[S.ch];
  chapterBar(body, false);
  var counts = { open: 0, accepted: 0, rejected: 0 };
  S.corrs.forEach(function (x) { counts[x.status] = (counts[x.status] || 0) + 1; });
  var f = el('div', { class: 'dl-row' });
  [['open', '未処理'], ['accepted', '採用済み'], ['rejected', '見送り'], ['all', 'すべて']].forEach(function (t) {
    f.appendChild(el('button', { type: 'button', 'aria-pressed': String(S.filter === t[0]), text: t[1] + (t[0] !== 'all' ? '（' + (counts[t[0]] || 0) + '）' : ''), onclick: function () { S.filter = t[0]; render(); } }));
  });
  body.appendChild(f);
  var here = S.corrs.filter(function (x) { return x.ch === S.ch && x.status === 'open' && x.prop !== x.orig; });
  if (here.length) body.appendChild(el('div', { class: 'dl-row' }, [el('button', { type: 'button', class: 'pri', text: 'この章の未処理 ' + here.length + ' 件を、すべて採用', onclick: async function () { for (var i = 0; i < here.length; i++) await accept(here[i]); render(); } })]));
  body.appendChild(el('div', { class: 'dl-sub', text: '段落の「🖍」で、訂正案を書きます。元の文は残ります。「採用」で本文が置き換わり、「見送り」で元のままになります。' }));
  c.paragraphs.forEach(function (p, i) {
    var cs = S.corrs.filter(function (x) { return x.ch === S.ch && (x.p === i || x.orig === p) && (S.filter === 'all' || x.status === S.filter); });
    var card = el('div', { class: 'dl-card' });
    var head = el('div', { class: 'dl-row' }, [el('span', { class: 'dl-sub', text: (i + 1) }), el('button', { type: 'button', text: '🖍 赤入れ', onclick: function () { redSheet(i); } })]);
    card.appendChild(head);
    var live = S.corrs.filter(function (x) { return x.ch === S.ch && x.status === 'open' && x.prop !== x.orig && (x.p === i || x.orig === p) && locate(x, S.ch) === i; })[0];
    var tx = el('div', { class: 'dl-text' });
    if (live) tx.appendChild(diffNode(charDiff(live.orig, live.prop), true, true)); else tx.textContent = p;
    card.appendChild(tx);
    cs.forEach(function (x) {
      var box = el('div', { class: 'dl-row', style: 'border-top:1px dashed var(--dl-line);padding-top:6px' });
      box.appendChild(el('span', { class: 'dl-badge' + (x.status === 'accepted' ? ' ok' : x.status === 'rejected' ? ' no' : ''), text: x.kind + '・' + (x.status === 'open' ? '未処理' : x.status === 'accepted' ? '採用済み' : '見送り') }));
      box.appendChild(el('span', { class: 'dl-sub', text: stamp(x.at) }));
      if (x.reason) box.appendChild(el('div', { class: 'dl-sub', style: 'flex-basis:100%', text: '理由：' + x.reason }));
      if (x.prop !== x.orig) {
        var d = el('div', { class: 'dl-text', style: 'flex-basis:100%;font-size:14px' });
        d.appendChild(diffNode(charDiff(x.orig, x.prop), true, true));
        box.appendChild(d);
      }
      if (x.status === 'open') {
        box.appendChild(el('button', { type: 'button', class: 'pri', text: x.prop === x.orig ? '済み' : '採用', onclick: async function () { await accept(x); render(); } }));
        box.appendChild(el('button', { type: 'button', text: '見送り', onclick: async function () { await setStatus(x, 'rejected'); render(); } }));
      } else if (x.status === 'accepted' && x.prop !== x.orig) {
        box.appendChild(el('button', { type: 'button', text: '採用を取り消す', onclick: async function () { await revert(x); render(); } }));
      } else {
        box.appendChild(el('button', { type: 'button', text: '未処理に戻す', onclick: async function () { x.status = 'open'; await putCorr(x); render(); } }));
      }
      box.appendChild(el('button', { type: 'button', class: 'dng', text: '消す', onclick: async function () { if (!confirm('この赤入れを消します。')) return; await delCorr(x.id); S.corrs = S.corrs.filter(function (y) { return y.id !== x.id; }); render(); } }));
      card.appendChild(box);
    });
    body.appendChild(card);
  });
}
function redSheet(i) {
  var c = S.book.chapters[S.ch], orig = c.paragraphs[i];
  var shade = el('div', { style: 'position:absolute;inset:0;z-index:5;display:flex;align-items:flex-end;justify-content:center;background:rgba(0,0,0,.45)' });
  var prop = el('textarea', { rows: '6', 'aria-label': '訂正案' }); prop.value = orig;
  var reason = el('input', { type: 'text', placeholder: '理由（なくても構いません）', 'aria-label': '理由' });
  var kind = el('select', { 'aria-label': '種類' }); KINDS.forEach(function (k) { kind.appendChild(el('option', { value: k, text: k })); });
  var prev = el('div', { class: 'dl-text', style: 'font-size:14px;min-height:2em' });
  function up() { prev.replaceChildren(diffNode(charDiff(orig, prop.value), true, true)); }
  prop.addEventListener('input', up); up();
  var dlg = el('div', { style: 'width:min(100%,720px);max-height:90%;overflow:auto;background:var(--dl-bg);border-radius:16px 16px 0 0;padding:12px 14px 22px' }, [
    el('b', { text: (S.ch + 1) + '章 ' + (i + 1) + '段落目に赤入れ' }),
    el('div', { class: 'dl-sub', text: '元の文を直した形を書いてください。何も変えずに保存すると、メモになります。' }),
    prop, el('div', { class: 'dl-sub', text: '差分（赤＝消す、青＝足す）' }), prev, reason,
    el('div', { class: 'dl-row' }, [kind,
      el('button', { type: 'button', class: 'pri', text: '赤入れを保存', onclick: async function () {
        var corr = { id: uid(), book: S.book.id, ch: S.ch, p: i, orig: orig, prop: prop.value, kind: kind.value, reason: reason.value.trim(), status: 'open', at: Date.now() };
        try { await putCorr(corr); S.corrs.push(corr); shade.remove(); S.filter = 'open'; render(); } catch (e) { toast('赤入れを保存できませんでした：' + e.message); }
      } }),
      el('button', { type: 'button', text: 'やめる', onclick: function () { shade.remove(); } })])
  ]);
  shade.appendChild(dlg);
  app.appendChild(shade);
  prop.focus();
}

/* ---------- 用紙 (manuscript paper / paper layout) ---------- */
function paperNode(book, chIdx, numbered) {
  var p = book.paper || {}, sheet = el('div', { class: 'dl-sheet' });
  if (chIdx == null || chIdx === 0) {
    sheet.appendChild(el('h1', { text: book.title }));
    if (book.subtitle) sheet.appendChild(el('div', { class: 'sub', text: book.subtitle }));
    var au = [p.author, p.date].filter(Boolean).join('　');
    if (au) sheet.appendChild(el('div', { class: 'au', text: au }));
    if (p.abstract) sheet.appendChild(el('div', { class: 'abs' }, [el('b', { text: '要旨　' }), p.abstract]));
    if (p.keywords) sheet.appendChild(el('div', { class: 'kw' }, [el('b', { text: 'キーワード　' }), p.keywords]));
  }
  var list = chIdx == null ? book.chapters.map(function (c, i) { return [c, i]; }) : [[book.chapters[chIdx], chIdx]];
  list.forEach(function (x) {
    sheet.appendChild(el('h2', { text: (numbered ? (x[1] + 1) + '．' : '') + x[0].title }));
    x[0].paragraphs.forEach(function (t) { if (t) sheet.appendChild(el('p', { text: t })); });
  });
  var refs = (p.refs || '').split(/\n/).map(function (s) { return s.trim(); }).filter(Boolean);
  if (refs.length && (chIdx == null || chIdx === book.chapters.length - 1)) {
    sheet.appendChild(el('div', { class: 'rh', text: '参考文献' }));
    var ol = el('ol'); refs.forEach(function (r) { ol.appendChild(el('li', { text: r })); }); sheet.appendChild(ol);
  }
  return sheet;
}
function viewPaper(body) {
  var b = S.book, c = b.chapters[S.ch], P = S.paper;
  chapterBar(body, false);
  var r1 = el('div', { class: 'dl-row dl-noprint' });
  [['genko', '原稿用紙'], ['paper', '論文の体裁']].forEach(function (t) { r1.appendChild(el('button', { type: 'button', 'aria-pressed': String(P.kind === t[0]), text: t[1], onclick: function () { P.kind = t[0]; render(); } })); });
  [['ch', 'この章'], ['all', '全体']].forEach(function (t) { r1.appendChild(el('button', { type: 'button', 'aria-pressed': String(P.scope === t[0]), text: t[1], onclick: function () { P.scope = t[0]; render(); } })); });
  body.appendChild(r1);
  var r2 = el('div', { class: 'dl-row dl-noprint' });
  if (P.kind === 'genko') [[true, '縦書き'], [false, '横書き']].forEach(function (t) { r2.appendChild(el('button', { type: 'button', 'aria-pressed': String(P.vert === t[0]), text: t[1], onclick: function () { P.vert = t[0]; render(); } })); });
  r2.appendChild(el('button', { type: 'button', 'aria-pressed': String(P.write), text: '✍ 書く', onclick: function () { P.write = !P.write; render(); } }));
  r2.appendChild(el('button', { type: 'button', text: '🖨 印刷／PDF', onclick: function () { document.body.classList.add('dl-printing'); var done = function () { document.body.classList.remove('dl-printing'); window.removeEventListener('afterprint', done); }; window.addEventListener('afterprint', done); setTimeout(function () { window.print(); }, 50); } }));
  body.appendChild(r2);
  var preview = el('div', { id: 'dlPreview' });
  function drawPreview() {
    preview.replaceChildren();
    var chIdx = P.scope === 'ch' ? S.ch : null;
    if (P.kind === 'genko') {
      var node = genkoNode(genkoBlocks(b, chIdx), P.vert, 20, 20, chIdx == null ? '全体' : (S.ch + 1) + '章');
      preview.appendChild(el('div', { class: 'dl-cnt dl-noprint', text: '400字詰め原稿用紙 ' + node.dataset.pages + ' 枚（20字×20行。句読点は、行末にぶら下げます）' }));
      preview.appendChild(node);
    } else preview.appendChild(paperNode(b, chIdx, b.paper.numbered));
  }
  if (P.write) {
    var two = el('div', { class: 'dl-two dl-noprint' });
    var left = el('div');
    var ti = el('input', { type: 'text', value: c.title, 'aria-label': '章の題', oninput: function () { c.title = ti.value; markDirty(); drawPreview(); } });
    var ta = el('textarea', { rows: '14', 'aria-label': '本文', placeholder: '改行すると、新しい段落になります。', style: 'margin-top:6px' });
    ta.value = c.paragraphs.join('\n');
    var cnt = el('div', { class: 'dl-cnt' });
    var tm;
    function upc() { var n = c.paragraphs.reduce(function (a, p) { return a + p.length; }, 0); cnt.textContent = n + ' 字／400字詰め 約' + (Math.round(n / 40) / 10) + ' 枚'; }
    ta.addEventListener('input', function () { c.paragraphs = ta.value.split(/\r?\n/).filter(function (s) { return s.trim().length; }); if (!c.paragraphs.length) c.paragraphs = ['']; upc(); markDirty(); clearTimeout(tm); tm = setTimeout(drawPreview, 300); });
    upc();
    left.appendChild(ti); left.appendChild(ta); left.appendChild(cnt);
    two.appendChild(left);
    if (P.kind === 'paper') {
      var meta = el('div', { class: 'dl-card' });
      [['author', '著者・所属', 'text'], ['date', '日付', 'text'], ['keywords', 'キーワード（、で区切る）', 'text']].forEach(function (f) {
        var inp = el('input', { type: 'text', placeholder: f[1], 'aria-label': f[1], style: 'margin:3px 0', oninput: function () { b.paper[f[0]] = inp.value; markDirty(); drawPreview(); } }); inp.value = b.paper[f[0]] || ''; meta.appendChild(inp);
      });
      var ab = el('textarea', { rows: '4', placeholder: '要旨', 'aria-label': '要旨', oninput: function () { b.paper.abstract = ab.value; markDirty(); drawPreview(); } }); ab.value = b.paper.abstract || ''; meta.appendChild(ab);
      var rf = el('textarea', { rows: '4', placeholder: '参考文献（1行に1件）', 'aria-label': '参考文献', style: 'margin-top:6px', oninput: function () { b.paper.refs = rf.value; markDirty(); drawPreview(); } }); rf.value = b.paper.refs || ''; meta.appendChild(rf);
      var nb = el('label', { class: 'dl-sub' }, [el('input', { type: 'checkbox', onchange: function (e) { b.paper.numbered = e.target.checked; markDirty(); drawPreview(); } }), ' 章の見出しに番号をつける']); nb.firstChild.checked = !!b.paper.numbered; meta.appendChild(nb);
      two.appendChild(meta);
    }
    body.appendChild(two);
  }
  body.appendChild(preview);
  drawPreview();
}

/* ---------- 版 (versions) ---------- */
function bookDiffNode(oldB, newB) {
  var wrap = el('div');
  var ops = align(oldB.chapters, newB.chapters, function (a, b) { return a.title === b.title; }) || [];
  var changed = 0;
  ops.forEach(function (o) {
    if (o.t === '-') { changed++; wrap.appendChild(el('div', { class: 'dl-card' }, [el('b', { class: 'dl-del', text: '章が消えています：' + oldB.chapters[o.i].title })])); return; }
    if (o.t === '+') { changed++; wrap.appendChild(el('div', { class: 'dl-card' }, [el('b', { class: 'dl-add', text: '章が増えています：' + newB.chapters[o.j].title })])); return; }
    var A = oldB.chapters[o.i], B = newB.chapters[o.j], pops = align(A.paragraphs, B.paragraphs, function (a, b) { return a === b; }) || [], same = 0, card = el('div', { class: 'dl-card' }), n = 0;
    card.appendChild(el('b', { text: B.title }));
    for (var k = 0; k < pops.length; k++) {
      var p = pops[k];
      if (p.t === '=') { same++; continue; }
      n++;
      var q = pops[k + 1];
      if (p.t === '-' && q && q.t === '+') { card.appendChild(el('div', { class: 'dl-text', style: 'margin:6px 0' }, [diffNode(charDiff(A.paragraphs[p.i], B.paragraphs[q.j]), true, true)])); k++; }
      else if (p.t === '-') card.appendChild(el('div', { class: 'dl-text dl-del', style: 'margin:6px 0', text: A.paragraphs[p.i] }));
      else card.appendChild(el('div', { class: 'dl-text dl-add', style: 'margin:6px 0', text: B.paragraphs[p.j] }));
    }
    if (n || A.title !== B.title) { changed++; card.appendChild(el('div', { class: 'dl-sub', text: '変更なしの段落：' + same })); wrap.appendChild(card); }
  });
  if (!changed) wrap.appendChild(el('div', { class: 'dl-sub', text: '違いはありません。' }));
  return wrap;
}
function viewVer(body) {
  var b = S.book;
  body.appendChild(el('div', { class: 'dl-row' }, [
    el('button', { type: 'button', class: 'pri', text: '＋ いまの状態を版として残す', onclick: async function () {
      var name = prompt('版の名前（例：第8稿）', '第' + (S.revs.filter(function (x) { return x.named; }).length + 1) + '稿');
      if (name == null) return;
      await saveNow();
      var r = await snapshot(name.trim() || '名前なし', b); r.named = true; await putRev(r); render();
    } })
  ]));
  body.appendChild(el('div', { class: 'dl-sub', text: '編集を始める前の状態は、自動で残ります。自動の版は、古いものから消えます（最大 ' + MAXREV + ' 件）。名前をつけた版は消えません。' }));
  var host = el('div'); body.appendChild(host);
  S.revs.forEach(function (r) {
    var card = el('div', { class: 'dl-card' });
    card.appendChild(el('div', { class: 'dl-row' }, [el('b', { text: r.label || '版' }), r.named ? el('span', { class: 'dl-badge', text: '名前つき' }) : null, el('span', { class: 'dl-sub', text: stamp(r.at) + '　' + r.chars + '字　' + r.chapters.length + '章' })]));
    var out = el('div');
    card.appendChild(el('div', { class: 'dl-row' }, [
      el('button', { type: 'button', text: 'いまと比べる', onclick: function () { out.replaceChildren(bookDiffNode(r, b)); } }),
      el('button', { type: 'button', text: 'この版に戻す', onclick: async function () {
        if (!confirm('この版に戻します。いまの状態は、版として残します。')) return;
        await saveNow(); await snapshot('戻す前（自動）', b);
        b.chapters = clone(r.chapters); b.title = r.title || b.title; S.ch = Math.min(S.ch, b.chapters.length - 1); S.dirty = true; S.snapped = true; await saveNow(); render();
      } }),
      el('button', { type: 'button', text: '名前', onclick: async function () { var n = prompt('版の名前', r.label || ''); if (n == null) return; r.label = n.trim(); r.named = true; await putRev(r); render(); } }),
      el('button', { type: 'button', class: 'dng', text: '消す', onclick: async function () { if (!confirm('この版を消します。')) return; await delRev(r.id); S.revs = S.revs.filter(function (x) { return x.id !== r.id; }); render(); } })
    ]));
    card.appendChild(out);
    host.appendChild(card);
  });
  if (!S.revs.length) host.appendChild(el('div', { class: 'dl-sub', text: 'まだ版がありません。' }));
}



/* ---------- registering a finished book as a memo in quick-ref search ---------- */
function esc(t) { return String(t == null ? '' : t).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
function memoSig(b) { var m = b.meta || {}; return JSON.stringify([m.status, m.memoOff ? 1 : 0, b.title, b.subtitle || '', m.shelf || '', m.tags || [], b.chapters.map(function (c) { return c.title; }), countChars(b), (b.paper || {}).abstract || '']); }
async function syncMemo(b, force) {
  var m = b.meta; if (!m) return;
  var sig = memoSig(b);
  if (!force && m.memoSig === sig) return;
  var id = 'book-' + b.id;
  if (typeof window.dbPut !== 'function' || typeof window.dbDelete !== 'function') { if (m.status === 'done' && !m.memoOff) toast('メモ検索への登録は、アプリを開き直してからもう一度お試しください。'); return; }
  try {
    if (m.status === 'done' && !m.memoOff) {
      var lines = ['本：' + b.title + (b.subtitle ? '　' + b.subtitle : ''), '状態：完成' + (m.doneAt ? '（' + stamp(m.doneAt).slice(0, 10) + '）' : ''), '棚：' + (m.shelf || '（なし）'), 'タグ：' + ((m.tags || []).join('、') || '（なし）'), b.chapters.length + '章・' + countChars(b) + '字'];
      var ab = (b.paper || {}).abstract; if (ab) lines.push('', '要旨：' + ab);
      lines.push('', '目次');
      b.chapters.forEach(function (c, i) { lines.push((i + 1) + '. ' + c.title); });
      lines.push('', '（本の中身は、読書の本棚で読めます。この記録には本文を入れていません。）');
      var now = Date.now();
      await window.dbPut({ id: id, title: ('📕 ' + b.title).slice(0, 60), tags: ['本'].concat(m.tags || []).slice(0, 13), url: '', sensitive: false, body: esc(lines.join('\n')).replace(/\n/g, '<br>'), fields: [], encBody: null, encFields: null, createdAt: m.memoAt || now, updatedAt: now, ai: { kind: 'book', bookId: b.id } });
      m.memoAt = m.memoAt || now; m.memo = true;
    } else if (m.memo) {
      await window.dbDelete(id); m.memo = false;
    }
    m.memoSig = sig; S.memoChanged = true;
    var st = await putBook(b); void st;
  } catch (e) { toast('メモ検索への登録に失敗しました：' + ((e && e.message) || e)); }
}

/* ---------- 本にする (shelving) ---------- */
async function viewBook(body) {
  var b = S.book, m = b.meta;
  var others = [];
  try { others = (await getAllBooks()).filter(function (x) { return x.id !== b.id; }); } catch (e) { /* ignore */ }
  if (!S || S.mode !== 'book') return;
  var shelves = {}, tagPool = {};
  others.forEach(function (x) { var mm = x.meta || {}; if (mm.shelf) shelves[mm.shelf] = 1; (mm.tags || []).forEach(function (t) { tagPool[t] = (tagPool[t] || 0) + 1; }); });
  body.appendChild(el('div', { class: 'dl-card' }, [
    el('b', { text: b.title }),
    el('div', { class: 'dl-sub', text: b.chapters.length + '章・' + countChars(b) + '字　状態：' + (STATUS[m.status] || '未整理') + (m.doneAt ? '（' + stamp(m.doneAt).slice(0, 10) + ' に完成）' : '') })
  ]));
  var sRow = el('div', { class: 'dl-row' });
  [['draft', '✎ 執筆中'], ['done', '📕 完成（本にする）']].forEach(function (t) {
    sRow.appendChild(el('button', { type: 'button', 'aria-pressed': String(m.status === t[0]), text: t[1], onclick: async function () {
      if (t[0] === 'done' && m.status !== 'done') {
        var n = checkBook(b, null).length;
        if (!confirm('「' + b.title + '」を完成として棚にしまいます。' + (n ? '\n点検で気になる点が ' + n + ' 件あります。このまま進めますか？' : '') + '\n完成の時点の版を、名前をつけて残します。')) return;
        await saveNow();
        var r = await snapshot('完成版 ' + stamp(Date.now()).slice(0, 10), b); r.named = true; await putRev(r);
        m.status = 'done'; m.doneAt = Date.now();
      } else if (t[0] === 'draft') { m.status = 'draft'; m.doneAt = 0; }
      S.dirty = true; await saveNow(); render();
    } }));
  });
  body.appendChild(sRow);
  body.appendChild(el('div', { class: 'dl-sub', text: '完成にすると、その時点の版が「完成版」として残ります。あとで直したくなったら、執筆中に戻せます。' }));
  // shelf
  body.appendChild(el('div', { class: 'dl-card' }, [el('b', { text: '🗄 しまう棚' }), (function () {
    var wrap = el('div');
    var dlist = el('datalist', { id: 'dlShelves' }); Object.keys(shelves).forEach(function (k) { dlist.appendChild(el('option', { value: k })); });
    var inp = el('input', { type: 'text', list: 'dlShelves', placeholder: '棚の名前（例：小説、論文、日記）', 'aria-label': '棚の名前', oninput: function () { m.shelf = inp.value.trim().slice(0, 20); markDirty(); } });
    inp.value = m.shelf || '';
    wrap.appendChild(dlist); wrap.appendChild(inp);
    var sg = el('div', { class: 'dl-row' }); Object.keys(shelves).forEach(function (k) { sg.appendChild(el('button', { type: 'button', text: k, onclick: function () { m.shelf = k; markDirty(); render(); } })); });
    wrap.appendChild(sg); return wrap;
  })()]));
  // tags
  var tagBox = el('div', { class: 'dl-card' }, [el('b', { text: '🏷 タグ' })]);
  var chips = el('div', { class: 'dl-row' });
  function drawChips() {
    chips.replaceChildren();
    m.tags.forEach(function (t, i) { chips.appendChild(el('button', { type: 'button', text: t + ' ×', 'aria-label': t + ' を外す', onclick: function () { m.tags.splice(i, 1); markDirty(); drawChips(); } })); });
    if (!m.tags.length) chips.appendChild(el('span', { class: 'dl-sub', text: 'まだタグがありません。' }));
  }
  function addTag(raw) { String(raw || '').split(/[\s\u3000,、]+/).forEach(function (x) { var t = cleanTag(x); if (t && m.tags.indexOf(t) < 0 && m.tags.length < 12) m.tags.push(t); }); markDirty(); drawChips(); }
  var tin = el('input', { type: 'text', placeholder: 'タグを入力して「足す」', 'aria-label': 'タグ', onkeydown: function (e) { if (e.key === 'Enter') { e.preventDefault(); addTag(tin.value); tin.value = ''; } } });
  tagBox.appendChild(chips);
  tagBox.appendChild(el('div', { class: 'dl-row' }, [tin, el('button', { type: 'button', class: 'pri', text: '足す', onclick: function () { addTag(tin.value); tin.value = ''; tin.focus(); } })]));
  var pool = Object.keys(tagPool).sort(function (a, c) { return tagPool[c] - tagPool[a]; }).slice(0, 12);
  if (pool.length) { var sug = el('div', { class: 'dl-row' }, [el('span', { class: 'dl-sub', text: '他の本のタグ：' })]); pool.forEach(function (t) { sug.appendChild(el('button', { type: 'button', text: t, onclick: function () { addTag(t); } })); }); tagBox.appendChild(sug); }
  drawChips();
  body.appendChild(tagBox);
  var memoRow = el('label', { class: 'dl-sub dl-row' }, [el('input', { type: 'checkbox', onchange: function (e) { m.memoOff = !e.target.checked; S.dirty = true; saveNow().then(render); } }), ' 完成した本を、メモ検索にも出す（題名・タグ・目次だけ。本文は入れません）']);
  memoRow.firstChild.checked = !m.memoOff;
  body.appendChild(memoRow);
  body.appendChild(el('div', { class: 'dl-row' }, [el('button', { type: 'button', class: 'pri', text: '棚で見る', onclick: function () { closeEditor(); } })]));
  body.appendChild(el('div', { class: 'dl-sub', text: '棚の名前・タグ・状態は、この端末の本に書き込まれます。読書の本棚で、棚ごと・タグごとに絞り込めます。' }));
}

/* ---------- export ---------- */
function exportMenu() {
  var b = S.book;
  var shade = el('div', { style: 'position:absolute;inset:0;z-index:5;display:flex;align-items:flex-end;justify-content:center;background:rgba(0,0,0,.45)', onclick: function (e) { if (e.target === shade) shade.remove(); } });
  var safe = (b.title || 'book').replace(/[\\/:*?"<>|]/g, '_').slice(0, 40);
  function textOf(md) {
    var out = [md ? '# ' + b.title : b.title];
    if (b.subtitle) out.push(b.subtitle);
    b.chapters.forEach(function (c) { out.push(''); out.push((md ? '## ' : '■ ') + c.title); out.push(''); out.push(c.paragraphs.join(md ? '\n\n' : '\n')); });
    return out.join('\n') + '\n';
  }
  var dlg = el('div', { style: 'width:min(100%,720px);background:var(--dl-bg);border-radius:16px 16px 0 0;padding:12px 14px 22px' }, [
    el('b', { text: '書き出し' }),
    el('div', { class: 'dl-sub', text: 'ファイルは、この端末に保存されます。どこにも送信しません。' }),
    el('div', { class: 'dl-row' }, [el('button', { type: 'button', text: 'テキスト（.txt）', onclick: function () { dl(safe + '.txt', textOf(false)); shade.remove(); } }),
      el('button', { type: 'button', text: 'Markdown（.md）', onclick: function () { dl(safe + '.md', textOf(true), 'text/markdown'); shade.remove(); } }),
      el('button', { type: 'button', text: '本のJSON', onclick: function () { dl(safe + '.json', JSON.stringify({ schema: 'reader.v1', id: b.id, title: b.title, subtitle: b.subtitle || '', chapters: b.chapters.map(function (c) { return { title: c.title, layer: c.layer || '', paragraphs: c.paragraphs.filter(function (p) { return p.trim(); }) }; }) }, null, 1), 'application/json'); shade.remove(); } })]),
    el('div', { class: 'dl-row' }, [el('label', { class: 'dl-sub' }, ['書名　', (function () { var i = el('input', { type: 'text', value: b.title, onchange: function (e) { b.title = e.target.value.trim() || '無題'; markDirty(); render(); } }); return i; })()])]),
    el('div', { class: 'dl-row' }, [el('button', { type: 'button', text: '閉じる', onclick: function () { shade.remove(); } })])
  ]);
  shade.appendChild(dlg); app.appendChild(shade);
}

/* ---------- entry points ---------- */
async function newManuscript() {
  var name = prompt('原稿の題名', '無題の原稿');
  if (name == null) return;
  var book = { id: 'draft-' + uid(), title: name.trim() || '無題の原稿', subtitle: '', chapters: [{ title: '第1章', layer: '', paragraphs: [''] }], paper: { author: '', date: '', abstract: '', keywords: '', refs: '', numbered: true } };
  try { await putBook(book); } catch (e) { alert('保存できませんでした：' + e.message); return; }
  openEditor(book.id, { mode: 'paper', fromReader: false }).then(function () { if (S) { S.paper.write = true; render(); } });
}
async function pickBook() {
  var books;
  try { books = await getAllBooks(); } catch (e) { alert('本の一覧を読み込めませんでした：' + e.message); return; }
  if (!books.length) { alert('まだ本がありません。JSONを取り込むか、「新しい原稿」を作ってください。'); return; }
  ensureApp();
  var shade = el('div', { style: 'position:fixed;inset:0;z-index:20001;display:flex;align-items:flex-end;justify-content:center;background:rgba(0,0,0,.45)', onclick: function (e) { if (e.target === shade) shade.remove(); } });
  var dlg = el('div', { style: 'width:min(100%,720px);max-height:80%;overflow:auto;background:#fbfaf7;color:#26231f;border-radius:16px 16px 0 0;padding:12px 14px 22px;font:15px/1.7 -apple-system,sans-serif' }, [el('b', { text: '推敲する本を選ぶ' })]);
  books.forEach(function (bk) { dlg.appendChild(el('button', { type: 'button', style: 'display:block;width:100%;margin:6px 0;padding:10px;text-align:left;border:1px solid #ddd;border-radius:10px;background:#fff;font:inherit', text: bk.title + '（' + bk.chapters.length + '章・' + countChars(bk) + '字）', onclick: function () { shade.remove(); openEditor(bk.id, { fromReader: false }); } })); });
  dlg.appendChild(el('button', { type: 'button', style: 'margin-top:8px;padding:8px 12px;border:1px solid #ddd;border-radius:10px;background:#fff;font:inherit', text: '閉じる', onclick: function () { shade.remove(); } }));
  shade.appendChild(dlg); document.body.appendChild(shade);
}
async function openCurrent() {
  var rs = window.ReaderShelf, cur = rs && rs.current ? rs.current() : null, id = cur && cur.id, ch = cur ? cur.ch : 0;
  if (!id) {
    var t = ($('#readerBookTitle') || {}).textContent || '', books = await getAllBooks();
    var m = books.filter(function (x) { return x.title === t; })[0]; id = m && m.id;
  }
  if (!id) { alert('開いている本を特定できませんでした。本棚から選んでください。'); return; }
  openEditor(id, { ch: ch, fromReader: true });
}
function inject() {
  var bar = $('#readerApp .reader-bar');
  if (bar && !$('[data-dl-open]', bar)) {
    var anchor = $('[data-reader-settings]', bar);
    var btn = el('button', { type: 'button', 'data-dl-open': '', 'aria-label': '推敲', text: '✎', onclick: function (e) { e.stopPropagation(); openCurrent(); } });
    if (anchor) bar.insertBefore(btn, anchor); else bar.appendChild(btn);
  }
  var lib = $('#readerLibrary');
  if (lib && !$('[data-dl-lib]', lib)) {
    var row = el('div', { 'data-dl-lib': '', style: 'display:flex;gap:8px;flex-wrap:wrap;margin:8px 0' }, [
      el('button', { type: 'button', style: 'min-height:44px;padding:9px 12px;border:1px solid #c7c7cc;border-radius:10px;background:var(--card,#fff);color:inherit;font:inherit', text: '＋ 新しい原稿を書く', onclick: newManuscript }),
      el('button', { type: 'button', style: 'min-height:44px;padding:9px 12px;border:1px solid #c7c7cc;border-radius:10px;background:var(--card,#fff);color:inherit;font:inherit', text: '✎ 本を選んで推敲', onclick: pickBook })
    ]);
    var host = $('[data-reader-books]', lib);
    if (host) lib.insertBefore(row, host); else lib.appendChild(row);
  }
}

/* ---------- shelf decoration (reading shelf list) ---------- */
var shelfBusy = false, shelfFilter = { st: '', shelf: '', tag: '' };
async function decorateShelf() {
  var host = $('#readerLibrary [data-reader-books]');
  if (!host || shelfBusy) return;
  var cards = Array.prototype.slice.call(host.querySelectorAll('.reader-book-card[data-reader-open]'));
  if (!cards.length || cards.every(function (c) { return c.dataset.dlD; })) return;
  shelfBusy = true;
  try {
    var books = await getAllBooks(), map = {};
    books.forEach(function (b) { map[b.id] = b.meta || {}; });
    if (!host.isConnected) return;
    cards.forEach(function (c) {
      var m = map[c.dataset.readerOpen] || {};
      c.dataset.dlD = '1'; c.dataset.dlSt = m.status || ''; c.dataset.dlShelf = m.shelf || ''; c.dataset.dlTags = (m.tags || []).join('\n');
      var old = c.querySelector('.dl-meta'); if (old) old.remove();
      var line = el('span', { class: 'dl-meta', style: 'display:block;font-size:12px;opacity:.85;margin-top:2px' });
      line.textContent = (STATUS[m.status] ? (m.status === 'done' ? '📕 ' : '✎ ') + STATUS[m.status] : '未整理') + (m.shelf ? '　棚：' + m.shelf : '') + ((m.tags || []).length ? '　' + m.tags.map(function (t) { return '#' + t; }).join(' ') : '');
      c.insertBefore(line, c.querySelector('.reader-progress'));
    });
    // group by shelf
    var groups = {};
    cards.forEach(function (c) { var k = c.dataset.dlShelf || ''; (groups[k] = groups[k] || []).push(c); });
    Array.prototype.forEach.call(host.querySelectorAll('.dl-shelfhead'), function (x) { x.remove(); });
    var keys = Object.keys(groups).sort(function (a, c) { return (a === '') - (c === '') || a.localeCompare(c, 'ja'); });
    keys.forEach(function (k) {
      host.appendChild(el('div', { class: 'dl-shelfhead', style: 'margin:14px 0 4px;font-weight:700;opacity:.8', text: '🗄 ' + (k || '棚に入れていない本') + '（' + groups[k].length + '）' }));
      groups[k].sort(function (a, c) { return (a.dataset.dlSt === 'done') - (c.dataset.dlSt === 'done'); }).forEach(function (c) { host.appendChild(c); });
    });
    // filter bar
    var bar = $('#readerLibrary [data-dl-filter]');
    if (bar) bar.remove();
    var tagSet = {}, shelfSet = {};
    cards.forEach(function (c) { c.dataset.dlTags.split('\n').filter(Boolean).forEach(function (t) { tagSet[t] = 1; }); if (c.dataset.dlShelf) shelfSet[c.dataset.dlShelf] = 1; });
    if (cards.some(function (c) { return c.dataset.dlSt || c.dataset.dlShelf || c.dataset.dlTags; })) {
      bar = el('div', { 'data-dl-filter': '', style: 'display:flex;gap:6px;flex-wrap:wrap;margin:8px 0' });
      var mk = function (label, key, val) { var on = shelfFilter[key] === val; return el('button', { type: 'button', 'aria-pressed': String(on), style: 'min-height:36px;padding:4px 10px;border:1px solid #c7c7cc;border-radius:99px;background:' + (on ? '#8a5a2b' : 'transparent') + ';color:' + (on ? '#fff' : 'inherit') + ';font:inherit;font-size:13px', text: label, onclick: function () { shelfFilter[key] = on ? '' : val; applyFilter(host); paintBar(); } }); };
      var paintBar = function () { bar.replaceChildren(); [['完成', 'st', 'done'], ['執筆中', 'st', 'draft']].forEach(function (t) { bar.appendChild(mk(t[0], t[1], t[2])); }); Object.keys(shelfSet).sort().forEach(function (k) { bar.appendChild(mk('🗄' + k, 'shelf', k)); }); Object.keys(tagSet).sort().forEach(function (k) { bar.appendChild(mk('#' + k, 'tag', k)); }); };
      paintBar(); host.parentNode.insertBefore(bar, host);
    }
    applyFilter(host);
  } catch (e) { /* the plain list stays usable */ } finally { shelfBusy = false; }
}
function applyFilter(host) {
  var f = shelfFilter, any = f.st || f.shelf || f.tag;
  Array.prototype.forEach.call(host.querySelectorAll('.reader-book-card'), function (c) {
    var ok = !any || ((!f.st || c.dataset.dlSt === f.st) && (!f.shelf || c.dataset.dlShelf === f.shelf) && (!f.tag || c.dataset.dlTags.split('\n').indexOf(f.tag) >= 0));
    c.style.display = ok ? '' : 'none';
  });
  Array.prototype.forEach.call(host.querySelectorAll('.dl-shelfhead'), function (h) {
    var n = h.nextElementSibling, show = false;
    while (n && !n.classList.contains('dl-shelfhead')) { if (n.style.display !== 'none') show = true; n = n.nextElementSibling; }
    h.style.display = show ? '' : 'none';
  });
}

function start() {
  inject();
  var pending = false;
  new MutationObserver(function () {
    if (pending) return; pending = true;
    requestAnimationFrame(function () { pending = false; inject(); decorateShelf(); });
  }).observe(document.body, { childList: true, subtree: true });
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
window.__qrDraftLab = { open: openEditor, check: checkBook, charDiff: charDiff, genkoLines: genkoLines, genkoPages: genkoPages };
})();
