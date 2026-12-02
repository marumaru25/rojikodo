'use strict';
// tests/*.test.js を1つずつ子プロセスで実行して結果一覧を表示
var fs = require('fs');
var path = require('path');
var cp = require('child_process');

var dir = __dirname;
var files = fs.readdirSync(dir).filter(function (f) { return /\.test\.js$/.test(f); }).sort();
if (!files.length) { console.log('テストファイルがありません (tests/*.test.js)'); process.exit(0); }

var rows = [];
files.forEach(function (f) {
  console.log('\n=== ' + f + ' ===');
  var t0 = Date.now();
  var r = cp.spawnSync(process.execPath, [path.join(dir, f)], { cwd: path.join(dir, '..'), encoding: 'utf8', timeout: 120000 });
  if (r.stdout) process.stdout.write(r.stdout);
  if (r.stderr) process.stderr.write(r.stderr);
  var m = /(\d+)\/(\d+) passed/.exec(r.stdout || '');
  var status = (r.status === 0 && !r.error) ? 'PASS' : (r.error && r.error.code === 'ETIMEDOUT' ? 'TIMEOUT' : 'FAIL');
  rows.push({ file: f, status: status, counts: m ? m[1] + '/' + m[2] : '-', ms: Date.now() - t0 });
});

console.log('\n==== 結果一覧 ====');
var w = Math.max.apply(null, rows.map(function (r) { return r.file.length; }));
rows.forEach(function (r) {
  console.log((r.status === 'PASS' ? 'PASS   ' : r.status === 'TIMEOUT' ? 'TIMEOUT' : 'FAIL   ') + ' ' + r.file + ' '.repeat(w - r.file.length) + '  ' + r.counts + '  (' + r.ms + 'ms)');
});
var failed = rows.filter(function (r) { return r.status !== 'PASS'; }).length;
console.log('\n' + (rows.length - failed) + '/' + rows.length + ' files passed');
if (failed) process.exitCode = 1;
