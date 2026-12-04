'use strict';
// node tests/modes.test.js — src/session/10_modes.js（cpu / hotseat / practice / practiceBest）
var path = require('path');
var A = require('./_assert');
var test = A.test, eq = A.eq, ok = A.ok, deepEq = A.deepEq;

// localStorage のモック（失敗モード切替つき）
var store = {}, lsBroken = false;
globalThis.localStorage = {
  getItem: function (k) { if (lsBroken) throw new Error('denied'); return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; },
  setItem: function (k, v) { if (lsBroken) throw new Error('quota'); store[k] = String(v); },
  removeItem: function (k) { if (lsBroken) throw new Error('denied'); delete store[k]; }
};

var TG = require('./load')({ quiet: true });
require(path.join(__dirname, '..', 'src', 'session', '00_base.js'));
require(path.join(__dirname, '..', 'src', 'session', '10_modes.js'));
var S = TG.Session;

var pending = [];
function later(name, fn) { pending.push({ name: name, fn: fn }); }

function firstAsk(session, idx) {
  var st = session.getState();
  return TG.Game.legalActions(st, idx).filter(function (a) { return a.type === 'ask'; })[0];
}
function wrongGuess(hand) {
  // 正解と違う有効な手（先頭タイルの数字を変える）
  var g = JSON.parse(JSON.stringify(hand));
  for (var n = 0; n <= 9; n++) {
    if (n === 5) continue;
    var t = { n: n, c: g[0].c === 'Y' ? 'R' : g[0].c };
    if (TG.Tiles.handKey([t].concat(g.slice(1))) !== TG.Tiles.handKey(hand)) { g[0] = t; return g; }
  }
  return g;
}

// ------------------------------------------------------------ cpu
test('cpu: 人数・名前・難易度・モード', function () {
  var s = S.cpu({ numPlayers: 3, name: 'みな', cpuLevel: 'hard', seed: 1, cpuDelayMs: 0 });
  var st = s.getState();
  eq(s.mode, 'cpu'); eq(s.numPlayers, 3); eq(s.viewerIdx(), 0);
  eq(st.players[0].name, 'みな'); eq(st.players[0].isCPU, false);
  ok(st.players[1].isCPU && st.players[2].isCPU);
  eq(st.players[1].cpuLevel, 'hard');
  deepEq(s.humanIdxs(), [0]);
  eq(s.targetLabel(), '中央のタイル');
  s.leave();
});

test('cpu: 不正な難易度は normal、名前空欄は「あなた」', function () {
  var s = S.cpu({ numPlayers: 2, name: '  ', cpuLevel: 'xxx', seed: 2, cpuDelayMs: 0 });
  var st = s.getState();
  eq(st.players[0].name, 'あなた'); eq(st.players[1].cpuLevel, 'normal'); eq(st.players[1].name, 'ハル');
  ok(!/CPU/.test(st.players[1].name), '名前に CPU を入れない（UI のバッジと重複するため）');
  s.leave();
});

test('cpu/hotseat: 人数が不正なら例外', function () {
  A.throws(function () { S.cpu({ numPlayers: 5 }); }, '2〜4');
  A.throws(function () { S.hotseat({ numPlayers: 1 }); }, '2〜4');
});

later('cpu: CPU が手番を進めて人間に戻ってくる', function () {
  return new Promise(function (resolve, reject) {
    var s = S.cpu({ numPlayers: 4, name: 'P', cpuLevel: 'easy', seed: 7, cpuDelayMs: 0 });
    var go = function () {
      if (s.isMyTurn()) return s.act(firstAsk(s, 0));
      return Promise.resolve();
    };
    var t = setTimeout(function () { s.leave(); reject(new Error('timeout')); }, 5000);
    s.subscribe(function (ev) {
      if (ev.type !== 'update') return;
      var st = s.getState();
      var cpuMoves = st.log.filter(function (e) { return e.by !== 0; }).length;
      if (cpuMoves >= 3 || st.phase === 'over') { clearTimeout(t); s.leave(); resolve(); }
      else if (s.isMyTurn()) go().catch(reject);
    });
    go().catch(reject);
  });
});

// ------------------------------------------------------------ hotseat
test('hotseat: 名前・全員人間・同名は区別', function () {
  var s = S.hotseat({ numPlayers: 3, names: ['あや', 'あや', ''], seed: 3 });
  var st = s.getState();
  eq(s.mode, 'hotseat'); eq(s.viewerPolicy, 'hotseat');
  deepEq(s.humanIdxs(), [0, 1, 2]);
  eq(st.players[0].name, 'あや'); eq(st.players[1].name, 'あや(2)'); eq(st.players[2].name, 'プレイヤー3');
  ok(st.players.every(function (p) { return !p.isCPU; }));
  ok(s.pendingPass() && s.pendingPass().toIdx === st.turn);
  s.leave();
});

later('hotseat: 答え演出中は viewer を変えず、ackPass で切り替わる', function () {
  var s = S.hotseat({ numPlayers: 2, names: ['A', 'B'], seed: 4 });
  var t0 = s.getState().turn, passes = [], order = [];
  ok(s.pendingPass() && s.pendingPass().toIdx === t0, '開始時は先攻への pass 待ち');
  eq(s.isMyTurn(), false, 'ack 前は操作できない');
  eq(s.ackPass(), true); eq(s.viewerIdx(), t0); ok(s.isMyTurn()); eq(s.pendingPass(), null);
  eq(s.ackPass(), false, '2回目は何もしない');
  s.subscribe(function (ev) {
    order.push(ev.type);
    if (ev.type === 'pass') passes.push(ev);
    if (ev.type === 'log' || ev.type === 'pass') eq(s.viewerIdx(), t0, ev.type + ' の時点ではまだ前の人');
  });
  var myHand = JSON.stringify(s.getView().players[t0].hand);
  return s.act(firstAsk(s, t0)).then(function () {
    deepEq(order, ['log', 'update', 'pass']);
    eq(s.viewerIdx(), t0, 'act 後も前の人の画面のまま（次の人の手牌は出ない）');
    eq(JSON.stringify(s.getView().players[t0].hand), myHand);
    eq(s.getView().players[1 - t0].hand, null, '次の人の手牌は隠れたまま');
    eq(s.isMyTurn(), false, '前の人も次の人も操作できない');
    eq(passes.length, 1); eq(passes[0].toIdx, 1 - t0);
    deepEq(s.pendingPass(), { toIdx: 1 - t0, name: passes[0].name });
    return s.act({ type: 'ask', by: s.viewerIdx(), cardId: s.getState().field[0] }).then(
      function () { throw new Error('should reject'); },
      function (e) { ok(/端末を渡/.test(e.message), e.message); });
  }).then(function () {
    var ups = 0; s.subscribe(function (ev) { if (ev.type === 'update') ups++; });
    order = [];
    ok(s.ackPass()); eq(ups, 1, 'ack で update');
    eq(s.viewerIdx(), 1 - t0); ok(s.isMyTurn());
    ok(Array.isArray(s.getView().players[1 - t0].hand), '次の人の手牌は ack 後に見える');
    eq(s.getView().players[t0].hand, null, '前の人の手牌は隠れる');
    s.leave();
  });
});

later('hotseat: pass 先の人が直接 act したら自動 ack（テスト・互換用）', function () {
  var s = S.hotseat({ numPlayers: 2, names: ['A', 'B'], seed: 4 });
  var t0 = s.getState().turn;
  return s.act(firstAsk(s, t0)).then(function () {
    eq(s.viewerIdx(), t0, '最初の pass も act で自動 ack');
    eq(s.pendingPass().toIdx, 1 - t0);
    return s.act(firstAsk(s, 1 - t0));
  }).then(function () { eq(s.getState().log.length, 2); s.leave(); });
});

later('hotseat: もう一戦は端末を持っている人のまま、1人目への pass を待つ', function () {
  var s = S.hotseat({ numPlayers: 3, names: ['A', 'B', 'C'], seed: 8 });
  s.ackPass();
  var holder = s.viewerIdx();
  var seen = [];
  s.subscribe(function (ev) { if (ev.type === 'update') seen.push(s.viewerIdx()); });
  for (var k = 0; k < 20; k++) {
    s.rematch();
    if (s.getState().turn !== holder) break;
  }
  var first = s.getState().turn;
  ok(first !== holder, 'テスト用: 先攻が別の人になる seed を引く');
  ok(seen.every(function (v) { return v === holder; }), 'rematch 直後の update は前の人の画面');
  eq(s.viewerIdx(), holder); eq(s.isMyTurn(), false);
  eq(s.pendingPass().toIdx, first);
  return new Promise(function (r) {
    s.subscribe(function (ev) { if (ev.type === 'pass') r(ev); });
  }).then(function (ev) {
    eq(ev.toIdx, first, 'pass は後から（setTimeout）届く');
    s.ackPass(); eq(s.viewerIdx(), first); ok(s.isMyTurn());
    s.leave();
  });
});

later('hotseat 3人: 自動メモは SolverMulti（厳密）を使う', function () {
  if (!TG.SolverMulti) return;
  var s = S.hotseat({ numPlayers: 3, names: ['A', 'B', 'C'], seed: 9 });
  s.ackPass();
  var c = s.candidates();
  ok(Array.isArray(c) && c.length > 0);
  ok(c[0].key != null, 'SolverMulti は key 付き');
  s.leave();
});

// ------------------------------------------------------------ practice
test('practice: 基本形（人間が先、CPUは質問しない設定）', function () {
  var s = S.practice({ name: 'みな', seed: 10 });
  var st = s.getState();
  eq(s.mode, 'practice'); eq(s.numPlayers, 2); eq(s.viewerIdx(), 0);
  ok(s.isMyTurn()); eq(st.turn, 0); eq(st.firstPlayer, 1);
  eq(s.targetCount(), 5); eq(st.players[1].isCPU, true);
  eq(s.getView().players[1].hand, null, '相手の手は隠れる');
  ok(Array.isArray(s.candidates()) && s.candidates().length > 0);
  eq(s.pendingPass(), null);
});

later('practice: 質問しても手番は人間のまま・CPUのログは出ない', function () {
  var s = S.practice({ seed: 11 });
  var logs = [];
  s.subscribe(function (ev) { if (ev.type === 'log') logs.push(ev.entry); });
  var p = Promise.resolve();
  for (var i = 0; i < 4; i++) p = p.then(function () { return s.act(firstAsk(s, 0)); });
  return p.then(function () {
    var st = s.getState();
    eq(st.turn, 0); ok(s.isMyTurn());
    eq(logs.length, 4);
    ok(logs.every(function (e) { return e.by === 0 && e.type === 'ask'; }));
    eq(s.practiceStats().questions, 4);
    return new Promise(function (r) { setTimeout(r, 30); });
  }).then(function () {
    eq(s.getState().log.length, 4, 'CPU は勝手に動かない');
  });
});

later('practice: 場のカードを使い切っても正解するまで宣言できる', function () {
  var s = S.practice({ seed: 12 });
  var answer = s.getState().players[1].hand;
  function loop() {
    var st = s.getState();
    if (!st.declareOnly) return s.act(firstAsk(s, 0)).then(loop);
    return null;
  }
  return Promise.resolve().then(loop).then(function () {
    var p = Promise.resolve();
    for (var k = 0; k < 4; k++) p = p.then(function () { return s.act({ type: 'declare', guess: wrongGuess(answer) }); });
    return p;
  }).then(function () {
    var st = s.getState();
    eq(st.phase, 'play', '外れが続いても終わらない'); eq(st.turn, 0);
    eq(s.practiceStats().misses, 4);
    return s.act({ type: 'ask', cardId: 'x' }).then(function () { throw new Error('should reject'); }, function (e) { ok(/宣言/.test(e.message)); });
  }).then(function () {
    return s.act({ type: 'declare', guess: answer });
  }).then(function () {
    eq(s.getState().phase, 'over'); ok(s.practiceStats().cleared);
  });
});

later('practice: 正解で即クリア・記録とベスト保存', function () {
  store = {}; S.clearPracticeBest();
  var clock = 1000;
  var s = S.practice({ seed: 13, now: function () { return clock; } });
  var answer = s.getState().players[1].hand;
  var overStats = null;
  s.subscribe(function (ev) { if (ev.type === 'over') overStats = s.practiceStats(); });
  return s.act(firstAsk(s, 0)).then(function () {
    return s.act(firstAsk(s, 0));
  }).then(function () {
    clock = 1000 + 42000;
    eq(s.practiceStats().ms, 42000, 'プレイ中は経過時間');
    return s.act({ type: 'declare', guess: answer });
  }).then(function () {
    var st = s.getState();
    eq(st.phase, 'over'); deepEq(st.result.winners, [0], '先攻正解→後攻の最後の1回は無し');
    ok(overStats && overStats.newBest, 'over の時点で記録確定');
    clock = 99999999;
    var stt = s.practiceStats();
    eq(stt.questions, 2); eq(stt.ms, 42000, 'クリア後は時間が止まる'); ok(stt.cleared); ok(stt.newBest);
    deepEq(S.practiceBest(), { questions: 2, ms: 42000 });
    deepEq(JSON.parse(store[S.PRACTICE_BEST_KEY]), { questions: 2, ms: 42000 });
    // 80_practice_extras / 60_result が読むプロパティ
    eq(s.practiceStartedAt, 1000); eq(s.practiceTimeMs, 42000); eq(s.practiceElapsedMs, 42000);
    eq(s.practiceIsNewBest, true);
    deepEq(s.practiceBest(), { questions: 2, ms: 42000 });
    eq(s.candidates(), null);
    eq(s.isMyTurn(), false);
  });
});

later('practice: ベストより悪い記録は保存しない、良ければ更新', function () {
  store = {}; S.clearPracticeBest();
  var clock = 0;
  function run(nAsk, ms) {
    clock = 0;
    var s = S.practice({ seed: 20 + nAsk, now: function () { return clock; } });
    var ans = s.getState().players[1].hand;
    var p = Promise.resolve();
    for (var i = 0; i < nAsk; i++) p = p.then(function () { return s.act(firstAsk(s, 0)); });
    return p.then(function () { clock = ms; return s.act({ type: 'declare', guess: ans }); })
      .then(function () { return s.practiceStats(); });
  }
  return run(3, 5000).then(function (a) {
    ok(a.newBest);
    return run(4, 1000);
  }).then(function (b) {
    ok(!b.newBest, '質問が多いと更新しない'); deepEq(S.practiceBest(), { questions: 3, ms: 5000 });
    return run(3, 4000);
  }).then(function (c) {
    ok(c.newBest, '同じ質問数で速いと更新'); deepEq(S.practiceBest(), { questions: 3, ms: 4000 });
    return run(2, 9000);
  }).then(function (d) {
    ok(d.newBest); deepEq(S.practiceBest(), { questions: 2, ms: 9000 });
  });
});

later('practice: ヒント回数を記録し、ベストにも残す', function () {
  store = {}; S.clearPracticeBest();
  var s = S.practice({ seed: 60, now: function () { return 0; } });
  var ans = s.getState().players[1].hand;
  s.onPracticeHint(1); s.onPracticeHint(2); s.onPracticeHint('x');
  eq(s.practiceStats().hints, 2);
  return s.act({ type: 'declare', guess: ans }).then(function () {
    deepEq(S.practiceBest(), { questions: 0, ms: 0, hints: 2 });
    s.onPracticeHint(5); eq(s.practiceStats().hints, 2, 'クリア後は変えない');
  });
});

later('practice: localStorage が壊れていても落ちずにメモリで保持', function () {
  store = {}; S.clearPracticeBest();
  lsBroken = true;
  var s = S.practice({ seed: 30, now: function () { return 0; } });
  var ans = s.getState().players[1].hand;
  return s.act({ type: 'declare', guess: ans }).then(function () {
    ok(s.practiceStats().newBest);
    deepEq(S.practiceBest(), { questions: 0, ms: 0 });
    S.clearPracticeBest();
    eq(S.practiceBest(), null);
  }).then(function () { lsBroken = false; }, function (e) { lsBroken = false; throw e; });
});

later('practice: 壊れた保存データは無視', function () {
  S.clearPracticeBest();
  store[S.PRACTICE_BEST_KEY] = '{oops';
  eq(S.practiceBest(), null);
  store[S.PRACTICE_BEST_KEY] = JSON.stringify({ questions: 'a', ms: 1 });
  eq(S.practiceBest(), null);
  delete store[S.PRACTICE_BEST_KEY];
});

later('practice: 外れ宣言だけでは保存されない／rematch でリセット', function () {
  store = {}; S.clearPracticeBest();
  var s = S.practice({ seed: 40 });
  var ans = s.getState().players[1].hand;
  var updates = 0;
  s.subscribe(function (ev) { if (ev.type === 'update') updates++; });
  return s.act(firstAsk(s, 0)).then(function () {
    return s.act({ type: 'declare', guess: wrongGuess(ans) });
  }).then(function (entry) {
    eq(entry.correct, false); eq(s.getState().turn, 0);
    eq(S.practiceBest(), null);
    eq(s.practiceIsNewBest, false);
    var s2 = s.rematch();
    ok(s2 && s2 !== s && typeof s2.getView === 'function', 'rematch は新しい session を返す');
    eq(s.isMyTurn(), false, '古い session は leave 済み');
    var st = s2.getState();
    eq(st.log.length, 0); eq(st.turn, 0); eq(st.firstPlayer, 1);
    eq(s2.practiceStats().questions, 0); eq(s2.practiceStats().misses, 0);
    eq(updates, 2);
    eq(s2.getState().players[0].name, s.getState().players[0].name, '名前は引き継ぐ');
    s2.leave();
  });
});

later('practice: 他人の手・leave 後は reject', function () {
  var s = S.practice({ seed: 50 });
  return s.act({ type: 'ask', by: 1, cardId: s.getState().field[0] }).then(function () { throw new Error('should reject'); }, function (e) {
    ok(/手番/.test(e.message));
    s.leave();
    return s.act(firstAsk(s, 0)).then(function () { throw new Error('should reject'); }, function (e2) { ok(/終了/.test(e2.message)); });
  });
});

// ------------------------------------------------------------ 非同期テストを順に実行
later('hotseat: 手牌を自分で選ぶ → 2人とも選ぶまで始まらない／自動メモOFF', function () {
  var s = S.hotseat({ numPlayers: 2, names: ['あ', 'い'], cpuDelayMs: 0, seed: 7, rules: { handMode: 'pick', autoMemo: false } });
  deepEq(s.rules(), { handMode: 'pick', autoMemo: false });
  var p0 = s.pickPending();
  ok(p0 && p0.idx === 0, '最初は席0');
  eq(s.isMyTurn(), false);
  eq(s.candidates(), null);
  var h0 = [{ n: 1, c: 'R' }, { n: 3, c: 'B' }, { n: 5, c: 'Y' }, { n: 6, c: 'R' }, { n: 9, c: 'B' }];
  var h1 = [{ n: 9, c: 'B' }, { n: 1, c: 'R' }, { n: 0, c: 'B' }, { n: 4, c: 'R' }, { n: 8, c: 'R' }]; // 未ソート・重複タイルあり
  return s.submitPick(0, h0).then(function () {
    eq(s.pickPending().idx, 1);
    return s.submitPick(1, h1);
  }).then(function () {
    eq(s.pickPending(), null);
    var st = s.getState();
    eq(TG.Tiles.handKey(st.players[0].hand), 'R1,B3,Y5,R6,B9');
    eq(TG.Tiles.handKey(st.players[1].hand), 'B0,R1,R4,R8,B9');
    eq(s.candidates(), null, '自動メモOFF');
    s.leave();
  });
});

later('cpu: 手牌を選ぶ／自動メモON なら候補は自分の手を除外しない（相手は自分用の20枚から）', function () {
  var s = S.cpu({ numPlayers: 2, cpuLevel: 'easy', cpuDelayMs: 0, seed: 3, rules: { handMode: 'pick', autoMemo: true } });
  ok(s.pickPending(), 'pick 待ち');
  var mine = [{ n: 0, c: 'R' }, { n: 0, c: 'B' }, { n: 1, c: 'R' }, { n: 1, c: 'B' }, { n: 2, c: 'R' }];
  return s.submitPick(0, mine).then(function () {
    eq(s.pickPending(), null);
    var c = s.candidates();
    ok(Array.isArray(c) && c.length > 3003, '候補数 ' + (c && c.length));
    ok(c.some(function (x) { return x.hand.some(function (t) { return t.n === 0 && t.c === 'R'; }); }), '自分と同じタイルも候補に残る');
    s.leave();
  });
});

later('practice: 自動メモOFF なら候補なし', function () {
  var s = S.practice({ rules: { autoMemo: false } });
  eq(s.candidates(), null);
  eq(s.rules().autoMemo, false);
  s.leave();
});

(function runAll() {
  var i = 0;
  function next() {
    if (i >= pending.length) { A.summary(); return; }
    var t = pending[i++];
    var r;
    try { r = Promise.resolve(t.fn()); } catch (e) { r = Promise.reject(e); }
    r.then(function () { A.results.pass++; console.log('  ok   ' + t.name); },
      function (e) { A.results.fail++; console.log('  FAIL ' + t.name + '\n       ' + (e && e.stack ? e.stack.split('\n').slice(0, 3).join('\n       ') : e)); })
      .then(next);
  }
  next();
})();
