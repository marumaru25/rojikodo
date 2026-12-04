/* TG.AI — CPU思考（やさしい/ふつう/つよい）
 * TG.AI.decide(view, playerIdx, level) -> action | null
 *   view: TG.Game.viewFor(state, playerIdx) の結果
 *   level: 'easy' | 'normal' | 'hard'
 * 乱数は view.seed とログ長（＋playerIdx）から作る決定的RNG。同じ状況なら同じ手。
 */
var TG = (typeof window !== 'undefined' ? window : globalThis).TG = (typeof window !== 'undefined' ? window : globalThis).TG || {};

(function () {
  'use strict';

  var EPS = 1e-9;
  var EASY_BEST_2P = 0.45;    // やさしい(2人戦): 最善の質問を選ぶ確率

  // ---------- RNG ----------
  function mulberry32(a) {
    a = a >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      var t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function hashStr(s) {
    var h = 2166136261 >>> 0;
    s = String(s);
    for (var i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    return h >>> 0;
  }

  function makeRng(view, playerIdx) {
    var logLen = (view.log && view.log.length) || 0;
    var seed = hashStr(String(view.seed) + '|' + logLen + '|' + playerIdx + '|ai');
    if (TG.Tiles && typeof TG.Tiles.makeRng === 'function') {
      try {
        var r = TG.Tiles.makeRng(seed);
        if (typeof r === 'function') return r;
      } catch (e) { /* fallthrough */ }
    }
    return mulberry32(seed);
  }

  function pick(arr, rng) {
    return arr[Math.floor(rng() * arr.length) % arr.length];
  }

  // ---------- helpers ----------
  function cardDef(id) {
    return TG.Cards && TG.Cards.byId ? TG.Cards.byId(id) : null;
  }

  function handKey(hand) {
    if (TG.Tiles && TG.Tiles.handKey) return TG.Tiles.handKey(hand);
    return hand.map(function (t) { return t.c + t.n; }).join(',');
  }

  function targetSize(view) {
    return view.numPlayers === 4 ? 4 : 5;
  }

  // 2人戦: 相手の手牌 / 3〜4人戦: 中央
  function targetSpecFor(view, playerIdx) {
    if (view.numPlayers === 2) return 1 - playerIdx;
    return 'center';
  }

  // 自分が過去に外した宣言（2人戦のみ guessKey が公開）
  function wrongGuessKeys(view, playerIdx) {
    var keys = {};
    (view.log || []).forEach(function (e) {
      if (e && e.type === 'declare' && e.by === playerIdx && !e.correct && e.guessKey) keys[e.guessKey] = true;
    });
    return keys;
  }

  function getCandidates(view, playerIdx) {
    var cands = [];
    try {
      cands = TG.Solver.candidates(view, playerIdx, targetSpecFor(view, playerIdx)) || [];
    } catch (e) {
      cands = [];
    }
    var wrong = wrongGuessKeys(view, playerIdx);
    return cands.filter(function (c) {
      return c && c.hand && !wrong[handKey(c.hand)] && (c.weight == null || c.weight > 0);
    });
  }

  function weightOf(c) { return c.weight == null ? 1 : c.weight; }

  function bestCandidate(cands) {
    var best = null, total = 0;
    for (var i = 0; i < cands.length; i++) {
      var w = weightOf(cands[i]);
      total += w;
      if (!best || w > weightOf(best)) best = cands[i];
    }
    return { cand: best, prob: best && total > 0 ? weightOf(best) / total : 0 };
  }

  // 候補が0（矛盾）の場合の保険: 自分の手に無いタイルから適当な昇順の手を作る
  function fallbackGuess(view, playerIdx) {
    var size = targetSize(view);
    var me = view.players && view.players[playerIdx];
    var mine = (view.rules && view.rules.handMode === 'pick') ? [] : ((me && me.hand) || []);
    var used = {};
    mine.forEach(function (t) { var k = t.c + t.n; used[k] = (used[k] || 0) + 1; });
    var all = (TG.Tiles && TG.Tiles.ALL) ? TG.Tiles.ALL.slice() : defaultAll();
    var pool = [];
    all.forEach(function (t) {
      var k = t.c + t.n;
      if (used[k]) { used[k]--; return; }
      pool.push({ n: t.n, c: t.c });
    });
    var hand = pool.slice(0, size);
    return TG.Tiles && TG.Tiles.sort ? TG.Tiles.sort(hand) : hand;
  }

  function defaultAll() {
    var a = [];
    for (var n = 0; n <= 9; n++) {
      if (n === 5) { a.push({ n: 5, c: 'Y' }, { n: 5, c: 'Y' }); continue; }
      a.push({ n: n, c: 'R' }, { n: n, c: 'B' });
    }
    return a;
  }

  function cloneHand(hand) {
    return hand.map(function (t) { return { n: t.n, c: t.c }; });
  }

  function declareAction(view, playerIdx, cands) {
    var b = bestCandidate(cands);
    var guess = b.cand ? cloneHand(b.cand.hand) : fallbackGuess(view, playerIdx);
    return { type: 'declare', by: playerIdx, guess: guess };
  }

  // 場のカードを (cardId, param) の全選択肢に展開
  function allOptions(field) {
    var out = [];
    (field || []).forEach(function (id) {
      var def = cardDef(id);
      if (def && def.choice && def.choice.length) {
        def.choice.forEach(function (p) { out.push({ cardId: id, param: p }); });
      } else {
        out.push({ cardId: id });
      }
    });
    return out;
  }

  // 情報量で評価済みの選択肢 [{cardId, param, bits}] 降順
  function rankedQuestions(view, cands) {
    var field = view.field || [];
    var list = null;
    if (cands.length && TG.Solver && typeof TG.Solver.bestQuestions === 'function') {
      try { list = TG.Solver.bestQuestions(cands, field.slice(), view.numPlayers); } catch (e) { list = null; }
    }
    if (!list && cands.length && TG.Solver && typeof TG.Solver.expectedInfo === 'function') {
      try {
        list = allOptions(field).map(function (o) {
          return { cardId: o.cardId, param: o.param, bits: TG.Solver.expectedInfo(cands, o.cardId, o.param) };
        });
      } catch (e) { list = null; }
    }
    if (!list) list = allOptions(field).map(function (o) { return { cardId: o.cardId, param: o.param, bits: 0 }; });
    // 場にあるカードだけ、param を正規化
    list = list.filter(function (q) { return q && field.indexOf(q.cardId) >= 0; }).map(normalizeQ);
    list.sort(function (a, b) { return (b.bits || 0) - (a.bits || 0); });
    return list;
  }

  function normalizeQ(q) {
    var def = cardDef(q.cardId);
    var out = { cardId: q.cardId, bits: q.bits || 0 };
    if (def && def.choice && def.choice.length) {
      out.param = def.choice.indexOf(q.param) >= 0 ? q.param : def.choice[0];
    }
    return out;
  }

  function askAction(playerIdx, q, rng) {
    var a = { type: 'ask', by: playerIdx, cardId: q.cardId };
    var def = cardDef(q.cardId);
    if (def && def.choice && def.choice.length) {
      a.param = (q.param != null && def.choice.indexOf(q.param) >= 0) ? q.param : pick(def.choice, rng);
    }
    return a;
  }

  // ---------- main ----------
  function decide(view, playerIdx, level) {
    if (!view || view.phase === 'over' || view.turn !== playerIdx) return null;
    var me = view.players && view.players[playerIdx];
    if (me && me.eliminated) return null;
    level = (level === 'easy' || level === 'hard') ? level : (level === 'normal' ? 'normal' : 'normal');

    var rng = makeRng(view, playerIdx);
    var twoP = view.numPlayers === 2;
    if (!twoP) return decideMulti(view, playerIdx, level, rng);
    var cands = getCandidates(view, playerIdx);
    var n = cands.length;

    // 2人戦 lastChance → 必ず宣言
    if (view.phase === 'lastChance') return declareAction(view, playerIdx, cands);
    // 場が空 → 宣言のみ
    if (!view.field || view.field.length === 0) return declareAction(view, playerIdx, cands);

    // 宣言判断
    if (n === 1) return declareAction(view, playerIdx, cands);
    if (level === 'hard' && n > 1) {
      var b = bestCandidate(cands);
      if (twoP && n <= 2 && b.prob >= 0.5 - EPS) return declareAction(view, playerIdx, cands);
    }

    // 質問選択
    var ranked = rankedQuestions(view, cands);
    var useful = ranked.filter(function (q) { return q.bits > EPS; });

    // 2人戦で役に立つ質問が無い（場のカードでは候補を区別できない）
    if (twoP && n > 1 && useful.length === 0 && level !== 'easy') {
      var deckLeft = (view.deck || []).length;
      // 候補が少ない／山札が尽きた → 最有力で宣言（外れても候補が1つ減る）
      if (n <= 2 || deckLeft === 0) return declareAction(view, playerIdx, cands);
      // それ以外は場を入れ替えるため「捨て質問」: 自分の手を明かさない非共有カードを優先
      var nonShared = ranked.filter(function (x) { return !isShared(x.cardId, view.numPlayers); });
      return askAction(playerIdx, pick(nonShared.length ? nonShared : ranked, rng), rng);
    }

    var pool = useful.length ? useful : ranked;
    var q;
    if (level === 'easy') {
      // 初心者: たまに良い質問、たいていは思いつき（2人戦で つよい 相手に1割くらい勝てる強さ）
      q = rng() < EASY_BEST_2P ? pool[0] : pick(pool, rng);
    } else if (level === 'normal') {
      q = rng() < 0.7 ? pool[0] : pick(pool, rng);
    } else {
      if (twoP) pool = scoreHard2p(view, playerIdx, cands, ranked);
      // 同点の最善手はRNGで決定的に選ぶ
      var top = pool[0].score != null ? pool[0].score : pool[0].bits;
      var ties = pool.filter(function (x) { return Math.abs((x.score != null ? x.score : x.bits) - top) < 1e-6; });
      q = pick(ties, rng);
    }
    return askAction(playerIdx, q, rng);
  }

  // ======================================================================
  // 3〜4人戦（当てる対象は中央）
  //   候補: TG.Solver.candidates(view, i, 'center') は他人の答え（共有カード・4人戦の全カード）
  //         まで使った厳密な重み（TG.SolverMulti.candidates と一致することをテストで確認）。
  //   質問: ふつう/つよい は TG.SolverMulti.evaluate = I(中央; 回答の組)。
  //         ログに質問が1つも無い初手だけは計算が重い(4人戦で約100ms)ので Solver.bestQuestions の近似。
  //   つよい: 共有カードは「自分の答え」が相手に漏れる分を引く（相対情報量）。
  //           宣言は1回きりなので、相手に先に解かれそうな度合い（脅威）を見て勝負どころを決める。
  //   やさしい: 初心者のように「自分の質問」と「直近1巡」の答えしか覚えていない。質問はランダム。
  // ======================================================================
  var MULTI = {
    easy: { declareP: 0.75, best: 0 },
    normal: { declareP: 0.85, best: 0.7 },
    hard: { declareP: 0.9, best: 1 }
  };
  var LEAK_W = 0.6;          // つよい: 共有カードで自分の答えが漏らす情報の重み
  var EXACT_MAX = 700;       // これより候補が多いと質問評価は近似
  var BUDGET_MS = 150;       // 1手の思考の上限目安

  function asksIn(log) {
    var c = 0;
    for (var i = 0; i < (log || []).length; i++) if (log[i] && log[i].type === 'ask') c++;
    return c;
  }

  // やさしい用: 覚えている答えだけ残したビュー（自分の質問＋直近 (人数-1) 回の質問）
  function forgetfulView(view, playerIdx) {
    var log = view.log || [], keep = [], recent = view.numPlayers - 1, seen = 0;
    for (var i = log.length - 1; i >= 0; i--) {
      var e = log[i];
      if (!e || e.type !== 'ask') { keep.push(e); continue; }
      if (e.by === playerIdx || seen < recent) keep.push(e);
      seen++;
    }
    keep.reverse();
    var v = {};
    for (var k in view) if (Object.prototype.hasOwnProperty.call(view, k)) v[k] = view[k];
    v.log = keep;
    return v;
  }

  function multiOptsFor(np) {
    return np === 4 ? { maxCenters: 16, splitSamples: 40 } : { maxCenters: 24, splitSamples: 60 };
  }

  // 中央についての期待情報量で質問を評価 [{cardId, param, bits}]（降順）
  function rankedQuestionsMulti(view, playerIdx, cands, exact, rng) {
    var field = view.field || [];
    var opts = allOptions(field), list = null;
    if (exact && cands.length > 1 && TG.SolverMulti && typeof TG.SolverMulti.evaluate === 'function') {
      try {
        var o = multiOptsFor(view.numPlayers);
        o.rng = rng;
        list = TG.SolverMulti.evaluate(view, playerIdx, opts, o);
      } catch (e) { list = null; }
    }
    if (!list) return rankedQuestions(view, cands);
    list = list.filter(function (q) { return q && field.indexOf(q.cardId) >= 0; }).map(normalizeQ);
    list.sort(function (a, b) { return (b.bits || 0) - (a.bits || 0) || a.cardId - b.cardId; });
    return list;
  }

  // 相手から見た「自分の手」の候補（自分が公開した答えだけで絞ったもの）
  function myPublicCands(view, playerIdx) {
    var np = view.numPlayers, other = (playerIdx + 1) % np;
    try {
      var fake = {};
      for (var k in view) if (Object.prototype.hasOwnProperty.call(view, k)) fake[k] = view[k];
      fake.players = view.players.map(function (p, i) {
        var q = {};
        for (var kk in p) if (Object.prototype.hasOwnProperty.call(p, kk)) q[kk] = p[kk];
        q.hand = i === other ? [] : (i === playerIdx ? null : p.hand);
        return q;
      });
      return TG.Solver.candidates(fake, other, playerIdx) || null;
    } catch (e) { return null; }
  }

  // つよい: score = 中央の情報量 − LEAK_W×(共有カードで自分の答えが相手に与える情報)
  function scoreHardMulti(view, playerIdx, ranked) {
    var pub = null, cache = {};
    function leak(q) {
      if (!isShared(q.cardId, view.numPlayers)) return 0;
      if (pub === null) pub = myPublicCands(view, playerIdx) || [];
      if (pub.length < 2) return 0;
      var k = q.cardId + '/' + q.param;
      if (cache[k] == null) {
        try { cache[k] = TG.Solver.expectedInfo(pub, q.cardId, q.param); } catch (e) { cache[k] = 0; }
      }
      return cache[k];
    }
    var out = ranked.filter(function (q) { return q.bits > EPS; }).map(function (q) {
      return { cardId: q.cardId, param: q.param, bits: q.bits, score: q.bits - LEAK_W * leak(q) };
    });
    if (!out.length) return ranked;
    out.sort(function (a, b) { return b.score - a.score || a.cardId - b.cardId; });
    return out;
  }

  // 次の自分の手番までに、他の誰かが正解宣言してしまう確率の見積もり
  function threatMulti(view, playerIdx, rng) {
    var np = view.numPlayers, foes = [];
    for (var j = 0; j < np; j++) {
      var pj = view.players[j];
      if (j !== playerIdx && pj && !pj.eliminated && !pj.declared) foes.push(j);
    }
    if (!foes.length || !TG.SolverMulti || !TG.SolverMulti.sample) return 0;
    var worlds;
    try { worlds = TG.SolverMulti.sample(view, playerIdx, np === 4 ? 1 : 2, rng); } catch (e) { return 0; }
    if (!worlds || !worlds.length) return 0;
    var probs = foes.map(function () { return 0; });
    worlds.forEach(function (w) {
      foes.forEach(function (j, fi) {
        try {
          var fake = {};
          for (var k in view) if (Object.prototype.hasOwnProperty.call(view, k)) fake[k] = view[k];
          fake.players = view.players.map(function (p, i) {
            var q = {};
            for (var kk in p) if (Object.prototype.hasOwnProperty.call(p, kk)) q[kk] = p[kk];
            q.hand = i === j ? cloneHand(w.hands[j]) : null;
            return q;
          });
          var c = TG.Solver.candidates(fake, j, 'center') || [];
          probs[fi] += bestCandidate(c).prob / worlds.length;
        } catch (e) { /* 無視 */ }
      });
    });
    // 相手は次の手番までにさらに情報を得る。確率が高い相手ほど宣言してくる
    var safe = 1;
    probs.forEach(function (p) {
      var q = p >= 0.35 ? Math.min(1, p * 1.25) : p * 0.4;
      safe *= 1 - q;
    });
    return 1 - safe;
  }

  function clock() {
    return (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
  }

  function decideMulti(view, playerIdx, level, rng) {
    var t0 = clock();
    var cfg = MULTI[level];
    var easy = level === 'easy';
    var seen = easy ? forgetfulView(view, playerIdx) : view;
    var cands = getCandidates(seen, playerIdx);
    var n = cands.length;

    if (!view.field || view.field.length === 0 || n <= 1) return declareAction(view, playerIdx, cands);

    // 宣言判断（1人1回。外れたら脱落）
    var b = bestCandidate(cands);
    if (b.prob >= cfg.declareP - EPS) return declareAction(view, playerIdx, cands);
    // 時間の保険: 端末が遅いときは重い追加計算（脅威の見積もり・厳密な質問評価）を省く
    if (level === 'hard' && b.prob >= 0.2 && clock() - t0 < BUDGET_MS * 0.35) {
      var T = threatMulti(view, playerIdx, rng);
      var pNext = b.prob + (1 - b.prob) * 0.55;    // 1手待ったときの見込み
      if (b.prob >= (1 - T) * pNext) return declareAction(view, playerIdx, cands);
    }

    // 質問選択
    // 候補が多い序盤は evaluate が重いので近似（Solver.bestQuestions）で済ませる
    var exact = !easy && asksIn(view.log) > 0 && n <= EXACT_MAX && clock() - t0 < BUDGET_MS * 0.35;
    var ranked = rankedQuestionsMulti(seen, playerIdx, cands, exact, rng);
    var useful = ranked.filter(function (q) { return q.bits > EPS; });
    var pool = useful.length ? useful : ranked;
    if (!pool.length) return declareAction(view, playerIdx, cands);
    var q;
    if (easy) q = pick(pool, rng);
    else if (level === 'normal') q = rng() < cfg.best ? pool[0] : pick(pool, rng);
    else {
      pool = scoreHardMulti(view, playerIdx, pool);
      var top = pool[0].score != null ? pool[0].score : pool[0].bits;
      var ties = pool.filter(function (x) { return Math.abs((x.score != null ? x.score : x.bits) - top) < 1e-6; });
      q = pick(ties, rng);
    }
    return askAction(playerIdx, q, rng);
  }

  function isShared(cardId, numPlayers) {
    var def = cardDef(cardId);
    if (!def) return false;
    if (TG.Cards && TG.Cards.isShared) return !!TG.Cards.isShared(def, numPlayers);
    return numPlayers === 4 || !!def.shared;
  }

  // 相手から見た「自分の手」の候補（相手の手は最有力候補で仮置き）
  function opponentViewOfMe(view, playerIdx, cands) {
    var opp = 1 - playerIdx;
    var b = bestCandidate(cands);
    if (!b.cand) return null;
    try {
      var fake = JSON.parse(JSON.stringify(view));
      fake.players[opp].hand = cloneHand(b.cand.hand);
      return TG.Solver.candidates(fake, opp, playerIdx) || null;
    } catch (e) {
      return null;
    }
  }

  // つよい（2人戦）: score = 自分の情報量 − 0.5×(共有カードで相手が得る情報) + 0.2×(相手に使わせない妨害価値)
  function scoreHard2p(view, playerIdx, cands, ranked) {
    var oppCands = opponentViewOfMe(view, playerIdx, cands);
    var cache = {};
    function oppBits(q) {
      if (!oppCands || oppCands.length < 2) return 0;
      var k = q.cardId + '/' + q.param;
      if (cache[k] == null) {
        try { cache[k] = TG.Solver.expectedInfo(oppCands, q.cardId, q.param); } catch (e) { cache[k] = 0; }
      }
      return cache[k];
    }
    // 相手が使う場合の価値はカード単位（相手は最良の param を選ぶ）
    var denyByCard = {};
    ranked.forEach(function (q) { denyByCard[q.cardId] = Math.max(denyByCard[q.cardId] || 0, oppBits(q)); });
    var out = ranked.map(function (q) {
      var shared = isShared(q.cardId, view.numPlayers);
      var score = q.bits + (shared ? -0.5 * oppBits(q) : 0.2 * denyByCard[q.cardId]);
      return { cardId: q.cardId, param: q.param, bits: q.bits, score: score };
    }).filter(function (q) { return q.bits > EPS; });
    if (!out.length) return ranked;
    out.sort(function (a, b) { return b.score - a.score; });
    return out;
  }

  TG.AI = {
    decide: decide,
    _internal: { makeRng: makeRng, getCandidates: getCandidates, rankedQuestions: rankedQuestions, bestCandidate: bestCandidate,
                 rankedQuestionsMulti: rankedQuestionsMulti, threatMulti: threatMulti, forgetfulView: forgetfulView }
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = TG.AI;
})();
