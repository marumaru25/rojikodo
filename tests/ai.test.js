// node tests/ai.test.js
'use strict';
var path = require('path');
var assert = require('assert');
var root = path.join(__dirname, '..', 'src', 'engine');
['tiles.js', 'cards.js', 'game.js', 'solver.js', 'solver_multi.js', 'ai.js'].forEach(function (f) { require(path.join(root, f)); });
var TG = globalThis.TG;

var passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('ok   ' + name); }
  catch (e) { failed++; console.log('FAIL ' + name + '\n     ' + (e && e.stack || e)); }
}

var LEVELS = ['easy', 'normal', 'hard'];

function makeGame(numPlayers, seed, level) {
  var players = [];
  for (var i = 0; i < numPlayers; i++) players.push({ name: 'CPU' + i, isCPU: true, cpuLevel: level });
  return TG.Game.create({ numPlayers: numPlayers, players: players, seed: seed });
}

function checkActionShape(view, idx, a) {
  assert.ok(a, 'action is null on own turn');
  assert.strictEqual(a.by, idx);
  if (a.type === 'ask') {
    assert.ok(view.field.indexOf(a.cardId) >= 0, 'card not on field: ' + a.cardId);
    var def = TG.Cards.byId(a.cardId);
    if (def.choice) assert.ok(def.choice.indexOf(a.param) >= 0, 'choice card without valid param: ' + a.cardId);
    assert.ok(view.phase !== 'lastChance', 'asked during lastChance');
  } else {
    assert.strictEqual(a.type, 'declare');
    var size = view.numPlayers === 4 ? 4 : 5;
    assert.strictEqual(a.guess.length, size);
    for (var i = 1; i < size; i++) assert.ok(TG.Tiles.compare(a.guess[i - 1], a.guess[i]) <= 0, 'guess not sorted');
  }
}

// 全員CPUで最後まで対局。全手が apply で合法であること
function playOut(numPlayers, seed, levels) {
  var s = makeGame(numPlayers, seed, levels[0]);
  var steps = 0;
  while (s.phase !== 'over') {
    assert.ok(++steps < 200, 'game did not end');
    var idx = s.turn;
    var view = TG.Game.viewFor(s, idx);
    // 手番でない人は null
    for (var j = 0; j < numPlayers; j++) {
      if (j !== idx) assert.strictEqual(TG.AI.decide(TG.Game.viewFor(s, j), j, levels[j % levels.length]), null);
    }
    var t0 = Date.now();
    var a = TG.AI.decide(view, idx, levels[idx % levels.length]);
    var dt = Date.now() - t0;
    assert.ok(dt < 2000, 'too slow: ' + dt + 'ms');
    checkActionShape(view, idx, a);
    if (view.phase === 'lastChance') assert.strictEqual(a.type, 'declare');
    if (view.field.length === 0) assert.strictEqual(a.type, 'declare');
    s = TG.Game.apply(s, a); // 不正なら throw
  }
  return { state: s, steps: steps };
}

LEVELS.forEach(function (lv) {
  [2, 3, 4].forEach(function (np) {
    test('legal moves only: ' + lv + ' ' + np + 'p', function () {
      for (var seed = 1; seed <= 4; seed++) playOut(np, seed * 101 + np, [lv]);
    });
  });
});

test('mixed levels 2p/3p/4p', function () {
  playOut(2, 7, ['easy', 'hard']);
  playOut(3, 8, ['hard', 'normal', 'easy']);
  playOut(4, 9, ['easy', 'normal', 'hard', 'hard']);
});

test('deterministic: same view -> same action', function () {
  LEVELS.forEach(function (lv) {
    var s = makeGame(2, 42, lv);
    for (var k = 0; k < 4 && s.phase !== 'over'; k++) {
      var v = TG.Game.viewFor(s, s.turn);
      var a1 = TG.AI.decide(v, s.turn, lv);
      var a2 = TG.AI.decide(JSON.parse(JSON.stringify(v)), s.turn, lv);
      assert.deepStrictEqual(a1, a2);
      s = TG.Game.apply(s, a1);
    }
  });
});

test('not my turn / over -> null', function () {
  var s = makeGame(3, 5, 'hard');
  var other = (s.turn + 1) % 3;
  assert.strictEqual(TG.AI.decide(TG.Game.viewFor(s, other), other, 'hard'), null);
  var over = JSON.parse(JSON.stringify(TG.Game.viewFor(s, s.turn)));
  over.phase = 'over';
  assert.strictEqual(TG.AI.decide(over, s.turn, 'hard'), null);
});

// 2人戦: 先攻が正解 → 後攻 lastChance で必ず宣言
test('2p lastChance -> declare (all levels)', function () {
  LEVELS.forEach(function (lv) {
    var s = makeGame(2, 77, lv);
    var first = s.turn;
    var opp = 1 - first;
    s = TG.Game.apply(s, { type: 'declare', by: first, guess: s.players[opp].hand });
    assert.strictEqual(s.phase, 'lastChance');
    var v = TG.Game.viewFor(s, s.turn);
    var a = TG.AI.decide(v, s.turn, lv);
    assert.strictEqual(a.type, 'declare');
    checkActionShape(v, s.turn, a);
    TG.Game.apply(s, a);
  });
});

test('empty field -> declare only', function () {
  LEVELS.forEach(function (lv) {
    [2, 3].forEach(function (np) {
      var s = makeGame(np, 99, lv);
      var v = JSON.parse(JSON.stringify(TG.Game.viewFor(s, s.turn)));
      v.field = [];
      var a = TG.AI.decide(v, s.turn, lv);
      assert.strictEqual(a.type, 'declare');
    });
  });
});

test('3-4p: easy/normal never declare at start; first move is ask', function () {
  [3, 4].forEach(function (np) {
    LEVELS.forEach(function (lv) {
      var s = makeGame(np, 123, lv);
      var a = TG.AI.decide(TG.Game.viewFor(s, s.turn), s.turn, lv);
      assert.strictEqual(a.type, 'ask');
    });
  });
});

test('3-4p declares are correct with high probability (hard)', function () {
  var correct = 0, total = 0;
  for (var seed = 1; seed <= 6; seed++) {
    var r = playOut(3, 500 + seed, ['hard']);
    r.state.log.forEach(function (e) { if (e.type === 'declare') { total++; if (e.correct) correct++; } });
  }
  assert.ok(total === 0 || correct / total >= 0.6, 'hard 3p declare accuracy ' + correct + '/' + total);
});

test('hard 2p usually wins vs easy', function () {
  var hardWins = 0, easyWins = 0, games = 0;
  for (var seed = 1; seed <= 30; seed++) {
    var r = playOut(2, 900 + seed, seed % 2 ? ['hard', 'easy'] : ['easy', 'hard']);
    var hardIdx = seed % 2 ? 0 : 1;
    games++;
    var ws = (r.state.result && r.state.result.winners) || [];
    if (ws.length === 1) { if (ws[0] === hardIdx) hardWins++; else easyWins++; }
  }
  console.log('     hard vs easy: ' + hardWins + '-' + easyWins + ' (' + games + ' games)');
  // 共有カード・引き分けがあるので勝率は揺れる。大きく勝ち越し＆4割以上で判定（easy は2人戦で hard に1割ほど勝つ設計）
  assert.ok(hardWins > 2 * easyWins && hardWins >= games * 0.4, 'hard ' + hardWins + ' vs easy ' + easyWins);
});

// ---- 3〜4人戦: 他人の答えを使った候補・中央の情報量・宣言 ----
function advance(np, seed, steps) {
  var s = makeGame(np, seed, 'normal');
  for (var k = 0; k < steps && s.phase !== 'over'; k++) {
    var v = TG.Game.viewFor(s, s.turn);
    var a = TG.AI.decide(v, s.turn, 'normal');
    if (a.type !== 'ask') break;
    s = TG.Game.apply(s, a);
  }
  return s;
}

test('3-4p candidates use others answers (= SolverMulti, exact)', function () {
  [3, 4].forEach(function (np) {
    for (var seed = 1; seed <= 3; seed++) {
      var s = advance(np, 300 + seed, 3);
      var v = TG.Game.viewFor(s, s.turn);
      var a = TG.AI._internal.getCandidates(v, s.turn);
      var b = TG.SolverMulti.candidates(v, s.turn);
      assert.strictEqual(a.length, b.length, 'candidate count ' + np + 'p');
      assert.ok(a.length < (np === 4 ? 1820 : 2288), 'others answers narrowed the center');
      var ta = 0, tb = 0, m = {};
      a.forEach(function (c) { ta += c.weight; m[TG.Tiles.handKey(c.hand)] = c.weight; });
      b.forEach(function (c) { tb += c.weight; });
      b.forEach(function (c) { assert.ok(Math.abs(m[c.key] / ta - c.weight / tb) < 1e-9, 'weight ' + c.key); });
      assert.ok(a.some(function (c) { return TG.Tiles.handKey(c.hand) === TG.Tiles.handKey(s.center); }), 'true center kept');
    }
  });
});

test('3-4p question ranking = information about the center (SolverMulti.evaluate)', function () {
  [3, 4].forEach(function (np) {
    var s = advance(np, 41, 2);
    var v = TG.Game.viewFor(s, s.turn);
    var cands = TG.AI._internal.getCandidates(v, s.turn);
    var r = TG.AI._internal.rankedQuestionsMulti(v, s.turn, cands, true, TG.Tiles.makeRng(1));
    assert.ok(r.length > 0 && r[0].bits > 0);
    for (var i = 1; i < r.length; i++) assert.ok(r[i - 1].bits >= r[i].bits);
    r.forEach(function (q) { assert.ok(v.field.indexOf(q.cardId) >= 0); });
  });
});

test('3-4p easy remembers only own asks + latest round', function () {
  var s = advance(4, 52, 7);
  var v = TG.Game.viewFor(s, s.turn);
  var me = s.turn;
  var f = TG.AI._internal.forgetfulView(v, me);
  var all = v.log.filter(function (e) { return e.type === 'ask'; });
  var kept = f.log.filter(function (e) { return e.type === 'ask'; });
  var expect = all.filter(function (e, i) { return e.by === me || i >= all.length - 3; });
  assert.strictEqual(kept.length, expect.length);
  assert.strictEqual(v.log.length, (TG.Game.viewFor(s, me)).log.length, 'original view untouched');
});

test('3-4p each CPU declares at most once', function () {
  [3, 4].forEach(function (np) {
    for (var seed = 1; seed <= 3; seed++) {
      var r = playOut(np, 610 + seed, ['hard', 'normal', 'easy', 'hard']);
      var by = {};
      r.state.log.forEach(function (e) { if (e.type === 'declare') { assert.ok(!by[e.by], 'declared twice'); by[e.by] = 1; } });
    }
  });
});

test('3-4p hard: threat estimate in [0,1]', function () {
  var s = advance(3, 77, 5);
  var v = TG.Game.viewFor(s, s.turn);
  var t = TG.AI._internal.threatMulti(v, s.turn, TG.Tiles.makeRng(3));
  assert.ok(t >= 0 && t <= 1, 't=' + t);
});

test('3p hard beats easy (small sample)', function () {
  var w = { easy: 0, hard: 0 };
  for (var g = 0; g < 12; g++) {
    var lv = g % 2 ? ['easy', 'hard', 'easy'] : ['hard', 'easy', 'easy'];
    var r = playOut(3, 1300 + g, lv);
    var ws = r.state.result.winners || [];
    if (ws.length) w[lv[ws[0]]]++;
  }
  console.log('     3p hard(1 seat) vs easy(2 seats): ' + w.hard + '-' + w.easy);
  assert.ok(w.hard > w.easy, JSON.stringify(w));
});

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
