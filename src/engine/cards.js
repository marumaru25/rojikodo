// TG.Cards — 質問カード21枚の定義と回答計算（SPEC 2.3）
// 自己完結（TG.Tiles に依存しない）。hand は {n, c} の配列（ソート済み前提）。手牌4枚/5枚どちらも対応。
var TG = (typeof window !== 'undefined' ? window : globalThis).TG = (typeof window !== 'undefined' ? window : globalThis).TG || {};

(function () {
  'use strict';

  function nums(hand) { return hand.map(function (t) { return t.n; }); }
  function sum(arr) { return arr.reduce(function (a, b) { return a + b; }, 0); }

  function checkHand(hand) {
    if (!Array.isArray(hand) || hand.length < 3) throw new Error('TG.Cards: hand must be an array of 3+ tiles');
    return hand;
  }

  // 1始まりの位置配列
  function whereNum(hand, n) {
    var out = [];
    for (var i = 0; i < hand.length; i++) if (hand[i].n === n) out.push(i + 1);
    return out;
  }

  // 隣同士が pred を満たす最大区間（長さ2以上）を位置配列の配列で返す
  function groups(hand, pred) {
    var out = [], cur = [1];
    for (var i = 1; i < hand.length; i++) {
      if (pred(hand[i - 1], hand[i])) cur.push(i + 1);
      else { if (cur.length >= 2) out.push(cur); cur = [i + 1]; }
    }
    if (cur.length >= 2) out.push(cur);
    return out;
  }

  function countIf(hand, pred) {
    var k = 0;
    for (var i = 0; i < hand.length; i++) if (pred(hand[i])) k++;
    return k;
  }

  function needFive(hand, id) {
    if (hand.length !== 5) throw new Error('TG.Cards: card #' + id + ' requires a 5-tile hand (removed in 4-player game)');
  }

  function whereCard(id, text, a, b) {
    return {
      id: id, text: text, shared: false, choice: [a, b], removeIn4p: false, kind: 'where',
      answer: function (hand, param) { checkHand(hand); return whereNum(hand, checkParam(this, param)); }
    };
  }

  function checkParam(card, param) {
    if (card.choice && card.choice.indexOf(param) < 0) {
      throw new Error('TG.Cards: card #' + card.id + ' requires param ' + card.choice.join(' or ') + ' (got ' + param + ')');
    }
    return param;
  }

  var ALL = [
    { id: 1, text: '赤の数の合計は？', shared: false, choice: null, removeIn4p: false, kind: 'sum',
      answer: function (h) { checkHand(h); return sum(h.filter(function (t) { return t.c === 'R'; }).map(function (t) { return t.n; })); } },
    { id: 2, text: '青の数の合計は？', shared: false, choice: null, removeIn4p: false, kind: 'sum',
      answer: function (h) { checkHand(h); return sum(h.filter(function (t) { return t.c === 'B'; }).map(function (t) { return t.n; })); } },
    { id: 3, text: '中央の3枚の数の合計は？', shared: false, choice: null, removeIn4p: true, kind: 'sum',
      answer: function (h) { checkHand(h); needFive(h, 3); return sum(nums(h).slice(1, 4)); } },
    { id: 4, text: '小さいほうから3枚の数の合計は？', shared: false, choice: null, removeIn4p: false, kind: 'sum',
      answer: function (h) { checkHand(h); return sum(nums(h).slice(0, 3)); } },
    { id: 5, text: '大きいほうから3枚の数の合計は？', shared: false, choice: null, removeIn4p: false, kind: 'sum',
      answer: function (h) { checkHand(h); return sum(nums(h).slice(-3)); } },
    { id: 6, text: '数字タイルすべての数の合計は？', shared: true, choice: null, removeIn4p: false, kind: 'sum',
      answer: function (h) { checkHand(h); return sum(nums(h)); } },
    { id: 7, text: '数字タイルの最大の数から最小の数を引いた数は？', shared: true, choice: null, removeIn4p: false, kind: 'sum',
      answer: function (h) { checkHand(h); return h[h.length - 1].n - h[0].n; } },
    { id: 8, text: '中央の数字タイルは5以上？4以下？', shared: true, choice: null, removeIn4p: true, kind: 'hilo',
      answer: function (h) { checkHand(h); needFive(h, 8); return h[2].n >= 5 ? '5以上' : '4以下'; } },
    { id: 9, text: '0はどこ？', shared: false, choice: null, removeIn4p: false, kind: 'where',
      answer: function (h) { checkHand(h); return whereNum(h, 0); } },
    whereCard(10, '1または2はどこ？', 1, 2),
    whereCard(11, '3または4はどこ？', 3, 4),
    { id: 12, text: '5はどこ？', shared: false, choice: null, removeIn4p: false, kind: 'where',
      answer: function (h) { checkHand(h); return whereNum(h, 5); } },
    whereCard(13, '6または7はどこ？', 6, 7),
    whereCard(14, '8または9はどこ？', 8, 9),
    { id: 15, text: '同じ色がとなり合っている数字タイルはどこ？', shared: false, choice: null, removeIn4p: false, kind: 'groups',
      answer: function (h) { checkHand(h); return groups(h, function (a, b) { return a.c === b.c; }); } },
    { id: 16, text: '数が連続している数字タイルはどこ？', shared: false, choice: null, removeIn4p: false, kind: 'groups',
      answer: function (h) { checkHand(h); return groups(h, function (a, b) { return b.n === a.n + 1; }); } },
    { id: 17, text: '赤の数字タイルは何枚ある？', shared: false, choice: null, removeIn4p: false, kind: 'count',
      answer: function (h) { checkHand(h); return countIf(h, function (t) { return t.c === 'R'; }); } },
    { id: 18, text: '青の数字タイルは何枚ある？', shared: false, choice: null, removeIn4p: false, kind: 'count',
      answer: function (h) { checkHand(h); return countIf(h, function (t) { return t.c === 'B'; }); } },
    { id: 19, text: '奇数は何枚ある？', shared: false, choice: null, removeIn4p: false, kind: 'count',
      answer: function (h) { checkHand(h); return countIf(h, function (t) { return t.n % 2 === 1; }); } },
    { id: 20, text: '偶数は何枚ある？', shared: false, choice: null, removeIn4p: false, kind: 'count',
      answer: function (h) { checkHand(h); return countIf(h, function (t) { return t.n % 2 === 0; }); } },
    { id: 21, text: '同じ数字タイルのペアは何組ある？', shared: false, choice: null, removeIn4p: false, kind: 'count',
      answer: function (h) {
        checkHand(h);
        var seen = {}, k = 0;
        h.forEach(function (t) { seen[t.n] = (seen[t.n] || 0) + 1; });
        Object.keys(seen).forEach(function (n) { k += Math.floor(seen[n] / 2); });
        return k;
      } }
  ];

  // choice のないカードは param を無視、choice カードは param 必須
  ALL.forEach(function (card) {
    var raw = card.answer;
    card.answer = function (hand, param) {
      if (card.choice) checkParam(card, param);
      return raw.call(card, hand, param);
    };
  });

  function byId(id) {
    for (var i = 0; i < ALL.length; i++) if (ALL[i].id === id) return ALL[i];
    return null;
  }

  function resolve(card) {
    var c = (typeof card === 'number') ? byId(card) : card;
    if (!c) throw new Error('TG.Cards: unknown card ' + card);
    return c;
  }

  function deckFor(numPlayers) {
    return ALL.filter(function (c) { return !(numPlayers === 4 && c.removeIn4p); })
      .map(function (c) { return c.id; });
  }

  function isShared(card, numPlayers) {
    if (numPlayers === 4) return true;
    return !!resolve(card).shared;
  }

  var COUNT_UNIT = { 17: '枚', 18: '枚', 19: '枚', 20: '枚', 21: '組' };

  function formatAnswer(card, answer, param) {
    var c = resolve(card);
    switch (c.kind) {
      case 'sum': return String(answer);
      case 'count': return answer + (COUNT_UNIT[c.id] || '');
      case 'hilo': return String(answer);
      case 'where':
        if (!answer.length) return 'ない';
        return '左から' + answer.map(function (p) { return p + '番目'; }).join('と');
      case 'groups':
        if (!answer.length) return 'ない';
        return answer.map(function (g) { return g.join('・') + '番目'; }).join('／');
    }
    return String(answer);
  }

  function answerKey(answer) { return JSON.stringify(answer); }

  TG.Cards = {
    ALL: ALL,
    byId: byId,
    deckFor: deckFor,
    isShared: isShared,
    formatAnswer: formatAnswer,
    answerKey: answerKey
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = TG.Cards;
})();
