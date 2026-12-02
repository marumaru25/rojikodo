// node tests/cards.test.js
var path = require('path');
require(path.join(__dirname, '..', 'src', 'engine', 'cards.js'));
var C = globalThis.TG.Cards;

var pass = 0, fail = 0;
function eq(actual, expected, msg) {
  var a = JSON.stringify(actual), e = JSON.stringify(expected);
  if (a === e) pass++;
  else { fail++; console.log('FAIL: ' + msg + '\n  expected ' + e + '\n  actual   ' + a); }
}
function throws(fn, msg) {
  try { fn(); fail++; console.log('FAIL (no throw): ' + msg); } catch (e) { pass++; }
}
// 'R3 B0 Y5' -> hand
function H(s) { return s.trim().split(/\s+/).map(function (k) { return { n: +k.slice(1), c: k[0] }; }); }
function A(id, hand, param) { return C.byId(id).answer(H(hand), param); }

// --- 基本構造 ---
eq(C.ALL.length, 21, '21 cards');
eq(C.ALL.map(function (c) { return c.id; }), [1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21], 'ids 1..21');
eq(C.ALL.filter(function (c) { return c.shared; }).map(function (c) { return c.id; }), [6, 7, 8], 'shared cards');
eq(C.deckFor(2).length, 21, 'deck 2p');
eq(C.deckFor(3).length, 21, 'deck 3p');
eq(C.deckFor(4).length, 19, 'deck 4p');
eq(C.deckFor(4).indexOf(3) + C.deckFor(4).indexOf(8), -2, '4p removes #3 #8');
eq(C.isShared(6, 2), true, 'isShared 6');
eq(C.isShared(C.byId(1), 3), false, 'isShared 1 3p');
eq(C.isShared(1, 4), true, 'isShared all in 4p');
eq(C.byId(99), null, 'byId unknown');
C.ALL.forEach(function (c) {
  ['id','text','shared','choice','removeIn4p','kind','answer'].forEach(function (k) {
    if (!(k in c)) { fail++; console.log('FAIL: card ' + c.id + ' missing ' + k); }
  });
});

// --- TC-01 トマくる: ?0 Y5 R6 B6 B7（0 は R/B どちらでも同じ答え） ---
['R0 Y5 R6 B6 B7', 'B0 Y5 R6 B6 B7'].forEach(function (h) {
  eq(A(4, h), 11, 'TC-01 sumSmallest3 ' + h);
  eq(A(15, h), [[4, 5]], 'TC-01 sameColorAdj ' + h);
  eq(A(7, h), 7, 'TC-01 maxMinusMin ' + h);
  eq(A(6, h), 24, 'TC-01 sumAll ' + h);
});
eq(C.formatAnswer(15, [[4, 5]]), '4・5番目', 'TC-01 format');

// --- TC-02 まつなが: ?0 R3 B3 R7 ?8 ---
['R0 R3 B3 R7 R8', 'B0 R3 B3 R7 B8', 'R0 R3 B3 R7 B8'].forEach(function (h) {
  eq(A(20, h), 2, 'TC-02 even (0 is even) ' + h);
  eq(A(10, h, 1), [], 'TC-02 where 1 -> none ' + h);
  eq(C.formatAnswer(10, A(10, h, 1), 1), 'ない', 'TC-02 format none');
  eq(A(4, h), 6, 'TC-02 sumSmallest3 ' + h);
  eq(A(3, h), 13, 'TC-02 sumMiddle3 ' + h);
});

// --- TC-03 りょうたろ: 妻 B0 B4 Y5 R6 B6 / 筆者 R0 B1 R4 B7 B9 ---
var wife = 'B0 B4 Y5 R6 B6';
eq(A(14, wife, 8), [], 'TC-03 8 none');
eq(A(17, wife), 1, 'TC-03 red count 1');
eq(A(11, wife, 3), [], 'TC-03 3 none');
eq(A(2, wife), 10, 'TC-03 blue sum 10');
eq(A(12, wife), [3], 'TC-03 5 at middle');
eq(A(18, wife), 3, 'TC-03 blue count 3');
eq(A(1, wife), 6, 'TC-03 red sum excludes Y5');
eq(A(21, wife), 1, 'TC-03 one pair (6)');
var me = 'R0 B1 R4 B7 B9';
eq(A(10, me, 1), [2], 'TC-03 me 1 at 2');
eq(A(15, me), [[4, 5]], 'TC-03 me same color');
eq(A(16, me), [[1, 2]], 'TC-03 me consecutive');

// --- groups の解釈 ---
eq(A(16, 'R1 R2 B2 R3 R9'), [[1, 2], [3, 4]], 'consecutive breaks on equal (TC-05)');
eq(A(16, 'R1 R2 B2 Y5 R8'), [[1, 2]], 'consecutive TC-06');
eq(A(16, 'R1 R2 R3 R4 B4'), [[1, 2, 3, 4]], 'consecutive maximal run');
eq(A(16, 'R0 R2 R4 R6 R8'), [], 'consecutive none');
eq(A(15, 'R0 R3 B6 B7 R9'), [[1, 2], [3, 4]], 'same color TC-05');
eq(A(15, 'R0 R3 B6 B7 B9'), [[1, 2], [3, 4, 5]], 'same color run of 3');
eq(A(15, 'R1 Y5 Y5 B6 R9'), [[2, 3]], 'Y5-Y5 counts as same color');
eq(A(15, 'R1 B2 R3 B4 R6'), [], 'same color none');
eq(C.formatAnswer(15, [[1, 2], [3, 4, 5]]), '1・2番目／3・4・5番目', 'format groups');
eq(C.formatAnswer(16, []), 'ない', 'format groups none');

// --- where / choice ---
eq(A(13, 'R1 R4 B4 B6 R9', 6), [4], 'where 6');
eq(A(11, 'R1 R4 B4 B6 R9', 4), [2, 3], 'where 4 two');
eq(C.formatAnswer(11, [2, 3], 4), '左から2番目と3番目', 'format where');
eq(C.formatAnswer(12, [3]), '左から3番目', 'format where single');
eq(A(12, 'R1 Y5 Y5 B6 R9'), [2, 3], 'where 5 two');
eq(A(9, 'R0 B0 R1 B1 R2'), [1, 2], 'where 0');
throws(function () { A(10, 'R0 B1 R4 B7 B9'); }, 'choice without param');
throws(function () { A(10, 'R0 B1 R4 B7 B9', 3); }, 'choice bad param');
throws(function () { A(14, 'R0 B1 R4 B7 B9', '8'); }, 'choice string param');
eq(A(9, 'R0 B1 R4 B7 B9', 7), [1], 'non-choice ignores param');

// --- hilo / その他 ---
eq(A(8, 'R0 B1 Y5 B7 B9'), '5以上', 'hilo 5');
eq(A(8, 'R0 B1 R4 B7 B9'), '4以下', 'hilo 4');
eq(A(5, 'R0 B1 R4 B7 B9'), 20, 'sumLargest3');
eq(A(19, 'R0 B1 Y5 B7 B9'), 4, 'odd (5 is odd)');
eq(A(21, 'R1 B1 Y5 Y5 R9'), 2, 'pairs incl Y5');
eq(A(1, 'B0 B1 Y5 B7 B9'), 0, 'red sum none = 0');
eq(C.formatAnswer(17, 0), '0枚', 'format count');
eq(C.formatAnswer(21, 2), '2組', 'format pairs');
eq(C.formatAnswer(6, 14), '14', 'format sum');
eq(C.formatAnswer(8, '4以下'), '4以下', 'format hilo');

// --- 4枚手牌 ---
var h4 = 'R2 B2 R3 B7';
eq(A(4, h4), 7, '4 tiles smallest3');
eq(A(5, h4), 12, '4 tiles largest3');
eq(A(7, h4), 5, '4 tiles max-min');
eq(A(15, h4), [], '4 tiles same color none');
eq(A(16, h4), [[2, 3]], '4 tiles consecutive');
eq(A(13, h4, 7), [4], '4 tiles where 7');
throws(function () { A(3, h4); }, '#3 needs 5 tiles');
throws(function () { A(8, h4); }, '#8 needs 5 tiles');

// --- 決定性・answerKey ---
C.ALL.forEach(function (c) {
  var p = c.choice ? c.choice[0] : undefined;
  var h = 'R0 B1 Y5 R6 B6';
  eq(C.answerKey(c.answer(H(h), p)), C.answerKey(c.answer(H(h), p)), 'deterministic #' + c.id);
});
eq(C.answerKey([[4, 5]]), '[[4,5]]', 'answerKey');
eq(C.answerKey(A(15, 'R0 Y5 R6 B6 B7')) === C.answerKey(A(15, 'B0 Y5 R6 B6 B7')), true, 'answerKey equal');

console.log('cards.test.js: ' + pass + ' passed, ' + fail + ' failed');
if (fail) process.exit(1);
