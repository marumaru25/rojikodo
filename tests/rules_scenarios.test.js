'use strict';
// SPEC 1章（ルール）のシナリオテスト。game.js の実装とは独立に、SPEC 2.4 の公開API だけを使う。
// 手番・場・山札は state を直接書き換えて作る（state はシリアライズ可能な素のオブジェクトという SPEC 前提）。
var A = require('./_assert');
var TG = require('./load')({ quiet: true });
var test = A.test, eq = A.eq, deepEq = A.deepEq, ok = A.ok, throws = A.throws;

var G = TG.Game, T = TG.Tiles, C = TG.Cards;

function clone(x) { return JSON.parse(JSON.stringify(x)); }
function key(t) { return t.c + t.n; }
function hk(h) { return h.map(key).join(','); }

function players(n) {
  var a = [];
  for (var i = 0; i < n; i++) a.push({ name: 'P' + i, isCPU: false, cpuLevel: null });
  return a;
}
function fresh(n, seed) { return G.create({ numPlayers: n, players: players(n), seed: seed == null ? 42 : seed }); }

// 場を指定し、山札は残りのカード（または指定）にする
function setField(st, field, deck) {
  var all = C.deckFor(st.numPlayers);
  st.field = field.slice();
  st.deck = deck ? deck.slice() : all.filter(function (id) { return field.indexOf(id) < 0; });
  st.discard = all.filter(function (id) { return field.indexOf(id) < 0 && st.deck.indexOf(id) < 0; });
  return st;
}
// 手番を p にする（2人戦の先攻/後攻を固定したいので firstPlayer も揃える）
function setTurn(st, p, first) { st.turn = p; if (first != null) st.firstPlayer = first; return st; }

function target(st, by) { return st.numPlayers === 2 ? st.players[1 - by].hand : st.center; }
function rightGuess(st, by) { return clone(target(st, by)); }
function wrongGuess(st, by) {
  var h = clone(target(st, by));
  var used = h.map(key);
  var alt = T.ALL.filter(function (t) { return used.indexOf(key(t)) < 0; })[0];
  h[0] = { n: alt.n, c: alt.c };
  return T.sort(h);
}
function ask(st, by, cardId, param) { var a = { type: 'ask', by: by, cardId: cardId }; if (param != null) a.param = param; return G.apply(st, a); }
function declare(st, by, guess) { return G.apply(st, { type: 'declare', by: by, guess: guess }); }
function lastLog(st) { return st.log[st.log.length - 1]; }
function answerers(st) { return Object.keys(lastLog(st).answers).map(Number).sort(); }
function isOver(st) { return st.phase === 'over' && st.result; }

console.log('rules_scenarios: SPEC 1章のルール検証');

// ---------- 2人戦: 宣言と勝敗 ----------
test('2人: 先攻正解→lastChance、後攻も正解で引き分け', function () {
  var st = setTurn(fresh(2), 0, 0);
  st = declare(st, 0, rightGuess(st, 0));
  eq(st.result, null, '先攻正解直後はまだ決着しない');
  eq(st.phase, 'lastChance');
  eq(st.turn, 1, '後攻に宣言機会');
  st = declare(st, 1, rightGuess(st, 1));
  eq(st.phase, 'over');
  eq(st.result.type, 'draw');
});

test('2人: 先攻正解→後攻外れで先攻の勝ち', function () {
  var st = setTurn(fresh(2), 0, 0);
  st = declare(st, 0, rightGuess(st, 0));
  st = declare(st, 1, wrongGuess(st, 1));
  eq(st.phase, 'over');
  eq(st.result.type, 'win');
  deepEq(st.result.winners, [0]);
});

test('2人: 先攻=1 のときも先攻正解→後攻(0)外れで1の勝ち', function () {
  var st = setTurn(fresh(2), 1, 1);
  st = declare(st, 1, rightGuess(st, 1));
  eq(st.phase, 'lastChance'); eq(st.turn, 0);
  st = declare(st, 0, wrongGuess(st, 0));
  deepEq(st.result, { type: 'win', winners: [1] });
});

test('2人: lastChance では質問できない（宣言のみ）', function () {
  var st = setField(setTurn(fresh(2), 0, 0), [1, 2, 4, 5, 6, 9]);
  st = declare(st, 0, rightGuess(st, 0));
  throws(function () { ask(st, 1, 1); });
});

test('2人: 後攻が正解したら即勝ち', function () {
  var st = setField(setTurn(fresh(2), 0, 0), [1, 2, 4, 5, 6, 9]);
  st = ask(st, 0, 1);
  eq(st.turn, 1);
  st = declare(st, 1, rightGuess(st, 1));
  eq(st.phase, 'over');
  deepEq(st.result, { type: 'win', winners: [1] });
});

test('2人: 宣言外れはペナルティなし（脱落せず、手番交代、次の手番でまた宣言可）', function () {
  var st = setField(setTurn(fresh(2), 0, 0), [1, 2, 4, 5, 6, 9]);
  st = declare(st, 0, wrongGuess(st, 0));
  eq(st.result, null); eq(st.phase, 'play');
  eq(st.players[0].eliminated, false, '脱落しない');
  eq(st.turn, 1, '手番は相手へ');
  var L = lastLog(st);
  eq(L.type, 'declare'); eq(L.correct, false);
  ok(L.guessKey, '2人戦は guessKey を公開');
  st = ask(st, 1, 1);
  st = declare(st, 0, wrongGuess(st, 0)); // 再宣言できる
  eq(st.result, null);
  st = ask(st, 1, 2);
  st = declare(st, 0, rightGuess(st, 0));
  eq(st.phase, 'lastChance');
});

test('2人: 宣言は場のカードを消費しない', function () {
  var st = setField(setTurn(fresh(2), 0, 0), [1, 2, 4, 5, 6, 9]);
  var f = st.field.slice(), d = st.deck.length;
  st = declare(st, 0, wrongGuess(st, 0));
  deepEq(st.field, f); eq(st.deck.length, d);
});

// ---------- 質問・回答者 ----------
test('質問: 使ったカードは捨て札へ、山札から1枚補充（場は6枚）', function () {
  var st = setField(setTurn(fresh(2), 0, 0), [1, 2, 4, 5, 6, 9]);
  var top = st.deck.slice();
  st = ask(st, 0, 4);
  eq(st.field.length, 6);
  ok(st.field.indexOf(4) < 0, '使ったカードは場から消える');
  ok(st.discard.indexOf(4) >= 0, '捨て札へ');
  eq(st.deck.length, top.length - 1);
  var added = st.field.filter(function (id) { return [1, 2, 5, 6, 9].indexOf(id) < 0; });
  eq(added.length, 1);
  ok(top.indexOf(added[0]) >= 0, '補充は山札から');
});

test('2人: 通常カードは相手だけが答える', function () {
  var st = setField(setTurn(fresh(2), 0, 0), [1, 2, 4, 5, 6, 9]);
  st = ask(st, 0, 1);
  deepEq(answerers(st), [1]);
  eq(lastLog(st).answers[1], C.byId(1).answer(st.players[1].hand));
});

test('2人: ★共有カード(6,7,8)は質問者も答える', function () {
  [6, 7, 8].forEach(function (id) {
    var st = setField(setTurn(fresh(2), 0, 0), [1, 2, 6, 7, 8, 9]);
    st = ask(st, 0, id);
    deepEq(answerers(st), [0, 1], 'card ' + id);
    eq(lastLog(st).answers[0], C.byId(id).answer(st.players[0].hand), 'card ' + id + ' 質問者の答え');
  });
});

test('3人: 通常カードは質問者以外の2人、共有カードは3人全員', function () {
  var st = setField(setTurn(fresh(3), 0, 0), [1, 2, 4, 5, 6, 9]);
  st = ask(st, 0, 1);
  deepEq(answerers(st), [1, 2]);
  eq(st.turn, 1);
  st = ask(st, 1, 6);
  deepEq(answerers(st), [0, 1, 2]);
});

test('答えは全員に公開（viewFor でも他人の答えが見える）', function () {
  var st = setField(setTurn(fresh(3), 0, 0), [1, 2, 4, 5, 6, 9]);
  st = ask(st, 0, 1);
  var v = G.viewFor(st, 2);
  var L = v.log[v.log.length - 1];
  eq(L.answers[1], lastLog(st).answers[1]);
});

// ---------- 人数別セットアップ ----------
test('2人: 手牌5枚・中央なし・質問カード21枚・場6枚', function () {
  var st = fresh(2);
  st.players.forEach(function (p) { eq(p.hand.length, 5); });
  ok(st.center == null, 'center は null');
  eq(st.field.length + st.deck.length, 21);
  eq(st.field.length, 6);
});

test('3人: 手牌5枚・中央5枚・質問カード21枚・全20枚使用', function () {
  var st = fresh(3);
  st.players.forEach(function (p) { eq(p.hand.length, 5); });
  eq(st.center.length, 5);
  eq(st.field.length + st.deck.length, 21);
  var all = [].concat(st.players[0].hand, st.players[1].hand, st.players[2].hand, st.center).map(key).sort();
  deepEq(all, T.ALL.map(key).sort());
});

test('4人: 手牌4枚・中央4枚・質問カード19枚で #3 #8 を除外', function () {
  for (var seed = 1; seed <= 20; seed++) {
    var st = fresh(4, seed);
    st.players.forEach(function (p) { eq(p.hand.length, 4); });
    eq(st.center.length, 4);
    var cards = st.field.concat(st.deck);
    eq(cards.length, 19, 'seed ' + seed);
    ok(cards.indexOf(3) < 0 && cards.indexOf(8) < 0, 'seed ' + seed + ' に #3/#8 が含まれる');
  }
});

test('4人: #3 / #8 で質問すると throw', function () {
  var st = setTurn(fresh(4), 0, 0);
  st.field = [3, 8, 1, 2, 4, 5]; // 不正に紛れ込ませても拒否されるべき
  throws(function () { ask(st, 0, 3); });
  throws(function () { ask(st, 0, 8); });
});

test('4人: 通常カードでも全員（質問者含む4人）が答える', function () {
  var st = setField(setTurn(fresh(4), 0, 0), [1, 2, 4, 5, 9, 17]);
  [1, 2, 4].forEach(function (id, i) {
    var by = st.turn;
    st = ask(st, by, id);
    deepEq(answerers(st), [0, 1, 2, 3], 'card ' + id);
  });
});

test('中央の伏せタイルも昇順（同数は赤が左）', function () {
  for (var seed = 1; seed <= 10; seed++) {
    var st = fresh(3, seed);
    eq(hk(st.center), hk(T.sort(clone(st.center))));
    st.players.forEach(function (p) { eq(hk(p.hand), hk(T.sort(clone(p.hand)))); });
  }
});

test('先攻はシードで変わる（ランダム）・create直後 turn===firstPlayer', function () {
  var seen = {};
  for (var seed = 1; seed <= 40; seed++) {
    var st = fresh(3, seed);
    eq(st.turn, st.firstPlayer);
    seen[st.firstPlayer] = 1;
  }
  ok(Object.keys(seen).length >= 2, '40シードで先攻が常に同じ: ' + Object.keys(seen));
});

// ---------- 3〜4人戦: 宣言・脱落 ----------
test('3人: 宣言外れで脱落、ゲーム続行、手番は次の人へ', function () {
  var st = setField(setTurn(fresh(3), 0, 0), [1, 2, 4, 5, 6, 9]);
  st = declare(st, 0, wrongGuess(st, 0));
  eq(st.players[0].eliminated, true);
  eq(st.result, null);
  eq(st.turn, 1);
  var L = lastLog(st);
  eq(L.correct, false);
  ok(!('guess' in L) && !('guessKey' in L), '3人戦の宣言ログに中身を残さない: ' + JSON.stringify(L));
});

test('3人: 脱落者も答え続け、手番は飛ばされ、行動すると throw', function () {
  var st = setField(setTurn(fresh(3), 0, 0), [1, 2, 4, 5, 6, 9]);
  st = declare(st, 0, wrongGuess(st, 0));
  st = ask(st, 1, 1);
  deepEq(answerers(st), [0, 2], '脱落者0も答える');
  eq(st.turn, 2);
  st = ask(st, 2, 2);
  deepEq(answerers(st), [0, 1]);
  eq(st.turn, 1, '脱落者0の手番は飛ばす');
  throws(function () { ask(st, 0, 4); }, undefined, '脱落者が質問できてしまう');
  var s2 = clone(st); s2.turn = 0;
  throws(function () { ask(s2, 0, 4); }, undefined, '脱落者の手番になっても質問できてはいけない');
});

test('3人: 宣言は1人1回（脱落者は再宣言できない）', function () {
  var st = setField(setTurn(fresh(3), 0, 0), [1, 2, 4, 5, 6, 9]);
  st = declare(st, 0, wrongGuess(st, 0));
  var s2 = clone(st); s2.turn = 0;
  throws(function () { declare(s2, 0, rightGuess(s2, 0)); });
});

test('3人: 最初に正解した人が勝ち、即終了', function () {
  var st = setField(setTurn(fresh(3), 0, 0), [1, 2, 4, 5, 6, 9]);
  st = ask(st, 0, 1);
  st = declare(st, 1, rightGuess(st, 1));
  eq(st.phase, 'over');
  deepEq(st.result, { type: 'win', winners: [1] });
  throws(function () { ask(st, 2, 2); }, undefined, '終了後の行動は throw');
});

test('3人: 全員脱落で勝者なし', function () {
  var st = setField(setTurn(fresh(3), 0, 0), [1, 2, 4, 5, 6, 9]);
  st = declare(st, 0, wrongGuess(st, 0));
  st = declare(st, 1, wrongGuess(st, 1));
  eq(st.result, null, '1人残っている間は続く');
  eq(st.turn, 2);
  st = declare(st, 2, wrongGuess(st, 2));
  eq(st.phase, 'over');
  eq(st.result.type, 'none');
  deepEq(st.result.winners, []);
});

test('4人: 宣言外れで脱落・全員脱落で勝者なし', function () {
  var st = setField(setTurn(fresh(4), 0, 0), [1, 2, 4, 5, 9, 17]);
  for (var p = 0; p < 4; p++) {
    eq(st.turn, p);
    st = declare(st, p, wrongGuess(st, p));
    eq(st.players[p].eliminated, true);
  }
  eq(st.result.type, 'none');
});

// ---------- 場・山札の枯渇 ----------
test('2人: 場も山札も空→残りは宣言のみ、一巡して誰も当てなければ引き分け', function () {
  var st = setField(setTurn(fresh(2), 0, 0), [1], []);
  st = ask(st, 0, 1);
  eq(st.field.length, 0);
  if (isOver(st)) { eq(st.result.type, 'draw'); return; }
  throws(function () { ask(st, 1, 2); }, undefined, '場が空なのに質問できる');
  var la = G.legalActions(st, 1) || [];
  ok(!la.some(function (a) { return a.type === 'ask'; }), 'legalActions に ask が残っている');
  st = declare(st, 1, wrongGuess(st, 1));
  if (!isOver(st)) st = declare(st, 0, wrongGuess(st, 0));
  ok(isOver(st), '一巡しても終わらない');
  eq(st.result.type, 'draw');
});

test('2人: 場が空の後でも後攻の宣言正解は勝ち', function () {
  var st = setField(setTurn(fresh(2), 0, 0), [1], []);
  st = ask(st, 0, 1);
  if (isOver(st)) return; // 即引き分け実装ならこのシナリオは成立しない
  st = declare(st, 1, rightGuess(st, 1));
  deepEq(st.result, { type: 'win', winners: [1] });
});

test('2人: 山札が空なら補充しない（場が減る）', function () {
  var st = setField(setTurn(fresh(2), 0, 0), [1, 2, 4], []);
  st = ask(st, 0, 1);
  deepEq(st.field.slice().sort(), [2, 4]);
  eq(st.deck.length, 0);
});

test('3人: 場も山札も空で勝者なし', function () {
  var st = setField(setTurn(fresh(3), 0, 0), [1], []);
  st = ask(st, 0, 1);
  if (!isOver(st)) {
    throws(function () { ask(st, st.turn, 2); });
    // 残りは宣言のみ。外れ続ければいずれ終わる
    var guard = 0;
    while (!isOver(st) && guard++ < 10) st = declare(st, st.turn, wrongGuess(st, st.turn));
  }
  ok(isOver(st));
  eq(st.result.type, 'none');
});

test('2人: 場が空の後に先攻正解→lastChance→後攻外れで先攻の勝ち', function () {
  var st = setField(setTurn(fresh(2), 1, 0), [1], []);
  st = ask(st, 1, 1); // 最後の質問は後攻
  if (isOver(st)) return;
  eq(st.turn, 0);
  st = declare(st, 0, rightGuess(st, 0));
  eq(st.phase, 'lastChance'); eq(st.turn, 1);
  st = declare(st, 1, wrongGuess(st, 1));
  deepEq(st.result, { type: 'win', winners: [0] });
});

test('2人: 最後の質問が後攻でも、宣言のみ一巡（先攻→後攻）外れで引き分け', function () {
  var st = setField(setTurn(fresh(2), 1, 0), [1], []);
  st = ask(st, 1, 1);
  if (isOver(st)) { eq(st.result.type, 'draw'); return; }
  st = declare(st, 0, wrongGuess(st, 0));
  if (!isOver(st)) st = declare(st, 1, wrongGuess(st, 1));
  ok(isOver(st), '一巡しても終わらない');
  eq(st.result.type, 'draw');
});

test('3人: 1人脱落後に場・山札が空→残り2人が外せば勝者なし', function () {
  var st = setField(setTurn(fresh(3), 0, 0), [1, 2], []);
  st = declare(st, 0, wrongGuess(st, 0));
  st = ask(st, 1, 1);
  st = ask(st, 2, 2);
  eq(st.field.length, 0);
  ok(!isOver(st) || st.result.type === 'none');
  if (!isOver(st)) {
    eq(st.turn, 1, '脱落者0は飛ばす');
    throws(function () { ask(st, 1, 4); });
    st = declare(st, 1, wrongGuess(st, 1));
    if (!isOver(st)) st = declare(st, 2, wrongGuess(st, 2));
  }
  eq(st.result.type, 'none');
});

test('3人: 2人脱落しても残り1人は質問を続けられ、正解で勝ち', function () {
  var st = setField(setTurn(fresh(3), 0, 0), [1, 2, 4, 5, 6, 9]);
  st = declare(st, 0, wrongGuess(st, 0));
  st = declare(st, 1, wrongGuess(st, 1));
  st = ask(st, 2, 1);
  deepEq(answerers(st), [0, 1], '脱落者2人が答える');
  eq(st.turn, 2, '残り1人に手番が戻る');
  st = declare(st, 2, rightGuess(st, 2));
  deepEq(st.result, { type: 'win', winners: [2] });
});

test('legalActions: 手番外・脱落者・終了後は空、2人戦lastChanceは宣言のみ', function () {
  var st = setField(setTurn(fresh(3), 0, 0), [1, 2, 4, 5, 6, 9]);
  deepEq(G.legalActions(st, 1), []);
  ok(G.legalActions(st, 0).some(function (a) { return a.type === 'ask'; }));
  st = declare(st, 0, wrongGuess(st, 0));
  deepEq(G.legalActions(st, 0), []);
  var s2 = setTurn(fresh(2), 0, 0);
  s2 = declare(s2, 0, rightGuess(s2, 0));
  var la = G.legalActions(s2, 1);
  ok(la.length > 0 && la.every(function (a) { return a.type === 'declare'; }));
});

// ---------- 選択式カード ----------
test('選択式カード(10,11,13,14)は param 必須、選択肢外は throw', function () {
  var choices = { 10: [1, 2], 11: [3, 4], 13: [6, 7], 14: [8, 9] };
  Object.keys(choices).forEach(function (k) {
    var id = Number(k);
    var st = setField(setTurn(fresh(2), 0, 0), [10, 11, 13, 14, 1, 2]);
    throws(function () { ask(st, 0, id); }, undefined, 'card ' + id + ' param なしで通った');
    throws(function () { ask(st, 0, id, 5); }, undefined, 'card ' + id + ' param=5 で通った');
    var a = choices[id][1];
    var s2 = ask(st, 0, id, a);
    eq(lastLog(s2).param, a);
    deepEq(lastLog(s2).answers[1], C.byId(id).answer(s2.players[1].hand, a));
  });
});

// ---------- 不正な行動 ----------
test('手番外の質問・宣言は throw', function () {
  var st = setField(setTurn(fresh(2), 0, 0), [1, 2, 4, 5, 6, 9]);
  throws(function () { ask(st, 1, 1); }, undefined, '手番外の質問');
  throws(function () { declare(st, 1, rightGuess(st, 1)); }, undefined, '手番外の宣言');
  var s3 = setField(setTurn(fresh(3), 0, 0), [1, 2, 4, 5, 6, 9]);
  throws(function () { declare(s3, 2, rightGuess(s3, 2)); }, undefined, '3人戦の手番外宣言（SPEC: 自分の手番のみ）');
});

test('場に無いカードでの質問は throw', function () {
  var st = setField(setTurn(fresh(2), 0, 0), [1, 2, 4, 5, 6, 9]);
  throws(function () { ask(st, 0, 21); });
});

test('終了後の行動は throw', function () {
  var st = setTurn(fresh(2), 0, 0);
  st = declare(st, 0, rightGuess(st, 0));
  st = declare(st, 1, rightGuess(st, 1));
  throws(function () { declare(st, 0, rightGuess(st, 0)); });
});

test('宣言の枚数が違うと throw（2人戦は5枚）', function () {
  var st = setTurn(fresh(2), 0, 0);
  throws(function () { declare(st, 0, rightGuess(st, 0).slice(0, 4)); });
});

test('apply は元の state を変更しない', function () {
  var st = setField(setTurn(fresh(2), 0, 0), [1, 2, 4, 5, 6, 9]);
  var before = JSON.stringify(st);
  ask(st, 0, 1);
  declare(st, 0, wrongGuess(st, 0));
  eq(JSON.stringify(st), before);
});

// ---------- viewFor ----------
function leakCheck(view, secretHand, ownHand, label) {
  var js = JSON.stringify(view);
  ok(js.indexOf(JSON.stringify(secretHand)) < 0, label + ': 手牌配列がそのまま含まれる');
  ok(js.indexOf(hk(secretHand)) < 0, label + ': handKey が含まれる');
  if (T.handKey) ok(js.indexOf(T.handKey(secretHand)) < 0, label + ': TG.Tiles.handKey が含まれる');
  var own = ownHand.map(key);
  secretHand.forEach(function (t) {
    if (own.indexOf(key(t)) >= 0) return;
    ok(js.indexOf(JSON.stringify(t)) < 0 && js.indexOf(JSON.stringify({ c: t.c, n: t.n })) < 0,
      label + ': 他人のタイル ' + key(t) + ' が含まれる');
  });
}

test('viewFor(2人): 相手の手牌が JSON に含まれない／自分の手牌は見える', function () {
  for (var seed = 1; seed <= 10; seed++) {
    var st = fresh(2, seed);
    [0, 1].forEach(function (me) {
      var v = G.viewFor(st, me);
      leakCheck(v, st.players[1 - me].hand, st.players[me].hand, 'seed ' + seed + ' me=' + me);
      eq(hk(v.players[me].hand), hk(st.players[me].hand), '自分の手牌');
    });
  }
});

test('viewFor(3人/4人): 他人の手牌も中央も JSON に含まれない', function () {
  [3, 4].forEach(function (n) {
    for (var seed = 1; seed <= 10; seed++) {
      var st = fresh(n, seed);
      for (var me = 0; me < n; me++) {
        var v = G.viewFor(st, me);
        for (var o = 0; o < n; o++) if (o !== me) leakCheck(v, st.players[o].hand, st.players[me].hand, n + '人 seed ' + seed + ' me=' + me + ' other=' + o);
        leakCheck(v, st.center, st.players[me].hand, n + '人 seed ' + seed + ' me=' + me + ' center');
      }
    }
  });
});

test('viewFor: 2人戦で使わない10枚も漏れない', function () {
  var st = fresh(2, 7);
  var v = G.viewFor(st, 0);
  var js = JSON.stringify(v);
  var visible = st.players[0].hand.map(key);
  var leaked = T.ALL.filter(function (t) {
    return visible.indexOf(key(t)) < 0 && js.indexOf(JSON.stringify(t)) >= 0;
  });
  deepEq(leaked.map(key), [], '自分の手牌以外のタイルが見える');
});

test('viewFor: seed を含まない（seed から配牌を再現できるため）', function () {
  var st = fresh(3, 12345);
  var v = G.viewFor(st, 0);
  ok(v.seed == null, 'view.seed = ' + v.seed + '（クライアントが TG.Tiles.deal で全手牌を復元できる）');
});

test('viewFor: 元の state を変更しない', function () {
  var st = fresh(3, 3);
  var before = JSON.stringify(st);
  G.viewFor(st, 1);
  eq(JSON.stringify(st), before);
});

A.summary();
