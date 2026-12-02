'use strict';
// dist/tagiron.html の検証: node tests/build_check.js [--no-build]
//  1) 各 <script> を vm で順に評価（最小の document/window スタブ）→ 例外が無いか
//  2) DOMContentLoaded / load を発火して起動処理の例外も確認
//  3) サイズ、外部参照が PeerJS CDN だけか、</script> 破損が無いか
var fs = require('fs');
var path = require('path');
var vm = require('vm');

var ROOT = path.join(__dirname, '..');
var OUT = path.join(ROOT, 'dist', 'tagiron.html');
var MAX_BYTES = 2 * 1024 * 1024; // 1ファイルとして重すぎないか
var ALLOWED_EXTERNAL = [/^https:\/\/unpkg\.com\/peerjs@[\d.]+\/dist\/peerjs\.min\.js$/];

var errors = [], warns = [], infos = [];
function err(m) { errors.push(m); }
function warn(m) { warns.push(m); }

if (process.argv.indexOf('--no-build') < 0) {
  try { require(path.join(ROOT, 'build.js'))(); } catch (e) { err('ビルド失敗: ' + e.message); }
}
if (!fs.existsSync(OUT)) { console.error('NG: ' + OUT + ' がありません'); process.exit(1); }
var html = fs.readFileSync(OUT, 'utf8');
var bytes = Buffer.byteLength(html);
infos.push('サイズ ' + bytes + ' bytes (' + (bytes / 1024).toFixed(1) + ' KB)');
if (bytes > MAX_BYTES) err('サイズが ' + MAX_BYTES + ' bytes を超えています');

// ---- script 抽出 ----
var scripts = [];
var re = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi, m;
while ((m = re.exec(html))) {
  var attrs = m[1], body = m[2];
  var head = (body.match(/^\/\* ==== (.+?) ==== \*\//) || [])[1];
  var srcAttr = (attrs.match(/\bsrc\s*=\s*["']([^"']+)["']/i) || [])[1];
  scripts.push({ attrs: attrs, body: body, name: head || (srcAttr ? 'external:' + srcAttr : 'inline#' + scripts.length), src: srcAttr });
}
var opens = (html.match(/<script\b/gi) || []).length;
if (opens !== scripts.length) err('<script> の開始 ' + opens + ' と閉じ ' + scripts.length + ' が合いません（</script> 破損の疑い）');
infos.push('script ' + scripts.length + ' 個（外部 ' + scripts.filter(function (s) { return s.src; }).length + '）');

// ---- 外部参照チェック ----
var extRe = /(?:\bsrc|\bhref|\baction)\s*=\s*["'](https?:)?\/\/[^"']+["']|url\(\s*["']?(?:https?:)?\/\/[^)"']+|@import\s+["']?(?:https?:)?\/\//gi;
var ext = [];
while ((m = extRe.exec(html))) {
  var u = (m[0].match(/(?:https?:)?\/\/[^"')\s]+/) || [''])[0];
  ext.push(u);
}
ext.forEach(function (u) {
  if (!ALLOWED_EXTERNAL.some(function (r) { return r.test(u); })) err('許可外の外部参照: ' + u);
});
if (!ext.some(function (u) { return ALLOWED_EXTERNAL[0].test(u); })) warn('PeerJS CDN の読み込みが見つかりません');
// JS 内の fetch/XHR/import の外部URLも念のため
var jsUrls = html.match(/(?:fetch|import)\s*\(\s*["'`]https?:\/\/[^"'`]+/g) || [];
jsUrls.forEach(function (u) { err('JS 内の外部読み込み: ' + u); });

// ---- 最小 DOM スタブ ----
function makeEnv() {
  var listeners = {};
  function on(target) {
    return function (type, fn) { (listeners[target + ':' + type] = listeners[target + ':' + type] || []).push(fn); };
  }
  function classList(el) {
    var set = [];
    return {
      add: function () { for (var i = 0; i < arguments.length; i++) if (set.indexOf(arguments[i]) < 0) set.push(arguments[i]); el._cls = set.join(' '); },
      remove: function () { for (var i = 0; i < arguments.length; i++) { var k = set.indexOf(arguments[i]); if (k >= 0) set.splice(k, 1); } el._cls = set.join(' '); },
      toggle: function (c, f) { var has = set.indexOf(c) >= 0; var want = f === undefined ? !has : !!f; if (want) this.add(c); else this.remove(c); return want; },
      contains: function (c) { return set.indexOf(c) >= 0; },
      _set: set
    };
  }
  function Node(tag, type) {
    this.nodeType = type || 1; this.tagName = (tag || '').toUpperCase(); this.nodeName = this.tagName;
    this.childNodes = []; this.parentNode = null; this.attributes = {}; this.dataset = {};
    this.style = { setProperty: function (k, v) { this[k] = v; }, removeProperty: function (k) { delete this[k]; } };
    this.classList = classList(this); this._cls = ''; this._text = ''; this.value = ''; this.disabled = false;
    this._l = {};
  }
  var P = Node.prototype;
  Object.defineProperty(P, 'children', { get: function () { return this.childNodes.filter(function (n) { return n.nodeType === 1; }); } });
  Object.defineProperty(P, 'firstChild', { get: function () { return this.childNodes[0] || null; } });
  Object.defineProperty(P, 'lastChild', { get: function () { return this.childNodes[this.childNodes.length - 1] || null; } });
  Object.defineProperty(P, 'firstElementChild', { get: function () { return this.children[0] || null; } });
  Object.defineProperty(P, 'className', { get: function () { return this._cls; }, set: function (v) { var cl = this.classList; cl._set.length = 0; String(v).split(/\s+/).filter(Boolean).forEach(function (c) { cl._set.push(c); }); this._cls = String(v); } });
  Object.defineProperty(P, 'textContent', { get: function () { return this.nodeType === 3 ? this._text : this.childNodes.map(function (n) { return n.textContent; }).join(''); }, set: function (v) { this.childNodes = []; this._text = String(v); if (this.nodeType !== 3 && v !== '' && v != null) this.appendChild(new Node('#text', 3))._text = String(v); } });
  Object.defineProperty(P, 'innerHTML', { get: function () { return ''; }, set: function (v) { this.childNodes = []; } });
  Object.defineProperty(P, 'innerText', { get: function () { return this.textContent; }, set: function (v) { this.textContent = v; } });
  Object.defineProperty(P, 'nextSibling', { get: function () { if (!this.parentNode) return null; var c = this.parentNode.childNodes; return c[c.indexOf(this) + 1] || null; } });
  Object.defineProperty(P, 'isConnected', { get: function () { var n = this; while (n.parentNode) n = n.parentNode; return n === doc; } });
  P.appendChild = function (c) {
    if (c && c.nodeType === 11) { var kids = c.childNodes.slice(); for (var i = 0; i < kids.length; i++) this.appendChild(kids[i]); return c; }
    if (c.parentNode) c.parentNode.removeChild(c); c.parentNode = this; this.childNodes.push(c); return c;
  };
  P.append = function () { for (var i = 0; i < arguments.length; i++) { var a = arguments[i]; this.appendChild(typeof a === 'object' ? a : doc.createTextNode(a)); } };
  P.prepend = function () { for (var i = arguments.length - 1; i >= 0; i--) { var a = arguments[i]; this.insertBefore(typeof a === 'object' ? a : doc.createTextNode(a), this.firstChild); } };
  P.insertBefore = function (c, ref) { if (!ref) return this.appendChild(c); if (c.parentNode) c.parentNode.removeChild(c); c.parentNode = this; this.childNodes.splice(this.childNodes.indexOf(ref), 0, c); return c; };
  P.removeChild = function (c) { var i = this.childNodes.indexOf(c); if (i >= 0) this.childNodes.splice(i, 1); c.parentNode = null; return c; };
  P.replaceChild = function (n, o) { this.insertBefore(n, o); return this.removeChild(o); };
  P.replaceChildren = function () { this.childNodes = []; this.append.apply(this, arguments); };
  P.remove = function () { if (this.parentNode) this.parentNode.removeChild(this); };
  P.cloneNode = function () { var n = new Node(this.tagName, this.nodeType); n._text = this._text; return n; };
  P.contains = function (n) { while (n) { if (n === this) return true; n = n.parentNode; } return false; };
  P.setAttribute = function (k, v) { this.attributes[k] = String(v); if (k === 'class') this.className = v; if (k === 'id') this.id = v; };
  P.getAttribute = function (k) { return k in this.attributes ? this.attributes[k] : null; };
  P.removeAttribute = function (k) { delete this.attributes[k]; };
  P.hasAttribute = function (k) { return k in this.attributes; };
  P.toggleAttribute = function (k, f) { if (f === undefined ? !(k in this.attributes) : f) this.attributes[k] = ''; else delete this.attributes[k]; };
  P.addEventListener = function (t, fn) { (this._l[t] = this._l[t] || []).push(fn); };
  P.removeEventListener = function (t, fn) { var a = this._l[t] || []; var i = a.indexOf(fn); if (i >= 0) a.splice(i, 1); };
  P.dispatchEvent = function () { return true; };
  P.walk = function (fn) { fn(this); this.childNodes.forEach(function (c) { c.walk(fn); }); };
  P.querySelectorAll = function (sel) {
    var out = [], self = this;
    var s = String(sel).trim();
    this.walk(function (n) {
      if (n === self || n.nodeType !== 1) return;
      if (s[0] === '#' && n.id === s.slice(1)) out.push(n);
      else if (s[0] === '.' && /^\.[\w-]+$/.test(s) && n.classList.contains(s.slice(1))) out.push(n);
      else if (/^[a-z]+$/i.test(s) && n.tagName === s.toUpperCase()) out.push(n);
    });
    return out;
  };
  P.querySelector = function (sel) { return this.querySelectorAll(sel)[0] || null; };
  P.getElementsByClassName = function (c) { return this.querySelectorAll('.' + c); };
  P.getElementsByTagName = function (t) { return this.querySelectorAll(t); };
  P.closest = function () { return null; };
  P.matches = function () { return false; };
  P.focus = P.blur = P.click = P.scrollIntoView = P.scrollTo = function () {};
  P.animate = function () { return { finished: Promise.resolve(), cancel: function () {}, onfinish: null }; };
  P.getBoundingClientRect = function () { return { x: 0, y: 0, top: 0, left: 0, right: 390, bottom: 844, width: 390, height: 844 }; };
  P.getContext = function () { return null; };
  ['offsetWidth', 'clientWidth', 'scrollWidth'].forEach(function (k) { P[k] = 390; });
  ['offsetHeight', 'clientHeight', 'scrollHeight'].forEach(function (k) { P[k] = 844; });
  P.scrollTop = 0; P.scrollLeft = 0;

  var doc = new Node('#document', 9);
  var htmlEl = new Node('html'), headEl = new Node('head'), bodyEl = new Node('body'), app = new Node('div');
  app.id = 'app'; doc.appendChild(htmlEl); htmlEl.appendChild(headEl); htmlEl.appendChild(bodyEl); bodyEl.appendChild(app);
  doc.documentElement = htmlEl; doc.head = headEl; doc.body = bodyEl;
  doc.readyState = 'loading'; doc.visibilityState = 'visible'; doc.hidden = false; doc.title = '';
  doc.createElement = function (t) { return new Node(t); };
  doc.createElementNS = function (ns, t) { return new Node(t); };
  doc.createTextNode = function (t) { var n = new Node('#text', 3); n._text = String(t); return n; };
  doc.createDocumentFragment = function () { return new Node('#fragment', 11); };
  doc.createComment = function () { return new Node('#comment', 8); };
  doc.getElementById = function (id) { var r = null; doc.walk(function (n) { if (!r && n.id === id) r = n; }); return r; };
  doc.addEventListener = on('document'); doc.removeEventListener = function () {};
  doc.activeElement = bodyEl;

  var store = {};
  var localStorage = { getItem: function (k) { return k in store ? store[k] : null; }, setItem: function (k, v) { store[k] = String(v); }, removeItem: function (k) { delete store[k]; }, clear: function () { store = {}; } };
  var timers = [];
  var win = {
    document: doc, localStorage: localStorage, sessionStorage: localStorage,
    navigator: { userAgent: 'build_check', language: 'ja', vibrate: function () { return true; }, clipboard: { writeText: function () { return Promise.resolve(); } } },
    location: { href: 'file:///tagiron.html', hash: '', search: '', protocol: 'file:', reload: function () {} },
    history: { pushState: function () {}, replaceState: function () {}, back: function () {} },
    innerWidth: 390, innerHeight: 844, devicePixelRatio: 2,
    matchMedia: function () { return { matches: false, addEventListener: function () {}, removeEventListener: function () {}, addListener: function () {} }; },
    getComputedStyle: function () { return { getPropertyValue: function () { return ''; } }; },
    requestAnimationFrame: function (fn) { timers.push(fn); return timers.length; }, cancelAnimationFrame: function () {},
    setTimeout: function (fn) { timers.push(fn); return timers.length; }, clearTimeout: function () {},
    setInterval: function () { return 0; }, clearInterval: function () {},
    addEventListener: on('window'), removeEventListener: function () {},
    alert: function () {}, confirm: function () { return true; }, prompt: function () { return ''; },
    console: { log: function () {}, info: function () {}, warn: function () {}, debug: function () {}, error: function () { win.__consoleErrors.push(Array.prototype.join.call(arguments, ' ')); } },
    __consoleErrors: [],
    Promise: Promise, URLSearchParams: URLSearchParams, URL: URL,
    Event: function (t) { this.type = t; }, CustomEvent: function (t, o) { this.type = t; this.detail = o && o.detail; },
    performance: { now: function () { return Date.now(); } },
    crypto: { getRandomValues: function (a) { for (var i = 0; i < a.length; i++) a[i] = Math.floor(Math.random() * 256); return a; } }
  };
  win.window = win; win.self = win; win.globalThis = win; win.top = win; win.parent = win;
  doc.defaultView = win;
  return { win: win, doc: doc, listeners: listeners, timers: timers, app: app };
}

var env = makeEnv();
var ctx = vm.createContext(env.win);
var results = [];
scripts.forEach(function (s) {
  if (s.src) { results.push({ name: s.name, ok: true, skip: true }); return; }
  try {
    vm.runInContext(s.body, ctx, { filename: s.name, timeout: 5000 });
    results.push({ name: s.name, ok: true });
  } catch (e) {
    results.push({ name: s.name, ok: false, msg: (e && e.name) + ': ' + (e && e.message) });
    err('評価エラー ' + s.name + ' → ' + (e && e.name) + ': ' + (e && e.message));
  }
});

// 起動イベント（main.js の起動処理など）
env.doc.readyState = 'complete';
var boot = [];
[['document', 'DOMContentLoaded'], ['window', 'DOMContentLoaded'], ['window', 'load']].forEach(function (k) {
  (env.listeners[k[0] + ':' + k[1]] || []).forEach(function (fn) {
    try { fn.call(k[0] === 'window' ? env.win : env.doc, { type: k[1] }); boot.push(k[1] + ' OK'); }
    catch (e) { err('起動イベント ' + k[1] + ' で例外 → ' + e.name + ': ' + e.message); }
  });
});
// 溜まったタイマーを少しだけ流す（無限ループ防止に上限）
var ran = 0;
while (env.timers.length && ran < 200) {
  var fn = env.timers.shift(); ran++;
  if (typeof fn !== 'function') continue;
  try { fn(Date.now()); } catch (e) { warn('タイマー内で例外 → ' + e.name + ': ' + e.message); }
}

// 名前空間・画面登録の確認（情報のみ）
var TG = env.win.TG;
if (!TG) err('window.TG がありません');
else {
  var ns = ['Tiles', 'Cards', 'Game', 'Solver', 'SolverMulti', 'AI', 'UI', 'Net', 'Session'];
  infos.push('TG.* : ' + ns.map(function (n) { return n + (TG[n] ? '○' : '×'); }).join(' '));
  if (!TG.UI) err('TG.UI がありません');
}
var appKids = env.app.childNodes.length;
infos.push('#app の子要素数（起動後）: ' + appKids + (appKids ? '' : '（main.js 未作成なら正常）'));
env.win.__consoleErrors.forEach(function (c) { warn('console.error: ' + c.slice(0, 160)); });

// ---- 出力 ----
console.log('== build_check ==');
infos.forEach(function (i) { console.log('  ' + i); });
results.forEach(function (r) { console.log('  ' + (r.skip ? '－ ' : r.ok ? '○ ' : '× ') + r.name + (r.msg ? '  ' + r.msg : '')); });
warns.forEach(function (w) { console.log('  [警告] ' + w); });
errors.forEach(function (e) { console.log('  [NG] ' + e); });
console.log(errors.length ? 'NG (' + errors.length + ' 件)' : 'OK');
module.exports = { errors: errors, warns: warns, infos: infos, results: results };
if (require.main === module) process.exitCode = errors.length ? 1 : 0;
