/* TG.SolverMulti — 3〜4人戦の「中央の伏せタイル」推理（厳密な重み付き）
 *   設計: research/r11_multisolver.md
 *
 * TG.SolverMulti.candidates(view, observerIdx, opts?) -> [{hand, key, weight}]  （weight 降順）
 *   weight = 「観測者の手牌を除いた残りタイルを、他プレイヤーの手牌と中央に配る物理的な配り方」
 *            のうち、ログの全回答（他人の答え・共有カードの答え）と整合する数（整数）。
 *   黄5は物理的に2枚を区別して数えるので、黄5の重み補正も自動的に入る。
 *   2人戦で呼ばれた場合は「相手の手牌」を同じ方法で返す（Solver と互換の重み）。
 *
 * TG.SolverMulti.sample(view, observerIdx, n, rng?) -> [{center, hands:{idx:Hand}}]
 *   全ログと整合する配り方を事後分布どおりに n 個サンプリング（厳密サンプリング）。
 *
 * TG.SolverMulti.evaluate(view, observerIdx, [{cardId, param}], opts?) -> [{cardId, param, bits}]
 *   場の全質問をまとめて評価（推奨。build と中央サンプルを共有するので速い）。
 * TG.SolverMulti.expectedInfo(view, observerIdx, cardId, param, opts?) -> bits
 *   「observerIdx がこのカードを聞いたら、中央について何ビット分かるか」= I(中央; 回答の組)。
 *   中央の候補が少なければ厳密、多ければ中央をサンプリングして近似（Rao-Blackwell 化）。
 *
 * 依存: TG.Tiles.ALL（ソート済み20枚）, TG.Cards.byId / isShared / answerKey
 */
var TG = (typeof window !== 'undefined' ? window : globalThis).TG = (typeof window !== 'undefined' ? window : globalThis).TG || {};

(function () {
  'use strict';

  var Y_A = -1, Y_B = -1;          // 黄5の物理インデックス（TG.Tiles.ALL 上）
  var ALLT = null;
  var MEMB = null;                  // Uint8Array(1<<20): ビット j = 他プレイヤー slot j の手として整合

  function init() {
    if (ALLT) return;
    ALLT = TG.Tiles.ALL;
    for (var i = 0; i < ALLT.length; i++) {
      if (ALLT[i].c === 'Y') { if (Y_A < 0) Y_A = i; else Y_B = i; }
    }
    MEMB = new Uint8Array(1 << ALLT.length);
  }

  // 黄5の物理差を消した正規マスク（同じ見た目なら同じ値）
  function canon(m) {
    if ((m >> Y_B & 1) && !(m >> Y_A & 1)) return m ^ (1 << Y_B) ^ (1 << Y_A);
    return m;
  }

  // ALL はソート済みなのでインデックス順に取れば昇順の手牌になる
  function handOf(m) {
    var h = [];
    for (var i = 0; i < ALLT.length; i++) if (m >> i & 1) h.push(ALLT[i]);
    return h;
  }
  function keyOf(m) {
    var s = [];
    for (var i = 0; i < ALLT.length; i++) if (m >> i & 1) s.push(ALLT[i].c + ALLT[i].n);
    return s.join(',');
  }

  function bitsOf(m) {
    var b = [];
    for (var i = 0; i < 20; i++) if (m >> i & 1) b.push(1 << i);
    return b;
  }

  // mask の k 元部分集合を列挙（cb(sub)）
  function forEachK(mask, k, cb) {
    var b = bitsOf(mask), n = b.length;
    if (k > n) return;
    if (k === 0) { cb(0); return; }
    (function rec(start, left, acc) {
      if (left === 0) { cb(acc); return; }
      for (var i = start; i <= n - left; i++) rec(i + 1, left - 1, acc | b[i]);
    })(0, k, 0);
  }

  function handSize(numPlayers) { return numPlayers === 4 ? 4 : 5; }

  function ansKey(a) { return TG.Cards.answerKey ? TG.Cards.answerKey(a) : JSON.stringify(a); }

  // 観測者の手牌（物理マスク）
  function myMask(hand) {
    var used = 0;
    for (var t = 0; t < hand.length; t++) {
      for (var i = 0; i < ALLT.length; i++) {
        if (!(used >> i & 1) && ALLT[i].n === hand[t].n && ALLT[i].c === hand[t].c) { used |= 1 << i; break; }
      }
    }
    return used;
  }

  // プレイヤー j についてログが課す制約 [{card, param, key}]
  function constraintsFor(log, j) {
    var out = [];
    (log || []).forEach(function (e) {
      if (e.type !== 'ask' || !e.answers) return;
      if (!Object.prototype.hasOwnProperty.call(e.answers, j)) return;
      out.push({ card: TG.Cards.byId(e.cardId), param: e.param, key: ansKey(e.answers[j]) });
    });
    return out;
  }

  function consistent(hand, cons) {
    for (var i = 0; i < cons.length; i++) {
      var c = cons[i];
      if (ansKey(c.card.answer(hand, c.param)) !== c.key) return false;
    }
    return true;
  }

  // 観測者自身が外した宣言（3〜4人戦。ログに guessKey があれば利用、なければ opts.excludeKeys）
  function excludedKeys(view, obs, opts) {
    var ex = {};
    (view.log || []).forEach(function (e) {
      if (e.type === 'declare' && e.by === obs && !e.correct && e.guessKey) ex[e.guessKey] = 1;
    });
    ((opts && opts.excludeKeys) || []).forEach(function (k) { ex[k] = 1; });
    return ex;
  }

  /* ---------- 中核: 層ごとの畳み込み ----------
   * U = 観測者以外の全タイル。他プレイヤー o_1..o_m の順に「使用済みマスク -> 配り方の数」を伸ばす。
   * 最後に 中央 = U \ 使用済み。2人戦は相手1人だけを配り、残り10枚は（使わないので）制約なし。
   */
  function build(view, obs) {
    init();
    var np = view.numPlayers, k = handSize(np);
    var me = view.players[obs].hand;
    var U = ((1 << ALLT.length) - 1) ^ myMask(me);
    var others = [];
    for (var j = 0; j < np; j++) if (j !== obs) others.push(j);

    // 各プレイヤーの整合手（物理マスク）を列挙。見た目ごとにキャッシュ。
    var slots = others.map(function (j, s) {
      var cons = constraintsFor(view.log, j), memo = new Map(), list = [];
      forEachK(U, k, function (m) {
        var cm = canon(m), ok = memo.get(cm);
        if (ok === undefined) { ok = consistent(handOf(m), cons); memo.set(cm, ok); }
        if (ok) list.push(m);
      });
      return { idx: j, list: list, cons: cons, bit: 1 << s };
    });
    // 制約の強い（候補の少ない）人から畳み込む
    slots.sort(function (a, b) { return a.list.length - b.list.length; });
    slots.forEach(function (s, i) { s.bit = 1 << i; for (var t = 0; t < s.list.length; t++) MEMB[s.list[t]] |= s.bit; });

    var layers = [new Map([[0, 1]])], ops = 0;
    var target = np === 2 ? 1 : slots.length;   // 2人戦は相手だけ
    for (var si = 0; si < target; si++) {
      var s = slots[si], D = layers[si], N = new Map();
      var freeSubsets = 0;
      D.forEach(function (c, m) {
        var free = U & ~m;
        // |D|*|A_j| と |D|*C(free,k) の安い方を選べるが、実測で後者が常に十分速いので後者のみ
        forEachK(free, k, function (S) {
          freeSubsets++;
          if (MEMB[S] & s.bit) { var nm = m | S; N.set(nm, (N.get(nm) || 0) + c); }
        });
      });
      ops += freeSubsets;
      layers.push(N);
    }
    return { U: U, k: k, np: np, slots: slots, layers: layers, ops: ops, obs: obs };
  }

  function cleanup(ctx) {
    ctx.slots.forEach(function (s) { for (var t = 0; t < s.list.length; t++) MEMB[s.list[t]] = 0; });
  }

  // 最終層 -> 対象（中央 or 2人戦の相手手牌）の物理マスク -> 重み
  function targetWeights(ctx) {
    var last = ctx.layers[ctx.layers.length - 1], out = new Map();
    last.forEach(function (c, m) {
      var t = ctx.np === 2 ? m : (ctx.U & ~m);
      out.set(t, (out.get(t) || 0) + c);
    });
    return out;
  }

  function candidates(view, obs, opts) {
    var ctx = build(view, obs);
    try {
      var tw = targetWeights(ctx), ex = excludedKeys(view, obs, opts), byKey = new Map();
      tw.forEach(function (w, m) {
        var cm = canon(m), e = byKey.get(cm);
        if (e) e.weight += w;
        else byKey.set(cm, { hand: handOf(cm), key: keyOf(cm), weight: w });
      });
      var res = [];
      byKey.forEach(function (e) { if (!ex[e.key]) res.push(e); });
      res.sort(function (a, b) { return b.weight - a.weight || (a.key < b.key ? -1 : 1); });
      if (opts && opts.stats) opts.stats.ops = ctx.ops, opts.stats.perPlayer = ctx.slots.map(function (s) { return [s.idx, s.list.length]; });
      return res;
    } finally { cleanup(ctx); }
  }

  /* ---------- 厳密サンプリング（後ろ向き） ---------- */
  function pickWeighted(items, total, rng) {
    var r = rng() * total;
    for (var i = 0; i < items.length; i++) { r -= items[i][1]; if (r < 0) return items[i][0]; }
    return items[items.length - 1][0];
  }

  function sampleFrom(ctx, n, rng) {
    var L = ctx.layers, last = L[L.length - 1], items = [], tot = 0;
    last.forEach(function (c, m) { items.push([m, c]); tot += c; });
    var out = [];
    if (!tot) return out;
    for (var t = 0; t < n; t++) {
      var m = pickWeighted(items, tot, rng), hands = {}, used = m;
      for (var li = L.length - 1; li >= 1; li--) {
        var s = ctx.slots[li - 1], prev = L[li - 1], opts = [], pt = 0;
        forEachK(m, ctx.k, function (S) {
          if (!(MEMB[S] & s.bit)) return;
          var c = prev.get(m ^ S);
          if (c) { opts.push([S, c]); pt += c; }
        });
        var S = pickWeighted(opts, pt, rng);
        hands[s.idx] = handOf(S);
        m ^= S;
      }
      out.push({ center: ctx.np === 2 ? null : handOf(ctx.U & ~used), hands: hands });
    }
    return out;
  }

  function sample(view, obs, n, rng) {
    var ctx = build(view, obs);
    try { return sampleFrom(ctx, n, rng || Math.random); } finally { cleanup(ctx); }
  }

  /* ---------- 質問の期待情報量（中央について） ----------
   * I(中央; 回答の組) = H(Σ_C p(C) p(A|C)) − Σ_C p(C) H(p(A|C))
   * p(A|C) は中央 C を固定して残りを他人に配る全通りを列挙して厳密に求める。
   * C の個数が maxCenters 以下なら全部、多ければ事後分布から maxCenters 個サンプリング。
   */
  function entropy(map, tot) {
    var h = 0;
    map.forEach(function (w) { if (w > 0) { var p = w / tot; h -= p * Math.log2(p); } });
    return h;
  }

  // 中央 C を固定したときの「残りを他人に配る」分割の列挙 or サンプリング。
  // 厳密列挙の数が splitLimit を超えるときは一様ランダム分割の棄却サンプリング（splitSamples 個）。
  function splitsFor(ctx, C, opts, rng) {
    var slots = ctx.slots, k = ctx.k, R = ctx.U & ~C, out = [];
    var nSplit = slots.length === 2 ? 252 : 34650;           // C(10,5) / C(12,4)*C(8,4)
    if (nSplit <= (opts.splitLimit || 3000)) {
      (function rec(si, free, acc) {
        if (si === slots.length - 1) { if (MEMB[free] & slots[si].bit) out.push(acc.concat(free)); return; }
        forEachK(free, k, function (S) { if (MEMB[S] & slots[si].bit) rec(si + 1, free ^ S, acc.concat(S)); });
      })(0, R, []);
      return out;
    }
    var b = bitsOf(R), want = opts.splitSamples || 150, tries = want * 30;
    for (var t = 0; t < tries && out.length < want; t++) {
      for (var i = b.length - 1; i > 0; i--) { var j = Math.floor(rng() * (i + 1)), x = b[i]; b[i] = b[j]; b[j] = x; }
      var sp = [], ok = true;
      for (var si = 0; si < slots.length && ok; si++) {
        var S = 0; for (var q = si * k; q < si * k + k; q++) S |= b[q];
        if (!(MEMB[S] & slots[si].bit)) ok = false; else sp.push(S);
      }
      if (ok) out.push(sp);
    }
    if (out.length < want / 3) { opts = Object.assign({}, opts, { splitLimit: 1e9 }); return splitsFor(ctx, C, opts, rng); }
    return out;
  }

  // 複数の質問をまとめて評価（ctx・中央サンプル・分割を共有）。questions: [{cardId, param}]
  function evaluate(view, obs, questions, opts) {
    opts = opts || {};
    var ctx = build(view, obs);
    try {
      var np = ctx.np, rng = opts.rng || Math.random;
      if (np === 2) throw new Error('SolverMulti.evaluate: 2人戦は TG.Solver を使う');
      var tw = targetWeights(ctx), cs = [], tot = 0;
      tw.forEach(function (w, m) { cs.push([m, w]); tot += w; });
      var res = questions.map(function (q) { return { cardId: q.cardId, param: q.param, bits: 0 }; });
      if (!tot) return res;
      var maxC = opts.maxCenters || (np === 4 ? 40 : 60), chosen;
      if (cs.length <= maxC) chosen = cs;
      else { chosen = []; for (var t = 0; t < maxC; t++) chosen.push([pickWeighted(cs, tot, rng), 1]); }
      var splits = chosen.map(function (cw) { return splitsFor(ctx, cw[0], opts, rng); });

      questions.forEach(function (q, qi) {
        var card = TG.Cards.byId(q.cardId), shared = TG.Cards.isShared(q.cardId, np), memo = new Map();
        // 回答者: 共有なら全員、非共有なら質問者（=観測者）以外。観測者自身の答えは既知なので不要。
        var resp = [];
        ctx.slots.forEach(function (s, i) { if (shared || s.idx !== obs) resp.push(i); });
        function ak(S) {
          var cm = canon(S), v = memo.get(cm);
          if (v === undefined) { v = ansKey(card.answer(handOf(cm), q.param)); memo.set(cm, v); }
          return v;
        }
        var marg = new Map(), condH = 0, wsum = 0;
        chosen.forEach(function (cw, ci) {
          var sp = splits[ci], n = sp.length;
          if (!n) return;
          var dist = new Map();
          for (var i = 0; i < n; i++) {
            var key = '';
            for (var r = 0; r < resp.length; r++) key += ak(sp[i][resp[r]]) + '|';
            dist.set(key, (dist.get(key) || 0) + 1);
          }
          var w = cw[1];
          condH += w * entropy(dist, n); wsum += w;
          dist.forEach(function (c, key) { marg.set(key, (marg.get(key) || 0) + w * c / n); });
        });
        res[qi].bits = wsum ? Math.max(0, entropy(marg, wsum) - condH / wsum) : 0;
      });
      return res;
    } finally { cleanup(ctx); }
  }

  function expectedInfo(view, obs, cardId, param, opts) {
    return evaluate(view, obs, [{ cardId: cardId, param: param }], opts)[0].bits;
  }

  TG.SolverMulti = {
    candidates: candidates,
    sample: sample,
    expectedInfo: expectedInfo,
    evaluate: evaluate,
    _build: build
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = TG.SolverMulti;
})();
