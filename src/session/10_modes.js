/* TG.Session — モード別の入口（実装班 I2）
 *
 * ============================================================== API
 * TG.Session.cpu({numPlayers, name, cpuLevel, seed?, cpuDelayMs?})   -> session
 *     人間1人（idx 0）+ CPU（numPlayers-1 体、全員同じ難易度）。TG.Session.createLocal を使う。
 * TG.Session.hotseat({numPlayers, names, seed?})                     -> session
 *     同じ端末で 2〜4 人。全員人間。手番交代ごとに 'pass' イベント（createLocal の hotseat 方式）。
 * TG.Session.practice({name, seed?, now?})                           -> session（練習用の拡張つき）
 *     1人推理練習。人間（idx 0）が CPU（idx 1）の手牌 5 枚を当てる。CPU は質問しない。
 * TG.Session.practiceBest()  -> {questions, ms, hints?} | null   保存済みのベスト記録
 * TG.Session.clearPracticeBest()                          ベスト記録を消す（設定画面・テスト用）
 *
 * ============================================================== 練習モードのしくみ
 * game.js には「パス」が無く、2人戦では質問のたびに手番が相手へ移る。game.js は改変せず、
 * 練習専用の小さなセッション（UI_CONTRACT の Session と同じ形）をこのファイルで組み立てる:
 *   1) 状態の作成・質問・宣言・判定はすべて TG.Game.create / apply に任せる（ルールは二重実装しない）。
 *   2) apply の直後に「練習ルール」を1か所（practiceRule）で当てる:
 *      - 手番が CPU（idx 1）に移っていたら人間（idx 0）へ戻す ＝ CPU の手番は自動で飛ばす。
 *        CPU は一切行動しないので、ログに CPU の質問・宣言は出ない（タイマーも無い）。
 *      - 開始時に firstPlayer を CPU 側にしておく。2人戦の「先攻が正解したら後攻に最後の1回」
 *        が起きないので、正解したらその場でクリア（result.winners=[0]）。
 *      - 場のカードが尽きた後（宣言のみ）も、練習なので正解するまで何度でも宣言できる
 *        （finalRoundLeft を毎回 2 に戻し、外れても引き分け終了にしない）。
 *   3) 記録: 質問回数（自分の ask の数）・宣言ミス回数・開始からクリアまでの時間(ms)。
 *      クリア時、ベスト（質問回数が少ない方、同じなら時間が短い方）なら localStorage に保存。
 *      localStorage が使えない環境（プライベートモード等）は try/catch でメモリにだけ保持。
 *
 * 練習セッションの追加メソッド:
 *   practiceStats() -> {questions, misses, hints, ms, cleared, newBest}
 *     ms はクリア前なら経過時間（タイマー表示用）、クリア後は確定タイム。
 *   practiceBest()             保存済みベスト（TG.Session.practiceBest と同じ）
 *   onPracticeHint(count)      ヒントを使った回数を通知（80_practice_extras が呼ぶ）。記録に残る
 *   読み取り専用プロパティ（80_practice_extras / 60_result 用。値は practiceStats と一致）:
 *     practiceStartedAt(ms時刻) / practiceElapsedMs / practiceTimeMs / practiceIsNewBest(bool)
 *   rematch() -> 新しい練習 session を返す（この session は leave される）。
 *     UI の記録（開始時刻・ヒント回数）が session ごとに保持されるため、作り直して確実にリセットする。
 *     呼び出し側は戻り値の session で game 画面を開くこと（60_result は対応済み）。
 *   それ以外（viewerIdx/getView/isMyTurn/act/subscribe/candidates/targetCount/targetLabel/
 *   rematch/leave/setPaused/pendingPass/getState/humanIdxs）は createLocal と同じ意味。
 */
(function () {
  var G = typeof window !== 'undefined' ? window : globalThis;
  var TG = (G.TG = G.TG || {});
  TG.Session = TG.Session || {};

  var LEVELS = ['easy', 'normal', 'hard'];
  var CPU_NAMES = ['ハル', 'ミナト', 'ソラ'];
  var BEST_KEY = 'tagiron.practiceBest';
  var memBest = null; // localStorage が使えないときの控え

  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function newSeed() { return Math.floor(Math.random() * 0x7fffffff); }

  function checkNum(n) {
    n = Number(n);
    if (n !== 2 && n !== 3 && n !== 4) throw new Error('人数は2〜4人です');
    return n;
  }

  function cleanName(s, fallback) {
    s = s == null ? '' : String(s).trim();
    return s ? s.slice(0, 12) : fallback;
  }

  function defaultName() {
    try {
      if (TG.UI && TG.UI.settings && TG.UI.settings.get) {
        var n = TG.UI.settings.get('name');
        if (n) return String(n);
      }
    } catch (e) { /* 設定なし */ }
    return '';
  }

  // ------------------------------------------------------------ CPU対戦
  function cpu(opts) {
    opts = opts || {};
    var n = checkNum(opts.numPlayers || 2);
    var level = LEVELS.indexOf(opts.cpuLevel) >= 0 ? opts.cpuLevel : 'normal';
    var players = [{ name: cleanName(opts.name || defaultName(), 'あなた'), isCPU: false }];
    for (var i = 1; i < n; i++) {
      // 名前に「CPU」を入れない（UI が CPU バッジを付けるので「CPU [CPU]」と重複するため）
      players.push({ name: CPU_NAMES[i - 1], isCPU: true, cpuLevel: level });
    }
    var o = { mode: 'cpu', numPlayers: n, players: players, humanIdxs: [0], viewerPolicy: 'fixed', rules: opts.rules, restore: opts.restore };
    if (opts.seed != null) o.seed = opts.seed;
    if (typeof opts.cpuDelayMs === 'number') o.cpuDelayMs = opts.cpuDelayMs;
    return TG.Session.createLocal(o);
  }

  // ------------------------------------------------------------ 同じ端末で対戦
  function hotseat(opts) {
    opts = opts || {};
    var n = checkNum(opts.numPlayers || 2);
    var names = Array.isArray(opts.names) ? opts.names : [];
    var players = [], used = {};
    for (var i = 0; i < n; i++) {
      var nm = cleanName(names[i], 'プレイヤー' + (i + 1));
      if (used[nm]) nm = nm + '(' + (i + 1) + ')'; // 同名だと「○○さんに渡してね」が分かりにくい
      used[nm] = true;
      players.push({ name: nm, isCPU: false });
    }
    var o = {
      mode: 'hotseat', numPlayers: n, players: players,
      humanIdxs: players.map(function (_, k) { return k; }), viewerPolicy: 'hotseat',
      rules: opts.rules, restore: opts.restore
    };
    if (opts.seed != null) o.seed = opts.seed;
    return TG.Session.createLocal(o);
  }

  // ------------------------------------------------------------ ベスト記録
  function storage() {
    try { return G.localStorage || null; } catch (e) { return null; }
  }

  function validBest(b) {
    return b && typeof b.questions === 'number' && typeof b.ms === 'number' && b.questions >= 0 && b.ms >= 0;
  }

  function practiceBest() {
    var ls = storage();
    if (ls) {
      try {
        var raw = ls.getItem(BEST_KEY);
        if (raw) {
          var b = JSON.parse(raw);
          if (validBest(b)) return pickBest(b);
        }
      } catch (e) { /* 読めなければメモリ */ }
    }
    return memBest ? pickBest(memBest) : null;
  }

  function pickBest(b) {
    var o = { questions: b.questions, ms: b.ms };
    if (typeof b.hints === 'number' && b.hints > 0) o.hints = b.hints; // ヒント0回なら省く
    return o;
  }

  function isBetter(rec, best) {
    if (!best) return true;
    if (rec.questions !== best.questions) return rec.questions < best.questions;
    return rec.ms < best.ms;
  }

  function saveBest(rec) {
    memBest = pickBest(rec);
    var ls = storage();
    if (!ls) return;
    try { ls.setItem(BEST_KEY, JSON.stringify(memBest)); } catch (e) { /* 容量・権限エラーは無視 */ }
  }

  function clearPracticeBest() {
    memBest = null;
    var ls = storage();
    if (!ls) return;
    try { ls.removeItem(BEST_KEY); } catch (e) { /* 無視 */ }
  }

  // ------------------------------------------------------------ 1人推理練習
  var ME = 0, CPU = 1;

  // apply の直後に当てる練習ルール（上の説明 2)）
  function practiceRule(s) {
    if (s.phase === 'over') return s;
    if (s.turn === CPU) s.turn = ME;                    // CPU の手番は飛ばす
    if (s.declareOnly && s.finalRoundLeft < 2) s.finalRoundLeft = 2; // 正解するまで宣言できる
    return s;
  }

  function practice(opts) {
    opts = opts || {};
    var now = typeof opts.now === 'function' ? opts.now : function () { return Date.now(); };
    var players = [
      { name: cleanName(opts.name || defaultName(), 'あなた'), isCPU: false },
      { name: CPU_NAMES[0], isCPU: true, cpuLevel: 'normal' }
    ];

    var state = null, listeners = [], left = false;
    var startedAt = 0, endedAt = null, newBest = false, hints = 0;
    var autoMemo = !(opts.rules && opts.rules.autoMemo === false);
    var candCache = { key: null, val: null };

    function emit(ev) {
      if (left) return;
      listeners.slice().forEach(function (fn) {
        try { fn(ev); } catch (e) { if (typeof console !== 'undefined') console.error('[Session] listener error', e); }
      });
    }

    function start(seed) {
      var s = TG.Game.create({ numPlayers: 2, players: players, seed: seed });
      s.firstPlayer = CPU; // 正解＝即クリアにするため（説明 2)）
      s.turn = ME;
      state = s;
      startedAt = now();
      endedAt = null;
      newBest = false;
      hints = 0;
      candCache.key = null;
    }

    function stats() {
      var q = 0, miss = 0;
      state.log.forEach(function (e) {
        if (e.by !== ME) return;
        if (e.type === 'ask') q++;
        else if (e.type === 'declare' && !e.correct) miss++;
      });
      var cleared = state.phase === 'over' && !!state.result && state.result.winners.indexOf(ME) >= 0;
      return {
        questions: q,
        misses: miss,
        hints: hints,
        ms: Math.max(0, (endedAt != null ? endedAt : now()) - startedAt),
        cleared: cleared,
        newBest: newBest
      };
    }

    function onOver() {
      endedAt = now();
      var st = stats();
      if (st.cleared) {
        var rec = { questions: st.questions, ms: st.ms, hints: st.hints };
        if (isBetter(rec, practiceBest())) { saveBest(rec); newBest = true; }
      }
    }

    function commit(next) {
      var before = state.log.length;
      state = practiceRule(next);
      candCache.key = null;
      var entries = state.log.slice(before);
      if (state.phase === 'over') onOver(); // 記録は 'over' 通知の前に確定
      entries.forEach(function (e) { emit({ type: 'log', entry: clone(e) }); });
      emit({ type: 'update' });
      if (state.phase === 'over') emit({ type: 'over' });
      return entries[entries.length - 1] || null;
    }

    var session = {
      mode: 'practice',
      numPlayers: 2,
      viewerPolicy: 'fixed',
      viewerIdx: function () { return ME; },
      getView: function () { return TG.Game.viewFor(state, ME); },
      isMyTurn: function () { return !left && state.phase !== 'over' && state.turn === ME; },

      act: function (action) {
        return new Promise(function (resolve, reject) {
          try {
            if (left) throw new Error('この練習は終了しています');
            if (!action || typeof action !== 'object') throw new Error('アクションが不正です');
            var a = clone(action);
            if (a.by == null) a.by = ME;
            if (a.by !== ME) throw new Error('あなたの手番ではありません');
            resolve(commit(TG.Game.apply(state, a)));
          } catch (e) {
            reject(e instanceof Error ? e : new Error(String(e)));
          }
        });
      },

      subscribe: function (fn) {
        if (typeof fn !== 'function') return function () {};
        listeners.push(fn);
        return function () {
          var k = listeners.indexOf(fn);
          if (k >= 0) listeners.splice(k, 1);
        };
      },

      candidates: function () {
        if (!autoMemo || state.phase === 'over') return null;
        var key = state.log.length;
        if (candCache.key === key) return candCache.val;
        var val = null;
        try { val = TG.Solver.candidates(TG.Game.viewFor(state, ME), ME, CPU) || null; } catch (e) { val = null; }
        candCache.key = key;
        candCache.val = val;
        return val;
      },

      targetCount: function () { return 5; },
      targetLabel: function () { return players[CPU].name + 'の手'; },
      rules: function () { return { autoMemo: autoMemo }; },

      // 新しい session を返す（説明「練習セッションの追加メソッド」）
      rematch: function () {
        if (left) return null;
        var o = {};
        for (var k in opts) if (Object.prototype.hasOwnProperty.call(opts, k)) o[k] = opts[k];
        o.name = players[ME].name;
        delete o.seed;
        var next = practice(o);
        session.leave();
        return next;
      },
      leave: function () { left = true; listeners = []; },

      setPaused: function () { /* CPU が動かないので何もしない */ },
      pendingPass: function () { return null; },
      getState: function () { return clone(state); },
      humanIdxs: function () { return [ME]; },

      practiceStats: function () { return stats(); },
      practiceBest: function () { return practiceBest(); },
      onPracticeHint: function (count) {
        var n = Number(count);
        if (isFinite(n) && n >= 0 && state.phase !== 'over') hints = Math.floor(n);
      }
    };
    // 80_practice_extras / 60_result が読むプロパティ（getter。値は practiceStats と一致）
    function prop(name, get) {
      Object.defineProperty(session, name, { get: get, enumerable: true, configurable: true });
    }
    prop('practiceStartedAt', function () { return startedAt; });
    prop('practiceElapsedMs', function () { return stats().ms; });
    prop('practiceTimeMs', function () { return stats().ms; });
    prop('practiceIsNewBest', function () { return !!newBest; });

    // 再読み込みから戻る
    session.snapshot = function () {
      return { state: JSON.parse(JSON.stringify(state)), elapsed: now() - startedAt, hints: hints };
    };
    var rs = opts.restore;
    if (rs && rs.state && rs.state.players && rs.state.players.length === 2) {
      state = JSON.parse(JSON.stringify(rs.state));
      startedAt = now() - Math.max(0, rs.elapsed | 0);
      hints = rs.hints | 0;
      endedAt = null; newBest = false; candCache.key = null;
    } else {
      start(opts.seed != null ? opts.seed : newSeed());
    }
    return session;
  }

  TG.Session.cpu = cpu;
  TG.Session.hotseat = hotseat;
  TG.Session.practice = practice;
  TG.Session.practiceBest = practiceBest;
  TG.Session.clearPracticeBest = clearPracticeBest;
  TG.Session.PRACTICE_BEST_KEY = BEST_KEY;

  if (typeof module !== 'undefined' && module.exports) module.exports = TG.Session;
})();
