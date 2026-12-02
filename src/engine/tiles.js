var TG = (typeof window!=='undefined'?window:globalThis).TG = (typeof window!=='undefined'?window:globalThis).TG || {};

(function () {
  'use strict';

  var COLOR_ORDER = { R: 0, B: 1, Y: 2 };
  var COLOR_NAME = { R: '赤', B: '青', Y: '黄' };

  // 20枚: 赤 0-4,6-9 / 青 0-4,6-9 / 黄5 ×2
  var ALL = [];
  (function () {
    var nums = [0, 1, 2, 3, 4, 6, 7, 8, 9];
    var i;
    for (i = 0; i < nums.length; i++) ALL.push({ n: nums[i], c: 'R' });
    for (i = 0; i < nums.length; i++) ALL.push({ n: nums[i], c: 'B' });
    ALL.push({ n: 5, c: 'Y' });
    ALL.push({ n: 5, c: 'Y' });
    ALL.sort(compare);
  })();

  // 昇順。同じ数字なら 赤 < 青 (< 黄)
  function compare(a, b) {
    if (a.n !== b.n) return a.n - b.n;
    return COLOR_ORDER[a.c] - COLOR_ORDER[b.c];
  }

  // 新しい配列を返す（元の配列は変更しない）
  function sort(hand) {
    return hand.slice().sort(compare);
  }

  function key(tile) {
    return tile.c + tile.n;
  }

  function handKey(hand) {
    return sort(hand).map(key).join(',');
  }

  function label(tile) {
    return COLOR_NAME[tile.c] + tile.n;
  }

  function hashString(s) {
    var h = 2166136261 >>> 0;
    for (var i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    return h;
  }

  // mulberry32: [0,1) を返す関数
  function makeRng(seed) {
    var a = (typeof seed === 'string' ? hashString(seed) : (Number(seed) || 0)) >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      var t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // Fisher-Yates。新しい配列を返す（元の配列は変更しない）
  function shuffle(arr, rng) {
    var r = rng || Math.random;
    var a = arr.slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(r() * (i + 1));
      var tmp = a[i]; a[i] = a[j]; a[j] = tmp;
    }
    return a;
  }

  function copyTile(t) { return { n: t.n, c: t.c }; }

  // 2人: 手牌5・中央なし / 3人: 手牌5・中央5 / 4人: 手牌4・中央4
  function deal(numPlayers, rng) {
    if (numPlayers !== 2 && numPlayers !== 3 && numPlayers !== 4) {
      throw new Error('numPlayers must be 2, 3 or 4');
    }
    var size = numPlayers === 4 ? 4 : 5;
    var pile = shuffle(ALL.map(copyTile), rng);
    var pos = 0;
    var hands = [];
    for (var p = 0; p < numPlayers; p++) {
      hands.push(sort(pile.slice(pos, pos + size)));
      pos += size;
    }
    var center = numPlayers === 2 ? null : sort(pile.slice(pos, pos + size));
    return { hands: hands, center: center };
  }

  TG.Tiles = {
    ALL: ALL,
    compare: compare,
    sort: sort,
    key: key,
    handKey: handKey,
    label: label,
    makeRng: makeRng,
    shuffle: shuffle,
    deal: deal
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = TG.Tiles;
