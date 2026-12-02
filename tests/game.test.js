// node tests/game.test.js
var path = require('path');
var assert = require('assert');
var root = path.join(__dirname, '..', 'src', 'engine');
require(path.join(root, 'tiles.js'));
require(path.join(root, 'cards.js'));
require(path.join(root, 'game.js'));
var TG = globalThis.TG;
var Game = TG.Game;

var passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ok  ' + name); }
  catch (e) { failed++; console.log('  NG  ' + name + '\n      ' + (e && e.stack || e)); }
}
function J(o) { return JSON.parse(JSON.stringify(o)); }
function players(n) {
  var a = [];
  for (var i = 0; i < n; i++) a.push({ name: 'P' + i, isCPU: i > 0, cpuLevel: i > 0 ? 'normal' : null });
  return a;
}
function wrongGuess(target) {
  var g = J(target);
  // 先頭タイルを別の有効タイルに
  g[0] = g[0].n === 0 && g[0].c === 'R' ? { n: 0, c: 'B' } : { n: 0, c: 'R' };
  if (TG.Tiles.handKey(g) === TG.Tiles.handKey(target)) g[0] = { n: 9, c: 'R' };
  return g;
}
function firstAsk(s) {
  return Game.legalActions(s, s.turn).filter(function (a) { return a.type === 'ask'; })[0];
}
function throwsJa(fn) {
  assert.throws(fn, function (e) { return e instanceof Error && /[ぁ-んァ-ン一-龥]/.test(e.message); });
}

console.log('TG.Game');

test('create 2人: 手牌5枚・中央なし・場6・山札15', function () {
  var s = Game.create({ numPlayers: 2, players: players(2), seed: 1 });
  assert.strictEqual(s.players[0].hand.length, 5);
  assert.strictEqual(s.players[1].hand.length, 5);
  assert.strictEqual(s.center, null);
  assert.strictEqual(s.field.length, 6);
  assert.strictEqual(s.deck.length, 15);
  assert.strictEqual(s.phase, 'play');
  assert.strictEqual(s.turn, s.firstPlayer);
  assert.strictEqual(s.result, null);
  assert.deepStrictEqual(J(s), s, 'JSONで複製可能');
});

test('create 同じseedで同じ状態', function () {
  var a = Game.create({ numPlayers: 3, players: players(3), seed: 42 });
  var b = Game.create({ numPlayers: 3, players: players(3), seed: 42 });
  assert.deepStrictEqual(a, b);
});

test('create 3人: 中央5枚、4人: 4枚・#3#8除外', function () {
  var s3 = Game.create({ numPlayers: 3, players: players(3), seed: 3 });
  assert.strictEqual(s3.center.length, 5);
  assert.strictEqual(s3.field.length + s3.deck.length, 21);
  var s4 = Game.create({ numPlayers: 4, players: players(4), seed: 4 });
  assert.strictEqual(s4.center.length, 4);
  s4.players.forEach(function (p) { assert.strictEqual(p.hand.length, 4); });
  var all = s4.field.concat(s4.deck);
  assert.strictEqual(all.length, 19);
  assert.ok(all.indexOf(3) < 0 && all.indexOf(8) < 0);
});

test('create 人数不正は throw', function () {
  throwsJa(function () { Game.create({ numPlayers: 5, seed: 1 }); });
});

test('apply は元の state を変更しない', function () {
  var s = Game.create({ numPlayers: 2, players: players(2), seed: 5 });
  var before = J(s);
  var s2 = Game.apply(s, firstAsk(s));
  assert.deepStrictEqual(s, before);
  assert.notStrictEqual(s2, s);
});

test('ask 2人通常カード: 相手だけ答える・捨て札・補充・手番交代', function () {
  var s = Game.create({ numPlayers: 2, players: players(2), seed: 6 });
  var t = s.turn;
  var normal = s.field.filter(function (id) { return !TG.Cards.isShared(TG.Cards.byId(id), 2); })[0];
  if (normal == null) return;
  var card = TG.Cards.byId(normal);
  var act = { type: 'ask', by: t, cardId: normal, param: card.choice ? card.choice[0] : null };
  var s2 = Game.apply(s, act);
  var e = s2.log[0];
  assert.strictEqual(e.type, 'ask');
  assert.strictEqual(e.by, t);
  assert.strictEqual(e.cardId, normal);
  assert.deepStrictEqual(Object.keys(e.answers), [String(1 - t)]);
  assert.deepStrictEqual(e.answers[1 - t], card.answer(s.players[1 - t].hand, act.param));
  assert.deepStrictEqual(s2.discard, [normal]);
  assert.strictEqual(s2.field.length, 6);
  assert.strictEqual(s2.deck.length, 14);
  assert.ok(s2.field.indexOf(normal) < 0);
  assert.strictEqual(s2.turn, 1 - t);
});

test('ask 共有カードは質問者も答える', function () {
  var s = Game.create({ numPlayers: 2, players: players(2), seed: 7 });
  s.field[0] = 6; // 数字タイルすべての合計（★）
  s.deck = s.deck.filter(function (x) { return x !== 6; });
  var s2 = Game.apply(s, { type: 'ask', by: s.turn, cardId: 6 });
  assert.deepStrictEqual(Object.keys(s2.log[0].answers).sort(), ['0', '1']);
});

test('ask 4人戦は全カード共有・3人戦は通常カードで質問者以外', function () {
  var s4 = Game.create({ numPlayers: 4, players: players(4), seed: 8 });
  s4.field[0] = 1; s4.deck = s4.deck.filter(function (x) { return x !== 1; });
  var r4 = Game.apply(s4, { type: 'ask', by: s4.turn, cardId: 1 });
  assert.strictEqual(Object.keys(r4.log[0].answers).length, 4);
  var s3 = Game.create({ numPlayers: 3, players: players(3), seed: 8 });
  s3.field[0] = 1; s3.deck = s3.deck.filter(function (x) { return x !== 1; });
  var r3 = Game.apply(s3, { type: 'ask', by: s3.turn, cardId: 1 });
  var keys = Object.keys(r3.log[0].answers);
  assert.strictEqual(keys.length, 2);
  assert.ok(keys.indexOf(String(s3.turn)) < 0);
});

test('ask 選択式カードは param 必須・選択肢外は throw', function () {
  var s = Game.create({ numPlayers: 2, players: players(2), seed: 9 });
  s.field[0] = 10; s.deck = s.deck.filter(function (x) { return x !== 10; });
  throwsJa(function () { Game.apply(s, { type: 'ask', by: s.turn, cardId: 10 }); });
  throwsJa(function () { Game.apply(s, { type: 'ask', by: s.turn, cardId: 10, param: 3 }); });
  var ok = Game.apply(s, { type: 'ask', by: s.turn, cardId: 10, param: 2 });
  assert.strictEqual(ok.log[0].param, 2);
  var la = Game.legalActions(s, s.turn).filter(function (a) { return a.cardId === 10; });
  assert.deepStrictEqual(la.map(function (a) { return a.param; }), [1, 2]);
});

test('不正アクションは throw（手番外・場にないカード・枚数違い・不正タイル・終了後）', function () {
  var s = Game.create({ numPlayers: 2, players: players(2), seed: 10 });
  var other = 1 - s.turn;
  var notField = s.deck[0];
  throwsJa(function () { Game.apply(s, { type: 'ask', by: other, cardId: s.field[0] }); });
  throwsJa(function () { Game.apply(s, { type: 'ask', by: s.turn, cardId: notField }); });
  throwsJa(function () { Game.apply(s, { type: 'declare', by: s.turn, guess: s.players[other].hand.slice(0, 4) }); });
  var bad = J(s.players[other].hand); bad[0] = { n: 5, c: 'R' };
  throwsJa(function () { Game.apply(s, { type: 'declare', by: s.turn, guess: bad }); });
  throwsJa(function () { Game.apply(s, { type: 'jump', by: s.turn }); });
  throwsJa(function () { Game.apply(s, null); });
  var over = J(s); over.phase = 'over';
  throwsJa(function () { Game.apply(over, { type: 'declare', by: s.turn, guess: s.players[other].hand }); });
});

test('2人: 外れはペナルティなし・ログに guessKey', function () {
  var s = Game.create({ numPlayers: 2, players: players(2), seed: 11 });
  var t = s.turn;
  var g = wrongGuess(s.players[1 - t].hand);
  var s2 = Game.apply(s, { type: 'declare', by: t, guess: g });
  assert.strictEqual(s2.phase, 'play');
  assert.strictEqual(s2.turn, 1 - t);
  assert.deepStrictEqual(s2.log[0], { type: 'declare', by: t, correct: false, guessKey: TG.Tiles.handKey(g) });
  // 次の手番でまた宣言できる
  var s3 = Game.apply(s2, firstAsk(s2));
  var s4 = Game.apply(s3, { type: 'declare', by: t, guess: g });
  assert.strictEqual(s4.phase, 'play');
});

test('2人: 後攻が正解 → 即勝ち', function () {
  var s = Game.create({ numPlayers: 2, players: players(2), seed: 12 });
  var f = s.firstPlayer, sec = 1 - f;
  s = Game.apply(s, firstAsk(s));
  var r = Game.apply(s, { type: 'declare', by: sec, guess: s.players[f].hand });
  assert.strictEqual(r.phase, 'over');
  assert.deepStrictEqual(r.result, { type: 'win', winners: [sec] });
});

test('2人: 先攻正解 → lastChance → 後攻正解で引き分け / 外れで先攻勝ち', function () {
  var s = Game.create({ numPlayers: 2, players: players(2), seed: 13 });
  var f = s.firstPlayer, sec = 1 - f;
  var lc = Game.apply(s, { type: 'declare', by: f, guess: s.players[sec].hand });
  assert.strictEqual(lc.phase, 'lastChance');
  assert.strictEqual(lc.turn, sec);
  assert.strictEqual(lc.result, null);
  var la = Game.legalActions(lc, sec);
  assert.deepStrictEqual(la.map(function (a) { return a.type; }), ['declare']);
  assert.deepStrictEqual(Game.legalActions(lc, f), []);
  throwsJa(function () { Game.apply(lc, { type: 'ask', by: sec, cardId: lc.field[0] }); });
  var d = Game.apply(lc, { type: 'declare', by: sec, guess: s.players[f].hand });
  assert.deepStrictEqual(d.result, { type: 'draw', winners: [] });
  var w = Game.apply(lc, { type: 'declare', by: sec, guess: wrongGuess(s.players[f].hand) });
  assert.deepStrictEqual(w.result, { type: 'win', winners: [f] });
  assert.strictEqual(w.phase, 'over');
});

test('山札切れは補充しない・場が空 → 宣言のみ、一巡で引き分け（2人）', function () {
  var s = Game.create({ numPlayers: 2, players: players(2), seed: 14 });
  s.deck = [];
  s.field = s.field.filter(function (id) { return !TG.Cards.byId(id).choice; }).slice(0, 2);
  if (s.field.length < 2) s.field = [1, 2];
  var a = s.turn, b = 1 - a;
  s = Game.apply(s, { type: 'ask', by: a, cardId: s.field[0] });
  assert.strictEqual(s.field.length, 1);
  assert.strictEqual(s.declareOnly, false);
  s = Game.apply(s, { type: 'ask', by: b, cardId: s.field[0] });
  assert.strictEqual(s.field.length, 0);
  assert.strictEqual(s.declareOnly, true);
  assert.strictEqual(s.phase, 'play');
  assert.deepStrictEqual(Game.legalActions(s, a), [{ type: 'declare', by: a }]);
  s = Game.apply(s, { type: 'declare', by: a, guess: wrongGuess(s.players[b].hand) });
  assert.strictEqual(s.phase, 'play');
  var end = Game.apply(s, { type: 'declare', by: b, guess: wrongGuess(s.players[a].hand) });
  assert.deepStrictEqual(end.result, { type: 'draw', winners: [] });
  // 最終巡で当てれば通常どおり
  var win = Game.apply(s, { type: 'declare', by: b, guess: s.players[a].hand });
  assert.strictEqual(win.phase, win.firstPlayer === b ? 'lastChance' : 'over');
});

test('3人: 外れで脱落→手番スキップ、脱落者も答える、宣言は1回、guessはログに残らない', function () {
  var s = Game.create({ numPlayers: 3, players: players(3), seed: 15 });
  var a = s.turn, b = (a + 1) % 3, c = (a + 2) % 3;
  var s1 = Game.apply(s, { type: 'declare', by: a, guess: wrongGuess(s.center) });
  assert.strictEqual(s1.players[a].eliminated, true);
  assert.deepStrictEqual(s1.log[0], { type: 'declare', by: a, correct: false });
  assert.strictEqual(s1.turn, b);
  var s2 = Game.apply(s1, firstAsk(s1));
  assert.strictEqual(s2.turn, c);
  s2.field[0] = 1; s2.deck = s2.deck.filter(function (x) { return x !== 1; });
  var s3 = Game.apply(s2, { type: 'ask', by: c, cardId: 1 });
  assert.ok(String(a) in s3.log[s3.log.length - 1].answers, '脱落者も答える');
  assert.strictEqual(s3.turn, b, '脱落者は飛ばす');
  assert.deepStrictEqual(Game.legalActions(s3, a), []);
  throwsJa(function () { Game.apply(J(Object.assign(J(s3), { turn: a })), { type: 'declare', by: a, guess: s.center }); });
});

test('3人: 正解で勝利・全員脱落で勝者なし', function () {
  var s = Game.create({ numPlayers: 3, players: players(3), seed: 16 });
  var w = Game.apply(s, { type: 'declare', by: s.turn, guess: s.center });
  assert.deepStrictEqual(w.result, { type: 'win', winners: [s.turn] });
  var x = s;
  for (var k = 0; k < 3; k++) {
    assert.strictEqual(x.phase, 'play');
    x = Game.apply(x, { type: 'declare', by: x.turn, guess: wrongGuess(s.center) });
  }
  assert.deepStrictEqual(x.result, { type: 'none', winners: [] });
});

test('4人: 場が空 → 宣言のみの一巡、誰も当てなければ勝者なし', function () {
  var s = Game.create({ numPlayers: 4, players: players(4), seed: 17 });
  var first = s.turn;
  s = Game.apply(s, { type: 'declare', by: first, guess: wrongGuess(s.center) }); // 1人脱落
  s.deck = []; s.field = [1];
  s = Game.apply(s, { type: 'ask', by: s.turn, cardId: 1 });
  assert.strictEqual(s.declareOnly, true);
  assert.strictEqual(s.finalRoundLeft, 3);
  for (var k = 0; k < 3; k++) {
    assert.strictEqual(s.phase, 'play');
    assert.deepStrictEqual(Game.legalActions(s, s.turn).map(function (a) { return a.type; }), ['declare']);
    s = Game.apply(s, { type: 'declare', by: s.turn, guess: wrongGuess(s.center) });
  }
  assert.deepStrictEqual(s.result, { type: 'none', winners: [] });
});

test('legalActions: 手番外は空、通常は場のカード＋宣言', function () {
  var s = Game.create({ numPlayers: 2, players: players(2), seed: 18 });
  assert.deepStrictEqual(Game.legalActions(s, 1 - s.turn), []);
  var la = Game.legalActions(s, s.turn);
  var n = 0;
  s.field.forEach(function (id) { var c = TG.Cards.byId(id); n += c.choice ? c.choice.length : 1; });
  assert.strictEqual(la.length, n + 1);
  la.filter(function (a) { return a.type === 'ask'; }).forEach(function (a) { Game.apply(s, a); });
});

test('viewFor: 他人の手牌・中央を隠す、山札中身とseedを隠す、元stateは不変', function () {
  var s = Game.create({ numPlayers: 3, players: players(3), seed: 19 });
  var before = J(s);
  var v = Game.viewFor(s, 1);
  assert.deepStrictEqual(s, before);
  assert.strictEqual(v.players[0].hand, null);
  assert.strictEqual(v.players[2].hand, null);
  assert.deepStrictEqual(v.players[1].hand, s.players[1].hand);
  assert.strictEqual(v.center, null);
  assert.strictEqual(v.deck.length, s.deck.length);
  assert.ok(v.deck.every(function (x) { return x === null; }));
  assert.strictEqual(v.seed, null);
  assert.deepStrictEqual(v.field, s.field);
  // 3人戦の宣言 guess を消す（混入していても）
  var t = J(s); t.log.push({ type: 'declare', by: 0, correct: false, guessKey: 'R0', guess: [] });
  var vt = Game.viewFor(t, 1);
  assert.deepStrictEqual(vt.log[0], { type: 'declare', by: 0, correct: false });
  // 2人戦は guessKey を残す
  var s2 = Game.create({ numPlayers: 2, players: players(2), seed: 20 });
  var d = Game.apply(s2, { type: 'declare', by: s2.turn, guess: wrongGuess(s2.players[1 - s2.turn].hand) });
  assert.ok(Game.viewFor(d, 1 - s2.turn).log[0].guessKey);
  assert.strictEqual(Game.viewFor(d, 0).players[1].hand, null);
});

test('viewFor: 終了後は全員の手牌と中央を公開', function () {
  var s = Game.create({ numPlayers: 3, players: players(3), seed: 21 });
  var w = Game.apply(s, { type: 'declare', by: s.turn, guess: s.center });
  var v = Game.viewFor(w, (s.turn + 1) % 3);
  assert.deepStrictEqual(v.center, s.center);
  v.players.forEach(function (p, i) { assert.deepStrictEqual(p.hand, s.players[i].hand); });
});

test('ランダム自己対戦: 2〜4人で必ず終了し、全stateがJSON可能', function () {
  for (var seed = 100; seed < 160; seed++) {
    var n = 2 + (seed % 3);
    var s = Game.create({ numPlayers: n, players: players(n), seed: seed });
    var rng = TG.Tiles.makeRng(seed * 7);
    for (var step = 0; step < 200 && s.phase !== 'over'; step++) {
      var la = Game.legalActions(s, s.turn);
      assert.ok(la.length > 0, 'legalActions が空 (seed ' + seed + ')');
      var a = la[Math.floor(rng() * la.length)];
      if (a.type === 'declare') {
        var target = n === 2 ? s.players[1 - s.turn].hand : s.center;
        a = { type: 'declare', by: a.by, guess: rng() < 0.2 ? target : wrongGuess(target) };
      }
      s = Game.apply(s, a);
      assert.deepStrictEqual(J(s), s);
    }
    assert.strictEqual(s.phase, 'over', 'seed ' + seed + ' が終わらない');
    assert.ok(['win', 'draw', 'none'].indexOf(s.result.type) >= 0);
    if (n > 2) assert.notStrictEqual(s.result.type, 'draw');
    if (n === 2) assert.notStrictEqual(s.result.type, 'none');
  }
});

console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed) process.exit(1);
