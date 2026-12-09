/* TG.Net — オンライン対戦（ホスト権威型）
 *
 * - ホストだけが TG.Game の state を持つ。クライアントは {type:'act', action} を送るだけ。
 * - ホストは apply した後、各クライアントへ viewFor(そのクライアントの席) だけを送る
 *   （他人の手牌・中央・山札の中身・seed は送らない）。
 * - CPU席はホスト側で TG.AI を回す。
 * - 切断: 「○○の接続が切れました（再接続待ち）」を全員に表示。60秒戻らなければCPUに交代。
 *   同じ端末（同じ token）が戻れば席に復帰。
 * - 通信は TG.Transport（src/net/00_transport.js）を使う。テストではメモリハブを渡せる。
 *
 * 公開API（UI_CONTRACT.md）:
 *   TG.Net.host(name) / join(code, name) / onLobby(fn) / addCPU(level) / removeSeat(idx)
 *   TG.Net.start() / onStart(fn) / leave()
 * テスト・複数インスタンス用:
 *   TG.Net.create({makeTransport, cpuDelay, reconnectTimeout, token, timers, seedFn, peerWaitMs, transportOptions})
 *     -> 上と同じAPIを持つ独立インスタンス（leave 後は同じインスタンスで再び host/join できる）
 *   makeTransport を省くと本物の TG.Transport.create()（ブラウザでは PeerJS）を使う。
 *   window.Peer は「部屋を作る／入る」を押した時点で確認し、async 読み込み中なら最大 peerWaitMs(10秒) 待つ。
 * そのほか:
 *   TG.Net.available  … いま PeerJS が使えるか / TG.Net.ready(ms?) -> Promise<boolean> 読み込みを待って判定
 *
 * 通信メッセージ
 *   C→H: hello{name, token} / act{reqId, action} / rematch / bye
 *   H→C: welcome{seat} / reject{reason} / lobby{lobby} / start{gameId, seat, view, names}
 *        state{gameId, view} / actResult{reqId, ok, error} / status{text} / kicked / closed{reason}
 */
var TG = (typeof window !== 'undefined' ? window : globalThis).TG = (typeof window !== 'undefined' ? window : globalThis).TG || {};

(function () {
  'use strict';

  var MAX_SEATS = 2; // ロジコードは2人戦のみ（テストは TG.Net.create({maxSeats}) で変更可）
  var DEFAULTS = { cpuDelay: 900, reconnectTimeout: 60000, cpuLevel: 'normal' };

  function clone(o) { return o == null ? o : JSON.parse(JSON.stringify(o)); }
  function randToken() {
    var s = '';
    for (var i = 0; i < 16; i++) s += Math.floor(Math.random() * 36).toString(36);
    return s;
  }
  function err(msg) { return new Error(msg); }
  function safeCall(fn, arg) {
    try { fn(arg); } catch (e) { if (typeof console !== 'undefined') console.error(e); }
  }
  function cleanName(name) {
    name = String(name == null ? '' : name).replace(/\s+/g, ' ').trim();
    if (!name) name = 'ゲスト';
    if (name.length > 12) name = name.slice(0, 12);
    return name;
  }
  function cpuName(level, n) {
    var lv = level === 'easy' ? 'やさしい' : level === 'hard' ? 'つよい' : 'ふつう';
    return 'CPU' + n + '（' + lv + '）';
  }

  var G = (typeof window !== 'undefined') ? window : globalThis;
  var MSG_OFFLINE = 'オンライン対戦にはインターネット接続が必要です。電波のよい所でもう一度ためしてね';
  var MSG_SERVER = '通信サーバーにつながりません。電波のよい所でもう一度ためしてね';

  // ------------------------------------------------------------ transport
  // PeerJS（async 読み込み）が使えるようになるまで待つ。失敗が分かっていれば即 false
  function peerReady(ms) {
    ms = ms == null ? 10000 : ms;
    var t0 = Date.now();
    return new Promise(function (resolve) {
      (function poll() {
        var T = TG.Transport;
        if (T && T.available) { resolve(true); return; }
        if (!T || G.TG_PEER_FAILED || Date.now() - t0 >= ms) { resolve(false); return; }
        setTimeout(poll, 200);
      })();
    });
  }

  // TG.Transport のインスタンスは host/join 1回きりなので、部屋ごとに新しく作る
  function openTransport(opts) {
    if (opts.makeTransport) return Promise.resolve().then(function () { return opts.makeTransport(); });
    return peerReady(opts.peerWaitMs).then(function (okk) {
      if (!okk) throw err(MSG_OFFLINE);
      return TG.Transport.create(opts.transportOptions || {});
    });
  }

  // PeerJS の英語 type を、使う人向けの日本語に
  function friendly(e, fallback) {
    var type = e && e.type;
    var map = {
      'network': MSG_SERVER, 'server-error': MSG_SERVER, 'socket-error': MSG_SERVER, 'socket-closed': MSG_SERVER,
      'browser-incompatible': 'このブラウザはオンライン対戦に対応していません。Safari か Chrome の新しい版でためしてね',
      'unavailable-id': '部屋コードがこみ合っています。もう一度「部屋を作る」を押してね',
      'peer-unavailable': '部屋が見つかりません。コードを確かめてね',
      'timeout': 'つながるまでに時間がかかりすぎました。電波のよい所でもう一度ためしてね',
      'ssl-unavailable': '通信の設定に問題があります（https で開いてね）',
      'invalid-key': MSG_SERVER, 'invalid-id': '部屋コードが正しくありません'
    };
    if (type && map[type]) { var x = err(map[type]); x.type = type; return x; }
    var m = e && e.message ? String(e.message) : '';
    if (m && /[ぁ-んァ-ン一-龥]/.test(m) && !/[（(][a-z-]+[)）]$/.test(m)) return e instanceof Error ? e : err(m);
    return err(fallback);
  }

  // ------------------------------------------------------------------- instance
  function create(opts) {
    var maxSeats = (opts && opts.maxSeats) || MAX_SEATS;
    opts = opts || {};
    var cfg = {
      cpuDelay: opts.cpuDelay != null ? opts.cpuDelay : DEFAULTS.cpuDelay,
      reconnectTimeout: opts.reconnectTimeout != null ? opts.reconnectTimeout : DEFAULTS.reconnectTimeout
    };
    // 部屋コードの形（PeerJS 版は4桁の数字。GRAVITY 版はルームIDなので英数字）
    var codeRe = opts.codeRe || /^\d{4}$/;
    var tm = opts.timers || {
      setTimeout: function (f, ms) { return setTimeout(f, ms); },
      clearTimeout: function (h) { clearTimeout(h); }
    };
    var token = opts.token || randToken();

    var lobbyFns = [], startFns = [];
    var gen = 0;               // 部屋ごとの世代。古い部屋のコールバックを無視する
    var role = null;           // 'host' | 'client' | null
    var code = null;
    var closed = false;
    var tr = null;             // transport
    var unsubs = [];

    // ---- host 側
    var seats = [];            // [{name, isCPU, cpuLevel, connected, token, pid, dropTimer, self?, replaced?}]
    var state = null;          // TG.Game state（ホストだけが持つ）
    // 部屋のルール（ホストが開始前に決める）: autoMemo true|false
    var roomRules = { autoMemo: true };
    var gameId = 0;
    var cpuTimer = null;
    var hostSession = null;

    // ---- client 側
    var mySeat = -1;
    var myName = '';
    var clientSession = null;
    var pending = {};          // reqId -> {resolve, reject}
    var reqSeq = 0;
    var lastLobby = null;
    var linkUp = false;

    // 再読み込みから戻れるよう、いまの部屋の情報を保存（opts.onPersist に渡す）
    function persist() {
      if (typeof opts.onPersist !== 'function') return;
      var snap = null;
      if (!closed && role === 'host' && code) {
        snap = {
          role: 'host', code: code, gameId: gameId, rules: clone(roomRules),
          seats: seats.map(function (st) { return { name: st.name, isCPU: !!st.isCPU, cpuLevel: st.cpuLevel || null, token: st.token || null, self: !!st.self, replaced: !!st.replaced }; }),
          state: state ? clone(state) : null
        };
      } else if (!closed && role === 'client' && code) {
        snap = { role: 'client', code: code, name: myName };
      }
      safeCall(opts.onPersist, snap);
    }

    function emitLobby(lb) {
      persist();
      lb = lb || lobbyInfo();
      lobbyFns.slice().forEach(function (fn) { safeCall(fn, clone(lb)); });
    }
    function lobbyInfo() {
      if (role === 'host') {
        return {
          players: seats.map(function (s) { return { name: s.name, isCPU: s.isCPU, connected: s.isCPU ? true : s.connected }; }),
          isHost: true, code: code, started: !!state, me: 0, rules: clone(roomRules)
        };
      }
      return lastLobby ? lastLobby : { players: [], isHost: false, code: code, started: false };
    }

    // =========================================================== HOST
    // ハンドラを「この部屋の世代」に縛る
    function bound(g, fn) {
      return function () { if (g !== gen || closed) return; return fn.apply(null, arguments); };
    }

    function host(name, restore) {
      if (role && !closed) return Promise.reject(err('すでに部屋に入っています'));
      resetAll();
      var g = ++gen;
      role = 'host';
      closed = false;
      seats = [{ name: cleanName(name), isCPU: false, cpuLevel: null, connected: true, token: token, pid: null, self: true }];
      if (restore) {
        // 再読み込み前の部屋を復元（ほかの人は「再接続待ち」から）
        seats = restore.seats.map(function (st) {
          return { name: cleanName(st.name), isCPU: !!st.isCPU, cpuLevel: st.cpuLevel || null, connected: !!(st.self || st.isCPU),
            token: st.self ? token : (st.token || null), pid: null, self: !!st.self, replaced: !!st.replaced };
        });
        if (restore.rules && typeof restore.rules.autoMemo === 'boolean') roomRules.autoMemo = restore.rules.autoMemo;
        gameId = restore.gameId | 0;
      }
      return openTransport(opts).then(function (t) {
        if (g !== gen) { try { t.close(); } catch (e) { /* */ } throw err('キャンセルしました'); }
        tr = t;
        unsubs.push(tr.onMessage(bound(g, onHostMessage)));
        unsubs.push(tr.onPeerClose(bound(g, onHostPeerClose)));
        unsubs.push(tr.onStatus(bound(g, onHostStatus)));
        if (restore && restore.state) {
          // 部屋を開き直す前に盤面を戻しておく（戻ってきた人の hello がすぐ届いても受けられるように）
          state = clone(restore.state);
          for (var i = 1; i < seats.length; i++) if (!seats[i].isCPU && !seats[i].connected) onSeatDisconnected(i);
        }
        return restore ? tr.host(restore.code, { strict: true }) : tr.host(opts.code);
      }).then(function (r) {
        if (g !== gen) throw err('キャンセルしました');
        code = r.code;
        if (restore && restore.state) {
          makeHostSession();
          var sess = hostSession;
          emitLobby(); broadcastLobby();
          startFns.slice().forEach(function (fn) { safeCall(fn, sess); });
          scheduleCPU();
          return { code: code, resumed: true };
        }
        if (restore) seats = seats.filter(function (st) { return st.self || st.isCPU; }); // 開始前ならつながっていた人は入り直し
        emitLobby();
        return { code: code };
      }).then(null, function (e) {
        if (g === gen) { gen++; role = null; seats = []; cleanupTransport(); tr = null; }
        throw friendly(e, '部屋を作れませんでした');
      });
    }

    // ホストの Peer が壊れた（PeerJS の致命的エラー）→ もう部屋として使えない
    function onHostStatus(st) {
      if (!st || st.type !== 'failed') return;
      var reason = '通信が切れて部屋が使えなくなりました。もう一度部屋を作ってね';
      statusAll(reason);
      if (hostSession) hostSession._setConnected(false);
      emitLobby({ players: [], isHost: true, code: code, started: !!state, closed: true, reason: reason });
      shutdown();
    }

    function seatOfPid(pid) {
      for (var i = 1; i < seats.length; i++) if (seats[i].pid === pid) return i;
      return -1;
    }

    function uniqueName(name) {
      var base = cleanName(name), n = base, k = 2;
      function taken(x) { return seats.some(function (s) { return s.name === x; }); }
      while (taken(n)) n = base + '(' + (k++) + ')';
      return n;
    }

    function onHostMessage(pid, msg) {
      if (closed || !msg || typeof msg !== 'object') return;
      if (msg.type === 'hello') { acceptHello(pid, msg); return; }
      var idx = seatOfPid(pid);
      if (idx < 0) return;
      handleClientMsg(idx, pid, msg);
    }

    function onHostPeerClose(pid) {
      if (closed) return;
      var idx = seatOfPid(pid);
      if (idx >= 0) onSeatDisconnected(idx);
    }

    function acceptHello(pid, msg) {
      var tok = String(msg.token || '');
      var cur = seatOfPid(pid);
      // 再接続（同じ token の席がある）
      for (var i = 1; i < seats.length; i++) {
        var s = seats[i];
        if (!s.token || s.token !== tok) continue;
        if (s.dropTimer) { tm.clearTimeout(s.dropTimer); s.dropTimer = null; }
        var wasAway = !s.connected;
        if (s.pid && s.pid !== pid) send(s.pid, { type: 'closed', reason: '別の端末から同じ席に入りました' });
        s.pid = pid; s.connected = true;
        if (s.replaced) {
          s.isCPU = false; s.replaced = false; s.cpuLevel = null;
          if (state) { state.players[i].isCPU = false; state.players[i].cpuLevel = null; }
        }
        send(pid, { type: 'welcome', seat: i, name: s.name, code: code });
        if (state) {
          sendStart(i);
          if (wasAway) statusAll(s.name + 'さんが戻ってきました');
          scheduleCPU();
        }
        emitLobby(); broadcastLobby();
        return;
      }
      if (cur >= 0) return; // 同じ接続からの二重 hello
      if (state) { refuse(pid, 'ゲームはもう始まっています'); return; }
      if (seats.length >= maxSeats) { refuse(pid, '満員です（最大' + maxSeats + '人）'); return; }
      var seat = { name: uniqueName(msg.name), isCPU: false, cpuLevel: null, connected: true, token: tok || randToken(), pid: pid };
      seats.push(seat);
      send(pid, { type: 'welcome', seat: seats.length - 1, name: seat.name, code: code });
      emitLobby(); broadcastLobby();
    }

    function refuse(pid, reason) { send(pid, { type: 'reject', reason: reason }); }

    function handleClientMsg(idx, pid, msg) {
      if (msg.type === 'act') {
        var res = hostApply(idx, msg.action);
        send(pid, { type: 'actResult', reqId: msg.reqId, ok: res.ok, error: res.error || null });
        if (res.ok) afterChange();
      } else if (msg.type === 'rematch') {
        if (state && state.phase === 'over' && hostSession) {
          hostSession._emit({ type: 'status', text: seats[idx].name + 'さんがもう一戦を希望しています' });
        }
      } else if (msg.type === 'bye') {
        onSeatLeft(idx);
      }
    }

    function hostApply(idx, action) {
      if (!state) return { ok: false, error: 'ゲームが始まっていません' };
      if (!action || typeof action !== 'object') return { ok: false, error: 'アクションが不正です' };
      if (action.by !== idx) return { ok: false, error: 'あなたの手番ではありません' };
      if (seats[idx] && seats[idx].isCPU) return { ok: false, error: 'この席はCPUが操作しています' };
      try {
        var a = { type: action.type, by: idx };
        if (action.type === 'ask') { a.cardId = action.cardId; a.param = action.param == null ? null : action.param; }
        if (action.type === 'declare') a.guess = clone(action.guess);
        state = TG.Game.apply(state, a);
      } catch (e) {
        return { ok: false, error: (e && e.message) || '操作できませんでした' };
      }
      return { ok: true };
    }

    function afterChange() {
      persist();
      broadcastState();
      if (hostSession) hostSession._setView(TG.Game.viewFor(state, 0));
      scheduleCPU();
    }

    function send(pid, msg) {
      if (!tr || !pid) return false;
      try { return tr.send(pid, msg); } catch (e) { return false; }
    }
    function sendTo(i, msg) {
      var s = seats[i];
      if (s && !s.self && !s.isCPU && s.pid && s.connected) send(s.pid, msg);
    }
    function broadcastState() {
      for (var i = 1; i < seats.length; i++) sendTo(i, { type: 'state', gameId: gameId, view: TG.Game.viewFor(state, i) });
    }
    function broadcastLobby() {
      var lb = lobbyInfo();
      lb.isHost = false;
      for (var i = 1; i < seats.length; i++) sendTo(i, { type: 'lobby', lobby: lb });
    }
    function statusAll(text) {
      for (var i = 1; i < seats.length; i++) sendTo(i, { type: 'status', text: text });
      if (hostSession) hostSession._emit({ type: 'status', text: text });
    }
    function sendStart(i) {
      sendTo(i, { type: 'start', gameId: gameId, seat: i, view: TG.Game.viewFor(state, i) });
    }

    function onSeatDisconnected(idx) {
      var s = seats[idx];
      s.connected = false;
      if (!state) { removeSeatInternal(idx); return; }
      if (s.isCPU) return;
      statusAll(s.name + 'の接続が切れました（再接続待ち）');
      emitLobby(); broadcastLobby();
      if (s.dropTimer) tm.clearTimeout(s.dropTimer);
      s.dropTimer = tm.setTimeout(function () {
        s.dropTimer = null;
        if (closed || s.connected || !state || seats.indexOf(s) < 0) return;
        replaceWithCPU(seats.indexOf(s), s.name + 'さんが戻らないため、CPUが代わりに続けます');
      }, cfg.reconnectTimeout);
    }

    function replaceWithCPU(idx, text) {
      var s = seats[idx];
      s.isCPU = true; s.replaced = true; s.cpuLevel = DEFAULTS.cpuLevel;
      state.players[idx].isCPU = true; state.players[idx].cpuLevel = s.cpuLevel;
      if (text) statusAll(text);
      emitLobby(); broadcastLobby();
      scheduleCPU();
    }

    function onSeatLeft(idx) {
      var s = seats[idx];
      if (!s) return;
      if (!state) { removeSeatInternal(idx); return; }
      if (s.dropTimer) { tm.clearTimeout(s.dropTimer); s.dropTimer = null; }
      s.connected = false; s.pid = null;
      if (!s.isCPU) replaceWithCPU(idx, s.name + 'さんが退出したので、CPUが代わりに続けます');
    }

    function removeSeatInternal(idx) {
      if (idx <= 0 || idx >= seats.length) return null;
      var s = seats.splice(idx, 1)[0];
      if (s.dropTimer) tm.clearTimeout(s.dropTimer);
      // 席番号が変わった人に知らせる
      for (var i = idx; i < seats.length; i++) sendTo(i, { type: 'welcome', seat: i, name: seats[i].name, code: code });
      emitLobby(); broadcastLobby();
      return s;
    }

    function addCPU(level) {
      if (role !== 'host') return Promise.reject(err('ホストだけができる操作です'));
      if (state) return Promise.reject(err('ゲーム中は変更できません'));
      if (seats.length >= maxSeats) return Promise.reject(err('満員です（最大' + maxSeats + '人）'));
      level = level === 'easy' || level === 'hard' ? level : 'normal';
      var n = seats.filter(function (s) { return s.isCPU; }).length + 1;
      seats.push({ name: uniqueName(cpuName(level, n)), isCPU: true, cpuLevel: level, connected: true, token: null, pid: null });
      emitLobby(); broadcastLobby();
      return Promise.resolve();
    }

    function setRules(r) {
      if (role !== 'host') return Promise.reject(err('ホストだけができる操作です'));
      if (state) return Promise.reject(err('ゲーム中は変更できません'));
      r = r || {};
      if (typeof r.autoMemo === 'boolean') roomRules.autoMemo = r.autoMemo;
      emitLobby(); broadcastLobby();
      return Promise.resolve(clone(roomRules));
    }

    function removeSeat(idx) {
      if (role !== 'host') return Promise.reject(err('ホストだけができる操作です'));
      if (state) return Promise.reject(err('ゲーム中は変更できません'));
      if (idx === 0) return Promise.reject(err('ホストの席は外せません'));
      if (!seats[idx]) return Promise.reject(err('その席はありません'));
      var pid = seats[idx].pid;
      removeSeatInternal(idx);
      if (pid) send(pid, { type: 'kicked' });
      return Promise.resolve();
    }

    function newGame() {
      gameId++;
      state = TG.Game.create({
        numPlayers: seats.length,
        players: seats.map(function (s) { return { name: s.name, isCPU: s.isCPU, cpuLevel: s.cpuLevel }; }),
        seed: opts.seedFn ? opts.seedFn(gameId) : undefined,
      });
      state.rules = clone(roomRules); // 自動メモのON/OFFなど（各自の view に載る）
      for (var i = 1; i < seats.length; i++) sendStart(i);
      persist();
    }

    function start() {
      if (role !== 'host') return Promise.reject(err('ホストだけが開始できます'));
      if (closed) return Promise.reject(err('部屋は閉じています'));
      if (state) return Promise.reject(err('もう始まっています'));
      if (seats.length < 2) return Promise.reject(err('2人以上そろうと開始できます（CPUを追加してもOK）'));
      newGame();
      makeHostSession();
      emitLobby(); broadcastLobby();
      var sess = hostSession;
      startFns.slice().forEach(function (fn) { safeCall(fn, sess); });
      scheduleCPU();
      return Promise.resolve(sess);
    }

    function makeHostSession() {
      var sg = gen;
      hostSession = makeSession({
        viewerIdx: 0, view: TG.Game.viewFor(state, 0), gameId: gameId, isHost: true,
        act: function (action) {
          if (sg !== gen || closed) return Promise.reject(err('部屋は閉じています'));
          var a = clone(action) || {}; a.by = 0;
          var r = hostApply(0, a);
          if (!r.ok) return Promise.reject(err(r.error));
          afterChange();
          return Promise.resolve();
        },
        rematch: function () {
          if (closed || sg !== gen) return Promise.reject(err('部屋は閉じています'));
          if (!state || state.phase !== 'over') return Promise.reject(err('ゲームが終わってから押してね'));
          seats.forEach(function (s) {
            if (!s.self && !s.isCPU && !s.connected) { s.isCPU = true; s.replaced = true; s.cpuLevel = DEFAULTS.cpuLevel; }
          });
          newGame();
          hostSession._reset(TG.Game.viewFor(state, 0), gameId);
          scheduleCPU();
          return Promise.resolve();
        },
        leave: function () { leave(); }
      });
    }

    function scheduleCPU() {
      if (cpuTimer || closed || !state || state.phase === 'over') return;
      var t = state.turn;
      if (!seats[t] || !seats[t].isCPU) return;
      cpuTimer = tm.setTimeout(function () {
        cpuTimer = null;
        if (closed || !state || state.phase === 'over') return;
        var idx = state.turn;
        if (!seats[idx] || !seats[idx].isCPU) return;
        var next = null;
        try {
          var action = TG.AI.decide(TG.Game.viewFor(state, idx), idx, seats[idx].cpuLevel || 'normal');
          if (action) next = TG.Game.apply(state, action);
        } catch (e) { next = null; }
        if (!next) {
          // 念のための保険: 合法な質問から1つ。場が空（宣言のみ）なら候補から宣言して手番を止めない
          try { next = TG.Game.apply(state, fallbackAction(idx)); } catch (e2) { next = null; }
          if (!next) { statusAll(seats[idx].name + 'が手を打てませんでした'); return; }
        }
        state = next;
        afterChange();
      }, cfg.cpuDelay);
    }

    function fallbackAction(idx) {
      var asks = TG.Game.legalActions(state, idx).filter(function (a) { return a.type === 'ask'; });
      if (asks.length) return asks[Math.floor(Math.random() * asks.length)];
      var view = TG.Game.viewFor(state, idx), guess = null;
      try {
        var cs = candidatesFor(view, idx);
        if (cs && cs.length) guess = clone(cs[0].hand);
      } catch (e) { guess = null; }
      if (!guess) {
        // 自分の手に無いタイルから小さい順に（形だけ正しい宣言）
        var n = state.numPlayers === 4 ? 4 : 5, used = {};
        (state.players[idx].hand || []).forEach(function (t) { used[TG.Tiles.key(t)] = (used[TG.Tiles.key(t)] || 0) + 1; });
        guess = [];
        TG.Tiles.ALL.forEach(function (t) {
          var k = TG.Tiles.key(t);
          if (guess.length < n) { if (used[k]) used[k]--; else guess.push(clone(t)); }
        });
        guess = TG.Tiles.sort(guess);
      }
      return { type: 'declare', by: idx, guess: guess };
    }

    // =========================================================== CLIENT
    function join(roomCode, name) {
      if (role && !closed) return Promise.reject(err('すでに部屋に入っています'));
      var c6 = String(roomCode == null ? '' : roomCode).trim();
      if (!opts.codeRe) c6 = c6.replace(/\D/g, '');
      if (!codeRe.test(c6)) return Promise.reject(err(opts.codeRe ? 'ルームIDが正しくありません' : '部屋コードは4桁の数字です'));
      resetAll();
      var g = ++gen;
      role = 'client';
      closed = false;
      code = c6;
      myName = cleanName(name);
      return openTransport(opts).then(function (t) {
        if (g !== gen) { try { t.close(); } catch (e) { /* */ } throw err('キャンセルしました'); }
        tr = t;
        return joinWith(g);
      }).then(null, function (e) {
        if (g === gen) { gen++; role = null; cleanupTransport(); tr = null; }
        throw friendly(e, '部屋に入れませんでした');
      });
    }

    function joinWith(g) {
      return new Promise(function (resolve, reject) {
        var settled = false;
        function fail(e) {
          if (settled) return; settled = true;
          reject(e);
        }
        unsubs.push(tr.onMessage(function (from, msg) {
          if (g !== gen || closed || !msg || typeof msg !== 'object') return;
          if (!settled) {
            if (msg.type === 'welcome') { settled = true; mySeat = msg.seat; myName = msg.name || myName; onClientMsg(msg); resolve(); return; }
            if (msg.type === 'reject') { fail(err(msg.reason || '入れませんでした')); return; }
          }
          onClientMsg(msg);
        }));
        unsubs.push(tr.onPeerClose(function (pid, reason) {
          if (g !== gen || closed) return;
          linkUp = false;
          if (!settled) { fail(err('部屋につながりませんでした')); return; }
          if (reason === 'bye' || reason === 'lost') hostGone(reason === 'bye' ? 'ホストが部屋を閉じました' : 'ホストとの接続が切れました');
          else clientStatus('ホストとの接続が切れました（再接続中…）');
        }));
        unsubs.push(tr.onStatus(function (st) {
          if (g !== gen || closed || !st) return;
          if (st.type === 'reconnecting' && st.attempt === 1 && settled) {
            linkUp = false;
            clientStatus('ホストとの接続が切れました（再接続中…）');
          } else if (st.type === 'reconnected') {
            linkUp = true;
            tr.send(tr.hostId, { type: 'hello', name: myName, token: token });
            clientStatus('再接続しました');
          }
        }));
        tr.join(code).then(function () {
          if (g !== gen) return;
          linkUp = true;
          tr.send(tr.hostId, { type: 'hello', name: myName, token: token });
        }, function (e) {
          fail(e || err('部屋が見つかりませんでした。コードを確かめてね'));
        });
      });
    }

    function clientStatus(text) {
      if (clientSession) {
        clientSession._setConnected(linkUp);
        clientSession._emit({ type: 'status', text: text });
      }
    }

    function hostGone(reason) {
      linkUp = false;
      if (typeof opts.onPersist === 'function') safeCall(opts.onPersist, null);
      rejectPending(reason);
      if (clientSession) { clientSession._setConnected(false); clientSession._emit({ type: 'status', text: reason }); }
      emitLobby({ players: [], isHost: false, code: code, started: !!clientSession, closed: true, reason: reason });
      shutdown();
    }

    function onClientMsg(msg) {
      switch (msg.type) {
        case 'welcome':
          mySeat = msg.seat;
          break;
        case 'lobby':
          lastLobby = msg.lobby;
          // 自分の席番号（名前一致の推定ではなく welcome の seat を使う）
          if (lastLobby && typeof lastLobby === 'object' && typeof mySeat === 'number') lastLobby.me = mySeat;
          emitLobby(lastLobby);
          break;
        case 'start':
          mySeat = msg.seat;
          if (clientSession && clientSession.gameId === msg.gameId) {
            clientSession._setConnected(true);
            clientSession._setView(msg.view);
          } else if (clientSession) {
            clientSession._reset(msg.view, msg.gameId, msg.seat);
          } else {
            var cg = gen;
            clientSession = makeSession({
              viewerIdx: msg.seat, view: msg.view, gameId: msg.gameId, isHost: false,
              act: function (a) { return cg === gen ? clientAct(a) : Promise.reject(err('部屋を出ています')); },
              rematch: function () {
                if (closed || !linkUp) return Promise.reject(err('ホストとつながっていません'));
                tr.send(tr.hostId, { type: 'rematch' });
                clientSession._emit({ type: 'status', text: 'ホストに「もう一戦」をお願いしました' });
                return Promise.resolve();
              },
              leave: function () { leave(); }
            });
            var sess = clientSession;
            startFns.slice().forEach(function (fn) { safeCall(fn, sess); });
          }
          break;
        case 'state':
          if (clientSession && clientSession.gameId === msg.gameId) clientSession._setView(msg.view);
          break;
        case 'actResult':
          var p = pending[msg.reqId];
          if (p) {
            delete pending[msg.reqId];
            if (msg.ok) p.resolve(); else p.reject(err(msg.error || '操作できませんでした'));
          }
          break;
        case 'status':
          if (clientSession) clientSession._emit({ type: 'status', text: msg.text });
          break;
        case 'kicked':
          hostGone('ホストに席を外されました');
          break;
        case 'closed':
          hostGone(msg.reason || 'ホストが部屋を閉じました');
          break;
      }
    }

    function clientAct(action) {
      if (closed || !linkUp) return Promise.reject(err('ホストとつながっていません。少し待ってね'));
      var a = clone(action) || {};
      a.by = mySeat;
      var id = ++reqSeq;
      return new Promise(function (resolve, reject) {
        pending[id] = { resolve: resolve, reject: reject };
        if (!tr.send(tr.hostId, { type: 'act', reqId: id, action: a })) {
          delete pending[id];
          reject(err('送信できませんでした'));
        }
      });
    }

    function rejectPending(reason) {
      var p = pending; pending = {};
      Object.keys(p).forEach(function (k) { p[k].reject(err(reason)); });
    }

    // =========================================================== common
    function cleanupTransport() {
      unsubs.forEach(function (u) { try { u(); } catch (e) { /* noop */ } });
      unsubs = [];
      if (tr) { try { tr.close(); } catch (e) { /* noop */ } }
    }

    // 部屋の情報をすべて初期化（同じインスタンスで次の host/join ができるように）
    function resetAll() {
      if (cpuTimer) { tm.clearTimeout(cpuTimer); cpuTimer = null; }
      seats.forEach(function (s) { if (s.dropTimer) { tm.clearTimeout(s.dropTimer); s.dropTimer = null; } });
      if (tr || unsubs.length) cleanupTransport();
      tr = null;
      role = null; code = null; seats = []; state = null; hostSession = null;
      mySeat = -1; clientSession = null; lastLobby = null; linkUp = false;
      rejectPending('部屋を出ました');
    }

    // 部屋が使えなくなった（ホスト消滅・致命的エラー）: 次の host/join を受け付ける状態へ
    function shutdown() {
      closed = true;
      gen++;
      if (cpuTimer) { tm.clearTimeout(cpuTimer); cpuTimer = null; }
      seats.forEach(function (s) { if (s.dropTimer) { tm.clearTimeout(s.dropTimer); s.dropTimer = null; } });
      cleanupTransport();
      tr = null;
      role = null;
    }

    function leave() {
      if (!role || closed) { closed = true; gen++; role = null; return; }
      closed = true;
      if (typeof opts.onPersist === 'function') safeCall(opts.onPersist, null);
      gen++;
      if (cpuTimer) { tm.clearTimeout(cpuTimer); cpuTimer = null; }
      if (role === 'host') {
        seats.forEach(function (s) { if (s.dropTimer) { tm.clearTimeout(s.dropTimer); s.dropTimer = null; } });
        try { tr.broadcast({ type: 'closed', reason: 'ホストが部屋を閉じました' }); } catch (e) { /* noop */ }
      } else {
        try { tr.send(tr.hostId, { type: 'bye' }); } catch (e) { /* noop */ }
        rejectPending('退出しました');
      }
      if (hostSession) hostSession._setConnected(false);
      if (clientSession) clientSession._setConnected(false);
      // 送信済みメッセージが届いてから閉じる（reliable チャネル。念のため少し待つ）
      var t = tr;
      var us = unsubs; unsubs = [];
      us.forEach(function (u) { try { u(); } catch (e) { /* noop */ } });
      tr = null;
      if (t) {
        if (opts.makeTransport) Promise.resolve().then(function () { try { t.close(); } catch (e) { /* noop */ } });
        else setTimeout(function () { try { t.close(); } catch (e) { /* noop */ } }, 250);
      }
      // 次の host/join のために席・状態を空に（古いセッションは connected=false のまま残る）
      role = null; code = null; seats = []; state = null; hostSession = null;
      mySeat = -1; clientSession = null; lastLobby = null; linkUp = false;
    }

    // 再読み込みから戻る: 保存しておいた部屋にもう一度入る（ホストは同じコードで部屋を開き直す）
    function resume(snap) {
      if (!snap || !codeRe.test(String(snap.code || ''))) return Promise.reject(err('戻れる部屋がありません'));
      if (snap.role === 'host' && Array.isArray(snap.seats) && snap.seats.length) {
        var self = snap.seats.filter(function (st) { return st.self; })[0];
        return host(self ? self.name : 'ホスト', snap);
      }
      if (snap.role === 'client') {
        var deadline = (tm.now ? tm.now() : Date.now()) + 45000;
        var tryJoin = function () {
          return join(snap.code, snap.name).then(null, function (e) {
            var now = tm.now ? tm.now() : Date.now();
            // ホストも再読み込み中なら部屋が見つからないことがある → 少し待って入り直す
            if (now < deadline && /見つかりません|つながりませんでした/.test(String(e && e.message))) {
              return new Promise(function (res) { tm.setTimeout(res, 3000); }).then(tryJoin);
            }
            throw e;
          });
        };
        return tryJoin();
      }
      return Promise.reject(err('戻れる部屋がありません'));
    }

    function onLobby(fn) {
      if (typeof fn !== 'function') return function () {};
      lobbyFns.push(fn);
      if (role && !closed) safeCall(fn, clone(lobbyInfo()));
      return function () { var i = lobbyFns.indexOf(fn); if (i >= 0) lobbyFns.splice(i, 1); };
    }
    function onStart(fn) {
      if (typeof fn !== 'function') return function () {};
      startFns.push(fn);
      return function () { var i = startFns.indexOf(fn); if (i >= 0) startFns.splice(i, 1); };
    }

    return {
      host: host, join: join, resume: resume, onLobby: onLobby, addCPU: addCPU, removeSeat: removeSeat, setRules: setRules,
      start: start, onStart: onStart, leave: leave,
      inRoom: function () { return !!role && !closed; },
      // テスト・デバッグ用
      _debug: {
        state: function () { return state; },
        seats: function () { return seats; },
        transport: function () { return tr; },
        token: token
      }
    };
  }

  // 3〜4人戦は厳密な SolverMulti があれば使う（失敗したら Solver）
  function candidatesFor(view, idx) {
    if (view.numPlayers > 2 && TG.SolverMulti) {
      try { return TG.SolverMulti.candidates(view, idx); } catch (e) { /* fallthrough */ }
    }
    return TG.Solver.candidates(view, idx, view.numPlayers === 2 ? 1 - idx : 'center');
  }

  // ------------------------------------------------------------------- Session
  // UI_CONTRACT の Session API を満たすオンライン用セッション
  function makeSession(o) {
    var view = o.view;
    var viewer = o.viewerIdx;
    var subs = [];
    var connected = true;
    var candCache = { key: null, val: null };

    function emit(ev) { subs.slice().forEach(function (fn) { safeCall(fn, ev); }); }

    var s = {
      mode: 'online',
      numPlayers: view.numPlayers,
      gameId: o.gameId,
      viewerIdx: function () { return viewer; },
      getView: function () { return view; },
      isMyTurn: function () {
        return connected && !!view && view.phase !== 'over' && view.turn === viewer &&
          !(view.players[viewer] && view.players[viewer].eliminated);
      },
      act: function (action) {
        if (!connected) return Promise.reject(err('通信が切れています'));
        if (!s.isMyTurn()) return Promise.reject(err('あなたの手番ではありません'));
        return o.act(action);
      },
      subscribe: function (fn) {
        subs.push(fn);
        return function () { subs = subs.filter(function (f) { return f !== fn; }); };
      },
      candidates: function () {
        if (!view || (view.rules && view.rules.autoMemo === false)) return null; // 自動メモOFFのルール
        if (!view.players[viewer] || !view.players[viewer].hand || !TG.Solver) return null;
        var key = s.gameId + ':' + view.log.length + ':' + view.phase;
        if (candCache.key === key) return candCache.val;
        var val = null;
        try { val = candidatesFor(view, viewer); } catch (e) { val = null; }
        candCache = { key: key, val: val };
        return val;
      },
      targetCount: function () { return view.numPlayers === 4 ? 4 : 5; },
      targetLabel: function () { return view.numPlayers === 2 ? '相手の手' : '中央のタイル'; },
      isHost: function () { return !!o.isHost; },
      rules: function () {
        var r = (view && view.rules) || {};
        return { autoMemo: r.autoMemo !== false };
      },
      isConnected: function () { return connected; },
      rematch: function () { return o.rematch(); },
      leave: function () { connected = false; o.leave(); },

      // 内部用
      _emit: emit,
      _setConnected: function (v) { connected = v; emit({ type: 'update' }); },
      _setView: function (nv) {
        var prevLen = view && view.log ? view.log.length : 0;
        var wasOver = view && view.phase === 'over';
        view = nv;
        var newEntries = (nv.log || []).slice(prevLen);
        newEntries.forEach(function (e) { emit({ type: 'log', entry: e }); });
        emit({ type: 'update' });
        if (!wasOver && nv.phase === 'over') emit({ type: 'over' });
      },
      _reset: function (nv, gid, seat) {
        view = nv; s.gameId = gid; s.numPlayers = nv.numPlayers;
        if (seat != null) viewer = seat;
        candCache = { key: null, val: null };
        emit({ type: 'status', text: 'もう一戦はじまります！' });
        emit({ type: 'update' });
      }
    };
    return s;
  }

  // ------------------------------------------------------- 既定インスタンス（UI用）
  // onLobby/onStart の登録は退出後の新しい部屋にも引き継ぐ
  var def = null;
  var gLobby = [], gStart = [];
  function D() {
    if (!def) {
      // 再読み込み後も同じ席に戻れるよう token をタブ単位で保存（失敗しても動く）
      var tok = null;
      try {
        var ss = (typeof window !== 'undefined') && window.sessionStorage;
        if (ss) { tok = ss.getItem('tagiron.netToken'); if (!tok) { tok = randToken(); ss.setItem('tagiron.netToken', tok); } }
      } catch (e) { tok = null; }
      var gravity = G.TG_FLAVOR === 'gravity' && TG.GravityTransport && TG.GravityTransport.available();
      if (gravity && TG.Gravity && TG.Gravity.me && TG.Gravity.me.uid) tok = 'g:' + TG.Gravity.me.uid; // GRAVITY のユーザーIDで同じ席に戻る
      def = create({ token: tok || undefined,
        codeRe: gravity ? /^[\w-]{1,40}$/ : undefined,
        makeTransport: gravity ? function () { return TG.GravityTransport.create({ pub: TG.Net._pub !== false }); } : undefined,
        onPersist: function (snap) {
        try {
          var ls = (typeof window !== 'undefined') && window.localStorage;
          if (!ls) return;
          var key = TG.Net.persistKey();
          if (snap) ls.setItem(key, JSON.stringify({ at: Date.now(), snap: snap }));
          else ls.removeItem(key);
        } catch (e) { /* 保存できなくても遊べる */ }
      } });
      def.onLobby(function (lb) { gLobby.slice().forEach(function (fn) { safeCall(fn, lb); }); });
      def.onStart(function (ss) { gStart.slice().forEach(function (fn) { safeCall(fn, ss); }); });
    }
    return def;
  }
  function addTo(list, fn) {
    if (typeof fn !== 'function') return function () {};
    list.push(fn);
    return function () { var i = list.indexOf(fn); if (i >= 0) list.splice(i, 1); };
  }

  // 呼び出し側が戻り値を捨てても unhandledrejection にしない（.then/.catch した側にはそのまま届く）
  function handled(p) { if (p && typeof p.then === 'function') p.then(null, function () {}); return p; }
  function safe(fn) {
    try { return handled(fn()); } catch (e) { return handled(Promise.reject(e)); }
  }

  TG.Net = {
    create: create,
    host: function (name) { return safe(function () { return D().host(name); }); },
    join: function (c, name) { return safe(function () { return D().join(c, name); }); },
    onLobby: function (fn) { return addTo(gLobby, fn); },
    addCPU: function (level) { return safe(function () { return D().addCPU(level); }); },
    removeSeat: function (idx) { return safe(function () { return D().removeSeat(idx); }); },
    setRules: function (r) { return safe(function () { return D().setRules(r); }); },
    // GRAVITY 版: 次に作る部屋を公開にするか
    setPublic: function (b) { TG.Net._pub = b !== false; },
    // 再読み込み用の保存場所（GRAVITY はユーザーごと）
    persistKey: function () {
      var uid = G.TG_FLAVOR === 'gravity' && TG.Gravity && TG.Gravity.me && TG.Gravity.me.uid;
      return 'rojikodo.online' + (uid ? ':' + uid : '');
    },
    resume: function (snap) { return safe(function () { return D().resume(snap); }); },
    start: function () { return safe(function () { return D().start(); }); },
    onStart: function (fn) { return addTo(gStart, fn); },
    leave: function () {
      if (!def) return;
      var d = def; def = null; // 次の host/join は新しいインスタンスで
      d.leave();
    },
    get available() { return !!(TG.Transport && TG.Transport.available); },
    ready: function (ms) { return peerReady(ms); },
    MAX_SEATS: MAX_SEATS
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = TG.Net;
})();
