var TG = (typeof window!=='undefined'?window:globalThis).TG = (typeof window!=='undefined'?window:globalThis).TG || {};
/*
 * TG.GravityTransport — GRAVITY の AgentSDK（ルーム通信）を、TG.Transport と同じ形で使えるようにする。
 *   GRAVITY のアプリの中でだけ動く（window.AgentSDK がある時）。TG.Net はこれを makeTransport で使う。
 *
 * ■ AgentSDK でできること（このファイルで使うもの）
 *   room.create({max_players, room_permission: 0=公開 1=非公開}) / room.join({room_id}) / room.exit()
 *   room.sendMessage({message})  … 部屋の全員に届く（宛先は選べない）→ フレームに宛先 to を入れて受け手が選ぶ
 *   room.receiveMessage(fn)      … aitools_game_joinroom / exitroom / sendmsg
 *   room.getPublicRoomList() / room.getRoomId() / user.getMyUserInfo()
 *
 * ■ インスタンス（TG.Transport と同じ）
 *   host(code?, {strict}) / join(code) / send / broadcast / onMessage / onPeerOpen / onPeerClose / onStatus / close / wake
 *   id = 自分の GRAVITY user_id、hostId = ホストの user_id、code = room_id
 *   host(code, {strict:true}) は「その部屋に入り直してホストを続ける」（再読み込みしたホスト用）
 *
 * ■ フレーム: {p:'rjk', to: uid|'*'|'*host', t:'m'|'ping'|'hi'|'hiok'|'bye', d: msg}
 *   自分あて（to が自分 / '*' / ホストなら '*host'）以外は無視。送り主は SDK の user_id を使う（なりすまし対策）。
 *
 * ■ TG.Gravity（UI用）
 *   available() / init() -> Promise<{uid, name}> / me / listRooms() -> Promise<[{id, count, max}]> / currentRoomId()
 */
(function () {
  'use strict';
  var G = (typeof window !== 'undefined') ? window : globalThis;
  var PROTO = 'rjk';
  function sdk() { var s = G.AgentSDK; return (s && s.room && s.user) ? s : null; }
  function ok(res) { return res && (res.errno === 0 || res.errno === '0'); }
  function err(msg) { return new Error(msg); }
  function safe(fn, a, b) { try { fn(a, b); } catch (e) { if (G.console) console.error('[gravity]', e); } }

  // ---- 受信は1か所で受けて、いま使っている transport に配る
  var active = null, hooked = false;
  function hook() {
    if (hooked || !sdk()) return;
    hooked = true;
    try {
      sdk().room.receiveMessage(function (payload) {
        try { if (active) active._onSdk(payload); } catch (e) { if (G.console) console.error('[gravity] recv', e); }
      });
    } catch (e) { hooked = false; }
  }

  var Gravity = TG.Gravity = TG.Gravity || {};
  Gravity.me = Gravity.me || { uid: null, name: '' };
  Gravity.available = function () { return !!sdk(); };
  Gravity.init = function () {
    if (Gravity._initP) return Gravity._initP;
    Gravity._initP = new Promise(function (resolve) {
      if (!sdk()) { resolve(null); return; }
      Promise.resolve().then(function () { return sdk().user.getMyUserInfo(); }).then(function (r) {
        if (ok(r) && r.data && r.data.user_id != null) {
          Gravity.me.uid = String(r.data.user_id).slice(0, 64);
          Gravity.me.name = String(r.data.name || r.data.user_name || '').slice(0, 20);
        }
        hook();
        resolve(Gravity.me.uid ? Gravity.me : null);
      }, function () { resolve(null); });
    });
    return Gravity._initP;
  };
  Gravity.listRooms = function () {
    if (!sdk()) return Promise.resolve([]);
    return Promise.resolve().then(function () { return sdk().room.getPublicRoomList(); }).then(function (res) {
      if (!ok(res)) throw err('一覧を読み込めませんでした');
      var raw = Array.isArray(res.data && res.data.list) ? res.data.list : [];
      var out = [];
      raw.slice(0, 50).forEach(function (r) {
        if (!r || typeof r !== 'object' || r.room_id == null) return;
        var id = String(r.room_id).slice(0, 40);
        if (!/^[\w-]{1,40}$/.test(id)) return;
        var count = Math.max(0, Math.min(99, parseInt(r.gamer_num, 10) || 0));
        var max = Math.max(1, Math.min(99, parseInt(r.max_players, 10) || 2));
        if (count <= 0) return; // だれもいない部屋は出さない
        out.push({ id: id, count: count, max: max, full: count >= max });
      });
      return out;
    });
  };
  Gravity.currentRoomId = function () {
    if (!sdk() || typeof sdk().room.getRoomId !== 'function') return Promise.resolve(null);
    return Promise.resolve().then(function () { return sdk().room.getRoomId(); }).then(function (rr) {
      var rid = rr && (rr.room_id != null ? rr.room_id : (rr.data && rr.data.room_id));
      return rid != null && rid !== '' && /^[\w-]{1,40}$/.test(String(rid)) ? String(rid) : null;
    }, function () { return null; });
  };

  function create(opts) {
    opts = opts || {};
    var o = {
      heartbeatMs: opts.heartbeatMs || 5000,
      timeoutMs: opts.timeoutMs || 20000,
      reconnectWindowMs: opts.reconnectWindowMs != null ? opts.reconnectWindowMs : 60000,
      helloEveryMs: opts.helloEveryMs || 1500,
      joinTimeoutMs: opts.joinTimeoutMs || 9000,
      pub: opts.pub !== false
    };
    var subs = { message: [], open: [], close: [], status: [] };
    function on(k, fn) { subs[k].push(fn); return function () { var i = subs[k].indexOf(fn); if (i >= 0) subs[k].splice(i, 1); }; }
    function emit(k, a, b) { subs[k].slice().forEach(function (fn) { safe(fn, a, b); }); }

    var t = { id: Gravity.me.uid, code: null, isHost: false, hostId: null };
    var started = false, closed = false;
    var peers = {};      // host: uid -> {last}
    var hostLast = 0, hostUp = false, downSince = 0;
    var ep = Math.random().toString(36).slice(2, 10); // ホストとしての起動ごとの印（再読み込みで変わる）
    var hostEp = null;                               // クライアント: 知っているホストの印
    var hbTimer = null, retryTimer = null, joinWait = null;

    function frame(to, type, d) {
      return JSON.stringify({ p: PROTO, to: to, t: type, d: d === undefined ? null : d });
    }
    function raw(to, type, d) {
      if (closed && type !== 'bye') return false;
      var s = sdk(); if (!s) return false;
      try {
        Promise.resolve(s.room.sendMessage({ message: frame(to, type, d) })).then(null, function () {});
        return true;
      } catch (e) { return false; }
    }

    // ---- 受信
    t._onSdk = function (payload) {
      if (closed || !payload || typeof payload !== 'object') return;
      var type = payload.type, data = payload.data;
      if (!data || typeof data !== 'object') return;
      var from = data.user_id == null ? '' : String(data.user_id).slice(0, 64);
      if (!from || from === t.id) return; // 自分の送信がこちらにも届く環境でも無視
      if (type === 'aitools_game_exitroom') { onExit(from); return; }
      if (type !== 'aitools_game_sendmsg') return;
      var m;
      try { m = JSON.parse(data.msg_data); } catch (e) { return; }
      if (!m || m.p !== PROTO) return;
      var mine = m.to === t.id || m.to === '*' || (m.to === '*host' && t.isHost);
      if (!mine) return;
      if (t.isHost) onHostFrame(from, m); else onClientFrame(from, m);
    };

    function onHostFrame(from, m) {
      if (m.t === 'hi') {
        var isNew = !peers[from];
        peers[from] = { last: Date.now() };
        raw(from, 'hiok', { code: t.code, ep: ep });
        if (isNew) emit('open', from);
        return;
      }
      var p = peers[from];
      if (!p) {
        // まだ hi を受けていない人（ホストが再読み込みで戻った直後など）。送り主は SDK の user_id なので、そのまま受け入れる
        if (m.t === 'bye') return;
        p = peers[from] = { last: Date.now() };
        emit('open', from);
      }
      p.last = Date.now();
      if (m.t === 'm') emit('message', from, m.d);
      else if (m.t === 'bye') { delete peers[from]; emit('close', from, 'bye'); }
    }
    function onClientFrame(from, m) {
      if (m.t === 'hiok') {
        var was = hostUp;
        var newEp = m.d && m.d.ep ? String(m.d.ep) : null;
        var restarted = !!(hostEp && newEp && newEp !== hostEp); // ホストが再読み込みして戻ってきた
        t.hostId = from; hostLast = Date.now(); hostUp = true; downSince = 0;
        if (newEp) hostEp = newEp;
        if (joinWait) { var w = joinWait; joinWait = null; w(); return; }
        if (!was || restarted) { emit('status', { type: 'reconnected' }); emit('open', from); }
        return;
      }
      if (from !== t.hostId) return;
      hostLast = Date.now();
      if (m.t === 'who') { raw('*host', 'hi'); return; }
      if (m.t === 'm') emit('message', from, m.d);
      else if (m.t === 'bye') { hostUp = false; emit('close', from, 'bye'); }
    }
    function onExit(uid) {
      if (t.isHost) {
        if (peers[uid]) { delete peers[uid]; emit('close', uid, 'closed'); }
      } else if (uid === t.hostId && hostUp) {
        hostDown();
      }
    }
    function hostDown() {
      hostUp = false; downSince = Date.now();
      emit('close', t.hostId, 'closed');
      emit('status', { type: 'reconnecting', attempt: 1 });
    }

    // ---- 生存確認と、ホストへの入り直し
    function startHeartbeat() {
      if (hbTimer) return;
      hbTimer = setInterval(function () {
        if (closed) return;
        var now = Date.now();
        if (t.isHost) {
          raw('*', 'ping');
          Object.keys(peers).forEach(function (uid) {
            if (now - peers[uid].last > o.timeoutMs) { delete peers[uid]; emit('close', uid, 'timeout'); }
          });
        } else if (hostUp) {
          raw(t.hostId, 'ping');
          if (now - hostLast > o.timeoutMs) hostDown();
        } else if (downSince) {
          raw('*host', 'hi'); // ホストが戻ってきたら hiok が返る
          if (o.reconnectWindowMs && now - downSince > o.reconnectWindowMs) {
            downSince = 0;
            emit('status', { type: 'failed', fatal: false });
            emit('close', t.hostId, 'lost');
          }
        }
      }, Math.min(o.heartbeatMs, 3000));
    }

    function enterRoom(code) {
      var s = sdk();
      return Promise.resolve().then(function () { return s.room.join({ room_id: code }); }).then(function (res) {
        if (ok(res)) return String((res.data && res.data.room_id != null) ? res.data.room_id : code);
        // すでにその部屋にいる（再読み込み）なら、そのまま続ける
        return Gravity.currentRoomId().then(function (cur) {
          if (cur && cur === String(code)) return cur;
          throw err('部屋が見つかりません（満員か、もう終わった部屋かも）');
        });
      });
    }

    t.host = function (code, hopts) {
      if (started) return Promise.reject(err('host / join は1回だけ呼べます'));
      if (!sdk()) return Promise.reject(err('GRAVITY のアプリの中で使えます'));
      started = true; t.isHost = true; active = t; hook();
      var strict = !!(hopts && hopts.strict);
      var p = (strict && code)
        ? enterRoom(String(code))
        : Promise.resolve().then(function () { return sdk().room.create({ max_players: 2, room_permission: o.pub ? 0 : 1 }); }).then(function (res) {
            if (!ok(res) || !res.data || res.data.room_id == null) throw err((res && res.errmsg) || '部屋を作れませんでした');
            return String(res.data.room_id).slice(0, 40);
          });
      return p.then(function (rid) {
        t.code = rid; t.hostId = t.id;
        startHeartbeat();
        raw('*', 'hiok', { code: rid, ep: ep }); // 再読み込みで戻ったホスト: 待っている人に知らせる
        return { code: rid, peerId: t.id };
      }, function (e) { started = false; t.isHost = false; throw e; });
    };

    t.join = function (code) {
      if (started) return Promise.reject(err('host / join は1回だけ呼べます'));
      if (!sdk()) return Promise.reject(err('GRAVITY のアプリの中で使えます'));
      code = String(code == null ? '' : code).trim();
      if (!/^[\w-]{1,40}$/.test(code)) return Promise.reject(err('ルームIDが正しくありません'));
      started = true; active = t; hook();
      return enterRoom(code).then(function (rid) {
        t.code = rid;
        return new Promise(function (resolve, reject) {
          var tries = 0;
          var giveUp = setTimeout(function () {
            joinWait = null; clearInterval(iv);
            reject(err('部屋が見つかりません（ホストがいないみたい）'));
          }, o.joinTimeoutMs);
          joinWait = function () {
            clearTimeout(giveUp); clearInterval(iv);
            startHeartbeat();
            resolve({ code: rid, peerId: t.id, hostId: t.hostId });
          };
          var iv = setInterval(function () { if (++tries < 20) raw('*host', 'hi'); }, o.helloEveryMs);
          raw('*host', 'hi');
        });
      }).then(null, function (e) { started = false; throw e; });
    };

    t.send = function (peerId, msg) { return raw(peerId, 'm', msg); };
    t.broadcast = function (msg, except) {
      if (!t.isHost) return t.send(t.hostId, msg) ? 1 : 0;
      var n = 0;
      Object.keys(peers).forEach(function (uid) { if (uid !== except && raw(uid, 'm', msg)) n++; });
      return n;
    };
    t.onMessage = function (fn) { return on('message', fn); };
    t.onPeerOpen = function (fn) { return on('open', fn); };
    t.onPeerClose = function (fn) { return on('close', fn); };
    t.onStatus = function (fn) { return on('status', fn); };
    t.peers = function () { return Object.keys(peers); };
    t.wake = function () { if (!t.isHost && !closed) raw('*host', 'hi'); };
    t.close = function () {
      if (closed) return;
      raw(t.isHost ? '*' : (t.hostId || '*host'), 'bye');
      closed = true;
      if (hbTimer) { clearInterval(hbTimer); hbTimer = null; }
      if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
      if (active === t) active = null;
      var s = sdk();
      if (s) { try { Promise.resolve(s.room.exit()).then(null, function () {}); } catch (e) { /* noop */ } }
    };
    if (G.document && G.addEventListener) {
      try { G.document.addEventListener('visibilitychange', function () { if (G.document.visibilityState === 'visible') t.wake(); }); } catch (e) { /* noop */ }
    }
    return t;
  }

  TG.GravityTransport = { create: create, available: function () { return !!sdk(); } };
})();
