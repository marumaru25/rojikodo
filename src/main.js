// main.js（実装班 I5）: 起動・モード切替・全体エラーハンドラ・戻るボタン対策・音の再開
var TG = (typeof window !== 'undefined' ? window : globalThis).TG = (typeof window !== 'undefined' ? window : globalThis).TG || {};

(function () {
  'use strict';
  var G = typeof window !== 'undefined' ? window : globalThis;
  var hasDoc = typeof document !== 'undefined';

  TG.VERSION = TG.VERSION || '1.0.0';

  function ui() { return TG.UI || null; }
  function fn(obj, name) { return obj && typeof obj[name] === 'function'; }
  function log() { try { if (G.console) console.error.apply(console, arguments); } catch (e) {} }

  function show(name, params) {
    var U = ui();
    if (fn(U, 'show')) U.show(name, params);
    else log('[main] TG.UI.show がありません: ' + name);
  }
  function toast(text, ms) {
    var U = ui();
    if (fn(U, 'toast')) { try { U.toast(text, ms); } catch (e) {} }
  }
  function currentScreen() {
    var U = ui();
    try { return fn(U, 'current') ? U.current() : null; } catch (e) { return null; }
  }

  // ------------------------------------------------------------ App
  var App = TG.App = TG.App || {};
  App.session = null;

  function leaveSession() {
    var s = App.session;
    App.session = null;
    if (s && typeof s.leave === 'function') { try { s.leave(); } catch (e) { log('[main] leave エラー', e); } }
    // オンライン: session.leave だけだと TG.Net の部屋が残り、次に部屋を作れない（integration §2-3）
    if (s && s.mode === 'online' && TG.Net && typeof TG.Net.leave === 'function') {
      try { TG.Net.leave(); } catch (e) { log('[main] Net.leave エラー', e); }
    }
  }

  // hotseat: 目隠し画面で OK が押されたら viewer を切り替える（何度呼んでも安全）
  function ackPass(s) {
    s = s || App.session;
    if (s && typeof s.ackPass === 'function') { try { s.ackPass(); } catch (e) { log('[main] ackPass エラー', e); } }
  }
  App.ackPass = ackPass;

  App.goHome = function () {
    leaveSession();
    show('home');
  };

  // opts: {mode:'cpu'|'hotseat'|'practice'|'online', numPlayers, names, cpuLevel, session?}
  App.start = function (opts) {
    opts = opts || {};
    var mode = opts.mode || 'cpu';
    var session = opts.session || null;
    try {
      if (!session) {
        var S = TG.Session;
        if (!fn(S, mode)) throw new Error('このモードはまだ準備中です（' + mode + '）');
        session = S[mode]({
          mode: mode,
          numPlayers: 2, // ロジコードは2人戦のみ
          name: opts.name || (Array.isArray(opts.names) ? opts.names[0] : undefined),
          names: opts.names,
          cpuLevel: opts.cpuLevel,
          rules: opts.rules,
          seed: opts.seed
        });
      }
      if (!session) throw new Error('ゲームを始められませんでした');
    } catch (e) {
      log('[main] start エラー', e);
      toast((e && e.message) || 'ゲームを始められませんでした');
      return null;
    }

    if (App.session && App.session !== session) leaveSession();
    App.session = session;
    armBackGuard();

    var needPick = false;
    try { needPick = typeof session.pickPending === 'function' && !!session.pickPending(); } catch (e) { needPick = false; }
    if (needPick) {
      show('pick', { session: session });
    } else if (mode === 'hotseat') {
      var idx = 0, name = '';
      try {
        var pp = typeof session.pendingPass === 'function' ? session.pendingPass() : null;
        idx = pp ? pp.toIdx : (typeof session.viewerIdx === 'function' ? session.viewerIdx() : 0);
      } catch (e) {}
      try {
        var v = typeof session.getView === 'function' ? session.getView() : null;
        var p = v && v.players && v.players[idx];
        name = (p && p.name) || (opts.names && opts.names[idx]) || '';
      } catch (e) {}
      show('pass', { name: name, first: true, onReady: function () { ackPass(session); show('game', { session: session }); } });
    } else {
      show('game', { session: session });
    }
    return session;
  };

  // ------------------------------------------------------------ エラーハンドラ
  var lastToast = 0, errTimes = [], fatalOpen = false;

  function fatal(err) {
    if (fatalOpen) return;
    var U = ui();
    if (!fn(U, 'modal')) return;
    fatalOpen = true;
    try {
      U.modal({
        title: 'うまく動かなくなりました',
        body: fn(U, 'h') ? U.h('p', null, 'ごめんなさい。タイトルに戻ってもう一度はじめてね。') : null,
        actions: [{ label: 'タイトルに戻る', primary: true, onClick: function () { fatalOpen = false; errTimes = []; App.goHome(); } }],
        onClose: function () { fatalOpen = false; }
      });
    } catch (e) { fatalOpen = false; log('[main] fatal modal エラー', e); }
  }
  App.fatal = fatal;

  function handleError(err, isFatal) {
    log('[TG] エラー', err);
    var now = Date.now();
    if (now - lastToast > 1500) { lastToast = now; toast('エラーが起きました…'); }
    errTimes = errTimes.filter(function (t) { return now - t < 10000; });
    errTimes.push(now);
    // 明示的な fatal、または短時間に続けて起きたら（ゲームが壊れた可能性）タイトルへの導線を出す
    if (isFatal || (err && err.fatal) || errTimes.length >= 3) fatal(err);
  }
  App.handleError = handleError;

  if (typeof G.addEventListener === 'function') {
    G.addEventListener('error', function (ev) {
      // 画像などのリソース読み込みエラーは無視（ev.error が無く target が要素）
      if (ev && !ev.error && ev.target && ev.target !== G) return;
      handleError(ev && (ev.error || ev.message));
    });
    G.addEventListener('unhandledrejection', function (ev) {
      handleError(ev && ev.reason);
    });
  }

  // ------------------------------------------------------------ 戻るボタン対策
  var guardArmed = false, confirmOpen = false;

  function armBackGuard() {
    if (guardArmed || !G.history || typeof G.history.pushState !== 'function') return;
    try { G.history.pushState({ tg: 'guard' }, ''); guardArmed = true; } catch (e) {}
  }

  function onPopState() {
    guardArmed = false;
    var scr = currentScreen();
    if (scr === 'home') return; // ホームでは普通に戻れる
    armBackGuard(); // もう一段挟み直す
    var inGame = App.session && (scr === 'game' || scr === 'pass');
    if (!inGame) { // 設定やルールなどはホームへ
      if (scr === 'result') leaveSession();
      show('home');
      return;
    }
    if (confirmOpen) return;
    var U = ui();
    if (!fn(U, 'modal')) return;
    confirmOpen = true;
    try {
      U.modal({
        title: 'ゲームをやめる？',
        body: fn(U, 'h') ? U.h('p', null, 'いまのゲームは終わりになります。') : null,
        actions: [
          { label: 'つづける', primary: true, onClick: function () { confirmOpen = false; } },
          { label: 'やめる', onClick: function () { confirmOpen = false; App.goHome(); } }
        ],
        onClose: function () { confirmOpen = false; }
      });
    } catch (e) { confirmOpen = false; log(e); }
  }
  if (typeof G.addEventListener === 'function') G.addEventListener('popstate', onPopState);

  // ------------------------------------------------------------ 画面復帰時に音を再開
  function resumeAudio() {
    var U = ui();
    try { if (U && U.sound && typeof U.sound.unlock === 'function') U.sound.unlock(); } catch (e) {}
  }
  if (hasDoc && typeof document.addEventListener === 'function') {
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible') resumeAudio();
    });
  }
  if (typeof G.addEventListener === 'function') {
    G.addEventListener('pageshow', resumeAudio);
    G.addEventListener('focus', resumeAudio);
  }

  // ------------------------------------------------------------ 画面切替の見張り
  // TG.UI.show を1度だけ包んで、どの画面から来ても次を守る:
  //  - 'pass'  : onReady で必ず ackPass（UI 側が呼び忘れても次の人の画面に切り替わる）
  //  - 'game'  : 練習の rematch などで新しい session が来たら App.session を差し替え。
  //              同じ session の game が表示中なら2回目の mount をしない（オンライン開始の二重 show）
  //  - 'home'  : ゲームを抜けたら App.session を片付ける（UI が session.leave だけ呼んだ場合も）
  function guardShow() {
    var U = ui();
    if (!fn(U, 'show') || U.show.__tgGuard) return;
    var orig = U.show;
    var shownGame = null;
    var wrapped = function (name, params) {
      if (name === 'pass' && params && typeof params.onReady === 'function' && !params.__tgAck) {
        var s = App.session, ready = params.onReady, p2 = {};
        for (var k in params) if (Object.prototype.hasOwnProperty.call(params, k)) p2[k] = params[k];
        p2.__tgAck = true;
        p2.onReady = function () { ackPass(s); return ready.apply(this, arguments); };
        params = p2;
      }
      // 手牌を選ぶルールで、まだ選んでいない人がいれば 'game' の代わりに 'pick' へ
      if (name === 'game' && params && params.session && typeof params.session.pickPending === 'function') {
        var pp0 = null;
        try { pp0 = params.session.pickPending(); } catch (e) { pp0 = null; }
        if (pp0) {
          if (App.session !== params.session) {
            var old0 = App.session; App.session = params.session;
            if (old0 && typeof old0.leave === 'function') { try { old0.leave(); } catch (e) {} }
          }
          shownGame = null;
          return orig.call(this, 'pick', { session: params.session });
        }
      }
      if (name === 'game' && params && params.session) {
        if (shownGame === params.session && currentScreen() === 'game') return; // 二重 mount 防止
        if (App.session !== params.session) {
          var old = App.session;
          App.session = params.session;
          if (old && typeof old.leave === 'function') { try { old.leave(); } catch (e) {} }
        }
        shownGame = params.session;
      } else {
        shownGame = null;
      }
      if (name === 'home' && App.session) leaveSession();
      return orig.apply(this, arguments.length > 1 ? [name, params].concat([].slice.call(arguments, 2)) : [name]);
    };
    wrapped.__tgGuard = true;
    U.show = wrapped;
  }
  App.guardShow = guardShow;

  // ------------------------------------------------------------ 起動
  function boot() {
    guardShow();
    armBackGuard();
    // オンライン: ロビーから開始されたらゲーム画面へ
    try {
      if (TG.Net && typeof TG.Net.onStart === 'function') {
        TG.Net.onStart(function (session) { App.start({ mode: 'online', session: session }); });
      }
    } catch (e) { log('[main] Net.onStart エラー', e); }
    show('home');
  }
  App.boot = boot;

  if (hasDoc) {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
    else boot();
  }
})();
