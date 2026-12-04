/* TG.Session — ローカル対局セッションの共通基盤（実装班 I1）
 *
 * ============================================================== API
 * var session = TG.Session.createLocal(opts)
 *   opts = {
 *     mode:         'cpu'|'hotseat'|'practice'|'online'  （session.mode にそのまま入る）
 *     numPlayers:   2〜4
 *     players:      [{name, isCPU, cpuLevel:'easy'|'normal'|'hard'}]  （numPlayers 人ぶん）
 *     humanIdxs:    [idx...]  この端末で操作する人間。省略時は players の isCPU でない人全員
 *     seed:         数値（省略でランダム）
 *     viewerPolicy: 'fixed'   … viewerIdx は humanIdxs[0] 固定（CPU対戦・練習）
 *                   'hotseat' … 手番の人間が変わるたびに 'pass' を出して viewer を切替
 *                   省略時: mode==='hotseat' なら 'hotseat'、それ以外 'fixed'
 *     cpuDelayMs:   CPU の思考待ち(ms)。省略時は設定 cpuSpeed（fast 400 / normal 900 / slow 1500）
 *     decideCPU:    任意。function(view, idx, level, session) -> action|null
 *                   CPU の手を差し替える（練習モード等）。null/例外/不正手なら合法手からランダム
 *   }
 *
 * session = {
 *   mode, numPlayers, viewerPolicy,
 *   viewerIdx()        今この画面を見ている人
 *   getView()          TG.Game.viewFor(state, viewerIdx())（終了後は全公開）
 *   isMyTurn()         viewer が今操作してよいか（終了・leave 後・CPU手番は false）
 *   act(action)        -> Promise<logEntry>。action.by 省略時は viewerIdx。不正なら reject(Error)
 *   subscribe(fn)      -> unsub。fn(ev)
 *        ev = {type:'log', entry}           新しいログ1件ごと（act・CPU の手）
 *             {type:'update'}               状態が変わった（log の後に1回）
 *             {type:'pass', toIdx, name}    hotseat: 次の人に端末を渡す。viewerIdx はまだ前の人のまま
 *                                           （答え演出を前の人の画面のまま見られるように）。
 *                                           目隠し画面で OK が押されたら ackPass() で切り替える
 *             {type:'over'}                 ゲーム終了（update の後）
 *             {type:'status', text}         お知らせ（CPU 思考エラー時など）
 *        発火順: log… → update → (over | pass)
 *   candidates()       自動メモ用 [{hand,weight}]（viewer 視点）。終了後・計算不能時は null
 *   targetCount()      当てる枚数（2人戦=相手手牌 5、3人=中央 5、4人=中央 4）
 *   targetLabel()      '相手の手' / '中央のタイル'
 *   rematch()          同じ設定・新しい seed（先攻もランダム）で作り直し 'update'
 *   leave()            CPU タイマー停止。以後 act は reject、イベントは出ない
 *
 *   --- 補助（UI/他班向け、任意） ---
 *   setPaused(bool)    true の間 CPU は動かない（答え演出中などに使う）。false で再開
 *   pendingPass()      hotseat でまだ ackPass() されていない pass {toIdx,name}|null
 *   ackPass()          hotseat: 目隠し画面の OK で呼ぶ。viewer を pass 先へ切り替えて 'update'。
 *                      pending が無ければ何もしない（何度呼んでも安全）。戻り値: 切り替えたら true
 *                      ※ ackPass 前は isMyTurn() が false（前の人も次の人も操作できない）
 *   getState()         全情報 state（ホスト・テスト用。画面表示には使わないこと）
 *   humanIdxs()        この端末の人間の idx 配列
 * }
 *
 * 補足:
 * - CPU の手番は setTimeout(cpuDelayMs) 後に TG.AI.decide(viewFor(state,i), i, level)。
 *   AI が失敗したら status で通知し、合法手からランダムに選ぶ（手番を飛ばさない）。
 * - hotseat の最初の pass は createLocal 直後に subscribe できるよう setTimeout(0) で出す。
 *   取りこぼし対策として pendingPass() でも確認できる。
 */
(function () {
  var G = typeof window !== 'undefined' ? window : globalThis;
  var TG = (G.TG = G.TG || {});

  var SPEED_MS = { fast: 400, normal: 900, slow: 1500 };

  function clone(o) { return JSON.parse(JSON.stringify(o)); }

  function newSeed() { return Math.floor(Math.random() * 0x7fffffff); }

  function settingDelay() {
    var sp = 'normal';
    try {
      if (TG.UI && TG.UI.settings && TG.UI.settings.get) sp = TG.UI.settings.get('cpuSpeed') || 'normal';
    } catch (e) { /* 設定なし */ }
    return SPEED_MS[sp] != null ? SPEED_MS[sp] : SPEED_MS.normal;
  }

  function randInt(n) { return Math.floor(Math.random() * n); }

  // 自動メモの候補: 3〜4人戦は厳密な SolverMulti（あれば）、2人戦と失敗時は Solver
  function candidatesFor(view, viewer, numPlayers) {
    if (numPlayers > 2 && TG.SolverMulti && typeof TG.SolverMulti.candidates === 'function') {
      try { var m = TG.SolverMulti.candidates(view, viewer); if (m) return m; } catch (e) { /* 下で近似 */ }
    }
    return TG.Solver.candidates(view, viewer, numPlayers === 2 ? 1 - viewer : 'center') || null;
  }

  // 自分の手に無いタイルから昇順の手を作る（宣言の最終手段）
  function randomGuess(state, idx) {
    var size = state.numPlayers === 4 ? 4 : 5;
    var used = {};
    (state.players[idx].hand || []).forEach(function (t) { var k = t.c + t.n; used[k] = (used[k] || 0) + 1; });
    var pool = [];
    TG.Tiles.ALL.forEach(function (t) {
      var k = t.c + t.n;
      if (used[k]) { used[k]--; return; }
      pool.push({ n: t.n, c: t.c });
    });
    pool = TG.Tiles.shuffle(pool, Math.random);
    return TG.Tiles.sort(pool.slice(0, size));
  }

  function createLocal(opts) {
    opts = opts || {};
    var numPlayers = opts.numPlayers || (opts.players ? opts.players.length : 2);
    var players = [];
    for (var i = 0; i < numPlayers; i++) {
      var p = (opts.players && opts.players[i]) || {};
      players.push({
        name: p.name != null ? String(p.name) : 'プレイヤー' + (i + 1),
        isCPU: !!p.isCPU,
        cpuLevel: p.isCPU ? (p.cpuLevel || 'normal') : null
      });
    }
    var humans = Array.isArray(opts.humanIdxs) && opts.humanIdxs.length
      ? opts.humanIdxs.slice()
      : players.map(function (p, i) { return p.isCPU ? -1 : i; }).filter(function (i) { return i >= 0; });
    if (!humans.length) humans = [0]; // 観戦用（全員CPU）でも viewer は必要
    var policy = opts.viewerPolicy || (opts.mode === 'hotseat' ? 'hotseat' : 'fixed');
    var delayMs = typeof opts.cpuDelayMs === 'number' ? opts.cpuDelayMs : settingDelay();

    var state = null;
    var viewer = humans[0];
    var listeners = [];
    var timer = null;
    var left = false;
    var paused = false;
    var pending = null; // hotseat: 未表示の pass
    var gen = 0; // rematch でタイマーを無効化するための世代
    // ルール設定（開始前に決める）: handMode 'random'|'pick', autoMemo true|false
    var rules = {
      handMode: opts.rules && opts.rules.handMode === 'pick' && numPlayers === 2 ? 'pick' : 'random',
      autoMemo: !(opts.rules && opts.rules.autoMemo === false)
    };
    var picking = null; // 手を選ぶ途中: まだ選んでいない人間の席の配列
    var candCache = { key: null, val: null };

    function isHuman(i) { return humans.indexOf(i) >= 0; }

    function emit(ev) {
      if (left) return;
      listeners.slice().forEach(function (fn) {
        try { fn(ev); } catch (e) { if (typeof console !== 'undefined') console.error('[Session] listener error', e); }
      });
    }

    function status(text) { emit({ type: 'status', text: text }); }

    function clearTimer() {
      if (timer) { clearTimeout(timer); timer = null; }
    }

    // hotseat: 手番の人間が viewer と違えば pass を返す（viewer は ackPass まで変えない）
    function checkPass() {
      if (policy !== 'hotseat' || !state || state.phase === 'over') return null;
      var t = state.turn;
      if (!isHuman(t) || t === viewer) return null;
      pending = { type: 'pass', toIdx: t, name: state.players[t].name };
      return pending;
    }

    function ackPass() {
      if (left || !pending) return false;
      viewer = pending.toIdx;
      pending = null;
      candCache.key = null;
      emit({ type: 'update' });
      return true;
    }

    function commit(newState) {
      var before = state.log.length;
      state = newState;
      pending = null;
      candCache.key = null;
      var entries = state.log.slice(before);
      entries.forEach(function (e) { emit({ type: 'log', entry: clone(e) }); });
      emit({ type: 'update' });
      if (state.phase === 'over') {
        clearTimer();
        pending = null;
        emit({ type: 'over' });
      } else {
        var ps = checkPass();
        if (ps) emit(ps);
        scheduleCPU();
      }
      return entries[entries.length - 1] || null;
    }

    // ------------------------------------------------------------ CPU
    function scheduleCPU() {
      clearTimer();
      if (left || paused || picking || !state || state.phase === 'over') return;
      var t = state.turn;
      if (!state.players[t] || !state.players[t].isCPU || isHuman(t)) return;
      var myGen = gen;
      timer = setTimeout(function () {
        timer = null;
        if (left || paused || myGen !== gen) return;
        runCPU(t);
      }, delayMs);
    }

    function cpuDecide(idx) {
      var view = TG.Game.viewFor(state, idx);
      var level = state.players[idx].cpuLevel || 'normal';
      if (typeof opts.decideCPU === 'function') return opts.decideCPU(view, idx, level, session);
      return TG.AI.decide(view, idx, level);
    }

    function randomAction(idx) {
      var acts = TG.Game.legalActions(state, idx);
      var asks = acts.filter(function (a) { return a.type === 'ask'; });
      if (asks.length) return asks[randInt(asks.length)];
      var guess = null;
      try {
        var cs = TG.Solver.candidates(TG.Game.viewFor(state, idx), idx, state.numPlayers === 2 ? 1 - idx : 'center');
        if (cs && cs.length) guess = clone(cs[randInt(cs.length)].hand);
      } catch (e) { /* 下で作る */ }
      return { type: 'declare', by: idx, guess: guess || randomGuess(state, idx) };
    }

    function runCPU(idx) {
      if (state.phase === 'over' || state.turn !== idx) return;
      var name = state.players[idx].name;
      var next = null;
      try {
        var a = cpuDecide(idx);
        if (!a) throw new Error('手が決まりませんでした');
        a.by = idx;
        next = TG.Game.apply(state, a);
      } catch (e) {
        status(name + ' の思考でエラーが起きたので、代わりの手を選びました');
        for (var tries = 0; tries < 20 && !next; tries++) {
          try { next = TG.Game.apply(state, randomAction(idx)); } catch (e2) { next = null; }
        }
        if (!next) { status(name + ' が手を打てませんでした'); return; }
      }
      commit(next);
    }

    // ------------------------------------------------------------ start
    // keepViewer: もう一戦。端末を持っている人（今の viewer）のまま、最初の人への pass を待つ
    function start(seed, keepViewer) {
      gen++;
      clearTimer();
      pending = null;
      var holder = viewer;
      state = TG.Game.create({ numPlayers: numPlayers, players: players, seed: seed, rules: rules });
      candCache.key = null;
      if (rules.handMode === 'pick') {
        // 人間はそれぞれ自分の手を選ぶ（CPU の手は自分用の20枚からランダム）。選び終わるまで対局は始まらない
        picking = humans.slice();
        viewer = picking[0];
        return;
      }
      begin(holder, keepViewer);
    }

    // 手が決まったあと: 最初に画面を見る人と、端末を渡す案内（hotseat）
    function begin(holder, keepViewer) {
      viewer = humans[0];
      if (policy === 'hotseat') {
        var t = state.turn;
        // 最初の人: 手番が人間ならその人、CPUなら最初の人間
        var first = isHuman(t) ? t : humans[0];
        viewer = first;
        if (humans.length > 1) {
          if (keepViewer && isHuman(holder)) {
            // もう一戦: ackPass までは前の試合の最後の人の画面（映るのはその人自身の新しい手牌）
            viewer = holder;
            if (holder !== first) pending = { type: 'pass', toIdx: first, name: state.players[first].name };
          } else {
            pending = { type: 'pass', toIdx: first, name: state.players[first].name };
          }
        }
        if (pending) {
          var myGen = gen, p0 = pending;
          setTimeout(function () { if (myGen === gen && pending === p0 && !left) emit(p0); }, 0);
        }
      }
      scheduleCPU();
    }

    // 手を選び終えた（UI の 'pick' 画面から呼ぶ）
    function submitPick(idx, hand) {
      if (left) throw new Error('この対戦は終了しています');
      if (!picking || picking.indexOf(idx) < 0) throw new Error('いまは手を選べません');
      var picked = TG.Game.validatePickedHand(hand); // 不正なら throw
      var next = clone(state);
      next.players[idx].hand = picked;
      state = next;
      picking.splice(picking.indexOf(idx), 1);
      candCache.key = null;
      if (picking.length) {
        viewer = picking[0];
      } else {
        picking = null;
        // hotseat: 最後に選んだ人が端末を持っている。先攻がほかの人なら渡す案内を出す
        begin(idx, true);
      }
      emit({ type: 'update' });
    }

    // ------------------------------------------------------------ public
    var session = {
      mode: opts.mode || 'cpu',
      numPlayers: numPlayers,
      viewerPolicy: policy,

      viewerIdx: function () { return viewer; },

      getView: function () { return TG.Game.viewFor(state, viewer); },

      isMyTurn: function () {
        return !left && !picking && !!state && state.phase !== 'over' && !pending && state.turn === viewer && isHuman(viewer);
      },

      act: function (action) {
        return new Promise(function (resolve, reject) {
          try {
            if (left) throw new Error('この対戦は終了しています');
            if (picking) throw new Error('まだ手を選んでいる途中です');
            if (!action || typeof action !== 'object') throw new Error('アクションが不正です');
            var a = clone(action);
            if (a.by == null) a.by = viewer;
            if (!isHuman(a.by)) throw new Error('この人は操作できません');
            if (pending) {
              // 画面（UI）は ackPass 前に操作させない。テスト等で pass 先の人が直接打つときだけ自動で ack
              if (a.by !== pending.toIdx) throw new Error(pending.name + 'さんに端末を渡してください');
              ackPass();
            }
            if (policy === 'fixed' && a.by !== viewer) throw new Error('あなたの手番ではありません');
            var next = TG.Game.apply(state, a); // 不正なら throw
            resolve(commit(next));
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
        if (!rules.autoMemo || picking) return null; // 自動メモOFFのルールなら候補は出さない
        if (!state || state.phase === 'over') return null;
        var key = viewer + ':' + state.log.length;
        if (candCache.key === key) return candCache.val;
        var val = null;
        try {
          val = candidatesFor(TG.Game.viewFor(state, viewer), viewer, numPlayers);
        } catch (e) { val = null; }
        candCache.key = key;
        candCache.val = val;
        return val;
      },

      targetCount: function () { return numPlayers === 4 ? 4 : 5; },

      targetLabel: function () { return numPlayers === 2 ? '相手の手' : '中央のタイル'; },

      rematch: function () {
        if (left) return;
        start(newSeed(), true);
        emit({ type: 'update' });
      },

      leave: function () {
        clearTimer();
        gen++;
        left = true;
        listeners = [];
      },

      // ---- 補助
      setPaused: function (b) {
        paused = !!b;
        if (paused) clearTimer();
        else scheduleCPU();
      },
      pendingPass: function () { return pending ? { toIdx: pending.toIdx, name: pending.name } : null; },
      ackPass: ackPass,
      getState: function () { return clone(state); },
      humanIdxs: function () { return humans.slice(); },
      // ---- ルール設定と手を選ぶ
      rules: function () { return { handMode: rules.handMode, autoMemo: rules.autoMemo }; },
      // 手を選ぶ番の人（いなければ null）。UI はこれが null でなければ 'pick' 画面を出す
      pickPending: function () {
        return picking && picking.length ? { idx: picking[0], name: state.players[picking[0]].name, isFirst: picking.length === humans.length } : null;
      },
      submitPick: function (idx, hand) {
        return new Promise(function (resolve, reject) {
          try { submitPick(idx, hand); resolve(); } catch (e) { reject(e instanceof Error ? e : new Error(String(e))); }
        });
      }
    };

    start(opts.seed != null ? opts.seed : newSeed());
    return session;
  }

  TG.Session = TG.Session || {};
  TG.Session.createLocal = createLocal;
  TG.Session.SPEED_MS = SPEED_MS;
  TG.Session.candidatesFor = candidatesFor;

  if (typeof module !== 'undefined' && module.exports) module.exports = TG.Session;
})();
