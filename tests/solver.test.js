'use strict';
// TG.Solver のテスト: node tests/solver.test.js
var A = require('./_assert.js');
var TG = require('./load.js')({ quiet: true });
try { require('../src/engine/solver_multi.js'); } catch (e) { /* 任意 */ }
var S = TG.Solver, T = TG.Tiles, C = TG.Cards, G = TG.Game;

function tile(s) { return { c: s[0], n: +s.slice(1) }; }
function hand(str) { return T.sort(str.split(',').map(tile)); }
function view2(myHand, log) {
  return { numPlayers: 2, players: [{ hand: myHand }, { hand: null }], log: log || [], field: [] };
}
function newGame(np, seed) {
  var ps = [];
  for (var i = 0; i < np; i++) ps.push({ name: 'P' + i });
  return G.create({ numPlayers: np, players: ps, seed: seed });
}
function trueTarget(st, obs) {
  return st.numPlayers === 2 ? st.players[1 - obs].hand : st.center;
}
function randomAsk(st, rng) {
  var id = st.field[Math.floor(rng() * st.field.length)];
  var card = C.byId(id);
  var a = { type: 'ask', by: st.turn, cardId: id };
  if (card.choice) a.param = card.choice[Math.floor(rng() * 2)];
  return G.apply(st, a);
}

console.log('TG.Solver');

A.test('2人戦: 自分が5を持たない → 見た目2288通り・重み合計3003、黄5を1枚含む手は重み2', function () {
  var c = S.candidates(view2(hand('R0,B1,R2,B3,R4')), 0, 1);
  A.eq(c.length, 2288);
  A.eq(S.totalWeight(c), 3003);
  var one = c.filter(function (x) { return x.hand.filter(function (t) { return t.c === 'Y'; }).length === 1; });
  A.eq(one.length, 715);
  A.ok(one.every(function (x) { return x.weight === 2; }));
  A.ok(c.filter(function (x) { return x.weight !== 2; }).every(function (x) { return x.weight === 1; }));
});

A.test('2人戦: 自分が5を1枚／2枚持つ → 3003通り・全て重み1', function () {
  ['R0,B1,Y5,B3,R4', 'R0,B1,Y5,Y5,R4'].forEach(function (h) {
    var c = S.candidates(view2(hand(h)), 0, 1);
    A.eq(c.length, 3003);
    A.eq(S.totalWeight(c), 3003);
    A.ok(c.every(function (x) { return x.weight === 1; }));
  });
});

A.test('候補の手は昇順・自分のタイルを含まない', function () {
  var my = hand('R0,B1,Y5,B3,R4');
  var c = S.candidates(view2(my), 0, 1);
  var mine = {}; my.forEach(function (t) { mine[T.key(t)] = 1; });
  c.forEach(function (x) {
    A.eq(T.handKey(x.hand), x.hand.map(T.key).join(','));
    x.hand.forEach(function (t) { if (t.c !== 'Y') A.ok(!mine[T.key(t)]); });
  });
});

A.test('3人戦: 中央 15C5 / 4人戦: 中央 16C4（質問なし）', function () {
  var st3 = newGame(3, 11), st4 = newGame(4, 11);
  var c3 = S.candidates(G.viewFor(st3, 0), 0, 'center');
  var c4 = S.candidates(G.viewFor(st4, 0), 0, 'center');
  var p3 = S.totalWeight(c3), p4 = S.totalWeight(c4);
  A.ok(c3.length === 2288 || c3.length === 3003, '3人 ' + c3.length);
  A.ok(c4.length === 1456 || c4.length === 1820, '4人 ' + c4.length);
  // 重みは約分されるので、物理組合せ数の比として 3003 / 1820 に比例
  A.ok(p3 > 0 && p4 > 0);
  A.eq(c4[0].hand.length, 4);
});

A.test('filter: 答えに合うものだけ残る / expectedInfo は 0..log2(n)', function () {
  var c = S.candidates(view2(hand('R0,B1,R2,B3,R4')), 0, 1);
  var f = S.filter(c, 6, null, 20);
  A.ok(f.length > 0 && f.length < c.length);
  A.ok(f.every(function (x) { return C.byId(6).answer(x.hand) === 20; }));
  var b = S.expectedInfo(c, 6, null);
  A.ok(b > 3 && b < Math.log2(3003), 'bits ' + b);
  A.eq(S.expectedInfo(f, 6, null), 0);
});

A.test('2人戦: 外した宣言の手は候補から消える', function () {
  var st = newGame(2, 5);
  var obs = st.turn, tgt = trueTarget(st, obs);
  var c0 = S.candidates(G.viewFor(st, obs), obs);
  var wrong = c0.filter(function (x) { return T.handKey(x.hand) !== T.handKey(tgt); })[0].hand;
  var st2 = G.apply(st, { type: 'declare', by: obs, guess: wrong });
  var c1 = S.candidates(G.viewFor(st2, obs), obs);
  A.eq(c1.length, c0.length - 1);
  A.ok(!c1.some(function (x) { return T.handKey(x.hand) === T.handKey(wrong); }));
});

A.test('posMatrix: 各位置の重み合計 = 総重み', function () {
  var c = S.candidates(view2(hand('R0,B1,R2,B3,R4')), 0, 1);
  var m = S.posMatrix(c);
  A.eq(m.length, 5);
  m.forEach(function (row) {
    var s = 0; for (var k in row) s += row[k];
    A.eq(s, 3003);
  });
  A.ok(!m[0].R0 && !m[0].B1);   // 自分が持っているタイルは出ない
  A.ok(!m[0].B9 && !m[4].R0);   // 端の推論（最小が9、最大が0 はありえない）
});

A.test('bestQuestions: 場の全カード×param を降順で返す', function () {
  var c = S.candidates(view2(hand('R0,B1,R2,B3,R4')), 0, 1);
  var q = S.bestQuestions(c, [6, 10, 9, 21], 2);
  A.eq(q.length, 5);   // 10 は param 1/2
  for (var i = 1; i < q.length; i++) A.ok(q[i - 1].bits >= q[i].bits);
  A.eq(q[0].cardId, 6);
  A.ok(q.some(function (x) { return x.cardId === 10 && x.param === 1; }));
  A.ok(q.some(function (x) { return x.cardId === 10 && x.param === 2; }));
  // 3人・4人戦でも動く
  [3, 4].forEach(function (np) {
    var st = newGame(np, 3);
    var cc = S.candidates(G.viewFor(st, 0), 0, 'center');
    var qq = S.bestQuestions(cc, st.field, np);
    A.ok(qq.length >= st.field.length && qq[0].bits > 0);
  });
});

A.test('ランダム500回: 質問の答えで絞っても真の手が必ず残る（2〜4人）', function () {
  var rng = T.makeRng(12345), bad = 0;
  for (var g = 0; g < 500; g++) {
    var np = 2 + (g % 3);
    var st = newGame(np, 1000 + g);
    var steps = Math.floor(rng() * 7);
    for (var s = 0; s < steps && st.phase === 'play' && st.field.length; s++) st = randomAsk(st, rng);
    var obs = Math.floor(rng() * np);
    var c = S.candidates(G.viewFor(st, obs), obs);
    var key = T.handKey(trueTarget(st, obs));
    var hit = c.filter(function (x) { return T.handKey(x.hand) === key; })[0];
    if (!hit || !(hit.weight > 0)) { bad++; if (bad < 4) console.log('    miss g=' + g + ' np=' + np); }
    // filter でも真の手が残る（2人戦: 相手の手に対する答え）
    if (np === 2 && st.field.length) {
      var id = st.field[0], card = C.byId(id), p = card.choice ? card.choice[0] : null;
      var f = S.filter(c, id, p, card.answer(trueTarget(st, obs), p));
      A.ok(f.some(function (x) { return T.handKey(x.hand) === key; }), 'filter g=' + g);
    }
  }
  A.eq(bad, 0);
});

A.test('3人戦: 他人の答えで中央の候補が絞られる', function () {
  var st = newGame(3, 77), rng = T.makeRng(9);
  var before = S.candidates(G.viewFor(st, 0), 0).length;
  for (var i = 0; i < 4; i++) st = randomAsk(st, rng);
  var after = S.candidates(G.viewFor(st, 0), 0).length;
  A.ok(after < before, before + ' -> ' + after);
});

if (TG.SolverMulti && typeof TG.SolverMulti.candidates === 'function') {
  A.test('3〜4人戦: TG.SolverMulti と重みの比が一致', function () {
    var rng = T.makeRng(4);
    [3, 4].forEach(function (np) {
      for (var g = 0; g < 3; g++) {
        var st = newGame(np, 500 + g);
        for (var i = 0; i < 3; i++) st = randomAsk(st, rng);
        var v = G.viewFor(st, 0);
        var a = S.candidates(v, 0), b = TG.SolverMulti.candidates(v, 0);
        A.eq(a.length, b.length, 'np=' + np);
        var ta = S.totalWeight(a), tb = 0, mb = {};
        b.forEach(function (x) { tb += x.weight; mb[T.handKey(x.hand)] = x.weight; });
        a.forEach(function (x) { A.ok(Math.abs(x.weight / ta - mb[T.handKey(x.hand)] / tb) < 1e-9); });
      }
    });
  });
}

A.test('速度: 2人戦 3003候補の列挙・絞り込み・bestQuestions', function () {
  var st = newGame(2, 42), rng = T.makeRng(1);
  for (var i = 0; i < 4; i++) st = randomAsk(st, rng);
  var v = G.viewFor(st, 0), N = 20, t0, c;
  S.candidates(v, 0);   // ウォームアップ
  t0 = process.hrtime.bigint();
  for (i = 0; i < N; i++) c = S.candidates(view2(hand('R0,B1,R2,B3,R4')), 0, 1);
  var tCand = Number(process.hrtime.bigint() - t0) / 1e6 / N;
  t0 = process.hrtime.bigint();
  for (i = 0; i < N; i++) S.candidates(v, 0);
  var tLog = Number(process.hrtime.bigint() - t0) / 1e6 / N;
  t0 = process.hrtime.bigint();
  for (i = 0; i < N; i++) S.bestQuestions(c, [1, 2, 6, 10, 13, 16], 2);
  var tBq = Number(process.hrtime.bigint() - t0) / 1e6 / N;
  var t3 = timeIt(3), t4 = timeIt(4);
  console.log('       candidates(初期) ' + tCand.toFixed(2) + 'ms / 4問後 ' + tLog.toFixed(2) + 'ms / bestQuestions(6枚) ' +
    tBq.toFixed(2) + 'ms / 3人中央 ' + t3.toFixed(1) + 'ms / 4人中央 ' + t4.toFixed(1) + 'ms');
  A.ok(tCand < 20, 'candidates ' + tCand);
  A.ok(tBq < 100, 'bestQuestions ' + tBq);
  A.ok(t3 < 100 && t4 < 150, 'multi ' + t3 + ' ' + t4);
});

function timeIt(np) {
  var v = G.viewFor(newGame(np, 8), 0);
  S.candidates(v, 0);
  var t0 = process.hrtime.bigint();
  for (var i = 0; i < 5; i++) S.candidates(v, 0);
  return Number(process.hrtime.bigint() - t0) / 1e6 / 5;
}

A.summary();
