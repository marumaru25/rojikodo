// node tests/session.test.js — TG.Session.createLocal（src/session/00_base.js）
'use strict';
var path = require('path');
var A = require('./_assert');
var TG = require('./load')();
require(path.join(__dirname, '..', 'src', 'session', '00_base.js'));

var results = { pass: 0, fail: 0 };
var queue = [];
function test(name, fn) { queue.push({ name: name, fn: fn }); }
function wait(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

// 人間ダミー: 自分の手番なら AI(hard) に打たせる。over まで走らせて結果を返す
function playOut(session, opts) {
  opts = opts || {};
  return new Promise(function (resolve, reject) {
    var ev = { log: [], update: 0, over: 0, pass: [], status: [] };
    var guard = setTimeout(function () { reject(new Error('タイムアウト（終局しない）')); }, opts.timeout || 20000);
    var busy = false;
    function humanMove() {
      if (busy || !session.isMyTurn()) return;
      busy = true;
      var v = session.viewerIdx();
      var a = TG.AI.decide(session.getView(), v, 'hard');
      setTimeout(function () {
        session.act(a).then(function () { busy = false; humanMove(); }, function (e) { clearTimeout(guard); reject(e); });
      }, 0);
    }
    var unsub = session.subscribe(function (e) {
      if (e.type === 'log') ev.log.push(e.entry);
      else if (e.type === 'update') { ev.update++; setTimeout(humanMove, 0); }
      else if (e.type === 'pass') {
        ev.pass.push(e);
        // 目隠し画面の OK 相当。ack までは viewer は前の人のまま・誰も操作できない
        A.ok(!session.isMyTurn(), 'ackPass 前は操作できない');
        setTimeout(function () { session.ackPass(); }, 0);
      }
      else if (e.type === 'status') ev.status.push(e.text);
      else if (e.type === 'over') { ev.over++; clearTimeout(guard); setTimeout(function () { unsub(); resolve(ev); }, 5); }
    });
    setTimeout(humanMove, 0);
  });
}

function mk(n, mode, extra) {
  var players = [];
  for (var i = 0; i < n; i++) players.push(i === 0 ? { name: 'あなた' } : { name: 'CPU' + i, isCPU: true, cpuLevel: ['easy', 'normal', 'hard'][i % 3] });
  var o = { mode: mode || 'cpu', numPlayers: n, players: players, seed: 1234 + n, cpuDelayMs: 0 };
  for (var k in extra || {}) o[k] = extra[k];
  return TG.Session.createLocal(o);
}

[2, 3, 4].forEach(function (n) {
  test(n + '人戦: 人間ダミー + CPU で1局完走', function () {
    var s = mk(n);
    A.eq(s.numPlayers, n);
    A.eq(s.viewerIdx(), 0);
    A.eq(s.targetCount(), n === 4 ? 4 : 5);
    A.eq(s.targetLabel(), n === 2 ? '相手の手' : '中央のタイル');
    var c = s.candidates();
    A.ok(Array.isArray(c) && c.length > 0, 'candidates が配列');
    A.eq(s.getView().players[1].hand, null, '他人の手は隠れる');
    return playOut(s).then(function (ev) {
      var st = s.getState();
      A.eq(st.phase, 'over');
      A.eq(ev.over, 1, 'over は1回');
      A.eq(ev.log.length, st.log.length, 'log イベント数 = ログ件数');
      A.ok(ev.update >= 1);
      A.eq(s.candidates(), null, '終了後 candidates は null');
      A.ok(s.getView().players[1].hand, '終了後は全公開');
      A.eq(s.isMyTurn(), false);
      s.leave();
    });
  });
});

test('全員CPU: 自動で終局', function () {
  var s = TG.Session.createLocal({ mode: 'cpu', numPlayers: 3, seed: 7, cpuDelayMs: 0, humanIdxs: [],
    players: [{ isCPU: true, cpuLevel: 'hard' }, { isCPU: true, cpuLevel: 'normal' }, { isCPU: true, cpuLevel: 'easy' }] });
  return playOut(s).then(function (ev) { A.eq(s.getState().phase, 'over'); A.eq(ev.over, 1); });
});

test('hotseat 2人: pass イベントで viewer が切り替わり完走', function () {
  var s = TG.Session.createLocal({ mode: 'hotseat', numPlayers: 2, seed: 99, cpuDelayMs: 0,
    players: [{ name: 'あか' }, { name: 'あお' }] });
  A.eq(s.viewerPolicy, 'hotseat');
  A.eq(s.viewerIdx(), s.getState().turn, '最初の viewer は先攻');
  A.ok(s.pendingPass(), '開始時 pendingPass');
  return playOut(s).then(function (ev) {
    A.ok(ev.pass.length >= 2, 'pass が出る（初回含む）: ' + ev.pass.length);
    ev.pass.forEach(function (p) { A.ok(p.toIdx === 0 || p.toIdx === 1); A.eq(p.name, p.toIdx === 0 ? 'あか' : 'あお'); });
    A.eq(s.getState().phase, 'over');
  });
});

test('hotseat 3人(人間2+CPU1): 完走', function () {
  var s = TG.Session.createLocal({ mode: 'hotseat', numPlayers: 3, seed: 5, cpuDelayMs: 0,
    players: [{ name: 'A' }, { name: 'B' }, { name: 'C', isCPU: true, cpuLevel: 'normal' }] });
  A.deepEq(s.humanIdxs(), [0, 1]);
  return playOut(s).then(function (ev) { A.eq(s.getState().phase, 'over'); ev.pass.forEach(function (p) { A.ok(p.toIdx !== 2); }); });
});

test('act: 不正手・手番外は reject、状態は変わらない', function () {
  var s = mk(2, 'cpu', { cpuDelayMs: 100000 });
  var st = s.getState();
  var p = s.isMyTurn()
    ? s.act({ type: 'ask', cardId: 999 })
    : s.act({ type: 'ask', cardId: st.field[0], param: null });
  return p.then(function () { throw new Error('reject されるはず'); }, function (e) {
    A.ok(e instanceof Error && e.message, 'Error');
    A.eq(s.getState().log.length, 0);
    return s.act(null).then(function () { throw new Error('reject されるはず'); }, function () { s.leave(); });
  });
});

test('act: 合法手は resolve(entry) し log→update の順で通知', function () {
  var players = [{ name: 'あなた' }, { name: 'CPU', isCPU: true, cpuLevel: 'easy' }];
  var s, seed = 0;
  do { s = TG.Session.createLocal({ numPlayers: 2, players: players, seed: seed++, cpuDelayMs: 100000 }); if (!s.isMyTurn()) s.leave(); } while (!s.isMyTurn());
  var order = [];
  s.subscribe(function (e) { order.push(e.type); });
  var id = s.getState().field[0], card = TG.Cards.byId(id);
  return s.act({ type: 'ask', cardId: id, param: card.choice ? card.choice[0] : null }).then(function (entry) {
    A.eq(entry.type, 'ask'); A.eq(entry.by, 0);
    A.deepEq(order, ['log', 'update']);
    A.eq(s.isMyTurn(), false);
    s.leave();
  });
});

test('CPU の思考が失敗 → status 通知して合法手で続行', function () {
  var calls = 0;
  var s = mk(3, 'cpu', { decideCPU: function () { calls++; if (calls % 2) throw new Error('boom'); return null; } });
  return playOut(s).then(function (ev) {
    A.ok(ev.status.length > 0, 'status が出る');
    A.eq(s.getState().phase, 'over');
  });
});

test('leave 後は CPU が止まり、act は reject', function () {
  var s = TG.Session.createLocal({ numPlayers: 2, seed: 3, cpuDelayMs: 5, humanIdxs: [],
    players: [{ isCPU: true }, { isCPU: true }] });
  var n0 = s.getState().log.length;
  s.leave();
  return wait(60).then(function () {
    A.eq(s.getState().log.length, n0, 'ログが増えない');
    return s.act({ type: 'declare', guess: [] }).then(function () { throw new Error('reject されるはず'); }, function () {});
  });
});

test('setPaused で CPU 停止・再開', function () {
  var s = TG.Session.createLocal({ numPlayers: 2, seed: 4, cpuDelayMs: 5, humanIdxs: [],
    players: [{ isCPU: true }, { isCPU: true }] });
  s.setPaused(true);
  return wait(40).then(function () {
    A.eq(s.getState().log.length, 0);
    s.setPaused(false);
    return wait(60);
  }).then(function () { A.ok(s.getState().log.length > 0, '再開後に進む'); s.leave(); });
});

test('rematch: 新しい seed・ログ空・update 通知', function () {
  var s = mk(2);
  return playOut(s).then(function () {
    var seed0 = s.getState().seed;
    var ups = 0;
    s.subscribe(function (e) { if (e.type === 'update') ups++; });
    s.rematch();
    var st = s.getState();
    A.eq(st.phase, 'play'); A.eq(st.log.length, 0);
    A.ok(st.seed !== seed0, 'seed が変わる');
    A.ok(ups >= 1, 'update');
    A.eq(st.players[1].name, 'CPU1', '同じ設定');
    return playOut(s);
  }).then(function () { A.eq(s.getState().phase, 'over'); s.leave(); });
});

(function run(i) {
  if (i >= queue.length) {
    console.log('\n' + results.pass + '/' + (results.pass + results.fail) + ' passed' + (results.fail ? ', ' + results.fail + ' FAILED' : ''));
    if (results.fail) process.exitCode = 1;
    return;
  }
  var t = queue[i];
  Promise.resolve().then(t.fn).then(function () { results.pass++; console.log('  ok   ' + t.name); },
    function (e) { results.fail++; console.log('  FAIL ' + t.name + '\n       ' + (e && e.stack ? e.stack.split('\n').slice(0, 3).join('\n       ') : e)); })
    .then(function () { run(i + 1); });
})(0);
