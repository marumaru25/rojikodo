'use strict';
// TG.Net を「本物の TG.Transport」につないで、公開API（host/join/onLobby/addCPU/start/onStart/leave）だけで確かめる
//  - 前半: TG.Transport.createMemoryHub()（仮想時計つき）
//  - 後半: 既定の TG.Net（makeTransport 無し）→ TG.Transport.create() → PeerJS ドライバ。window.Peer は偽物を差し込む
var load = require('./load.js');
var TG = load({ quiet: true });
try { require('../src/engine/solver_multi.js'); } catch (e) { /* 無くても動く */ }
require('../src/net/00_transport.js');
require('../src/net/10_online.js');
var A = require('./_assert.js');
var ok = A.ok, eq = A.eq, deepEq = A.deepEq;

console.log('online_real.test.js');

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

// メモリハブ上の TG.Net インスタンス。受信メッセージを記録（漏れチェック用）、transport を覚えておく（wake 用）
function node(hub, extra) {
  var rec = [], ref = {};
  var o = {
    cpuDelay: 0, maxSeats: 4,
    makeTransport: function () {
      var t = hub.makeTransport();
      ref.t = t;
      t.onMessage(function (from, m) { rec.push(JSON.stringify(m)); });
      return t;
    }
  };
  for (var k in (extra || {})) o[k] = extra[k];
  var net = TG.Net.create(o);
  net.rec = rec; net.ref = ref;
  net.lobby = null; net.session = null;
  net.onLobby(function (lb) { net.lobby = lb; });
  net.onStart(function (s) { net.session = s; });
  return net;
}

// 人間役: 自分の手番で AI の手を session.act
function autoPlay(session) {
  var busy = false;
  session.errors = 0;
  function go() {
    if (busy || !session.isMyTurn()) return;
    busy = true;
    var a = TG.AI.decide(session.getView(), session.viewerIdx(), 'normal');
    session.act(a).then(function () { busy = false; go(); }, function () { busy = false; session.errors++; });
  }
  session.subscribe(function (ev) { if (ev.type === 'update') setImmediate(go); });
  setImmediate(go);
}

// =========================================================== メモリハブ
atest('ルーム設定: 自動メモなし（2人）。ホストだけが開始前に変えられ、両方の候補が出なくなる', async function () {
  var hub = TG.Transport.createMemoryHub();
  var h = node(hub, { maxSeats: 2 }), a = node(hub, { maxSeats: 2 });
  var r = await h.host('ホスト');
  ok(/^\d{4}$/.test(r.code), '4桁コード');
  await a.join(r.code, 'あい');
  await h.setRules({ autoMemo: false });
  await waitFor(function () { return a.lobby && a.lobby.rules && a.lobby.rules.autoMemo === false; }, 'rules to guest');
  await rejects(a.setRules({ autoMemo: true }), /ホストだけ/);
  var hs = await h.start();
  await waitFor(function () { return a.session; }, 'onStart');
  await rejects(h.setRules({ autoMemo: true }), /ゲーム中/);
  eq(hs.candidates(), null); eq(a.session.candidates(), null);
  eq(a.session.rules().autoMemo, false);
  autoPlay(hs); autoPlay(a.session);
  await waitFor(function () { return hs.getView().phase === 'over' && a.session.getView().phase === 'over'; }, 'over', 60000);
  eq(hs.errors + a.session.errors, 0);
  h.leave(); await hub.flush();
});

atest('ホスト＋クライアント2人＋CPUで1局完走、他人の手牌・中央は終局まで届かない', async function () {
  var hub = TG.Transport.createMemoryHub();
  var h = node(hub, { seedFn: function () { return 4242; } }), a = node(hub), b = node(hub);
  var r = await h.host('ホスト');
  ok(/^\d{4}$/.test(r.code));
  await a.join(r.code, 'あい');
  await b.join(r.code, 'べに');
  await h.addCPU('normal');
  await waitFor(function () { return a.lobby && a.lobby.players.length === 4 && b.lobby && b.lobby.players.length === 4; }, 'lobby');
  deepEq(a.lobby.players.map(function (p) { return p.isCPU; }), [false, false, false, true]);
  eq(a.lobby.isHost, false); eq(h.lobby.isHost, true);
  var hs = await h.start();
  await waitFor(function () { return a.session && b.session; }, 'onStart');
  eq(h.session, hs);
  eq(a.session.viewerIdx(), 1); eq(b.session.viewerIdx(), 2);
  ok(Array.isArray(a.session.candidates()), '自動メモ候補');
  [hs, a.session, b.session].forEach(autoPlay);
  await waitFor(function () {
    return [hs, a.session, b.session].every(function (s) { return s.getView().phase === 'over'; });
  }, 'game over', 60000);
  var fin = hs.getView();
  ok(fin.result, 'result あり');
  deepEq(a.session.getView().log, fin.log);
  eq(a.session.errors + b.session.errors, 0);
  // 終局後は全公開なので、ここで分かる「答え」と終局前の受信内容を突き合わせる
  [[a, 1], [b, 2]].forEach(function (pair) {
    var net = pair[0], me = pair[1];
    var secrets = [JSON.stringify(fin.center)];
    fin.players.forEach(function (p, i) { if (i !== me) secrets.push(JSON.stringify(p.hand)); });
    var n = 0;
    net.rec.forEach(function (raw) {
      var m = JSON.parse(raw);
      if (m.view && m.view.phase === 'over') return;
      n++;
      secrets.forEach(function (sec) { ok(raw.indexOf(sec) < 0, '席' + me + 'に秘密が届いた: ' + m.type); });
      if (m.view) {
        m.view.players.forEach(function (p, i) { if (i !== me) eq(p.hand, null); });
        eq(m.view.center, null);
      }
    });
    ok(n > 3);
  });
  h.leave(); await hub.flush();
});

atest('③ leave 後に同じ TG.Net で再び host / join できる（session.leave でも TG.Net.leave でも）', async function () {
  var hub = TG.Transport.createMemoryHub();
  var h = node(hub), a = node(hub);
  var r = await h.host('ほすと');
  await a.join(r.code, 'げすと');
  await waitFor(function () { return a.lobby && a.lobby.players.length === 2; }, 'lobby');
  var hs = await h.start();
  await waitFor(function () { return a.session; }, 'start');
  // ゲームから「やめる」= session.leave()
  hs.leave();
  await waitFor(function () { return a.lobby && a.lobby.closed; }, 'client sees closed');
  ok(/閉じ/.test(a.lobby.reason));
  await rejects(hs.act({ type: 'ask', cardId: hs.getView().field[0] }), /./);
  // 同じインスタンスで部屋を作り直せる
  a.session = null; h.session = null;
  var r2 = await h.host('ほすと');
  ok(/^\d{4}$/.test(r2.code));
  // 閉じられた側（クライアント）も、そのまま新しい部屋に入れる
  await a.join(r2.code, 'げすと');
  await h.addCPU('easy');
  await waitFor(function () { return a.lobby && !a.lobby.closed && a.lobby.players.length === 3; }, 'new lobby');
  var hs2 = await h.start();
  await waitFor(function () { return a.session; }, 'start2');
  eq(hs2.numPlayers, 3);
  // クライアントが session.leave() してもまた入れる
  a.session.leave();
  await rejects(a.session.act({ type: 'ask', cardId: 1 }), /./);
  h.leave(); await hub.flush();
  var r3 = await h.host('ほすと');
  await a.join(r3.code, 'げすと');
  await waitFor(function () { return h.lobby && h.lobby.players.length === 2; }, 'lobby3');
  // 二重 host は拒否
  await rejects(h.host('x'), /すでに/);
  h.leave(); a.leave(); await hub.flush();
});

atest('切断 → 59秒はCPUにならず「再接続待ち」、60秒でCPUに交代して最後まで進む', async function () {
  var hub = TG.Transport.createMemoryHub();
  var h = node(hub, { timers: hub.timers, cpuDelay: 300 }), a = node(hub), b = node(hub);
  var r = await h.host('ほすと');
  await a.join(r.code, 'えー'); await b.join(r.code, 'びー');
  await waitFor(function () { return h.lobby && h.lobby.players.length === 3; }, 'lobby');
  var hs = await h.start();
  await waitFor(function () { return a.session && b.session; }, 'start');
  var st = [];
  hs.subscribe(function (ev) { if (ev.type === 'status') st.push(ev.text); });
  var bst = [];
  b.session.subscribe(function (ev) { if (ev.type === 'status') bst.push(ev.text); });
  var aid = a.ref.t.id;
  hub.setOffline(aid, true);
  hub.kill(aid);
  await hub.advance(100);
  ok(st.some(function (t) { return /えーの接続が切れました（再接続待ち）/.test(t); }), 'host に再接続待ち');
  ok(bst.some(function (t) { return /えーの接続が切れました/.test(t); }), '他の参加者にも');
  eq(h.lobby.players[1].connected, false);
  eq(hs.getView().players[1].isCPU, false);
  await hub.advance(59000);
  eq(h.lobby.players[1].isCPU, false, '59秒ではまだ交代しない');
  await hub.advance(1500);
  eq(h.lobby.players[1].isCPU, true, '60秒で CPU に交代');
  ok(st.some(function (t) { return /えーさんが戻らないため、CPU/.test(t); }));
  autoPlay(hs); autoPlay(b.session);
  for (var i = 0; i < 400 && hs.getView().phase !== 'over'; i++) await hub.advance(400);
  eq(hs.getView().phase, 'over', 'CPU 交代後も最後まで進む');
  await waitFor(function () { return b.session.getView().phase === 'over'; }, 'b over');
  h.leave(); await hub.flush();
});

atest('iOS 想定: 40秒バックグラウンド → 画面に戻る(wake)と同じ席に復帰', async function () {
  var hub = TG.Transport.createMemoryHub();
  var h = node(hub, { timers: hub.timers }), a = node(hub);
  var r = await h.host('ほすと');
  await a.join(r.code, 'えー');
  await waitFor(function () { return h.lobby && h.lobby.players.length === 2; }, 'lobby');
  var hs = await h.start();
  await waitFor(function () { return a.session; }, 'start');
  var ast = [];
  a.session.subscribe(function (ev) { if (ev.type === 'status') ast.push(ev.text); });
  var aid = a.ref.t.id;
  hub.setOffline(aid, true);
  await hub.advance(40000);
  eq(h.lobby.players[1].connected, false, 'ホストは timeout で切断を検知');
  eq(a.session.isConnected(), false, 'クライアントも通信待ち表示');
  ok(ast.some(function (t) { return /再接続中/.test(t); }));
  hub.setOffline(aid, false);
  a.ref.t.wake();                 // visibilitychange → visible
  await hub.advance(10);
  await waitFor(function () { return h.lobby.players[1].connected; }, 'rejoined');
  eq(h.lobby.players[1].isCPU, false);
  eq(a.session.isConnected(), true);
  eq(a.session.viewerIdx(), 1);
  // 60秒を過ぎても CPU にならない（タイマーは解除済み）
  await hub.advance(30000);
  eq(h.lobby.players[1].isCPU, false);
  h.leave(); await hub.flush();
});

atest('再読み込み: ゲーム中にクライアントがページを読み込み直しても、同じ席・同じ盤面にもどる', async function () {
  var hub = TG.Transport.createMemoryHub();
  var snapA = null;
  var h = node(hub, { timers: hub.timers, maxSeats: 2 });
  var a = node(hub, { timers: hub.timers, maxSeats: 2, token: 'tok-a', onPersist: function (s) { snapA = s; } });
  var r = await h.host('ほすと');
  await a.join(r.code, 'えー');
  await waitFor(function () { return h.lobby && h.lobby.players.length === 2; }, 'lobby');
  var hs = await h.start();
  await waitFor(function () { return a.session; }, 'start');
  ok(snapA && snapA.role === 'client' && snapA.code === r.code, 'クライアントの保存');
  // 1手進める
  autoPlay(hs); autoPlay(a.session);
  for (var i = 0; i < 6; i++) await hub.advance(50);
  var logLen = hs.getView().log.length;
  // ページを閉じた（通信が突然切れる）
  var aid = a.ref.t.id;
  hub.setOffline(aid, true); hub.kill(aid);
  await hub.advance(5000);
  // 読み込み直し: 新しい TG.Net（同じ token）で保存した部屋にもどる
  var a2 = node(hub, { timers: hub.timers, maxSeats: 2, token: 'tok-a' });
  var p = a2.resume(snapA);
  await hub.advance(50);
  await p;
  await waitFor(function () { return a2.session; }, 'resumed start');
  eq(a2.session.viewerIdx(), 1, '同じ席');
  ok(a2.session.getView().log.length >= logLen, '同じ盤面');
  eq(h.lobby.players[1].connected, true);
  eq(h.lobby.players[1].isCPU, false);
  h.leave(); await hub.flush();
});

atest('再読み込み: ホストが読み込み直しても、同じ部屋コードで開き直して続きから（相手は自動で戻る）', async function () {
  var hub = TG.Transport.createMemoryHub();
  var snapH = null;
  var h = node(hub, { timers: hub.timers, maxSeats: 2, token: 'tok-h', onPersist: function (s) { snapH = s; } });
  var a = node(hub, { timers: hub.timers, maxSeats: 2, token: 'tok-a' });
  var r = await h.host('ほすと');
  await a.join(r.code, 'えー');
  await waitFor(function () { return h.lobby && h.lobby.players.length === 2; }, 'lobby');
  var hs = await h.start();
  await waitFor(function () { return a.session; }, 'start');
  await hs.act(TG.AI.decide(hs.getView(), 0, 'easy')).catch(function () {});
  await a.session.act(TG.AI.decide(a.session.getView(), 1, 'easy')).catch(function () {});
  await hub.advance(50);
  ok(snapH && snapH.role === 'host' && snapH.state, 'ホストの保存（盤面あり）');
  var hands = snapH.state.players.map(function (p) { return TG.Tiles.handKey(p.hand); });
  var logLen = snapH.state.log.length;
  // ホストのページが閉じた
  var hid = h.ref.t.id;
  hub.destroyPeer(hid);
  await hub.advance(2000);
  var h2 = node(hub, { timers: hub.timers, maxSeats: 2, token: 'tok-h' });
  var res = await h2.resume(snapH);
  eq(res.code, r.code, '同じ部屋コード');
  eq(res.resumed, true);
  var hs2 = h2.session;
  ok(hs2, 'ホストの session');
  deepEq(hs2.getView().players[0].hand && TG.Tiles.handKey(hs2.getView().players[0].hand), hands[0]);
  eq(hs2.getView().log.length, logLen);
  // クライアントは自動で再接続して同じ席に戻る
  for (var i = 0; i < 40 && !(h2.lobby && h2.lobby.players[1] && h2.lobby.players[1].connected); i++) await hub.advance(1000);
  eq(h2.lobby.players[1].connected, true, 'クライアントが戻ってきた');
  eq(h2.lobby.players[1].isCPU, false);
  autoPlay(hs2); autoPlay(a.session);
  for (var k = 0; k < 400 && hs2.getView().phase !== 'over'; k++) await hub.advance(200);
  eq(hs2.getView().phase, 'over', '最後まで遊べる');
  await waitFor(function () { return a.session.getView().phase === 'over'; }, 'a over');
  eq(TG.Tiles.handKey(a.session.getView().players[1].hand), hands[1], 'クライアントの手牌も同じ');
  h2.leave(); await hub.flush();
});

atest('CPU の保険: AI が失敗しても（場が空で宣言しかできない局面でも）手番が止まらず終局する', async function () {
  var hub = TG.Transport.createMemoryHub();
  var h = node(hub);
  var orig = TG.AI.decide;
  await h.host('ほすと');
  await h.addCPU('normal');
  var hs = await h.start();
  // ホスト（人間役）は質問しかせず宣言しない → 場が尽きて「宣言のみ」局面まで進める
  TG.AI.decide = function () { throw new Error('AI 故障'); };
  try {
    var busy = false;
    var go = function () {
      if (busy || !hs.isMyTurn()) return;
      var v = hs.getView();
      busy = true;
      var act = v.field.length ? { type: 'ask', cardId: v.field[0], param: (TG.Cards.byId(v.field[0]).choice || [null])[0] }
        : { type: 'declare', guess: orig(v, 0, 'easy').guess || [] };
      hs.act(act).then(function () { busy = false; setImmediate(go); }, function () { busy = false; });
    };
    hs.subscribe(function (ev) { if (ev.type === 'update') setImmediate(go); });
    setImmediate(go);
    await waitFor(function () { return hs.getView().phase === 'over'; }, 'over', 30000);
  } finally { TG.AI.decide = orig; }
  var lg = hs.getView().log;
  ok(lg.some(function (e) { return e.type === 'declare' && e.by === 1; }) || lg.filter(function (e) { return e.type === 'ask' && e.by === 1; }).length > 3, 'CPU も保険の手を打ち続けた');
  ok(hs.getView().result, 'result');
  h.leave(); await hub.flush();
});

// =========================================================== 偽 PeerJS（既定の TG.Net 経路）
function installFakePeer() {
  var reg = {}, seq = 0;
  function Em() { this._h = {}; }
  Em.prototype.on = function (ev, fn) { (this._h[ev] = this._h[ev] || []).push(fn); return this; };
  Em.prototype.emit = function (ev) { var a = [].slice.call(arguments, 1); (this._h[ev] || []).slice().forEach(function (f) { f.apply(null, a); }); };
  function Conn(peerId) { Em.call(this); this.peer = peerId; this.open = false; this.other = null; }
  Conn.prototype = Object.create(Em.prototype);
  Conn.prototype.send = function (d) {
    var o = this.other;
    if (!this.open || !o) return;
    if (typeof d !== 'string') throw new Error('raw serialization: string only');
    setImmediate(function () { if (o.open) o.emit('data', d); });
  };
  Conn.prototype.close = function () {
    if (!this.open) return;
    this.open = false;
    var self = this, o = this.other;
    setImmediate(function () { self.emit('close'); });
    if (o && o.open) { o.open = false; setImmediate(function () { o.emit('close'); }); }
  };
  function Peer(id, opts) {
    if (id && typeof id === 'object') { opts = id; id = null; }
    Em.call(this);
    var self = this;
    this.destroyed = false; this.disconnected = false; this.conns = [];
    setImmediate(function () {
      if (Peer.nextError) { var t = Peer.nextError; Peer.nextError = null; self.emit('error', { type: t }); return; }
      var pid = id || ('fake-' + (++seq));
      if (reg[pid]) { self.emit('error', { type: 'unavailable-id' }); return; }
      reg[pid] = self; self.id = pid; self.emit('open', pid);
    });
  }
  Peer.prototype = Object.create(Em.prototype);
  Peer.prototype.connect = function (rid, o) {
    var self = this, c = new Conn(rid);
    Peer.lastConnectOpts = o;
    this.conns.push(c);
    setImmediate(function () {
      var r = reg[rid];
      if (!r || r.destroyed) { self.emit('error', { type: 'peer-unavailable' }); return; }
      var c2 = new Conn(self.id);
      c.other = c2; c2.other = c;
      r.conns.push(c2);
      r.emit('connection', c2);
      c.open = true; c2.open = true;
      c2.emit('open'); c.emit('open');
    });
    return c;
  };
  Peer.prototype.reconnect = function () { this.disconnected = false; };
  Peer.prototype.destroy = function () {
    if (this.destroyed) return;
    this.destroyed = true;
    if (reg[this.id] === this) delete reg[this.id];
    this.conns.forEach(function (c) { c.close(); });
    this.emit('close');
  };
  Peer.reg = reg;
  globalThis.Peer = Peer;
  return Peer;
}

atest('既定の TG.Net: PeerJS が無ければ日本語で断る → 後から読み込まれたら「押した時点」で使える', async function () {
  delete globalThis.Peer;
  globalThis.TG_PEER_FAILED = true;
  eq(TG.Net.available, false);
  var t0 = Date.now();
  await rejects(TG.Net.host('ほすと'), /インターネット接続が必要/);
  ok(Date.now() - t0 < 1000, '読み込み失敗が分かっていれば待たない');
  await rejects(TG.Net.join('1234', 'x'), /インターネット接続が必要/);
  // async 読み込み中に押した → 読み込みを待ってからつなぐ
  globalThis.TG_PEER_FAILED = false;
  var p = TG.Net.host('ほすと');
  setTimeout(installFakePeer, 300);
  var r = await p;
  ok(/^\d{4}$/.test(r.code));
  eq(TG.Net.available, true);
  ok(globalThis.Peer.reg['rojikodo-' + r.code], '本物の TG.Transport → PeerJS ドライバで rojikodo-xxxxxx を開いた');
  TG.Net.leave();
  await sleep(300);
});

atest('既定の TG.Net（PeerJS ドライバ）: host/join/満員/start/onStart → session.leave → もう一度 host', async function () {
  installFakePeer();
  var lobby = null, started = null;
  var offL = TG.Net.onLobby(function (lb) { lobby = lb; });
  var offS = TG.Net.onStart(function (s) { started = s; });
  var r = await TG.Net.host('ほすと');
  var c = TG.Net.create({}); // makeTransport 無し = 本物の TG.Transport.create()
  var cs = null;
  c.onStart(function (s) { cs = s; });
  await c.join(r.code, 'げすと');
  eq(globalThis.Peer.lastConnectOpts.serialization, 'raw');
  eq(globalThis.Peer.lastConnectOpts.reliable, true);
  // 2人戦のみ: 満員なので CPU は追加できない
  await rejects(TG.Net.addCPU('easy'), /満員/);
  await waitFor(function () { return lobby && lobby.players.length === 2; }, 'lobby');
  // 失敗する操作は reject（戻り値を捨てても unhandledrejection にならない）
  TG.Net.removeSeat(0);
  await rejects(TG.Net.removeSeat(0), /ホストの席/);
  var hs = await TG.Net.start();
  eq(started, hs);
  await waitFor(function () { return cs; }, 'client start');
  eq(cs.viewerIdx(), 1);
  deepEq(cs.getView().players[0].hand, null);
  autoPlay(hs); autoPlay(cs);
  await waitFor(function () { return hs.getView().phase === 'over' && cs.getView().phase === 'over'; }, 'over', 60000);
  // ③ ゲーム画面の「やめる」= session.leave() の後でも、もう一度部屋を作れる
  hs.leave();
  await waitFor(function () { return cs.isConnected() === false; }, 'client notified');
  var r2 = await TG.Net.host('ほすと');
  ok(/^\d{4}$/.test(r2.code));
  // 閉じられたクライアントもそのまま新しい部屋へ
  await c.join(r2.code, 'げすと');
  await waitFor(function () { return lobby && lobby.players.length === 2; }, 'lobby2');
  TG.Net.leave(); c.leave();
  offL(); offS();
  await sleep(300);
});

atest('PeerJS エラー: unavailable-id は別コードで再試行、サーバー不通は日本語メッセージ', async function () {
  var Peer = installFakePeer();
  var codes = ['1111', '2222', '3333'], k = 0;
  // 111111 を他人が使用中
  new Peer('rojikodo-1111');
  await sleep(5);
  var n = TG.Net.create({ transportOptions: { randomCode: function () { return codes[k++]; } } });
  var r = await n.host('ほすと');
  eq(r.code, '2222');
  n.leave();
  await sleep(300);
  Peer.nextError = 'server-error';
  var e = await rejects(TG.Net.create({}).host('ほすと'), /通信サーバーにつながりません/);
  eq(e.type, 'server-error');
  Peer.nextError = 'browser-incompatible';
  await rejects(TG.Net.create({}).join('1234', 'x'), /ブラウザ/);
  await rejects(TG.Net.create({}).join('9999', 'x'), /部屋が見つかりません/);
  await rejects(TG.Net.create({}).join('12', 'x'), /4桁/);
});

(async function () {
  var unhandled = 0;
  process.on('unhandledRejection', function (e) { unhandled++; console.log('  unhandledRejection: ' + (e && e.message)); });
  for (var i = 0; i < cases.length; i++) {
    var c = cases[i];
    try { await c.fn(); A.results.pass++; console.log('  ok   ' + c.name); }
    catch (e) {
      A.results.fail++; A.results.failures.push({ name: c.name, error: e });
      console.log('  FAIL ' + c.name + '\n       ' + (e && e.stack ? e.stack.split('\n').slice(0, 3).join('\n       ') : e));
    }
  }
  await sleep(20);
  try { eq(unhandled, 0, 'unhandledRejection が出ていない'); A.results.pass++; console.log('  ok   unhandledRejection なし'); }
  catch (e) { A.results.fail++; console.log('  FAIL ' + e.message); }
  A.summary();
  process.exit(process.exitCode || 0);
})();
