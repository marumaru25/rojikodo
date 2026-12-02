// ファジング: ランダム手牌で TG.Cards.answer とオラクル(tests/oracle.js)の JSON.stringify を比較する。
// 2人戦: 5枚×20000件（21枚）、4人戦: 4枚×20000件（#3,#8 除外の19枚）。
// 不一致があれば カード・選択肢ごとに件数と最小例（数字の合計が最小の手牌）を出力し、exit code 1。
// 実行: node tests/fuzz_cards.test.js [seed]
'use strict';
var path = require('path');
var fs = require('fs');
var oracle = require('./oracle.js');

var root = path.join(__dirname, '..');
var g = globalThis;
g.TG = g.TG || {};
['src/engine/tiles.js', 'src/engine/cards.js'].forEach(function (f) {
  var p = path.join(root, f);
  if (fs.existsSync(p)) require(p);
});
var TG = g.TG;
if (!TG.Cards) { console.error('TG.Cards が見つからない'); process.exit(2); }

// cards.js の呼び出し方の違いを吸収（TG.Cards.answer(id,hand,param) が基本。無ければ byId(id).answer(hand,param)）
function impl(cardId, hand, param) {
  if (typeof TG.Cards.answer === 'function') return TG.Cards.answer(cardId, hand, param);
  return TG.Cards.byId(cardId).answer(hand, param);
}

// 独自のタイル集合・ソート・乱数（tiles.js に依存しない）
var ALL = [];
[0, 1, 2, 3, 4, 6, 7, 8, 9].forEach(function (n) { ALL.push({ n: n, c: 'R' }); ALL.push({ n: n, c: 'B' }); });
ALL.push({ n: 5, c: 'Y' }); ALL.push({ n: 5, c: 'Y' });
var colorRank = { R: 0, Y: 1, B: 2 };
function sortHand(h) { return h.slice().sort(function (a, b) { return a.n - b.n || colorRank[a.c] - colorRank[b.c]; }); }
function rng(seed) { var a = seed >>> 0; return function () { a = (a + 0x6D2B79F5) >>> 0; var t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function randomHand(size, r) {
  var pool = ALL.slice();
  for (var i = pool.length - 1; i > 0; i--) { var j = Math.floor(r() * (i + 1)); var t = pool[i]; pool[i] = pool[j]; pool[j] = t; }
  return sortHand(pool.slice(0, size)).map(function (t) { return { n: t.n, c: t.c }; });
}
function handStr(h) { return h.map(function (t) { return t.c + t.n; }).join(','); }
function clone(h) { return h.map(function (t) { return { n: t.n, c: t.c }; }); }

var seed = Number(process.argv[2] || 20261202);
var r = rng(seed);
var ITER = 20000;
var mismatches = {}; // key -> {count, example}
var checks = 0;

[{ size: 5, label: '2人戦(5枚)', exclude: [] }, { size: 4, label: '4人戦(4枚)', exclude: [3, 8] }].forEach(function (cfg) {
  for (var it = 0; it < ITER; it++) {
    var hand = randomHand(cfg.size, r);
    for (var id = 1; id <= 21; id++) {
      if (cfg.exclude.indexOf(id) >= 0) continue;
      oracle.paramsFor(id).forEach(function (param) {
        var expected = JSON.stringify(oracle.answer(id, clone(hand), param));
        var actual;
        try { actual = JSON.stringify(impl(id, clone(hand), param)); } catch (e) { actual = 'THROW: ' + e.message; }
        checks++;
        if (expected !== actual) {
          var key = cfg.label + ' #' + id + (param !== undefined ? ' param=' + param : '');
          var sum = hand.reduce(function (s, t) { return s + t.n; }, 0);
          var m = mismatches[key];
          if (!m) m = mismatches[key] = { count: 0, best: null, bestSum: Infinity };
          m.count++;
          if (sum < m.bestSum) { m.bestSum = sum; m.best = { hand: handStr(hand), expected: expected, actual: actual }; }
        }
      });
    }
  }
});

var keys = Object.keys(mismatches);
console.log('seed=' + seed + ' checks=' + checks + ' mismatchKinds=' + keys.length);
keys.forEach(function (k) {
  var m = mismatches[k];
  console.log('MISMATCH ' + k + ' (' + m.count + '件) 最小例 hand=[' + m.best.hand + '] oracle=' + m.best.expected + ' cards.js=' + m.best.actual);
});
if (keys.length) process.exit(1);
console.log('OK: 全件一致');
