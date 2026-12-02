'use strict';
// TG.Net（オンライン・ホスト権威型）をメモリハブで検証
var load = require('./load.js');
var TG = load({ quiet: true });
require('../src/net/00_transport.js');
require('../src/net/10_online.js');
var A = require('./_assert.js');
var ok = A.ok, eq = A.eq, deepEq = A.deepEq;

console.log('online.test.js');

var cases = [];
function atest(name, fn) { cases.push({ name: name, fn: fn }); }

function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
async function waitFor(cond, label, ms) {
  var end = Date.now() + (ms || 30000);
  while (!cond()) {
    if (Date.now() > end) throw new Error('timeout: ' + (label || 'waitFor'));
    await sleep(1);
  }
}
async function rejects(p, re) {
  try { await p; } catch (e) { if (re && !re.test(e.message)) throw new Error('message mismatch: ' + e.message); return e; }
  throw new Error('expected reject');
}

// クライアント側が受け取ったメッセージ（JSON 文字列）をすべて記録する
function makeNode(hub, extra) {
  var rec = [];
  var o = {
    cpuDelay: 0, maxSeats: 4,
    makeTransport: function () {
      var t = hub.makeTransport();
      t.onMessage(function (from, m) { rec.push(JSON.stringify(m)); });
      return t;
    }
  };
  for (var k in (extra || {})) o[k] = extra[k];
  var net = TG.Net.create(o);
  net.rec = rec;
  return net;
}

// 人間役: 自分の手番になったら AI で手を決めて session.act する
function autoPlay(session, level) {
  var busy = false;
  function go() {
    if (busy || !session.isMyTurn()) return;
    busy = true;
    var v = session.getView();
    var a = TG.AI.decide(v, session.viewerIdx(), level || 'normal');
    session.act(a).then(function () { busy = false; go(); }, function (e) { busy = false; session.errors = (session.errors || 0) + 1; console.log('act error', e.message); });
  }
  session.events = [];
  session.subscribe(function (ev) { session.events.push(ev); if (ev.type === 'update') setImmediate(go); });
  setImmediate(go);
}

// ------------------------------------------------------------------ ロビー
atest('ロビー: 名前重複は(2)、最大4席、1人では開始できない、CPU追加/削除', async function () {
  var hub = TG.Transport.createMemoryHub();
  var h = makeNode(hub), a = makeNode(hub), b = makeNode(hub), c = makeNode(hub), d = makeNode(hub);
  var lobbies = [];
  h.onLobby(function (lb) { lobbies.push(lb); });
  var r = await h.host('たろう');
  ok(/^\d{6}$/.test(r.code), '6桁コード');
  await rejects(h.start(), /2人以上/);
  var aLobby = null;
  a.onLobby(function (lb) { aLobby = lb; });
  await a.join(r.code, 'たろう');
  await b.join(r.code, 'たろう');
  await hub.flush();
  var names = lobbies[lobbies.length - 1].players.map(function (p) { return p.name; });
  deepEq(names, ['たろう', 'たろう(2)', 'たろう(3)']);
  eq(lobbies[lobbies.length - 1].isHost, true);
  await waitFor(function () { return aLobby && aLobby.players.length === 3; }, 'client lobby');
  eq(aLobby.isHost, false);
  eq(aLobby.code, r.code);
  await rejects(a.addCPU('easy'), /ホスト/);
  await h.addCPU('hard');
  await rejects(h.addCPU('easy'), /満員/);
  await rejects(c.join(r.code, 'じろう'), /満員/);
  await h.removeSeat(3);
  await c.join(r.code, 'じろう');
  await hub.flush();
  eq(h._debug.seats().length, 4);
  // 抜けた人（ロビー中）は席から消える
  b.leave();
  await waitFor(function () { return h._debug.seats().length === 3; }, 'leave in lobby');
  deepEq(h._debug.seats().map(function (s) { return s.name; }), ['たろう', 'たろう(2)', 'じろう']);
  await rejects(d.join('000000', 'x'), /見つかりません/);
  h.leave(); await hub.flush();
});

// ------------------------------------------------------- 1局完走 + 手牌漏れ
atest('ホスト＋クライアント2人＋CPU1で1局完走、他人の手牌はクライアントへ送られない', async function () {
  for (var round = 0; round < 3; round++) {
    var hub = TG.Transport.createMemoryHub();
    var h = makeNode(hub, { seedFn: function () { return 1000 + round; } });
    var a = makeNode(hub), b = makeNode(hub);
    var sess = {};
    h.onStart(function (s) { sess.h = s; });
    a.onStart(function (s) { sess.a = s; });
    b.onStart(function (s) { sess.b = s; });
    var r = await h.host('ホスト');
    await a.join(r.code, 'あい');
    await b.join(r.code, 'べに');
    await h.addCPU('normal');
    await hub.flush();
    var hs = await h.start();
    eq(hs, sess.h);
    await waitFor(function () { return sess.a && sess.b; }, 'onStart clients');
    eq(sess.a.mode, 'online'); eq(sess.a.numPlayers, 4);
    eq(sess.h.viewerIdx(), 0); eq(sess.a.viewerIdx(), 1); eq(sess.b.viewerIdx(), 2);
    eq(sess.a.targetCount(), 4); eq(sess.a.targetLabel(), '中央のタイル');
    ok(Array.isArray(sess.a.candidates()), 'candidates はクライアントの view から計算できる');
    var full = h._debug.state();
    var secret = {
      1: [JSON.stringify(full.players[0].hand), JSON.stringify(full.players[2].hand), JSON.stringify(full.players[3].hand), JSON.stringify(full.center)],
      2: [JSON.stringify(full.players[0].hand), JSON.stringify(full.players[1].hand), JSON.stringify(full.players[3].hand), JSON.stringify(full.center)]
    };
    // 自分の手牌は届いている
    deepEq(sess.a.getView().players[1].hand, full.players[1].hand);
    [sess.h, sess.a, sess.b].forEach(function (s) { autoPlay(s, 'normal'); });
    await waitFor(function () { return h._debug.state().phase === 'over'; }, 'game over', 60000);
    await waitFor(function () { return sess.a.getView().phase === 'over' && sess.b.getView().phase === 'over'; }, 'clients over');
    var fin = h._debug.state();
    deepEq(sess.a.getView().log, fin.log, 'クライアントのログはホストと同じ');
    deepEq(sess.a.getView().result, fin.result);
    ok(sess.a.events.some(function (e) { return e.type === 'over'; }), 'over イベント');
    ok(sess.a.events.some(function (e) { return e.type === 'log'; }), 'log イベント');
    eq(sess.a.errors || 0, 0); eq(sess.b.errors || 0, 0);
    // 漏れチェック: 終了前に届いた全メッセージ
    [[a, 1], [b, 2]].forEach(function (pair) {
      var net = pair[0], me = pair[1];
      var n = 0;
      net.rec.forEach(function (raw) {
        var m = JSON.parse(raw);
        if (m.view && m.view.phase === 'over') return; // 終了後は全公開が仕様
        n++;
        secret[me].forEach(function (sec) { ok(raw.indexOf(sec) < 0, '席' + me + 'に他人の手牌/中央が届いた: ' + m.type); });
        if (m.view) {
          m.view.players.forEach(function (p, i) { if (i !== me) eq(p.hand, null, '他人の hand は null'); });
          eq(m.view.center, null, 'center は null');
          eq(m.view.seed, null, 'seed は隠す');
          ok(m.view.deck.every(function (x) { return x === null; }), '山札の中身は隠す');
        }
      });
      ok(n > 3, '終了前のメッセージを受信している');
    });
    // 終局後は全公開
    deepEq(sess.a.getView().center, fin.center);
    h.leave(); await hub.flush();
  }
});

atest('2人戦: 手番外/不正な act は reject、クライアントの rematch はホストに依頼、ホストの rematch で再戦', async function () {
  var hub = TG.Transport.createMemoryHub();
  var h = makeNode(hub), a = makeNode(hub);
  var sa = null;
  a.onStart(function (s) { sa = s; });
  var r = await h.host('ほすと');
  await a.join(r.code, 'げすと');
  await hub.flush();
  var sh = await h.start();
  await waitFor(function () { return sa; }, 'start');
  eq(sa.targetLabel(), '相手の手'); eq(sa.targetCount(), 5);
  var mine = sh.isMyTurn() ? sh : sa, other = mine === sh ? sa : sh;
  await rejects(other.act({ type: 'ask', cardId: other.getView().field[0] }), /手番/);
  await rejects(mine.act({ type: 'ask', cardId: 999 }), /場にありません/);
  // クライアントが by を偽っても自分の席として扱われる
  autoPlay(sh); autoPlay(sa);
  await waitFor(function () { return h._debug.state().phase === 'over'; }, 'over', 60000);
  await waitFor(function () { return sa.getView().phase === 'over'; }, 'client over');
  var statuses = [];
  sh.subscribe(function (ev) { if (ev.type === 'status') statuses.push(ev.text); });
  await sa.rematch();
  await waitFor(function () { return statuses.some(function (t) { return /もう一戦/.test(t); }); }, 'rematch request');
  var gid = sa.gameId;
  await sh.rematch();
  await waitFor(function () { return sa.gameId !== gid; }, 'client new game');
  eq(sa.getView().phase, 'play');
  eq(sa.getView().log.length, 0);
  eq(sh.getView().log.length, 0);
  h.leave(); await hub.flush();
});

atest('切断: 再接続待ち表示 → 戻れば復帰 / 戻らなければCPUに交代して最後まで進む', async function () {
  var hub = TG.Transport.createMemoryHub();
  var h = makeNode(hub, { reconnectTimeout: 80 }), a = makeNode(hub), b = makeNode(hub);
  var sa = null, sb = null;
  a.onStart(function (s) { sa = s; }); b.onStart(function (s) { sb = s; });
  var r = await h.host('ほすと');
  await a.join(r.code, 'えー');
  await b.join(r.code, 'びー');
  await hub.flush();
  var sh = await h.start();
  await waitFor(function () { return sa && sb; }, 'start');
  var hs = [], bs = [];
  sh.subscribe(function (ev) { if (ev.type === 'status') hs.push(ev.text); });
  sb.subscribe(function (ev) { if (ev.type === 'status') bs.push(ev.text); });

  // a の接続が突然切れる → 再接続待ち表示
  hub.kill(a._debug.transport().id);
  await waitFor(function () { return hs.some(function (t) { return t === 'えーの接続が切れました（再接続待ち）'; }); }, 'host status');
  await waitFor(function () { return bs.some(function (t) { return /えーの接続が切れました（再接続待ち）/.test(t); }); }, 'other client status');
  eq(h._debug.seats()[1].connected, false);
  // transport の自動再接続（仮想時計）→ 席に復帰
  await hub.advance(1000);
  await waitFor(function () { return h._debug.seats()[1].connected; }, 'rejoined');
  ok(hs.some(function (t) { return /えーさんが戻ってきました/.test(t); }));
  eq(h._debug.seats()[1].isCPU, false);

  // 今度は戻らない（オフラインのまま）→ CPU に交代
  var aid = a._debug.transport().id;
  hub.setOffline(aid, true);
  hub.kill(aid);
  await waitFor(function () { return h._debug.seats()[1].isCPU; }, 'replaced by CPU', 5000);
  ok(hs.some(function (t) { return /えーさんが戻らないため、CPU/.test(t); }));
  eq(h._debug.state().players[1].isCPU, true);
  autoPlay(sh); autoPlay(sb);
  await waitFor(function () { return h._debug.state().phase === 'over'; }, 'over', 60000);
  await waitFor(function () { return sb.getView().phase === 'over'; }, 'b over');
  h.leave(); await hub.flush();
});

atest('退出: ホストが閉じるとクライアントに通知、クライアント退出はCPUに交代', async function () {
  var hub = TG.Transport.createMemoryHub();
  var h = makeNode(hub), a = makeNode(hub), b = makeNode(hub);
  var sa = null, sb = null;
  a.onStart(function (s) { sa = s; }); b.onStart(function (s) { sb = s; });
  var r = await h.host('ほすと');
  await a.join(r.code, 'えー'); await b.join(r.code, 'びー');
  await hub.flush();
  await h.start();
  await waitFor(function () { return sa && sb; }, 'start');
  sb.leave();
  await waitFor(function () { return h._debug.seats()[2].isCPU; }, 'b replaced');
  var as = [];
  sa.subscribe(function (ev) { if (ev.type === 'status') as.push(ev.text); });
  h.leave();
  await waitFor(function () { return as.some(function (t) { return /ホストが部屋を閉じました/.test(t); }); }, 'closed notice');
  await rejects(sa.act({ type: 'declare', guess: [] }), /./);
});

(async function () {
  for (var i = 0; i < cases.length; i++) {
    var c = cases[i];
    try { await c.fn(); A.results.pass++; console.log('  ok   ' + c.name); }
    catch (e) {
      A.results.fail++; A.results.failures.push({ name: c.name, error: e });
      console.log('  FAIL ' + c.name + '\n       ' + (e && e.stack ? e.stack.split('\n').slice(0, 3).join('\n       ') : e));
    }
  }
  A.summary();
  process.exit(process.exitCode || 0);
})();
