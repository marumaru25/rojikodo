// テスト用オラクル: SPEC 1章の質問カード21枚の答えを、cards.js とは独立に素朴に計算する。
// cards.js は一切参照していない。わかりやすさ優先で、各カードを1つずつ愚直に書く。
// 位置は左から 1 始まり。手牌は SPEC どおりソート済み（数字昇順、同数は R が左）を前提とする。
'use strict';

function positionsOfNumber(hand, num) {
  var result = [];
  for (var i = 0; i < hand.length; i++) {
    if (hand[i].n === num) result.push(i + 1);
  }
  return result; // 無ければ []（「ない」）
}

// 隣同士が条件 ok(a,b) を満たす最大区間を、位置の配列の配列で返す（長さ2以上だけ）
function runs(hand, ok) {
  var groups = [];
  var current = [1];
  for (var i = 1; i < hand.length; i++) {
    if (ok(hand[i - 1], hand[i])) {
      current.push(i + 1);
    } else {
      if (current.length >= 2) groups.push(current);
      current = [i + 1];
    }
  }
  if (current.length >= 2) groups.push(current);
  return groups;
}

function sumOf(tiles) {
  var s = 0;
  for (var i = 0; i < tiles.length; i++) s += tiles[i].n;
  return s;
}

function answer(cardId, hand, param) {
  var N = hand.length;
  var i, count, s;
  switch (cardId) {
    case 1: // 赤の数の合計
      s = 0;
      for (i = 0; i < N; i++) if (hand[i].c === 'R') s += hand[i].n;
      return s;
    case 2: // 青の数の合計
      s = 0;
      for (i = 0; i < N; i++) if (hand[i].c === 'B') s += hand[i].n;
      return s;
    case 3: // 中央の3枚（2〜4番目）
      return hand[1].n + hand[2].n + hand[3].n;
    case 4: // 小さいほうから3枚
      return hand[0].n + hand[1].n + hand[2].n;
    case 5: // 大きいほうから3枚
      return hand[N - 3].n + hand[N - 2].n + hand[N - 1].n;
    case 6: // すべての合計
      return sumOf(hand);
    case 7: // 最大 - 最小
      return hand[N - 1].n - hand[0].n;
    case 8: // 中央（3番目）は5以上か4以下か
      return hand[2].n >= 5 ? '5以上' : '4以下';
    case 9: return positionsOfNumber(hand, 0);
    case 10: case 11: case 13: case 14:
      var allowed = { 10: [1, 2], 11: [3, 4], 13: [6, 7], 14: [8, 9] }[cardId];
      if (allowed.indexOf(param) < 0) throw new Error('bad param ' + param + ' for card ' + cardId);
      return positionsOfNumber(hand, param);
    case 12: return positionsOfNumber(hand, 5);
    case 15: // 同じ色が隣り合う（黄同士も同色）
      return runs(hand, function (a, b) { return a.c === b.c; });
    case 16: // 数が連続（+1 で続く）
      return runs(hand, function (a, b) { return b.n === a.n + 1; });
    case 17:
      count = 0;
      for (i = 0; i < N; i++) if (hand[i].c === 'R') count++;
      return count;
    case 18:
      count = 0;
      for (i = 0; i < N; i++) if (hand[i].c === 'B') count++;
      return count;
    case 19:
      count = 0;
      for (i = 0; i < N; i++) if (hand[i].n % 2 === 1) count++;
      return count;
    case 20:
      count = 0;
      for (i = 0; i < N; i++) if (hand[i].n % 2 === 0) count++;
      return count;
    case 21: // 同じ数字が2枚そろっている数字の個数
      var seen = {};
      for (i = 0; i < N; i++) seen[hand[i].n] = (seen[hand[i].n] || 0) + 1;
      count = 0;
      for (var k in seen) if (seen[k] === 2) count++;
      return count;
  }
  throw new Error('unknown card ' + cardId);
}

// カードごとの選択肢（選択式でなければ [undefined]）
var CHOICES = { 10: [1, 2], 11: [3, 4], 13: [6, 7], 14: [8, 9] };
function paramsFor(cardId) { return CHOICES[cardId] || [undefined]; }

module.exports = { answer: answer, paramsFor: paramsFor };
