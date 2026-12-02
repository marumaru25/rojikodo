'use strict';
// TG.Transport のメモリ実装で host / join / send / broadcast / close / heartbeat / 再接続 を確認
require('../src/net/00_transport.js');
var A = require('./_assert.js');
var ok = A.ok, eq = A.eq, deepEq = A.deepEq;
var T = globalThis.TG.Transport;

console.log('transport.test.js');

var cases = [];
function atest(name, fn) { cases.push({ name: name, fn: fn }); }

function record(t) {
  var r = { msgs: [], opens: [], closes: [], status: [] };
  t.onMessage(function (from, m) { r.msgs.push([from, m]); });
  t.onPeerOpen(function (p) { r.opens.push(p); });
  t.onPeerClose(function (p, why) { r.closes.push([p, why]); });
  t.onStatus(function (s) { r.status.push(s.type); });
  return r;
}

async function rejects(p, re) {
  try { await p; } catch (e) { if (re && !re.test(e.message)) throw new Error('message mismatch: ' + e.message); return e; }
  throw new Error('expected reject');
}

atest('Node では PeerJS 無し → available=false、create は Error', async function () {
  eq(T.available, false);
  A.throws(function () { T.create(); }, 'PeerJS');
});

atest('host: peer id は tagiron-+6桁、join で相互に open', async function () {
  var hub = T.createMemoryHub();
  var h = hub.makeTransport(), c = hub.makeTransport();
  var rh = record(h), rc = record(c);
  var res = await h.host('123456');
  deepEq(res, { code: '123456', peerId: 'tagiron-123456' });
  ok(h.isHost);
  var jr = await c.join('123456');
  eq(jr.hostId, 'tagiron-123456');
  await hub.flush();
  deepEq(rh.opens, [c.id]);
  deepEq(rc.opens, ['tagiron-123456']);
  deepEq(h.peers(), [c.id]);
});

atest('host: コード省略時は6桁ランダム', async function () {
  var hub = T.createMemoryHub();
  var r = await hub.makeTransport().host();
  ok(/^\d{6}$/.test(r.code)); eq(r.peerId, 'tagiron-' + r.code);
});

atest('host: ID 衝突時は別コードで再試行、5回全部衝突なら reject', async function () {
  var hub = T.createMemoryHub();
  await hub.makeTransport().host('111111');
  await hub.makeTransport().host('222222');
  var codes = ['111111', '222222', '333333'], i = 0;
  var h = hub.makeTransport({ randomCode: function () { return codes[i++]; } });
  var r = await h.host('111111');
  eq(r.code, '333333');
  var h2 = hub.makeTransport({ randomCode: function () { return '111111'; } });
  await rejects(h2.host('111111'), /部屋を作れません/);
});

atest('join: 不正コード / 存在しない部屋は reject', async function () {
  var hub = T.createMemoryHub();
  await rejects(hub.makeTransport().join('12a'), /6桁/);
  await rejects(hub.makeTransport().join('999999'), /部屋が見つかりません/);
});

atest('send / broadcast: JSON メッセージが届く（3人）', async function () {
  var hub = T.createMemoryHub();
  var h = hub.makeTransport(), a = hub.makeTransport(), b = hub.makeTransport();
  var rh = record(h), ra = record(a), rb = record(b);
  await h.host('100200'); await a.join('100200'); await b.join('100200');
  await hub.flush();
  ok(a.send(h.hostId, { type: 'hello', n: 1 }));
  eq(a.send('nobody', { x: 1 }), false);
  ok(h.send(b.id, { type: 'priv', arr: [1, 2] }));
  eq(h.broadcast({ type: 'all' }), 2);
  eq(h.broadcast({ type: 'notA' }, a.id), 1);
  await hub.flush();
  deepEq(rh.msgs, [[a.id, { type: 'hello', n: 1 }]]);
  deepEq(ra.msgs, [[h.id, { type: 'all' }]]);
  deepEq(rb.msgs, [[h.id, { type: 'priv', arr: [1, 2] }], [h.id, { type: 'all' }], [h.id, { type: 'notA' }]]);
});

atest('close: ホストが閉じるとクライアントは bye で閉じ、再接続しない', async function () {
  var hub = T.createMemoryHub();
  var h = hub.makeTransport(), a = hub.makeTransport();
  var ra = record(a);
  await h.host('300300'); await a.join('300300'); await hub.flush();
  h.close();
  await hub.advance(20000);
  deepEq(ra.closes, [['tagiron-300300', 'bye']]);
  deepEq(ra.status, []);
  eq(h.send(a.id, {}), false);
  // 同じコードで作り直せる
  var r = await hub.makeTransport().host('300300');
  eq(r.code, '300300');
});

atest('close: クライアントが抜けるとホストに onPeerClose(bye)', async function () {
  var hub = T.createMemoryHub();
  var h = hub.makeTransport(), a = hub.makeTransport();
  var rh = record(h);
  await h.host('400400'); await a.join('400400'); await hub.flush();
  var aid = a.id;
  a.close(); await hub.flush();
  deepEq(rh.closes, [[aid, 'bye']]);
  deepEq(h.peers(), []);
});

atest('heartbeat: 15秒無応答で timeout、復帰後クライアントが自動再接続', async function () {
  var hub = T.createMemoryHub();
  var h = hub.makeTransport(), a = hub.makeTransport();
  var rh = record(h), ra = record(a);
  await h.host('500500'); await a.join('500500'); await hub.flush();
  await hub.advance(30000);              // ping が流れていれば切れない
  deepEq(rh.closes, []); deepEq(ra.closes, []);
  hub.setOffline(a.id, true);
  await hub.advance(15000);
  deepEq(rh.closes, [[a.id, 'timeout']]);
  deepEq(ra.closes, [['tagiron-500500', 'timeout']]);
  hub.setOffline(a.id, false);
  await hub.advance(1000);               // 1回目の再接続
  deepEq(ra.status, ['reconnecting', 'reconnected']);
  deepEq(rh.opens, [a.id, a.id]);
  ok(a.send(h.hostId, { back: true }));
  await hub.flush();
  deepEq(rh.msgs, [[a.id, { back: true }]]);
});

atest('再接続: 突然切れても復帰、3回失敗で lost / failed（reconnectWindowMs:0 = 回数だけ）', async function () {
  var hub = T.createMemoryHub();
  var h = hub.makeTransport(), a = hub.makeTransport({ reconnectWindowMs: 0 });
  var ra = record(a);
  await h.host('600600'); await a.join('600600'); await hub.flush();
  hub.kill(a.id); await hub.flush();
  deepEq(ra.closes, [['tagiron-600600', 'closed']]);
  await hub.advance(1000);
  deepEq(ra.status, ['reconnecting', 'reconnected']);
  // ホスト消滅 → 3回試して諦める
  hub.setOffline('tagiron-600600', true);
  hub.kill('tagiron-600600'); await hub.flush();
  await hub.advance(1000 + 2000 + 3000);
  deepEq(ra.status, ['reconnecting', 'reconnected', 'reconnecting', 'reconnecting', 'reconnecting', 'failed']);
  deepEq(ra.closes[ra.closes.length - 1], ['tagiron-600600', 'lost']);
});

atest('再接続は時間ベース: 既定では約60秒あきらめない（40秒後にホストが戻れば復帰）', async function () {
  var hub = T.createMemoryHub();
  var h = hub.makeTransport(), a = hub.makeTransport();
  var ra = record(a);
  await h.host('610610'); await a.join('610610'); await hub.flush();
  hub.setOffline('tagiron-610610', true);
  hub.kill('tagiron-610610'); await hub.flush();
  await hub.advance(40000);
  ok(ra.status.indexOf('failed') < 0, '40秒ではまだあきらめない');
  ok(ra.status.filter(function (x) { return x === 'reconnecting'; }).length > 3, '3回より多く試している');
  hub.setOffline('tagiron-610610', false);
  await hub.advance(5000);
  eq(ra.status[ra.status.length - 1], 'reconnected');
  ok(a.send(a.hostId, { hi: 1 }));
  // 今度は本当に戻らない → 60秒過ぎで lost
  hub.setOffline('tagiron-610610', true);
  hub.kill('tagiron-610610'); await hub.flush();
  await hub.advance(58000);
  ok(ra.status.lastIndexOf('failed') < 0, '58秒ではまだ');
  await hub.advance(10000);
  eq(ra.status[ra.status.length - 1], 'failed');
  deepEq(ra.closes[ra.closes.length - 1], ['tagiron-610610', 'lost']);
});

atest('wake（画面に戻った）: 再接続待ちを飛ばして即つなぎ直す・止まっていた分では即切らない', async function () {
  var hub = T.createMemoryHub();
  var h = hub.makeTransport(), a = hub.makeTransport({ reconnectDelayMs: 4000, timeoutMs: 60000 });
  var ra = record(a), rh = record(h);
  await h.host('620620'); await a.join('620620'); await hub.flush();
  hub.kill(a.id); await hub.flush();
  eq(ra.status[0], 'reconnecting');
  a.wake(); await hub.flush();             // 4秒待たずに
  deepEq(ra.status, ['reconnecting', 'reconnected']);
  ok(hub.wakes >= 1, 'driver.wake（シグナリング再接続）も呼ばれる');
  // iOS: JS が止まっていた想定。lastSeen が古くても wake 直後は probeMs だけ待つ
  var c = h.peers()[0];
  rh.closes.length = 0;
  hub.setOffline(a.id, true);
  await hub.advance(14000);
  h.wake();
  await hub.advance(4000);
  deepEq(rh.closes, [], 'probe 中は切らない');
  await hub.advance(2000);
  deepEq(rh.closes, [[c, 'timeout']], '返事が無ければ probe 後に切る');
  a.close(); h.close();
});

atest('Peer が壊れた: ホストは status failed(fatal)、クライアントは新しい Peer で開き直して再接続', async function () {
  var hub = T.createMemoryHub();
  var h = hub.makeTransport(), a = hub.makeTransport();
  var ra = record(a), rh = record(h);
  var hs = []; h.onStatus(function (s) { hs.push(s); });
  await h.host('630630'); await a.join('630630'); await hub.flush();
  var oldId = a.id;
  hub.destroyPeer(oldId); await hub.flush();
  await hub.advance(1000);
  eq(ra.status[ra.status.length - 1], 'reconnected');
  ok(a.id !== oldId, '新しい peer id');
  ok(h.peers().indexOf(a.id) >= 0);
  ok(a.send(a.hostId, { x: 1 })); await hub.flush();
  deepEq(rh.msgs[rh.msgs.length - 1], [a.id, { x: 1 }]);
  hub.destroyPeer('tagiron-630630'); await hub.flush();
  ok(hs.some(function (s) { return s.type === 'failed' && s.fatal; }), 'host fatal');
  a.close(); h.close();
});

atest('host/join は1回だけ、close 後は reject', async function () {
  var hub = T.createMemoryHub();
  var h = hub.makeTransport();
  await h.host('700700');
  await rejects(h.host('700701'), /1回/);
  var c = hub.makeTransport(); c.close();
  await rejects(c.join('700700'), /閉じ/);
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
})();
