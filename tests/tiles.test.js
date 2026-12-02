require('../src/engine/tiles.js');
var A = require('./_assert.js');
var test = A.test, ok = A.ok, equal = A.deepEq, throws = A.throws;
var T = globalThis.TG.Tiles;

console.log('tiles.test.js');

test('ALL は20枚、構成が正しい', function () {
  equal(T.ALL.length, 20);
  var r = T.ALL.filter(function (t) { return t.c === 'R'; }).map(function (t) { return t.n; });
  var b = T.ALL.filter(function (t) { return t.c === 'B'; }).map(function (t) { return t.n; });
  var y = T.ALL.filter(function (t) { return t.c === 'Y'; }).map(function (t) { return t.n; });
  equal(r, [0, 1, 2, 3, 4, 6, 7, 8, 9]);
  equal(b, [0, 1, 2, 3, 4, 6, 7, 8, 9]);
  equal(y, [5, 5]);
});

test('compare: 数字昇順、同数は赤が左', function () {
  ok(T.compare({ n: 1, c: 'B' }, { n: 2, c: 'R' }) < 0);
  ok(T.compare({ n: 3, c: 'R' }, { n: 3, c: 'B' }) < 0);
  ok(T.compare({ n: 3, c: 'B' }, { n: 3, c: 'R' }) > 0);
  equal(T.compare({ n: 5, c: 'Y' }, { n: 5, c: 'Y' }), 0);
});

test('sort は元配列を変えずに昇順を返す', function () {
  var h = [{ n: 7, c: 'B' }, { n: 5, c: 'Y' }, { n: 0, c: 'B' }, { n: 7, c: 'R' }, { n: 0, c: 'R' }];
  var s = T.sort(h);
  equal(s.map(T.key), ['R0', 'B0', 'Y5', 'R7', 'B7']);
  equal(h[0], { n: 7, c: 'B' });
});

test('key / handKey / label', function () {
  equal(T.key({ n: 3, c: 'R' }), 'R3');
  equal(T.key({ n: 0, c: 'B' }), 'B0');
  equal(T.key({ n: 5, c: 'Y' }), 'Y5');
  var h = [{ n: 0, c: 'R' }, { n: 1, c: 'B' }, { n: 5, c: 'Y' }, { n: 7, c: 'R' }, { n: 9, c: 'B' }];
  equal(T.handKey(h), 'R0,B1,Y5,R7,B9');
  equal(T.handKey(h.slice().reverse()), 'R0,B1,Y5,R7,B9');
  equal(T.label({ n: 3, c: 'R' }), '赤3');
  equal(T.label({ n: 8, c: 'B' }), '青8');
  equal(T.label({ n: 5, c: 'Y' }), '黄5');
});

test('makeRng: 同じseedで同じ列、[0,1)、別seedで別列', function () {
  var a = T.makeRng(42), b = T.makeRng(42), c = T.makeRng(43);
  var sa = [], sb = [], sc = [];
  for (var i = 0; i < 100; i++) { sa.push(a()); sb.push(b()); sc.push(c()); }
  equal(sa, sb);
  ok(JSON.stringify(sa) !== JSON.stringify(sc));
  ok(sa.every(function (x) { return x >= 0 && x < 1; }));
});

test('makeRng: mulberry32 の既知値 (seed=0)', function () {
  // 参照実装 mulberry32(0) の最初の値
  var r = T.makeRng(0);
  equal(Math.floor(r() * 4294967296), 1144304738);
});

test('shuffle: 元配列不変・要素は同じ・再現性', function () {
  var arr = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  var s1 = T.shuffle(arr, T.makeRng(7));
  var s2 = T.shuffle(arr, T.makeRng(7));
  equal(arr, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  equal(s1, s2);
  equal(s1.slice().sort(function (x, y) { return x - y; }), arr);
});

function checkDeal(np, size, hasCenter) {
  for (var seed = 1; seed <= 50; seed++) {
    var d = T.deal(np, T.makeRng(seed));
    equal(d.hands.length, np);
    var used = [];
    d.hands.forEach(function (h) {
      equal(h.length, size);
      equal(h.map(T.key), T.sort(h).map(T.key), 'hand sorted');
      used = used.concat(h);
    });
    if (hasCenter) {
      equal(d.center.length, size);
      equal(d.center.map(T.key), T.sort(d.center).map(T.key), 'center sorted');
      used = used.concat(d.center);
    } else {
      equal(d.center, null);
    }
    // 使ったタイルが ALL の部分多重集合であること
    var pool = {};
    T.ALL.forEach(function (t) { var k = T.key(t); pool[k] = (pool[k] || 0) + 1; });
    used.forEach(function (t) { var k = T.key(t); pool[k] = (pool[k] || 0) - 1; ok(pool[k] >= 0, 'tile over-used ' + k); });
    if (np === 3) ok(Object.keys(pool).every(function (k) { return pool[k] === 0; }), '3人戦は20枚全部使う');
  }
}

test('deal 2人: 5枚×2、中央null', function () { checkDeal(2, 5, false); });
test('deal 3人: 5枚×3、中央5', function () { checkDeal(3, 5, true); });
test('deal 4人: 4枚×4、中央4', function () { checkDeal(4, 4, true); });

test('deal: 同じseedなら同じ配牌、ALL を変更しない', function () {
  var before = JSON.stringify(T.ALL);
  var d1 = T.deal(4, T.makeRng(123)), d2 = T.deal(4, T.makeRng(123));
  equal(d1, d2);
  equal(JSON.stringify(T.ALL), before);
  d1.hands[0][0].n = 99;
  equal(JSON.stringify(T.ALL), before, 'タイルは複製されている');
});

test('deal: 不正な人数は throw', function () {
  throws(function () { T.deal(1, T.makeRng(1)); });
  throws(function () { T.deal(5, T.makeRng(1)); });
});

A.summary();
