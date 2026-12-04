// TG.Solver — 候補の全列挙と絞り込み（SPEC 2.5）
// 物理タイル（黄5の2枚を別物として扱う）の組合せを数えて重みにする。
//   2人戦: 相手の手牌。重み = その見た目になる物理的な組合せ数（自分が5を持たないとき黄5を1枚含む手は2）。
//   3人戦: 中央。他2人の手牌を「自分の答えと矛盾しない手」に限定して、(他人A, 他人B, 中央) の分け方の数を重みにする。
//   4人戦: 中央。他3人について同様（ペア表を使った meet-in-the-middle）。
// 未知タイルは最大16枚なので、未知タイル内の位置をビットにしたマスク（<65536）で配列を直接引く。
var TG = (typeof window!=='undefined'?window:globalThis).TG = (typeof window!=='undefined'?window:globalThis).TG || {};

(function () {
  'use strict';

  // ---------------------------------------------------------------- 小道具
  function tkey(t) { return t.c + t.n; }
  function cmp(a, b) {
    if (a.n !== b.n) return a.n - b.n;
    var o = { R: 0, B: 1, Y: 2 };
    return o[a.c] - o[b.c];
  }
  function allTiles() {
    if (TG.Tiles && TG.Tiles.ALL) return TG.Tiles.ALL;
    var a = [];
    for (var n = 0; n <= 9; n++) {
      if (n === 5) a.push({ n: 5, c: 'Y' }, { n: 5, c: 'Y' });
      else a.push({ n: n, c: 'R' }, { n: n, c: 'B' });
    }
    return a;
  }
  function cardOf(id) {
    var c = TG.Cards && TG.Cards.byId(id);
    if (!c) throw new Error('TG.Solver: unknown card ' + id);
    return c;
  }
  // 答えの比較用キー（数値・文字列はそのまま、配列は JSON）
  function akey(a) {
    if (typeof a === 'number') return 'n' + a;
    if (typeof a === 'string') return 's' + a;
    return JSON.stringify(a);
  }
  function safeAnswer(card, hand, param) {
    try { return akey(card.answer(hand, card.choice ? param : null)); } catch (e) { return '!'; }
  }
  function popcount(x) { var k = 0; while (x) { x &= x - 1; k++; } return k; }

  // m ビット中 k ビットの組合せ（Gosper）を、ビット位置の並び（平坦化）で返す。キャッシュ。
  var combCache = {};
  function combos(m, k) {
    var ck = m + ':' + k;
    if (combCache[ck]) return combCache[ck];
    var list = [];
    if (k === 0) list.push(0);
    else if (k <= m) {
      var c = (1 << k) - 1, lim = 1 << m;
      while (c < lim) {
        list.push(c);
        var u = c & -c, v = c + u;
        c = v + (((v ^ c) / u) >> 2);
      }
    }
    var pos = new Int8Array(list.length * k);
    for (var i = 0; i < list.length; i++) {
      var x = list[i], j = 0;
      for (var b = 0; b < m; b++) if (x & (1 << b)) pos[i * k + j++] = b;
    }
    return (combCache[ck] = { count: list.length, k: k, pos: pos });
  }

  // ---------------------------------------------------------------- 空間（未知タイル × 手の枚数）
  // tiles: 未知タイル（ソート済み）, subMask/subVis: 物理的な k 枚組とその見た目ID, visHands/visKeys
  var spaceCache = {};
  function getSpace(unknown, k) {
    var sig = unknown.map(tkey).join(',') + '|' + k;
    if (spaceCache[sig]) return spaceCache[sig];
    var n = unknown.length;
    var cb = combos(n, k);
    var subMask = new Int32Array(cb.count), subVis = new Int32Array(cb.count);
    var visOf = new Int32Array(1 << n).fill(-1);
    var visIndex = {}, visHands = [], visKeys = [], visCount = [];
    for (var i = 0; i < cb.count; i++) {
      var mask = 0, hand = [], keys = [];
      for (var j = 0; j < k; j++) {
        var p = cb.pos[i * k + j];
        mask |= 1 << p;
        hand.push(unknown[p]);
        keys.push(tkey(unknown[p]));
      }
      var key = keys.join(',');
      var v = visIndex[key];
      if (v === undefined) {
        v = visIndex[key] = visHands.length;
        visHands.push(hand.map(function (t) { return { n: t.n, c: t.c }; }));
        visKeys.push(key);
        visCount.push(0);
      }
      visCount[v]++;
      subMask[i] = mask; subVis[i] = v; visOf[mask] = v;
    }
    var sp = { n: n, k: k, full: (1 << n) - 1, tiles: unknown, subMask: subMask, subVis: subVis, visOf: visOf,
               visHands: visHands, visKeys: visKeys, visCount: visCount, visIndex: visIndex };
    // キャッシュは小さく保つ
    var keys = Object.keys(spaceCache);
    if (keys.length > 16) delete spaceCache[keys[0]];
    spaceCache[sig] = sp;
    return sp;
  }

  function unknownTiles(ownHand) {
    var used = {};
    (ownHand || []).forEach(function (t) { var k = tkey(t); used[k] = (used[k] || 0) + 1; });
    var out = [];
    allTiles().slice().sort(cmp).forEach(function (t) {
      var k = tkey(t);
      if (used[k]) { used[k]--; return; }
      out.push({ n: t.n, c: t.c });
    });
    return out;
  }

  // 見た目ごとに、プレイヤー p の公開済みの答えと矛盾しないか（Uint8Array）
  function allowedVis(sp, log, players, ansCache) {
    var res = {};
    players.forEach(function (p) { res[p] = new Uint8Array(sp.visHands.length).fill(1); });
    (log || []).forEach(function (e, ei) {
      if (!e || e.type !== 'ask' || !e.answers) return;
      var targets = players.filter(function (p) { return e.answers[p] !== undefined && e.answers[p] !== null; });
      if (!targets.length) return;
      var card = cardOf(e.cardId);
      var ck = ei + ':' + e.cardId + ':' + e.param;
      var keys = ansCache[ck];
      if (!keys) {
        keys = ansCache[ck] = new Array(sp.visHands.length);
        for (var v = 0; v < sp.visHands.length; v++) keys[v] = safeAnswer(card, sp.visHands[v], e.param);
      }
      targets.forEach(function (p) {
        var want = akey(e.answers[p]), ok = res[p];
        for (var v = 0; v < keys.length; v++) if (ok[v] && keys[v] !== want) ok[v] = 0;
      });
    });
    return res;
  }

  function maskTable(sp, okVis) {
    var t = new Uint8Array(1 << sp.n);
    for (var i = 0; i < sp.subMask.length; i++) if (okVis[sp.subVis[i]]) t[sp.subMask[i]] = 1;
    return t;
  }

  function makeCands(sp, wByVis) {
    var out = [];
    for (var v = 0; v < sp.visHands.length; v++) {
      if (wByVis[v] > 0) out.push({ hand: sp.visHands[v].map(function (t) { return { n: t.n, c: t.c }; }), weight: wByVis[v] });
    }
    return out;
  }

  function individualCands(sp, okVis) {
    var w = new Float64Array(sp.visHands.length);
    for (var v = 0; v < w.length; v++) if (okVis[v]) w[v] = sp.visCount[v];
    return makeCands(sp, w);
  }

  function parseTarget(view, observerIdx, targetSpec) {
    if (targetSpec === 'center' || (targetSpec && targetSpec.type === 'center')) return 'center';
    if (typeof targetSpec === 'number') return targetSpec;
    if (targetSpec && typeof targetSpec.player === 'number') return targetSpec.player;
    return view.numPlayers === 2 ? 1 - observerIdx : 'center';
  }

  // ---------------------------------------------------------------- candidates
  var P12 = null;   // 4人戦用の作業領域（65536）

  function candidates(view, observerIdx, targetSpec) {
    var np = view.numPlayers || (view.players ? view.players.length : 2);
    var me = view.players[observerIdx];
    if (!me || !me.hand) throw new Error('TG.Solver: observer hand is not visible');
    var k = np === 4 ? 4 : 5;
    // 手を各自で選ぶモードでは、相手は自分用の20枚から選んでいるので、自分の手は手がかりにならない
    var unknown = unknownTiles(view.rules && view.rules.handMode === 'pick' ? [] : me.hand);
    var sp = getSpace(unknown, k);
    var target = parseTarget(view, observerIdx, targetSpec);
    var others = [];
    for (var p = 0; p < np; p++) if (p !== observerIdx) others.push(p);
    var ansCache = {};
    var w = new Float64Array(sp.visHands.length);
    var okBy, ctxOthers;

    if (target !== 'center') {
      // 対象プレイヤーの手牌（2人戦。3〜4人戦で指定された場合は、その人単独の制約だけで近似）
      okBy = allowedVis(sp, view.log, [target], ansCache);
      var ok = okBy[target];
      for (var v = 0; v < w.length; v++) if (ok[v]) w[v] = sp.visCount[v];
      // 2人戦: 自分が外した／当てた宣言
      if (np === 2) {
        (view.log || []).forEach(function (e) {
          if (!e || e.type !== 'declare' || e.by !== observerIdx || !e.guessKey) return;
          var gv = sp.visIndex[e.guessKey];
          if (e.correct) { for (var v = 0; v < w.length; v++) if (v !== gv) w[v] = 0; }
          else if (gv !== undefined) w[gv] = 0;
        });
      }
      ctxOthers = [{ idx: target, cands: null }];
      var res = makeCands(sp, w);
      ctxOthers[0].cands = res;
      return attachCtx(res, { numPlayers: np, observer: observerIdx, target: target, others: ctxOthers });
    }

    // 中央
    okBy = allowedVis(sp, view.log, others, ansCache);
    var tabs = others.map(function (p) { return maskTable(sp, okBy[p]); });
    var full = sp.full, cnt, pos, i, j, q, rest, bits, m2, c;
    var bitsOf = new Int32Array(16);
    var wMask = new Float64Array(sp.subMask.length); // 中央の物理組ごとの重み（subMask の添字）

    if (np === 3) {
      var tA = tabs[0], tB = tabs[1], cb = combos(10, 5), idxOf = indexOfMask(sp);
      cnt = cb.count; pos = cb.pos;
      for (i = 0; i < sp.subMask.length; i++) {
        var m1 = sp.subMask[i];
        if (!tA[m1]) continue;
        rest = full ^ m1; bits = 0;
        for (q = 0; q < sp.n; q++) if (rest & (1 << q)) bitsOf[bits++] = 1 << q;
        for (j = 0; j < cnt; j++) {
          m2 = bitsOf[pos[j * 5]] | bitsOf[pos[j * 5 + 1]] | bitsOf[pos[j * 5 + 2]] | bitsOf[pos[j * 5 + 3]] | bitsOf[pos[j * 5 + 4]];
          if (tB[m2]) wMask[idxOf[rest ^ m2]]++;
        }
      }
    } else if (np === 4) {
      var t1 = tabs[0], t2 = tabs[1], t3 = tabs[2], cb4 = combos(12, 4), idx4 = indexOfMask(sp);
      cnt = cb4.count; pos = cb4.pos;
      if (!P12) P12 = new Float64Array(1 << 16); else P12.fill(0);
      // P12[m1|m2] = 他人1・他人2 の分け方の数
      for (i = 0; i < sp.subMask.length; i++) {
        var a = sp.subMask[i];
        if (!t1[a]) continue;
        rest = full ^ a; bits = 0;
        for (q = 0; q < sp.n; q++) if (rest & (1 << q)) bitsOf[bits++] = 1 << q;
        for (j = 0; j < cnt; j++) {
          m2 = bitsOf[pos[j * 4]] | bitsOf[pos[j * 4 + 1]] | bitsOf[pos[j * 4 + 2]] | bitsOf[pos[j * 4 + 3]];
          if (t2[m2]) P12[a | m2]++;
        }
      }
      // 中央 c ごとに 他人3 の手 m3 を選び、残り8枚を P12 で数える
      for (i = 0; i < sp.subMask.length; i++) {
        c = sp.subMask[i];
        rest = full ^ c; bits = 0;
        for (q = 0; q < sp.n; q++) if (rest & (1 << q)) bitsOf[bits++] = 1 << q;
        var s = 0;
        for (j = 0; j < cnt; j++) {
          var m3 = bitsOf[pos[j * 4]] | bitsOf[pos[j * 4 + 1]] | bitsOf[pos[j * 4 + 2]] | bitsOf[pos[j * 4 + 3]];
          if (t3[m3]) s += P12[rest ^ m3];
        }
        wMask[i] = s;
      }
      void idx4;
    }
    for (i = 0; i < sp.subMask.length; i++) w[sp.subVis[i]] += wMask[i];
    // 重みを約分（巨大になりすぎないよう、最大公約数で割る）
    var res2 = makeCands(sp, reduceWeights(w));
    ctxOthers = others.map(function (p) { return { idx: p, cands: individualCands(sp, okBy[p]) }; });
    return attachCtx(res2, { numPlayers: np, observer: observerIdx, target: 'center', others: ctxOthers });
  }

  var idxCache = typeof WeakMap !== 'undefined' ? new WeakMap() : null;
  function indexOfMask(sp) {
    if (sp._idx) return sp._idx;
    var t = new Int32Array(1 << sp.n).fill(-1);
    for (var i = 0; i < sp.subMask.length; i++) t[sp.subMask[i]] = i;
    sp._idx = t;
    void idxCache;
    return t;
  }

  function gcd(a, b) { while (b) { var t = a % b; a = b; b = t; } return a; }
  function reduceWeights(w) {
    var g = 0;
    for (var i = 0; i < w.length; i++) if (w[i] > 0) { g = gcd(w[i], g); if (g === 1) break; }
    if (g > 1) for (i = 0; i < w.length; i++) w[i] /= g;
    return w;
  }

  // 候補の各要素に、bestQuestions 用の文脈を見えない形で付ける（filter しても残る）
  function attachCtx(cands, ctx) {
    for (var i = 0; i < cands.length; i++) {
      Object.defineProperty(cands[i], '_ctx', { value: ctx, enumerable: false, writable: true, configurable: true });
    }
    return cands;
  }

  // ---------------------------------------------------------------- filter / 情報量
  function filter(cands, cardId, param, answer) {
    var card = cardOf(cardId), want = akey(answer);
    return cands.filter(function (c) { return safeAnswer(card, c.hand, param) === want; });
  }

  function wOf(c) { return c.weight == null ? 1 : c.weight; }

  function expectedInfo(cands, cardId, param) {
    if (!cands || cands.length < 2) return 0;
    var card = cardOf(cardId);
    var dist = {}, total = 0;
    for (var i = 0; i < cands.length; i++) {
      var w = wOf(cands[i]);
      if (!(w > 0)) continue;
      var k = safeAnswer(card, cands[i].hand, param);
      dist[k] = (dist[k] || 0) + w;
      total += w;
    }
    if (!(total > 0)) return 0;
    var h = 0;
    for (var key in dist) { var p = dist[key] / total; h -= p * Math.log2(p); }
    return h < 1e-12 ? 0 : h;
  }

  function entropy(cands) {
    var total = 0, h = 0, i;
    for (i = 0; i < cands.length; i++) total += wOf(cands[i]);
    if (!(total > 0)) return 0;
    for (i = 0; i < cands.length; i++) { var p = wOf(cands[i]) / total; if (p > 0) h -= p * Math.log2(p); }
    return h;
  }

  function totalWeight(cands) {
    var t = 0;
    for (var i = 0; i < cands.length; i++) t += wOf(cands[i]);
    return t;
  }

  // 最有力候補と確率
  function mostLikely(cands) {
    var best = null, t = 0;
    for (var i = 0; i < cands.length; i++) { t += wOf(cands[i]); if (!best || wOf(cands[i]) > wOf(best)) best = cands[i]; }
    return best ? { hand: best.hand, weight: wOf(best), prob: t > 0 ? wOf(best) / t : 0 } : null;
  }

  // 各位置ごとの { タイルkey: 重み合計 }（メモ帳の自動メモ用）
  function posMatrix(cands) {
    var n = 0, i, j;
    for (i = 0; i < cands.length; i++) if (cands[i].hand.length > n) n = cands[i].hand.length;
    var out = [];
    for (j = 0; j < n; j++) out.push({});
    for (i = 0; i < cands.length; i++) {
      var h = cands[i].hand, w = wOf(cands[i]);
      for (j = 0; j < h.length; j++) { var k = tkey(h[j]); out[j][k] = (out[j][k] || 0) + w; }
    }
    return out;
  }

  // 場のカード（選択式は各 param）を期待情報量の降順で返す: [{cardId, param, bits}]
  // 2人戦: 相手の候補に対する答えのエントロピー。
  // 3〜4人戦: 中央は答えないので、他プレイヤー各人の候補（単独の制約で近似）に対する情報量の合計で評価する。
  function bestQuestions(cands, fieldCardIds, numPlayers) {
    var ctx = cands && cands.length ? cands[0]._ctx : null;
    var np = numPlayers || (ctx && ctx.numPlayers) || 2;
    var out = [];
    (fieldCardIds || []).forEach(function (id) {
      var card = TG.Cards && TG.Cards.byId(id);
      if (!card) return;
      var params = card.choice ? card.choice.slice() : [null];
      params.forEach(function (p) {
        var bits;
        if (np >= 3 && ctx && ctx.target === 'center') {
          if (!cands || cands.length < 2) bits = 0;
          else {
            bits = 0;
            ctx.others.forEach(function (o) { bits += expectedInfo(o.cands, id, p); });
          }
        } else {
          bits = expectedInfo(cands, id, p);
        }
        out.push({ cardId: id, param: p, bits: bits });
      });
    });
    out.sort(function (a, b) { return b.bits - a.bits || a.cardId - b.cardId; });
    return out;
  }

  TG.Solver = {
    candidates: candidates,
    filter: filter,
    expectedInfo: expectedInfo,
    posMatrix: posMatrix,
    bestQuestions: bestQuestions,
    entropy: entropy,
    totalWeight: totalWeight,
    mostLikely: mostLikely,
    answerKey: akey,
    _unknownTiles: unknownTiles,
    _popcount: popcount
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = TG.Solver;
})();
