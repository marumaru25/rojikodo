/* U9: 効果音（WebAudio オシレータ）・振動・演出 fx */
(function () {
  'use strict';
  var root = (typeof window !== 'undefined') ? window : this;
  var TG = root.TG = root.TG || {};
  var UI = TG.UI = TG.UI || {};

  var ctx = null;
  var master = null;

  function soundOn() {
    try {
      var s = UI.settings;
      if (s && typeof s.get === 'function') return s.get('sound') !== false;
    } catch (e) {}
    return true;
  }

  // ユーザーが一度でも操作したか（操作前に AudioContext を作るとブラウザが警告し、iOS では鳴らない）
  var activated = false;
  function userActive() {
    if (activated) return true;
    try {
      var ua = root.navigator && root.navigator.userActivation;
      if (ua && ua.hasBeenActive) { activated = true; return true; }
    } catch (e) {}
    return false;
  }

  function getCtx() {
    if (ctx) return ctx;
    if (!userActive()) return null; // 操作前は作らない（最初のタップで作る）
    try {
      var AC = root.AudioContext || root.webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = 0.5;
      master.connect(ctx.destination);
    } catch (e) { ctx = null; }
    return ctx;
  }

  // 1音: freq(Hz), start(秒後), dur(秒), type, vol, slideTo(Hz)
  function note(c, freq, start, dur, type, vol, slideTo) {
    var t0 = c.currentTime + start;
    var o = c.createOscillator();
    var g = c.createGain();
    o.type = type || 'sine';
    o.frequency.setValueAtTime(freq, t0);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
    var v = vol == null ? 0.25 : vol;
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(v, t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g);
    g.connect(master);
    o.start(t0);
    o.stop(t0 + dur + 0.03);
  }

  // [freq, start, dur, type, vol, slideTo]
  var SOUNDS = {
    tap:     [[880, 0, 0.06, 'sine', 0.12]],
    ask:     [[523.25, 0, 0.09, 'triangle', 0.2], [783.99, 0.08, 0.14, 'triangle', 0.2]],
    answer:  [[659.25, 0, 0.1, 'sine', 0.2], [987.77, 0.09, 0.18, 'sine', 0.18]],
    correct: [[523.25, 0, 0.1, 'triangle', 0.22], [659.25, 0.09, 0.1, 'triangle', 0.22],
              [783.99, 0.18, 0.1, 'triangle', 0.22], [1046.5, 0.27, 0.3, 'triangle', 0.22]],
    wrong:   [[311.13, 0, 0.16, 'square', 0.08, 277.18], [233.08, 0.15, 0.3, 'square', 0.08, 196]],
    win:     [[523.25, 0, 0.12, 'triangle', 0.22], [659.25, 0.12, 0.12, 'triangle', 0.22],
              [783.99, 0.24, 0.12, 'triangle', 0.22], [1046.5, 0.36, 0.22, 'triangle', 0.24],
              [783.99, 0.56, 0.1, 'triangle', 0.2], [1046.5, 0.66, 0.5, 'triangle', 0.24],
              [1318.5, 0.66, 0.5, 'sine', 0.1]],
    lose:    [[392, 0, 0.22, 'triangle', 0.2], [349.23, 0.2, 0.22, 'triangle', 0.2],
              [311.13, 0.4, 0.22, 'triangle', 0.2], [261.63, 0.6, 0.5, 'triangle', 0.2]],
    turn:    [[698.46, 0, 0.1, 'sine', 0.18], [880, 0.1, 0.18, 'sine', 0.18]]
  };

  var VIBES = { correct: [40, 60, 40], wrong: [120] };

  function vibrate(name) {
    try {
      var p = VIBES[name];
      if (p && root.navigator && typeof root.navigator.vibrate === 'function') root.navigator.vibrate(p);
    } catch (e) {}
  }

  function play(name) {
    try {
      if (!soundOn()) return;
      vibrate(name);
      var seq = SOUNDS[name];
      if (!seq) return;
      var c = getCtx();
      if (!c) return;
      if (c.state === 'suspended' && c.resume) { try { c.resume(); } catch (e) {} }
      for (var i = 0; i < seq.length; i++) {
        var s = seq[i];
        note(c, s[0], s[1], s[2], s[3], s[4], s[5]);
      }
    } catch (e) {}
  }

  function unlock() {
    try {
      if (!userActive()) return; // 画面復帰(pageshow/focus)だけでは作らない
      var c = getCtx();
      if (!c) return;
      if (c.state === 'suspended' && c.resume) {
        var p = c.resume();
        if (p && p.catch) p.catch(function () {});
      }
      // iOS 用: 無音を1回鳴らして解放
      var b = c.createBuffer(1, 1, 22050);
      var src = c.createBufferSource();
      src.buffer = b;
      src.connect(c.destination);
      src.start(0);
    } catch (e) {}
  }

  UI.sound = { play: play, unlock: unlock, isReady: function () { return !!(ctx && ctx.state === 'running'); } };

  // 最初のタップで AudioContext を作って有効化
  // （touchstart / pointerdown は「ユーザー操作」と認められないブラウザがあるので使わない）
  try {
    if (typeof document !== 'undefined') {
      var evs = ['touchend', 'pointerup', 'click', 'mousedown', 'keydown'];
      var once = function (e) {
        if (e && e.isTrusted === false) return;
        activated = true;
        unlock();
        if (ctx && ctx.state === 'running') {
          for (var i = 0; i < evs.length; i++) document.removeEventListener(evs[i], once, true);
        }
      };
      for (var i = 0; i < evs.length; i++) document.addEventListener(evs[i], once, { capture: true, passive: true });
    }
  } catch (e) {}

  // ---- 演出 ----
  var FX = UI.fx = UI.fx || {};

  function reducedMotion() {
    try { return !!(root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches); }
    catch (e) { return false; }
  }

  // CSS アニメーションのみの紙吹雪（約2.5秒。結果の手牌を隠さないよう少なめ・半透明・すぐ消える）
  FX.confetti = function () {
    try {
      if (reducedMotion() || typeof document === 'undefined' || !document.body) return;
      var colors = ['#e0443e', '#2f6fe0', '#f2c230', '#f4ecd8', '#7fd1a8'];
      var box = document.createElement('div');
      box.className = 'pass-confetti';
      box.setAttribute('aria-hidden', 'true');
      for (var i = 0; i < 48; i++) {
        var p = document.createElement('i');
        p.className = 'pass-confetti-piece' + (i % 3 === 0 ? ' pass-confetti-round' : '');
        p.style.left = (Math.random() * 100).toFixed(1) + '%';
        p.style.background = colors[i % colors.length];
        p.style.setProperty('--d', (1.4 + Math.random() * 0.8).toFixed(2) + 's');
        p.style.setProperty('--w', (Math.random() * 0.4).toFixed(2) + 's');
        p.style.setProperty('--x', ((Math.random() - 0.5) * 120).toFixed(0) + 'px');
        p.style.setProperty('--r', ((Math.random() < 0.5 ? -1 : 1) * (360 + Math.random() * 540)).toFixed(0) + 'deg');
        box.appendChild(p);
      }
      document.body.appendChild(box);
      setTimeout(function () { try { box.remove(); } catch (e) {} }, 2700);
    } catch (e) {}
  };
})();
