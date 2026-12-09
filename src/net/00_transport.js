var TG = (typeof window!=='undefined'?window:globalThis).TG = (typeof window!=='undefined'?window:globalThis).TG || {};
/*
 * TG.Transport — PeerJS の薄いラッパー（通信層）。メッセージは JSON で送受信。
 *
 * ■ 判定
 *   TG.Transport.available : boolean   window.Peer（PeerJS CDN）があれば true
 *
 * ■ 生成
 *   var t = TG.Transport.create(opts?)   PeerJS 実装（available=false なら Error）
 *   opts = {
 *     heartbeatMs: 5000,      // ping 間隔
 *     timeoutMs: 15000,       // この時間なにも届かなければ close 扱い
 *     reconnectTries: 3,      // クライアントの自動再接続の最低回数
 *     reconnectWindowMs: 60000,// さらに「最初の切断からこの時間」までは再試行を続ける（時間ベース。
 *                             //   TG.Net の席の猶予 60秒と同じ。0 にすると回数だけで判定）
 *     reconnectDelayMs: 1000, // n 回目は min(n*delay, reconnectMaxDelayMs) 後に再試行
 *     reconnectMaxDelayMs: 5000,
 *     connectTimeoutMs: 10000,// join / 再接続 1 回あたりの待ち時間
 *     hostRetries: 10,        // ID 衝突時の別コード再試行回数
 *     randomCode: fn()->'123456', peerOptions: {...}（new Peer に渡す）
 *   }
 *
 * ■ インスタンス API（PeerJS 版・メモリ版共通）
 *   t.host(code?) -> Promise<{code, peerId}>   peerId = 'rojikodo-' + 4桁。衝突時は別コードで最大10回再試行
 *   t.join(code)  -> Promise<{code, peerId, hostId}>  部屋が無ければ reject(Error '部屋が見つかりません')
 *   t.send(peerId, msg) -> boolean            つながっていなければ false
 *   t.broadcast(msg, exceptPeerId?) -> number 送った相手数（クライアントはホストにだけ届く）
 *   t.onMessage(fn(fromPeerId, msg))  -> unsub
 *   t.onPeerOpen(fn(peerId))          -> unsub   接続確立（再接続でも再度呼ばれる）
 *   t.onPeerClose(fn(peerId, reason)) -> unsub   reason: 'closed'|'timeout'|'bye'|'error'|'lost'
 *   t.onStatus(fn({type, attempt?}))  -> unsub   type: 'reconnecting'|'reconnected'|'failed'
 *   t.close()                                    相手に bye を送ってから全切断（相手は再接続しない）
 *   t.wake()                                     画面に戻った時に呼ぶ（ブラウザでは visibilitychange で自動）
 *                                                シグナリング再接続・即 ping・クライアントはホストへ即再接続
 *   status 'failed' はホストでも出る（PeerJS の Peer が壊れて部屋が使えなくなった時。fatal:true）
 *   t.id / t.code / t.isHost / t.hostId / t.peers() -> [peerId]
 *
 * ■ 切断検知
 *   双方が heartbeatMs ごとに ping。何らかのフレームを受け取るたびに生存更新。
 *   timeoutMs 無応答で close（reason 'timeout'）。クライアントは close 後に自動再接続
 *   （reconnectTries 回、全滅で onPeerClose(hostId,'lost') ＋ status 'failed'）。
 *
 * ■ テスト用メモリ実装（ネット不要・仮想時計）
 *   var hub = TG.Transport.createMemoryHub();
 *   var t = hub.makeTransport(opts?)   上と同じインターフェース
 *   await hub.flush()                  配送待ちを流す
 *   await hub.advance(ms)              仮想時計を進める（heartbeat / 再接続タイマー）
 *   hub.setOffline(peerId, bool)       無言で通信を落とす（timeout 検知の模擬）
 *   hub.kill(peerId)                   その peer の接続を突然切る（close イベントあり、Peer 自体は生存）
 *   hub.now() / hub.timers（仮想時計。TG.Net.create({timers}) に渡せば席の猶予も仮想時間で進む）
 *   hub.destroyPeer(peerId)            Peer 自体が壊れた（PeerJS の 'close'）を模擬
 *
 * フレーム形式（内部）: JSON 文字列 {t:'m', d:msg} / {t:'ping'} / {t:'bye'}
 */
(function () {
  'use strict';

  var G = (typeof window !== 'undefined') ? window : globalThis;
  var PREFIX = 'rojikodo-';

  function defaultRandomCode() {
    var n = Math.floor(Math.random() * 10000);
    var s = String(n);
    while (s.length < 4) s = '0' + s;
    return s;
  }

  function realTimers() {
    return {
      setTimeout: function (f, ms) { return setTimeout(f, ms); },
      clearTimeout: function (h) { clearTimeout(h); },
      setInterval: function (f, ms) { return setInterval(f, ms); },
      clearInterval: function (h) { clearInterval(h); },
      now: function () { return Date.now(); }
    };
  }

  function Emitter() { this.map = {}; }
  Emitter.prototype.on = function (ev, fn) {
    var list = this.map[ev] || (this.map[ev] = []);
    list.push(fn);
    return function () { var i = list.indexOf(fn); if (i >= 0) list.splice(i, 1); };
  };
  Emitter.prototype.emit = function (ev) {
    var args = Array.prototype.slice.call(arguments, 1);
    (this.map[ev] || []).slice().forEach(function (fn) {
      try { fn.apply(null, args); } catch (e) { if (G.console) console.error('[TG.Transport] handler error', e); }
    });
  };

  function errType(e) { return e && (e.type || e.code || e.message); }

  /* ------------------------------------------------------------------
   * 共通コア: driver（PeerJS / メモリ）の上に heartbeat・再接続・JSON を載せる
   * driver = {
   *   open(id|null) -> Promise<id>        （ID 使用中は reject({type:'unavailable-id'})）
   *   connect(remoteId, timeoutMs) -> Promise<raw>  （相手なし reject({type:'peer-unavailable'})）
   *   onIncoming(fn(raw))                 （open 済みの raw を渡す）
   *   destroy()
   * }
   * raw = { peer, send(str), close(), onData(fn(str)), onClose(fn) }
   * ------------------------------------------------------------------ */
  function createCore(driver, opts) {
    opts = opts || {};
    var o = {
      heartbeatMs: opts.heartbeatMs || 5000,
      timeoutMs: opts.timeoutMs || 15000,
      reconnectTries: opts.reconnectTries != null ? opts.reconnectTries : 3,
      reconnectWindowMs: opts.reconnectWindowMs != null ? opts.reconnectWindowMs : 60000,
      reconnectDelayMs: opts.reconnectDelayMs != null ? opts.reconnectDelayMs : 1000,
      reconnectMaxDelayMs: opts.reconnectMaxDelayMs != null ? opts.reconnectMaxDelayMs : 5000,
      probeMs: opts.probeMs != null ? opts.probeMs : 5000,
      connectTimeoutMs: opts.connectTimeoutMs || 10000,
      hostRetries: opts.hostRetries || 10,
      randomCode: opts.randomCode || defaultRandomCode
    };
    var timers = opts.timers || realTimers();
    var em = new Emitter();
    var conns = {};          // peerId -> {raw, lastSeen}
    var hbHandle = null;
    var closed = false;
    var started = false;
    var reconnecting = false;

    var t = {
      id: null, code: null, isHost: false, hostId: null,
      host: host, join: join, send: send, broadcast: broadcast, close: close, wake: wake,
      peers: function () { return Object.keys(conns); },
      onMessage: function (fn) { return em.on('message', fn); },
      onPeerOpen: function (fn) { return em.on('open', fn); },
      onPeerClose: function (fn) { return em.on('close', fn); },
      onStatus: function (fn) { return em.on('status', fn); }
    };

    function frame(obj) { return JSON.stringify(obj); }

    function attach(raw) {
      var pid = raw.peer;
      var old = conns[pid];
      if (old) { delete conns[pid]; try { old.raw.close(); } catch (e) { /* ignore */ } }
      var c = { raw: raw, lastSeen: timers.now(), done: false };
      conns[pid] = c;
      raw.onData(function (s) { onFrame(c, s); });
      raw.onClose(function () { drop(c, 'closed'); });
      em.emit('open', pid);
    }

    function drop(c, reason) {
      if (c.done) return;
      c.done = true;
      var pid = c.raw.peer;
      if (conns[pid] === c) delete conns[pid]; else return; // 置き換え済み
      try { c.raw.close(); } catch (e) { /* ignore */ }
      em.emit('close', pid, reason);
      if (!t.isHost && !closed && reason !== 'bye' && pid === t.hostId) reconnect();
    }

    function onFrame(c, s) {
      if (c.done) return;
      c.lastSeen = timers.now();
      var f;
      try { f = typeof s === 'string' ? JSON.parse(s) : s; } catch (e) { return; }
      if (!f || typeof f !== 'object') return;
      if (f.t === 'm') em.emit('message', c.raw.peer, f.d);
      else if (f.t === 'bye') drop(c, 'bye');
      // 'ping' は lastSeen 更新のみ
    }

    function startHeartbeat() {
      if (hbHandle != null) return;
      hbHandle = timers.setInterval(function () {
        var now = timers.now();
        Object.keys(conns).forEach(function (pid) {
          var c = conns[pid];
          if (!c) return;
          if (now - c.lastSeen >= o.timeoutMs) { drop(c, 'timeout'); return; }
          try { c.raw.send(frame({ t: 'ping' })); } catch (e) { /* ignore */ }
        });
      }, o.heartbeatMs);
    }

    // Peer が壊れた（もう部屋として使えない）とき
    if (driver.onFatal) driver.onFatal(function (e) {
      if (closed || !t.id) return;   // open 前（ID 衝突の再試行など）は host/join の reject で扱う
      em.emit('status', { type: 'failed', fatal: true, error: errType(e) || 'fatal' });
      if (!t.isHost && t.hostId && conns[t.hostId]) { /* P2P はまだ生きている。切れたら再接続で開き直す */ }
    });

    var visOff = null;
    function listenVisibility() {
      if (visOff || opts.noVisibility) return;
      var doc = G.document;
      if (!doc || typeof doc.addEventListener !== 'function') return;
      var fn = function () { if (doc.visibilityState === 'visible') wake(); };
      doc.addEventListener('visibilitychange', fn);
      if (typeof G.addEventListener === 'function') { G.addEventListener('pageshow', fn); G.addEventListener('online', fn); }
      visOff = function () {
        doc.removeEventListener('visibilitychange', fn);
        if (typeof G.removeEventListener === 'function') { G.removeEventListener('pageshow', fn); G.removeEventListener('online', fn); }
      };
    }

    function guardStart() {
      if (closed) return Promise.reject(new Error('Transport は閉じられています'));
      if (started) return Promise.reject(new Error('host / join は1回だけ呼べます'));
      started = true;
      return null;
    }

    // hopts.strict: 同じコードで開き直す（再読み込みしたホストが部屋を取り戻す）。ID がまだ使用中なら少し待って同じコードで再試行
    function host(code, hopts) {
      var g = guardStart(); if (g) return g;
      t.isHost = true;
      var attempt = 0;
      var strict = !!(hopts && hopts.strict);
      function tryOpen(c) {
        attempt++;
        return driver.open(PREFIX + c).then(function (id) {
          t.id = id; t.code = c; t.hostId = id;
          driver.onIncoming(function (raw) { if (!closed) attach(raw); else try { raw.close(); } catch (e) { /* */ } });
          startHeartbeat();
          listenVisibility();
          return { code: c, peerId: id };
        }, function (e) {
          if (strict && errType(e) === 'unavailable-id' && attempt < 20 && !closed) {
            return new Promise(function (res) { timers.setTimeout(res, 2000); }).then(function () { return tryOpen(c); });
          }
          if (!strict && errType(e) === 'unavailable-id' && attempt < o.hostRetries && !closed) {
            return tryOpen(o.randomCode());
          }
          started = false; t.isHost = false;
          throw toError(e, '部屋を作れませんでした');
        });
      }
      var first = (code != null && /^\d{4}$/.test(String(code))) ? String(code) : o.randomCode();
      return tryOpen(first);
    }

    function join(code) {
      code = String(code == null ? '' : code).trim();
      if (!/^\d{4}$/.test(code)) return Promise.reject(new Error('部屋コードは4桁の数字です'));
      var g = guardStart(); if (g) return g;
      t.code = code; t.hostId = PREFIX + code; t.isHost = false;
      return driver.open(null).then(function (id) {
        t.id = id;
        return driver.connect(t.hostId, o.connectTimeoutMs);
      }).then(function (raw) {
        if (closed) { try { raw.close(); } catch (e) { /* */ } throw new Error('Transport は閉じられています'); }
        attach(raw);
        startHeartbeat();
        listenVisibility();
        return { code: code, peerId: t.id, hostId: t.hostId };
      }, function (e) {
        started = false;
        try { driver.destroy(); } catch (x) { /* */ }
        if (errType(e) === 'peer-unavailable') throw new Error('部屋が見つかりません');
        throw toError(e, '接続できませんでした');
      });
    }

    function reconnect() {
      if (reconnecting || closed) return;
      reconnecting = true;
      var attempt = 0;
      var since = timers.now();
      var handle = null;
      function tryConnect() {
        return driver.connect(t.hostId, o.connectTimeoutMs).then(null, function (e) {
          // 自分の Peer が壊れていた（iOS のバックグラウンド等）→ 新しい Peer を開き直してもう一度
          if (errType(e) !== 'peer-destroyed' || closed) throw e;
          return driver.open(null).then(function (id) { t.id = id; return driver.connect(t.hostId, o.connectTimeoutMs); });
        });
      }
      function attemptNow() {
        handle = null; wakeNow = null;
        if (closed) { reconnecting = false; return; }
        tryConnect().then(function (raw) {
          if (closed) { try { raw.close(); } catch (e) { /* */ } reconnecting = false; return; }
          reconnecting = false;
          attach(raw);
          em.emit('status', { type: 'reconnected', attempt: attempt });
        }, function () {
          if (closed) { reconnecting = false; return; }
          if (attempt < o.reconnectTries || timers.now() - since < o.reconnectWindowMs) next();
          else {
            reconnecting = false;
            em.emit('status', { type: 'failed', attempt: attempt });
            em.emit('close', t.hostId, 'lost');
          }
        });
      }
      function next() {
        attempt++;
        em.emit('status', { type: 'reconnecting', attempt: attempt });
        handle = timers.setTimeout(attemptNow, Math.min(o.reconnectDelayMs * attempt, o.reconnectMaxDelayMs));
        // 画面に戻った（wake）ら待たずにすぐ試す
        wakeNow = function () { if (handle != null) { timers.clearTimeout(handle); attemptNow(); } };
      }
      next();
    }

    // 画面に戻った時: タイマーが止まっていた分の「無応答」で即切らず、probeMs だけ返事を待つ
    var wakeNow = null;
    function wake() {
      if (closed || !started) return;
      try { if (driver.wake) driver.wake(); } catch (e) { /* */ }
      var now = timers.now();
      Object.keys(conns).forEach(function (pid) {
        var c = conns[pid];
        if (!c) return;
        c.lastSeen = Math.max(c.lastSeen, now - o.timeoutMs + o.probeMs);
        try { c.raw.send(frame({ t: 'ping' })); } catch (e) { /* */ }
      });
      if (!t.isHost && t.hostId && !conns[t.hostId]) {
        if (reconnecting) { if (wakeNow) wakeNow(); }
        else if (t.id) reconnect();
      }
    }

    function send(peerId, msg) {
      var c = conns[peerId];
      if (!c || closed) return false;
      try { c.raw.send(frame({ t: 'm', d: msg })); return true; } catch (e) { return false; }
    }

    function broadcast(msg, exceptPeerId) {
      var n = 0;
      Object.keys(conns).forEach(function (pid) { if (pid !== exceptPeerId && send(pid, msg)) n++; });
      return n;
    }

    function close() {
      if (closed) return;
      closed = true;
      if (visOff) { try { visOff(); } catch (e) { /* */ } visOff = null; }
      if (hbHandle != null) { timers.clearInterval(hbHandle); hbHandle = null; }
      Object.keys(conns).forEach(function (pid) {
        var c = conns[pid];
        try { c.raw.send(frame({ t: 'bye' })); } catch (e) { /* */ }
      });
      Object.keys(conns).forEach(function (pid) {
        var c = conns[pid];
        c.done = true; delete conns[pid];
        try { c.raw.close(); } catch (e) { /* */ }
      });
      try { driver.destroy(); } catch (e) { /* */ }
    }

    return t;
  }

  function toError(e, fallback) {
    if (e instanceof Error) return e;
    var err = new Error(fallback + (e && e.type ? '（' + e.type + '）' : ''));
    err.type = e && e.type;
    return err;
  }

  /* ------------------------------------------------------------------
   * PeerJS driver
   * ------------------------------------------------------------------ */
  // PeerJS の error.type のうち、open 後でも「この Peer はもう使えない」もの
  var FATAL_TYPES = { 'browser-incompatible': 1, 'invalid-id': 1, 'invalid-key': 1, 'ssl-unavailable': 1, 'unavailable-id': 1 };

  function peerDriver(peerOptions) {
    // window.Peer は「押した時点」で参照する（async 読み込みに対応）
    var Peer = G.Peer;
    var peer = null, destroyed = false, incomingFn = null, fatalFn = null;
    var pendingConnects = [];
    var sigTries = 0, sigTimer = null;
    var SIG_MAX_TRIES = 8;

    function wrap(conn) {
      var closeFns = [], fired = false;
      function fire() { if (fired) return; fired = true; closeFns.forEach(function (f) { f(); }); }
      conn.on('close', fire);
      conn.on('error', fire);
      return {
        peer: conn.peer,
        send: function (s) { if (conn.open) conn.send(s); },
        close: function () { try { conn.close({ flush: true }); } catch (e) { /* */ } },
        onData: function (fn) { conn.on('data', function (d) { fn(typeof d === 'string' ? d : String(d)); }); },
        onClose: function (fn) { closeFns.push(fn); }
      };
    }

    function fatal(e) { if (!destroyed && fatalFn) fatalFn(e); }

    // シグナリングサーバーからの切断 → 1s,2s,4s… のバックオフで reconnect（即時ループを防ぐ）
    function scheduleSignalReconnect(p) {
      if (destroyed || p !== peer || p.destroyed || sigTimer) return;
      if (sigTries >= SIG_MAX_TRIES) return; // あきらめる（P2P はまだ生きている。wake で再開）
      var delay = Math.min(1000 * Math.pow(2, sigTries), 30000);
      sigTries++;
      sigTimer = setTimeout(function () {
        sigTimer = null;
        if (destroyed || p !== peer || p.destroyed || !p.disconnected) return;
        try { p.reconnect(); } catch (e) { /* */ }
      }, delay);
    }

    return {
      open: function (id) {
        return new Promise(function (resolve, reject) {
          var opened = false;
          if (typeof Peer !== 'function') Peer = G.Peer;
          if (peer && !peer.destroyed) { try { peer.destroy(); } catch (x) { /* */ } }
          destroyed = false; sigTries = 0;
          var p = peer = id ? new Peer(id, peerOptions || {}) : new Peer(peerOptions || {});
          // 注: v1.5.4 の serialization は raw/json/binary/binary-utf8（'none' は無い）。版を上げる時は要確認。
          // 注: peerOptions.config を指定する場合も、既定の TURN（*.turn.peerjs.com）は消さないこと。
          p.on('open', function (pid) { sigTries = 0; if (!opened) { opened = true; resolve(pid); } });
          p.on('connection', function (conn) {
            conn.on('open', function () { if (incomingFn && p === peer) incomingFn(wrap(conn)); });
          });
          p.on('disconnected', function () {
            // シグナリングサーバーから外れただけ（P2P は生きている）→ 少し待ってから戻す
            scheduleSignalReconnect(p);
          });
          p.on('close', function () {
            // Peer が破棄された（自分で destroy した時以外）→ 致命的
            if (opened && p === peer && !destroyed) fatal({ type: 'peer-closed' });
          });
          p.on('error', function (e) {
            if (!opened) { try { p.destroy(); } catch (x) { /* */ } reject(e); return; }
            var type = e && e.type;
            if (type === 'peer-unavailable') {
              pendingConnects.slice().forEach(function (q) { q.fail(e); });
            } else if (FATAL_TYPES[type]) {
              fatal(e);
            } else if (p.disconnected && !p.destroyed) {
              scheduleSignalReconnect(p);  // network / server-error / socket-error / socket-closed
            }
          });
        });
      },
      connect: function (remoteId, timeoutMs) {
        return new Promise(function (resolve, reject) {
          if (!peer || peer.destroyed) { reject({ type: 'peer-destroyed' }); return; }
          if (peer.disconnected) { try { peer.reconnect(); } catch (e) { /* */ } }
          var conn = peer.connect(remoteId, { reliable: true, serialization: 'raw' });
          var settled = false;
          var q = {
            fail: function (e) {
              if (settled) return; settled = true; cleanup();
              try { conn && conn.close(); } catch (x) { /* */ }
              reject(e);
            }
          };
          pendingConnects.push(q);
          var to = setTimeout(function () { q.fail({ type: 'timeout' }); }, timeoutMs || 10000);
          function cleanup() { clearTimeout(to); var i = pendingConnects.indexOf(q); if (i >= 0) pendingConnects.splice(i, 1); }
          if (!conn) { q.fail({ type: 'connect-failed' }); return; }
          conn.on('open', function () { if (settled) return; settled = true; cleanup(); resolve(wrap(conn)); });
          conn.on('error', function (e) { q.fail(e || { type: 'error' }); });
        });
      },
      onIncoming: function (fn) { incomingFn = fn; },
      onFatal: function (fn) { fatalFn = fn; },
      // 画面に戻った時: シグナリングが切れていればバックオフを捨ててすぐ戻す
      wake: function () {
        if (destroyed || !peer || peer.destroyed) return;
        if (sigTimer) { clearTimeout(sigTimer); sigTimer = null; }
        sigTries = 0;
        if (peer.disconnected) { try { peer.reconnect(); } catch (e) { /* */ } }
      },
      destroy: function () {
        destroyed = true;
        if (sigTimer) { clearTimeout(sigTimer); sigTimer = null; }
        if (peer) { try { peer.destroy(); } catch (e) { /* */ } }
      }
    };
  }

  /* ------------------------------------------------------------------
   * メモリ実装（Node テスト用）
   * ------------------------------------------------------------------ */
  function createMemoryHub() {
    var nodes = {};       // id -> {incoming}
    var ends = [];        // 生きている raw 端
    var offline = {};
    var seq = 0;

    // 仮想時計
    var clock = { t: 0, list: [], nextId: 1 };
    var timers = {
      now: function () { return clock.t; },
      setTimeout: function (f, ms) { var id = clock.nextId++; clock.list.push({ id: id, at: clock.t + (ms || 0), f: f }); return id; },
      clearTimeout: function (id) { clock.list = clock.list.filter(function (x) { return x.id !== id; }); },
      setInterval: function (f, ms) { var id = clock.nextId++; clock.list.push({ id: id, at: clock.t + ms, f: f, every: ms }); return id; },
      clearInterval: function (id) { timers.clearTimeout(id); }
    };

    function tick() { return new Promise(function (r) { (typeof setImmediate === 'function' ? setImmediate : setTimeout)(r, 0); }); }
    function flush() {
      var p = Promise.resolve();
      for (var i = 0; i < 5; i++) p = p.then(tick);
      return p;
    }
    function later(f) { Promise.resolve().then(f); }

    function makeEnd(selfId, remoteId) {
      var e = { self: selfId, peer: remoteId, other: null, closed: false, dataFns: [], closeFns: [] };
      e.raw = {
        peer: remoteId,
        send: function (s) {
          if (e.closed) return;
          if (typeof s !== 'string') throw new Error('memory transport: string only');
          if (offline[e.self] || offline[e.peer]) return; // 無言で消える
          var o = e.other;
          later(function () { if (!o.closed && !offline[o.self] && !offline[o.peer]) o.dataFns.forEach(function (f) { f(s); }); });
        },
        close: function () { closeEnd(e); },
        onData: function (fn) { e.dataFns.push(fn); },
        onClose: function (fn) { e.closeFns.push(fn); }
      };
      ends.push(e);
      return e;
    }
    function closeEnd(e) {
      if (e.closed) return;
      e.closed = true;
      var i = ends.indexOf(e); if (i >= 0) ends.splice(i, 1);
      later(function () { e.closeFns.forEach(function (f) { f(); }); });
      // 相手側の close は送信済みデータの後に届く。オフライン中は届かない（相手は timeout で気づく）
      var o = e.other;
      if (o && !o.closed && !offline[e.self] && !offline[e.peer]) later(function () { closeEnd(o); });
    }

    var fatalFns = {};   // peerId -> fn
    function driver() {
      var myId = null, incomingFn = null, fatalFn = null;
      return {
        open: function (id) {
          return new Promise(function (resolve, reject) {
            later(function () {
              var nid = id || ('mem-' + (++seq));
              if (nodes[nid]) { reject({ type: 'unavailable-id' }); return; }
              if (myId && fatalFns[myId]) delete fatalFns[myId];
              myId = nid;
              fatalFns[nid] = function (e) { if (fatalFn) fatalFn(e); };
              nodes[nid] = { incoming: function (raw) { if (incomingFn) incomingFn(raw); } };
              resolve(nid);
            });
          });
        },
        connect: function (remoteId) {
          return new Promise(function (resolve, reject) {
            later(function () {
              if (!myId || !nodes[myId]) { reject({ type: 'peer-destroyed' }); return; }
              if (!nodes[remoteId] || offline[remoteId] || offline[myId]) { reject({ type: 'peer-unavailable' }); return; }
              var a = makeEnd(myId, remoteId), b = makeEnd(remoteId, myId);
              a.other = b; b.other = a;
              nodes[remoteId].incoming(b.raw);
              resolve(a.raw);
            });
          });
        },
        onIncoming: function (fn) { incomingFn = fn; },
        onFatal: function (fn) { fatalFn = fn; },
        wake: function () { hub.wakes = (hub.wakes || 0) + 1; },
        destroy: function () {
          if (myId) delete fatalFns[myId];
          if (myId && nodes[myId]) delete nodes[myId];
          ends.slice().forEach(function (e) { if (e.self === myId) closeEnd(e); });
        }
      };
    }

    var hub = {
      makeTransport: function (opts) {
        var o = {}; var k;
        for (k in (opts || {})) o[k] = opts[k];
        o.timers = timers;
        return createCore(driver(), o);
      },
      flush: flush,
      timers: timers,
      now: function () { return clock.t; },
      advance: function (ms) {
        var end = clock.t + ms;
        function step() {
          var due = clock.list.filter(function (x) { return x.at <= end; }).sort(function (a, b) { return a.at - b.at || a.id - b.id; })[0];
          if (!due) { clock.t = end; return flush(); }
          clock.t = due.at;
          if (due.every) due.at += due.every;
          else clock.list = clock.list.filter(function (x) { return x !== due; });
          try { due.f(); } catch (e) { console.error(e); }
          return flush().then(step);
        }
        return flush().then(step);
      },
      setOffline: function (id, flag) { if (flag) offline[id] = true; else delete offline[id]; },
      kill: function (id) { ends.slice().forEach(function (e) { if (e.self === id || e.peer === id) { closeEnd(e); if (e.other) closeEnd(e.other); } }); },
      ids: function () { return Object.keys(nodes); },
      // Peer 自体が壊れた（PeerJS の 'close' / 致命的 error）
      destroyPeer: function (id) {
        var f = fatalFns[id];
        delete nodes[id]; delete fatalFns[id];
        ends.slice().forEach(function (e) { if (e.self === id || e.peer === id) { closeEnd(e); if (e.other) closeEnd(e.other); } });
        if (f) later(function () { f({ type: 'peer-closed' }); });
      }
    };
    return hub;
  }

  TG.Transport = {
    PREFIX: PREFIX,
    get available() { return typeof G.Peer === 'function'; },
    create: function (opts) {
      if (typeof G.Peer !== 'function') throw new Error('PeerJS が読み込まれていません（オフラインかもしれません）');
      return createCore(peerDriver(opts && opts.peerOptions), opts);
    },
    createMemoryHub: createMemoryHub,
    _createCore: createCore
  };
})();
