'use strict';
// src/template.html の <!--CSS--> と <!--JS--> を置換して dist/tagiron.html を作る
// 使い方: node build.js
var fs = require('fs');
var path = require('path');

var ROOT = __dirname;
var SRC = path.join(ROOT, 'src');
var OUT = path.join(ROOT, 'dist', 'tagiron.html');
var ENGINE_ORDER = ['tiles', 'cards', 'game', 'solver', 'solver_multi', 'ai'];

function listDir(dir, ext) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter(function (f) { return f.slice(-ext.length) === ext; }).sort()
    .map(function (f) { return path.join(dir, f); });
}
function read(p) { return fs.readFileSync(p, 'utf8'); }
function rel(p) { return path.relative(ROOT, p).split(path.sep).join('/'); }
// </script> がJS内にあるとHTMLが壊れるので逃がす
function safeJs(s) { return s.replace(/<\/script/gi, '<\\/script'); }
// ブラウザで ReferenceError になりそうな node 専用参照を探す（typeof ガードの無いもの）
function nodeRefWarnings(p, src) {
  var w = [];
  src.split('\n').forEach(function (line, i) {
    var code = line.replace(/\/\/.*$/, '');
    if (/\b(module\.exports|exports\.|require\s*\()/.test(code) && !/typeof\s+(module|require|exports)\s*!==?\s*['"]undefined['"]/.test(code)) {
      w.push(rel(p) + ':' + (i + 1) + ' typeof ガード無しの node 参照: ' + line.trim().slice(0, 80));
    }
  });
  if (/<!--/.test(src)) w.push(rel(p) + ' に "<!--" があります（script 内では避けて）');
  return w;
}
function safeCss(s) { return s.replace(/<\/style/gi, '<\\/style'); }

function build(opts) {
  opts = opts || {};
  var tplPath = path.join(SRC, 'template.html');
  if (!fs.existsSync(tplPath)) throw new Error('src/template.html がありません');
  var tpl = read(tplPath);
  if (tpl.indexOf('<!--CSS-->') < 0) throw new Error('template.html に <!--CSS--> がありません');
  if (tpl.indexOf('<!--JS-->') < 0) throw new Error('template.html に <!--JS--> がありません');

  var cssFiles = listDir(path.join(SRC, 'ui'), '.css');
  var jsFiles = [];
  ENGINE_ORDER.forEach(function (n) {
    var p = path.join(SRC, 'engine', n + '.js');
    if (fs.existsSync(p)) jsFiles.push(p); else console.warn('[build] 警告: ' + rel(p) + ' がありません');
  });
  jsFiles = jsFiles.concat(listDir(path.join(SRC, 'session'), '.js'), listDir(path.join(SRC, 'net'), '.js'),
    listDir(path.join(SRC, 'ui'), '.js'));
  var mainJs = path.join(SRC, 'main.js');
  if (fs.existsSync(mainJs)) jsFiles.push(mainJs); else console.warn('[build] 警告: src/main.js がありません');

  var css = cssFiles.map(function (p) {
    return '<style>/* ==== ' + rel(p) + ' ==== */\n' + safeCss(read(p)) + '\n</style>';
  }).join('\n');
  // 1ファイル = 1 <script>（どれかが例外で落ちても他は動く）
  var warnings = [];
  var js = jsFiles.map(function (p) {
    var src = read(p);
    warnings = warnings.concat(nodeRefWarnings(p, src));
    return '<script>/* ==== ' + rel(p) + ' ==== */\n' + safeJs(src) + '\n</script>';
  }).join('\n');
  warnings.forEach(function (w) { console.warn('[build] 警告: ' + w); });

  // GRAVITY 版: PeerJS の代わりに GRAVITY の AgentSDK を読み込み、TG_FLAVOR を立てる
  if (opts.flavor === 'gravity') {
    tpl = tpl.replace(/<script[^>]*peerjs[^>]*><\/script>/i, function () {
      return '<script>window.TG_FLAVOR = \'gravity\';</script>\n<script src="https://cdn.gravity.place/fe/sdk/index-1.0.2.min.js"></script>';
    });
    if (tpl.indexOf("TG_FLAVOR") < 0) throw new Error('template.html の PeerJS の script タグが見つからないので GRAVITY 版にできません');
  }
  // 関数で置換（$& などの特殊パターンを無効化）
  var html = tpl.replace('<!--CSS-->', function () { return css; })
                .replace('<!--JS-->', function () { return js; });

  var out = opts.out || OUT;
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, html);
  console.log('[build] ' + rel(out) + ' (' + Buffer.byteLength(html) + ' bytes) CSS ' + cssFiles.length + ' / JS ' + jsFiles.length + ' files');
  jsFiles.forEach(function (p) { console.log('  - ' + rel(p)); });
  return { out: out, bytes: Buffer.byteLength(html), css: cssFiles.map(rel), js: jsFiles.map(rel), warnings: warnings };
}

module.exports = build;
if (require.main === module) {
  try {
    build();
    build({ flavor: 'gravity', out: path.join(ROOT, 'dist', 'rojikodo-gravity.html') });
  } catch (e) { console.error('[build] エラー: ' + e.message); process.exitCode = 1; }
}
