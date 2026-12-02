/* tests/fake_session.js — UI確認用の簡易 Session（UI_CONTRACT の Session 仕様どおり）
 * TG.FakeSession.create({numPlayers=2, mode='cpu'|'hotseat'|'practice', level='normal', seed, cpuDelay=700, names})
 * cpu/practice: 人間=0番、他はCPU（practice の CPU は質問せず宣言もしない＝即パス扱いで手番を人間に戻す）
 * hotseat: 全員人間。手番交代で {type:'pass'} を出す。
 */
(function () {
  var G = typeof window !== 'undefined' ? window : globalThis;
  var TG = (G.TG = G.TG || {});

  function create(opts) {
    opts = opts || {};
    var np = opts.numPlayers || 2;
    var mode = opts.mode || 'cpu';
    if (mode === 'practice') np = 2;
    var level = opts.level || 'normal';
    var delay = opts.cpuDelay != null ? opts.cpuDelay : 700;
    var names = opts.names || ['あなた', 'CPUハル', 'CPUミオ', 'CPUソラ'];
    var players = [];
    for (var i = 0; i < np; i++) {
      var cpu = mode !== 'hotseat' && i > 0;
      players.push({ name: mode === 'hotseat' ? (opts.names ? names[i] : 'プレイヤー' + (i + 1)) : names[i], isCPU: cpu, cpuLevel: cpu ? level : null });
    }
    var state = TG.Game.create({ numPlayers: np, players: players, seed: opts.seed });
    var viewer = mode === 'hotseat' ? state.turn : 0;
    var subs = [];
    var timer = null;
    var dead = false;

    function emit(ev) { subs.slice().forEach(function (f) { try { f(ev); } catch (e) { console.error(e); } }); }

    function commit(next) {
      var before = state.log.length;
      state = next;
      for (var i = before; i < state.log.length; i++) emit({ type: 'log', entry: JSON.parse(JSON.stringify(state.log[i])) });
      emit({ type: 'update' });
      if (state.phase === 'over') { emit({ type: 'over' }); return; }
      if (mode === 'hotseat' && state.turn !== viewer) {
        viewer = state.turn;
        emit({ type: 'pass', toIdx: viewer, name: state.players[viewer].name });
        return;
      }
      if (mode === 'practice' && state.turn !== 0) {
        // 練習: CPUは質問しない → 手番だけ人間へ戻す（engine を通さず turn を直す簡易版）
        state = JSON.parse(JSON.stringify(state)); state.turn = 0;
        emit({ type: 'update' });
        return;
      }
      schedule();
    }

    function schedule() {
      if (dead || state.phase === 'over') return;
      var p = state.players[state.turn];
      if (!p.isCPU) return;
      clearTimeout(timer);
      timer = setTimeout(function () {
        if (dead) return;
        var idx = state.turn;
        var act = TG.AI.decide(TG.Game.viewFor(state, idx), idx, p.cpuLevel);
        if (!act) return;
        try { commit(TG.Game.apply(state, act)); } catch (e) { emit({ type: 'status', text: 'CPUエラー: ' + e.message }); }
      }, delay);
    }

    var session = {
      mode: mode,
      numPlayers: np,
      viewerIdx: function () { return viewer; },
      getView: function () { return TG.Game.viewFor(state, viewer); },
      isMyTurn: function () { return state.phase !== 'over' && state.turn === viewer && !state.players[viewer].eliminated; },
      act: function (action) {
        return new Promise(function (res, rej) {
          try {
            if (action.by !== viewer) throw new Error('あなたの手番ではありません');
            var next = TG.Game.apply(state, action);
            setTimeout(function () { commit(next); res(); }, 0);
          } catch (e) { rej(e); }
        });
      },
      subscribe: function (fn) {
        subs.push(fn);
        return function () { subs = subs.filter(function (f) { return f !== fn; }); };
      },
      candidates: function () {
        var v = TG.Game.viewFor(state, viewer);
        return TG.Solver.candidates(v, viewer, np === 2 ? 1 - viewer : 'center');
      },
      targetCount: function () { return np === 4 ? 4 : 5; },
      targetLabel: function () { return np === 2 ? '相手の手' : '中央のタイル'; },
      rematch: function () { var s = create(opts); return s; },
      leave: function () { dead = true; clearTimeout(timer); subs = []; },
      _state: function () { return state; } // テスト用
    };
    setTimeout(schedule, 0);
    return session;
  }

  TG.FakeSession = { create: create };
  if (typeof module !== 'undefined' && module.exports) module.exports = TG.FakeSession;
})();
